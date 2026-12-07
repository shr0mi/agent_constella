import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, realpathSync } from 'node:fs'
import { readFile, writeFile, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { graphDocumentSchema, type WorkflowNode } from '../../shared/graph'
import type { TeamLocalRun, TeamProject, TeamTask } from '../../shared/team'
import type { CatalogService } from '../application/catalog-service'
import type { WorkspaceService } from '../application/workspace-service'
import type { NodeExecutionService } from '../application/node-execution-service'
import type { TerminalHost } from '../terminal/host'
import type { AgentClient } from '../terminal/types'
import { NativeCliClient } from '../terminal/client'
import { taskGit } from '../application/task-worktrees'
import { runChecks } from '../application/run-checks'
import { launchIde } from '../application/ide-launcher'
import { resolvePrompt } from '../codex/skills'

const exec = promisify(execFile)
export type TeamBinding = { projectId:string;localProjectId:string;organizationId:string;runnerId:string;enabled:boolean }
export type Contribution = { id:string;nodeId:string;result:{commit:string;base:string;bundle:string;sha256:string;summary?:string} }
type Claim = { id:string;base:string;inputs:Contribution[];previous?:Contribution|null;revisionNote?:string;node:WorkflowNode;task:TeamTask }
type SavedRun = TeamLocalRun & { binding:TeamBinding;before?:string;base:string;claim:Claim;summary:string }
type Active = { saved:SavedRun;controller:AbortController;done?:Promise<void>;heartbeat?:ReturnType<typeof setInterval>;beating?:boolean }
export type DistributedOptions = {
  catalog?:CatalogService
  connect?:(identity:{projectId:string;taskId:string},finish:(summary:string)=>Promise<void>,read:(tool:'workspace_get_context'|'graph_get',input:unknown)=>unknown)=>{client:AgentClient;release:()=>void}
}
export function repositoryIdentity(remote:string) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote)) {
    const u=new URL(remote)
    if(u.password || u.search || u.hash || (['http:','https:'].includes(u.protocol) && u.username))throw new Error('Remove embedded credentials and query parameters from origin before connecting.')
    if(u.protocol==='file:')return resolve(decodeURIComponent(u.pathname))
    return `${u.hostname.toLowerCase()}/${u.pathname.replace(/^\/+|\/+$/g,'').replace(/\.git$/,'')}`
  }
  const ssh=/^[^@\s]+@([^:\s]+):(.+)$/.exec(remote)
  if(ssh)return `${ssh[1].toLowerCase()}/${ssh[2].replace(/\.git$/,'')}`
  return resolve(remote)
}
const commitSchema=z.string().regex(/^[a-f0-9]{40,64}$/)
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
const sharedText=(text:string,paths:string[])=>paths.filter(Boolean).sort((a,b)=>b.length-a.length).reduce((value,path)=>value.split(path).join('<workspace>'),text)

/** Team-only execution adapter. The original personal WorkflowService is unchanged. */
export class DistributedWork {
  private runs=new Map<string,Active>()
  private stopped=false
  private merges=new Set<AbortController>()
  private mergeProjects=new Set<string>()
  constructor(private directory:string,private workspace:WorkspaceService,private execution:NodeExecutionService,
    private terminals:TerminalHost,private cloud:()=>SupabaseClient,
    private call:(project:string,operation:string,input:Record<string,unknown>)=>Promise<unknown>,
    private credential:(binding:TeamBinding)=>Record<string,unknown>,private changed:()=>void,
    private options:DistributedOptions={}) {
    mkdirSync(directory,{recursive:true,mode:0o700})
    directory=this.directory=realpathSync(directory)
    const file=join(directory,'local-runs.json')
    if(existsSync(file)) {
      try { for(const saved of JSON.parse(readFileSync(file,'utf8')) as SavedRun[]) {
        z.uuid().parse(saved.id)
        if(!resolve(saved.path).startsWith(resolve(directory,'worktrees')+sep))continue
        if(['preparing','running','testing'].includes(saved.state)){saved.state='interrupted';saved.error='App restarted. Inspect retained code and terminal; stop/release the old attempt explicitly before retrying.'}
        this.runs.set(saved.id,{saved,controller:new AbortController()})
      }}catch{/* Cloud and local code remain authoritative if the optional history file is damaged. */}
    }
  }
  snapshot(){return [...this.runs.values()].map(({saved})=>{const {binding:_,claim:__,before:___,base:____,summary:_____,...view}=saved;return view}).slice(-100)}
  hasActive(projectId:string,taskId?:string){return this.mergeProjects.has(projectId) || [...this.runs.values()].some(({saved:s})=>s.binding.localProjectId===projectId && (!taskId || s.taskId===taskId) && ['preparing','running','testing'].includes(s.state))}
  private save(){const file=join(this.directory,'local-runs.json');writeFileSync(file+'.tmp',JSON.stringify([...this.runs.values()].map(r=>r.saved)),{mode:0o600});renameSync(file+'.tmp',file);this.changed()}
  private local(binding:TeamBinding){const p=this.workspace.getSnapshot().projects.find(p=>p.id===binding.localProjectId);if(!p)throw new Error('Connect an available local checkout first.');return p}
  async verifyRepository(binding:TeamBinding,project:TeamProject){
    if(!project.repository_url)throw new Error('This project is ready for assigning nodes. Before running code, an Admin must connect its Git repository in Team workspace → Work from your computer.')
    const local=this.local(binding)
    const remote=await taskGit(local.repoPath,['remote','get-url','origin']).then(r=>r.trim()).catch(()=> '')
    if(!remote)throw new Error('Git setup is needed to run code, not to assign nodes. Connect this computer to the shared repository before running this step.')
    if(!remote || repositoryIdentity(remote)!==repositoryIdentity(project.repository_url))throw new Error('This checkout has a different origin from the shared project.')
    return local
  }
  private async fetchBase(binding:TeamBinding,project:TeamProject){
    const local=await this.verifyRepository(binding,project)
    if(['main','master'].includes(project.target_branch))throw new Error('Choose the approved development branch; main/master are protected.')
    await taskGit(local.repoPath,['fetch','origin',`refs/heads/${project.target_branch}`]).catch(()=>{throw new Error('Publish the starting code to '+project.target_branch+' before running this step. Your node assignments are already saved.')})
    return commitSchema.parse((await taskGit(local.repoPath,['rev-parse','FETCH_HEAD'])).trim())
  }
  private async importContribution(repo:string,c:Contribution){
    z.uuid().parse(c.id);commitSchema.parse(c.result.commit)
    if(!/^[a-f0-9]{64}$/.test(c.result.sha256))throw new Error('Contribution has no content checksum.')
    const downloaded=await this.cloud().storage.from('team-contributions').download(c.result.bundle)
    if(downloaded.error)throw new Error(`Contribution unavailable: ${downloaded.error.message}`)
    if(downloaded.data.size>52_428_800)throw new Error('Contribution exceeds the 50 MiB pilot limit.')
    const bytes=Buffer.from(await downloaded.data.arrayBuffer())
    if(digest(bytes)!==c.result.sha256)throw new Error('Contribution checksum does not match the accepted result.')
    const file=join(this.directory,`${c.id}.bundle`)
    await writeFile(file,bytes,{mode:0o600})
    await taskGit(repo,['bundle','verify',file])
    const ref=`refs/constella/imports/${c.id}`
    await taskGit(repo,['fetch',file,`refs/constella/results/${c.id}:${ref}`])
    if((await taskGit(repo,['rev-parse',ref])).trim()!==c.result.commit)throw new Error('Git bundle does not contain the exact accepted commit.')
    await taskGit(repo,['merge-base','--is-ancestor',commitSchema.parse(c.result.base),c.result.commit])
    return c.result.commit
  }
  private async prepare(repo:string,id:string,base:string,inputs:Contribution[],previous?:string){
    commitSchema.parse(base)
    await taskGit(repo,['cat-file','-e',`${base}^{commit}`])
    const path=join(this.directory,'worktrees',id)
    mkdirSync(join(this.directory,'worktrees'),{recursive:true,mode:0o700})
    if(previous)await taskGit(repo,['merge-base','--is-ancestor',base,previous])
    await taskGit(repo,['worktree','add','-b',`codex/team-${id}`,path,previous ?? base])
    for(const c of inputs){const commit=await this.importContribution(repo,c);try{await taskGit(path,['merge','--no-edit','--no-ff',commit])}catch{throw new Error(`Predecessor changes conflict in ${path}. Code is retained; resolve and inspect before starting a fresh attempt.`)}}
    return path
  }
  private async requiredFiles(path:string,files:string[]){
    const root=await realpath(path)
    for(const name of files){
      if(!name || name.includes('\\') || name.includes(':') || name.startsWith('/') || name.split('/').some(s=>!s || s==='.' || s==='..'))throw new Error('Required inputs must be safe relative files.')
      const file=await realpath(join(path,name)).catch(()=>{throw new Error(`Missing required file: ${name}`)})
      if(!file.startsWith(root+sep) || !(await stat(file)).isFile())throw new Error(`Required file is outside the worktree or is not a file: ${name}`)
    }
  }
  private heartbeat(active:Active){
    active.heartbeat=setInterval(()=>{if(active.beating)return;active.beating=true
      void this.call(active.saved.projectId,'node.heartbeat',{...this.credential(active.saved.binding),taskId:active.saved.taskId,runId:active.saved.id})
        .catch(error=>{active.saved.error=String(error);active.controller.abort();active.saved.state='interrupted';this.save()})
        .finally(()=>{active.beating=false})
    },10_000)
    active.heartbeat.unref()
  }
  async start(binding:TeamBinding,project:TeamProject,task:TeamTask,input:Record<string,unknown>){
    if(this.stopped)throw new Error('The local execution adapter is shutting down.')
    const local=await this.verifyRepository(binding,project)
    const count=[...this.runs.values()].filter(a=>a.saved.projectId===project.id && ['preparing','running','testing'].includes(a.saved.state)).length+this.execution.activeRuns(local.id).length
    if(count>=local.maxParallelAgents)throw new Error('This computer has reached its project parallel-agent limit.')
    const nodeId=z.uuid().parse(input.nodeId),id=randomUUID(),mode=input.mode==='manual'?'manual':'agent'
    graphDocumentSchema.parse(task.graph)
    const base=await this.fetchBase(binding,project)
    const claim=await this.call(project.id,'node.claim',{...this.credential(binding),...(Number.isInteger(input.expectedAssignmentRevision)?{assignmentRevision:input.expectedAssignmentRevision}:{}),taskId:task.id,nodeId,runId:id,mode,base,graphVersion:task.graph_version ?? task.workflow?.graphRevision ?? 1}) as Claim
    try{graphDocumentSchema.parse(claim.task.graph)}catch(error){await this.call(project.id,'node.cancel',{...this.credential(binding),taskId:task.id,runId:id}).catch(()=>{});throw error}
    const active:Active={saved:{id,projectId:project.id,taskId:task.id,nodeId,title:claim.node.data.title,path:join(this.directory,'worktrees',id),mode,state:'preparing',binding,base:claim.base,claim,summary:''},controller:new AbortController()}
    this.runs.set(id,active);this.save();this.heartbeat(active)
    try{
      await taskGit(local.repoPath,['merge-base','--is-ancestor',claim.base,base]).catch(()=>{throw new Error('The shared task base is not in the approved development branch history. Reconcile the Git base before executing.')})
      let previous=claim.previous ? await this.importContribution(local.repoPath,claim.previous) : undefined
      if(input.resumeFrom){
        const prior=this.runs.get(z.uuid().parse(input.resumeFrom))
        if(!prior || prior.saved.nodeId!==nodeId || prior.saved.projectId!==project.id || prior.saved.binding.runnerId!==binding.runnerId || ['preparing','running','testing'].includes(prior.saved.state))throw new Error('Choose settled retained work for this node on this computer.')
        await prior.done?.catch(()=>{})
        if((prior.saved.claim.task.input_version ?? prior.saved.claim.task.revision)!==(claim.task.input_version ?? claim.task.revision) || prior.saved.claim.task.graph_version!==claim.task.graph_version)throw new Error('The saved tree or task inputs changed. Inspect the old workspace and explicitly port needed code into a fresh attempt.')
        if(await taskGit(prior.saved.path,['rev-parse','--quiet','--verify','MERGE_HEAD']).then(()=>true).catch(()=>false))throw new Error('Resolve and commit the merge in the retained workspace before continuing it.')
        previous=(await this.execution.worktrees.capture(prior.saved.path,`Retained code for ${id}`)).commit
      }
      active.saved.path=await this.prepare(local.repoPath,id,claim.base,claim.inputs,previous)
      active.controller.signal.throwIfAborted()
      await this.requiredFiles(active.saved.path,claim.task.required_files)
      const expected=project.snapshot.testCommand ?? ''
      if(expected && local.testCommand!==expected)throw new Error('Set this checkout’s test command to the shared project test command before running. Remote commands are not silently adopted.')
      active.saved.before=(await this.execution.worktrees.capture(active.saved.path,`Before shared node ${id}`)).commit
      active.saved.state='running';this.save()
      if(mode==='agent')active.done=this.agent(active,local,input)
      return {runId:id,path:active.saved.path}
    }catch(error){await this.fail(active,error);throw error}
  }
  private async agent(active:Active,local:ReturnType<DistributedWork['local']>,input:Record<string,unknown>){
    const s=active.saved,node=s.claim.node
    let release:(()=>void)|undefined
    try{
      if(node.type!=='agent')throw new Error('Choose an agent/work node.')
      const profileId=input.profileId===null?null:typeof input.profileId==='string'?z.uuid().parse(input.profileId):node.data.profileId
      const prepared=await this.options.catalog?.resolveRun({prompt:node.data.prompt,profileId:profileId ?? undefined,skillIds:node.data.skillIds,model:node.data.model ?? undefined,effort:node.data.effort ?? undefined},s.path,s.id,local.id,{stageInWorkspace:false})
      const prompt=resolvePrompt(`Shared task: ${s.claim.task.title}\n${s.claim.task.description}\nAcceptance criteria: ${s.claim.task.acceptance_criteria}\nNode: ${node.data.title}\n${node.data.prompt}\nNode criteria: ${node.data.acceptanceCriteria}\nRequested revisions: ${s.claim.revisionNote ?? 'None'}\nAccepted predecessor summaries:\n${s.claim.inputs.map(c=>c.result.summary ?? '').join('\n')}\nOnly work on this node. Do not approve reviews, start other nodes, integrate or push branches. Read repository guidance. When finished call agent_report_done as your last tool if available, otherwise tell the operator to use Finish step & run checks.`,prepared?.skillSnapshots ?? [],prepared,'task')
      const connection=this.options.connect?.({projectId:local.id,taskId:s.taskId},async summary=>{s.summary=summary;await this.finish(s.id)},(tool,raw)=>{
        const input=z.object({taskId:z.uuid().optional(),selectedNodeId:z.uuid().optional()}).parse(raw)
        if(input.taskId && input.taskId!==s.taskId)throw new Error('This worker can read only its shared task.')
        const graph={project:local,task:s.claim.task,revision:s.claim.task.graph_version,document:s.claim.task.graph,workflow:s.claim.task.workflow}
        return tool==='graph_get'?graph:{project:local,task:s.claim.task,graph,selectedNode:node,activeAttempt:{id:s.id,status:s.state},predecessorResults:s.claim.inputs,revisionNote:s.claim.revisionNote,shared:true}
      })
      release=connection?.release
      const client=connection?.client ?? new NativeCliClient({},this.terminals)
      const thread=client.startThread({role:'worker',workingDirectory:s.path,provider:local.defaultProvider ?? 'codex',title:`Team / ${s.title}`,model:prepared?.model ?? node.data.model ?? undefined,modelReasoningEffort:prepared?.effort ?? node.data.effort ?? undefined})
      const {events}=await thread.runStreamed(prompt,{signal:active.controller.signal})
      let handedBack=false
      for await(const e of events){
        if(e.type==='thread.started'){s.terminalId=e.thread_id.startsWith('terminal:')?e.thread_id.slice(9):undefined;this.save()}
        if(e.type==='item.completed' && e.item.type==='agent_message')s.summary=e.item.text
        if(e.type==='turn.completed')handedBack=true
        if(e.type==='turn.failed')throw new Error(e.error.message)
        if(e.type==='error')throw new Error(e.message)
      }
      if(active.controller.signal.reason==='detach')return
      if(!handedBack)throw new Error('The agent did not explicitly hand back its result.')
      await this.complete(active)
    }catch(error){if(active.controller.signal.reason!=='detach')await this.fail(active,error)}finally{release?.()}
  }
  private async evidence(active:Active,checks:Awaited<ReturnType<typeof runChecks>>){
    const s=active.saved
    const after=await this.execution.worktrees.capture(s.path,`Shared node result ${s.id}`)
    // Use the existing non-destructive checkpoint helper: update only our branch and index, retaining working files.
    await this.execution.worktrees.checkpoint({mode:'project',taskId:s.taskId,projectId:s.binding.localProjectId,path:s.path,branch:`codex/team-${s.id}`,baseRevision:s.base,sourceHead:s.base,sourceBranch:null,state:'ready',createdAt:new Date().toISOString()},after)
    const files=(await taskGit(s.path,['diff','--name-only','-z',s.before!,after.commit,'--'])).split('\0').filter(Boolean)
    const diffs=[]
    for(const path of files.slice(0,8)){
      const original=await taskGit(s.path,['show',`${s.before}:${path}`]).catch(()=>'')
      const modified=await taskGit(s.path,['show',`${after.commit}:${path}`]).catch(()=>'')
      const binary=original.includes('\0') || modified.includes('\0')
      diffs.push({path,binary,original:binary?'':original.slice(0,20000),modified:binary?'':modified.slice(0,20000)})
    }
    const local=this.local(s.binding),file=join(this.directory,`${s.id}.out.bundle`),ref=`refs/constella/results/${s.id}`
    await taskGit(local.repoPath,['update-ref',ref,after.commit])
    await taskGit(local.repoPath,['bundle','create',file,ref,`^${s.base}`])
    if((await stat(file)).size>52_428_800)throw new Error('Contribution exceeds the 50 MiB pilot limit; local code is retained.')
    const bytes=await readFile(file)
    if(bytes.length>52_428_800)throw new Error('Contribution exceeds 50 MiB. Code is retained; reduce committed artifacts before a new attempt.')
    const key=`${s.binding.organizationId}/${s.projectId}/${s.taskId}/${s.id}.bundle`
    const uploaded=await this.cloud().storage.from('team-contributions').upload(key,bytes,{contentType:'application/octet-stream',upsert:false})
    if(uploaded.error)throw new Error(`Git contribution upload failed: ${uploaded.error.message}`)
    const redact=(text:string)=>sharedText(text,[s.path,local.repoPath,this.directory])
    return {runId:s.id,status:'submitted',commit:after.commit,base:s.base,bundle:key,sha256:digest(bytes),summary:redact(s.summary).slice(-32000) || 'Work handed back for checks and review.',checks:redact(checks.output).slice(-16000),tests:{...checks,output:redact(checks.output).slice(-16000)},files:files.slice(0,1000),diffs}
  }
  private async complete(active:Active){
    const s=active.saved
    try{
      active.controller.signal.throwIfAborted();s.state='testing';this.save()
      const checks=await runChecks(this.local(s.binding).testCommand,s.path,active.controller.signal,()=>{})
      if(!['passed','not-run'].includes(checks.status))throw new Error(`Checks did not pass: ${checks.output}`)
      const result=await this.evidence(active,checks)
      await this.call(s.projectId,'node.finish',{...this.credential(s.binding),taskId:s.taskId,runId:s.id,result})
      s.state='submitted';this.save()
    }catch(error){await this.fail(active,error);throw error}finally{if(active.heartbeat)clearInterval(active.heartbeat)}
  }
  private async fail(active:Active,error:unknown){
    const s=active.saved
    if(active.heartbeat)clearInterval(active.heartbeat)
    if(s.state==='submitted')return
    s.error=error instanceof Error?error.message:String(error);s.state=active.controller.signal.aborted?'stopped':'failed';this.save()
    await this.call(s.projectId,active.controller.signal.aborted?'node.cancel':'node.finish',{...this.credential(s.binding),taskId:s.taskId,runId:s.id,failure:sharedText(s.error,[s.path,this.local(s.binding).repoPath,this.directory])}).catch(()=>{})
  }
  async finish(id:string,summary?:string){
    const a=this.runs.get(z.uuid().parse(id));if(!a || a.saved.state!=='running')throw new Error('This computer has no running assignment with that ID.')
    if(summary)a.saved.summary=summary
    if(a.saved.mode==='agent'){
      if(!a.saved.terminalId)throw new Error('The agent terminal is not ready yet.')
      await this.terminals.finish({sessionId:a.saved.terminalId,summary:a.saved.summary || 'Handed back explicitly by the local operator.'})
    }else{a.done=this.complete(a);await a.done}
  }
  async cancel(id:string){
    const a=this.runs.get(z.uuid().parse(id));if(!a)throw new Error('This attempt belongs to another computer.')
    a.controller.abort();if(a.heartbeat)clearInterval(a.heartbeat)
    if(a.saved.terminalId)await this.terminals.close(a.saved.terminalId).catch(()=>{})
    await this.call(a.saved.projectId,'node.cancel',{...this.credential(a.saved.binding),taskId:a.saved.taskId,runId:id})
    a.saved.state='stopped';this.save();await a.done?.catch(()=>{})
  }
  async open(id:string){const a=this.runs.get(z.uuid().parse(id));if(!a)throw new Error('No local workspace for this attempt.');await launchIde(this.local(a.saved.binding).ideCommand,a.saved.path)}
  async inspect(binding:TeamBinding,project:TeamProject,contribution:Contribution){
    const local=await this.verifyRepository(binding,project)
    await this.fetchBase(binding,project)
    const commit=await this.importContribution(local.repoPath,contribution)
    const path=join(this.directory,'inspections',randomUUID())
    mkdirSync(join(this.directory,'inspections'),{recursive:true,mode:0o700})
    await taskGit(local.repoPath,['worktree','add','--detach',path,commit])
    await launchIde(local.ideCommand,path)
    return {path,commit}
  }
  async integrate(binding:TeamBinding,project:TeamProject,task:TeamTask,publish=true){
    const local=await this.verifyRepository(binding,project),id=randomUUID(),controller=new AbortController()
    const claim=await this.call(project.id,'merge.claim',{...this.credential(binding),taskId:task.id,runId:id,expectedRevision:task.workflow?.revision}) as {inputs:Contribution[]}
    this.merges.add(controller)
    this.mergeProjects.add(local.id)
    const heartbeat=setInterval(()=>{void this.call(project.id,'merge.heartbeat',{...this.credential(binding),taskId:task.id,runId:id}).catch(()=>controller.abort())},10_000)
    try{
      const base=await this.fetchBase(binding,project)
      if(!publish){
        for(const contribution of claim.inputs){
          const commit=await this.importContribution(local.repoPath,contribution)
          await taskGit(local.repoPath,['merge-base','--is-ancestor',commit,base]).catch(()=>{throw new Error('An accepted contribution is not included in the remote development branch. Merge the exact accepted commits through Git before verifying.')})
        }
      }
      const path=await this.prepare(local.repoPath,id,base,publish?claim.inputs:[])
      if(project.snapshot.testCommand && local.testCommand!==project.snapshot.testCommand)throw new Error('Set your local test command to the shared project command before integration.')
      const checks=await runChecks(local.testCommand,path,controller.signal,()=>{})
      if(!['passed','not-run'].includes(checks.status))throw new Error(`Combined checks failed: ${checks.output}`)
      if(!publish){
        if((await taskGit(path,['status','--porcelain'])).trim())throw new Error('Checks changed the verification checkout. Inspect it before claiming that the remote code passed.')
        const remoteHead=await this.fetchBase(binding,project)
        await taskGit(local.repoPath,['merge-base','--is-ancestor',base,remoteHead])
        await this.call(project.id,'merge.finish',{...this.credential(binding),taskId:task.id,runId:id,commit:base,remoteHead,checks:{...checks,output:sharedText(checks.output,[path,local.repoPath,this.directory]).slice(-16000)}})
        return {commit:base,remoteHead,path}
      }
      const commit=(await this.execution.worktrees.capture(path,`Integrate shared task ${task.id}`)).commit
      await this.call(project.id,'merge.heartbeat',{...this.credential(binding),taskId:task.id,runId:id})
      controller.signal.throwIfAborted()
      // Raw Git push preserves repository push hooks. Only the approved development ref is a destination.
      await exec('git',['-C',local.repoPath,'push','origin',`${commit}:refs/heads/${project.target_branch}`],{timeout:120000,signal:controller.signal,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})
      await taskGit(local.repoPath,['fetch','origin',`refs/heads/${project.target_branch}`])
      const remoteHead=(await taskGit(local.repoPath,['rev-parse','FETCH_HEAD'])).trim()
      await taskGit(local.repoPath,['merge-base','--is-ancestor',commit,remoteHead])
      await this.call(project.id,'merge.finish',{...this.credential(binding),taskId:task.id,runId:id,commit,remoteHead,checks:{...checks,output:sharedText(checks.output,[path,local.repoPath,this.directory]).slice(-16000)}})
      return {commit,remoteHead,path}
    }catch(error){await this.call(project.id,'merge.cancel',{...this.credential(binding),taskId:task.id,runId:id}).catch(()=>{});throw error}
    finally{clearInterval(heartbeat);this.merges.delete(controller);this.mergeProjects.delete(local.id)}
  }
  async stopProject(projectId:string,taskId?:string){await Promise.allSettled([...this.runs.values()].filter(a=>a.saved.binding.localProjectId===projectId && (!taskId || a.saved.taskId===taskId) && ['preparing','running','testing'].includes(a.saved.state)).map(a=>this.cancel(a.saved.id)))}
  async stopAll(){for(const r of this.merges)r.abort();await Promise.allSettled([...this.runs.values()].filter(a=>['preparing','running','testing'].includes(a.saved.state)).map(a=>this.cancel(a.saved.id)))}
  shutdown(){
    this.stopped=true;for(const r of this.merges)r.abort()
    for(const a of this.runs.values()){
      if(a.heartbeat)clearInterval(a.heartbeat)
      if(['preparing','running','testing'].includes(a.saved.state)){
        a.saved.state='interrupted';a.saved.error='App closed. Native terminals and code are retained; reconnect, inspect and stop/reconcile the old attempt before retrying.'
        a.controller.abort('detach')
      }
    }
    this.save()
  }
}
