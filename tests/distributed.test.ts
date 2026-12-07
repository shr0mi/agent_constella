import { afterEach, expect, it } from 'vitest'
import { randomUUID,createHash } from 'node:crypto'
import { mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DistributedWork,repositoryIdentity,type TeamBinding,type Contribution } from '../src/main/team/distributed'
import { openWorkspaceDatabase } from '../src/main/db/database'
import { WorkspaceService } from '../src/main/application/workspace-service'
import { CatalogService } from '../src/main/application/catalog-service'
import { GraphService } from '../src/main/application/graph-service'
import { NodeExecutionService } from '../src/main/application/node-execution-service'
import type { TerminalHost } from '../src/main/terminal/host'
import { makeWorkflowNode,type GraphDocument } from '../src/shared/graph'
import type { TeamProject,TeamTask } from '../src/shared/team'
import type { AgentClient,ThreadEvent,ThreadOptions } from '../src/main/terminal/types'

const cleanups:(()=>void)[]=[]
afterEach(()=>{for(const cleanup of cleanups.splice(0))cleanup()})
const git=(path:string,args:string[])=>execFileSync('git',['-C',path,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
async function fixture(){
  const root=mkdtempSync(join(tmpdir(),'constella-distributed-')),bare=join(root,'origin.git'),seed=join(root,'seed')
  execFileSync('git',['init','--bare',bare],{stdio:'pipe'})
  execFileSync('git',['init','-b','main',seed],{stdio:'pipe'})
  git(seed,['config','user.name','Fixture']);git(seed,['config','user.email','fixture@example.test'])
  writeFileSync(join(seed,'README.md'),'Shared project\n')
  git(seed,['add','.']);git(seed,['commit','-m','Initial'])
  const main=git(seed,['rev-parse','HEAD'])
  git(seed,['remote','add','origin',bare]);git(seed,['push','origin','main:main','main:faiaz'])
  const org=randomUUID(),projectId=randomUUID(),taskId=randomUUID()
  const nodes=['start','agent','agent','agent','review','end'].map((type,i)=>makeWorkflowNode(type as 'start'|'agent'|'review'|'end',randomUUID(),{x:i*200,y:0}))
  nodes.forEach((n,i)=>{n.data.title=['Start','Frontend','Backend','Integration test','Senior review','End'][i];if(n.type==='agent')n.data.prompt='Implement '+n.data.title})
  const graph:GraphDocument={viewport:{x:0,y:0,zoom:1},nodes,edges:[[0,1],[0,2],[1,3],[2,3],[3,4],[4,5]].map(([s,t])=>({id:randomUUID(),source:nodes[s].id,target:nodes[t].id}))}
  const task={id:taskId,project_id:projectId,organization_id:org,title:'Build website',description:'Shared work',acceptance_criteria:'Works together',dependency_ids:[],required_files:[],revision:1,graph_version:1,graph,workflow:null,status:'doing',local_id:null,result:null,created_by:randomUUID(),updated_at:new Date().toISOString()} as TeamTask
  const project={id:projectId,organization_id:org,name:'Website',repository_url:bare,target_branch:'faiaz',runner_id:randomUUID(),revision:1,snapshot:{},execution_mode:'distributed',lease_expires_at:null,last_synced_at:null} as TeamProject
  const objects=new Map<string,Buffer>(),attempts=new Map<string,{nodeId:string;owner:string;state:string;inputs:Contribution[];result?:Contribution['result']}>(),operations:string[]=[]
  const cloud={storage:{from:()=>({upload:async(key:string,bytes:Buffer)=>{if(objects.has(key))return {error:{message:'Object exists'}};objects.set(key,Buffer.from(bytes));return {error:null}},download:async(key:string)=>({data:new Blob([new Uint8Array(objects.get(key)!)]),error:null})})}} as unknown as SupabaseClient
  const clients=[] as {work:DistributedWork;binding:TeamBinding;workspace:WorkspaceService;localProjectId:string;database:ReturnType<typeof openWorkspaceDatabase>;execution:NodeExecutionService;calls:string[]}[]
  for(let i=0;i<3;i++){
    const path=join(root,`person-${i}`)
    execFileSync('git',['clone','-b','faiaz',bare,path],{stdio:'pipe'})
    const database=openWorkspaceDatabase(join(root,`db-${i}`,'workspace.sqlite')),workspace=new WorkspaceService(database)
    const local=await workspace.openRepository({path}),catalog=new CatalogService(database,join(root,`app-${i}`)),graphs=new GraphService(database,catalog),execution=new NodeExecutionService(database,graphs,catalog,join(root,`app-${i}`))
    const binding:TeamBinding={projectId,localProjectId:local.id,organizationId:org,runnerId:randomUUID(),enabled:true}
    const calls:string[]=[]
    const rpc=async(_p:string,operation:string,input:Record<string,unknown>)=>{
      operations.push(operation)
      if(input.runner!==binding.runnerId)throw new Error('Wrong local credential')
      if(operation==='node.claim'){
        const node=nodes.find(n=>n.id===input.nodeId)!
        if([...attempts.values()].some(a=>a.nodeId===node.id && ['running','accepted','submitted'].includes(a.state)))throw new Error('Already owned')
        const predecessors=node.id===nodes[3].id?[nodes[1].id,nodes[2].id]:[]
        const accepted=predecessors.map(id=>[...attempts.entries()].find(([,a])=>a.nodeId===id && a.state==='accepted'))
        if(accepted.some(a=>!a))throw new Error('Waiting for accepted predecessor code')
        const inputs=accepted.map(a=>({id:a![0],nodeId:a![1].nodeId,result:a![1].result!}))
        attempts.set(String(input.runId),{nodeId:node.id,owner:binding.runnerId,state:'running',inputs})
        return {id:input.runId,base:main,inputs,node,task}
      }
      if(operation.startsWith('node.')){
        const a=attempts.get(String(input.runId))!
        if(!a || a.owner!==binding.runnerId)throw new Error('Not your attempt')
        if(operation==='node.finish'){a.state=input.failure?'failed':'submitted';a.result=input.result as Contribution['result']}
        if(operation==='node.cancel')a.state='cancelled'
        return {}
      }
      if(operation==='merge.claim')return {inputs:[...attempts.entries()].filter(([,a])=>a.state==='accepted').map(([id,a])=>({id,nodeId:a.nodeId,result:a.result!}))}
      return {}
    }
    const thread=(options:ThreadOptions)=>({runStreamed:async()=>({events:(async function*():AsyncGenerator<ThreadEvent>{calls.push(options.workingDirectory!);writeFileSync(join(options.workingDirectory!,'agent.txt'),'Only this node\n');yield {type:'thread.started',thread_id:'fixture-thread'};yield {type:'turn.completed'}})()})})
    const client:AgentClient={startThread:thread,resumeThread:(_id,options)=>thread(options)}
    const work=new DistributedWork(join(root,`team-${i}`),workspace,execution,{} as TerminalHost,()=>cloud,rpc,()=>({runner:binding.runnerId,secret:'fixture-secret'}),()=>{},{connect:()=>({client,release:()=>{}})})
    clients.push({work,binding,workspace,localProjectId:local.id,database,execution,calls})
  }
  cleanups.push(()=>{for(const c of clients){c.work.shutdown();c.database.close()}rmSync(root,{recursive:true,force:true})})
  return {root,bare,main,project,task,nodes,objects,attempts,operations,clients}
}

it('executes parallel nodes in two real checkouts, transfers their Git code to a third and publishes only faiaz',async()=>{
  const f=await fixture(),[sara,rahim,you]=f.clients
  await expect(you.work.start(you.binding,f.project,f.task,{nodeId:f.nodes[3].id,mode:'manual'})).rejects.toThrow('predecessor')
  const [front,back]=await Promise.all([sara.work.start(sara.binding,f.project,f.task,{nodeId:f.nodes[1].id,mode:'manual'}),rahim.work.start(rahim.binding,f.project,f.task,{nodeId:f.nodes[2].id,mode:'manual'})])
  expect(front.path).not.toBe(back.path)
  writeFileSync(join(front.path,'frontend.txt'),'Login screen\n');writeFileSync(join(back.path,'backend.txt'),'Login API\n')
  await Promise.all([sara.work.finish(front.runId,'Frontend complete'),rahim.work.finish(back.runId,'Backend complete')])
  expect(sara.calls).toHaveLength(0);expect(rahim.calls).toHaveLength(0)
  expect(f.objects.size).toBe(2)
  await expect(you.work.start(you.binding,f.project,f.task,{nodeId:f.nodes[3].id,mode:'manual'})).rejects.toThrow('predecessor')
  f.attempts.get(front.runId)!.state='accepted';f.attempts.get(back.runId)!.state='accepted'
  const joined=await you.work.start(you.binding,f.project,f.task,{nodeId:f.nodes[3].id,mode:'manual'})
  expect(readFileSync(join(joined.path,'frontend.txt'),'utf8')).toContain('Login screen')
  expect(readFileSync(join(joined.path,'backend.txt'),'utf8')).toContain('Login API')
  expect(existsSync(join(sara.workspace.getSnapshot().projects[0].repoPath,'frontend.txt'))).toBe(false)
  writeFileSync(join(joined.path,'integration.txt'),'Both parts tested\n')
  await you.work.finish(joined.runId,'Combined behavior checked');f.attempts.get(joined.runId)!.state='accepted'
  const receipt=await you.work.integrate(you.binding,f.project,f.task)
  expect(git(f.root,['--git-dir',f.bare,'show','faiaz:frontend.txt'])).toBe('Login screen')
  expect(git(f.root,['--git-dir',f.bare,'show','faiaz:backend.txt'])).toBe('Login API')
  expect(git(f.root,['--git-dir',f.bare,'show','faiaz:integration.txt'])).toBe('Both parts tested')
  expect(git(f.root,['--git-dir',f.bare,'rev-parse','main'])).toBe(f.main)
  expect(receipt.remoteHead).toBe(receipt.commit)
  expect(f.operations).toContain('merge.finish')
})

it('rejects changed contribution bytes before downstream inference and retains the isolated work',async()=>{
  const f=await fixture(),[sara,rahim,you]=f.clients
  const a=await sara.work.start(sara.binding,f.project,f.task,{nodeId:f.nodes[1].id,mode:'manual'}),b=await rahim.work.start(rahim.binding,f.project,f.task,{nodeId:f.nodes[2].id,mode:'manual'})
  writeFileSync(join(a.path,'a.txt'),'a');writeFileSync(join(b.path,'b.txt'),'b')
  await sara.work.finish(a.runId);await rahim.work.finish(b.runId)
  for(const run of f.attempts.values())run.state='accepted'
  const first=[...f.objects.keys()][0];f.objects.set(first,Buffer.from('Changed bundle'))
  await expect(you.work.start(you.binding,f.project,f.task,{nodeId:f.nodes[3].id,mode:'agent'})).rejects.toThrow('checksum')
  expect(you.calls).toHaveLength(0)
  expect(you.work.snapshot().at(-1)?.state).toBe('failed')
  expect(existsSync(a.path)).toBe(true)
})

it('runs the selected node through its own injected native provider and checks canonical repository identity',async()=>{
  const f=await fixture(),[sara]=f.clients
  await sara.work.start(sara.binding,f.project,f.task,{nodeId:f.nodes[1].id,mode:'agent'})
  for(let i=0;i<100 && sara.work.snapshot()[0].state!=='submitted';i++)await new Promise(r=>setTimeout(r,10))
  expect(sara.calls).toHaveLength(1)
  expect(f.clients[1].calls).toHaveLength(0)
  expect(sara.work.snapshot()[0].state).toBe('submitted')
  const entry=[...f.objects.values()][0]
  expect(createHash('sha256').update(entry).digest('hex')).toHaveLength(64)
  expect(repositoryIdentity('git@example.test:team/repo.git')).toBe(repositoryIdentity('https://example.test/team/repo.git'))
  expect(()=>repositoryIdentity('https://user:token@example.test/repo')).toThrow('credentials')
})

it('retains conflicting Git work and continues an explicitly resolved workspace in a new attempt',async()=>{
  const f=await fixture(),[sara,rahim,you]=f.clients
  const a=await sara.work.start(sara.binding,f.project,f.task,{nodeId:f.nodes[1].id,mode:'manual'}),b=await rahim.work.start(rahim.binding,f.project,f.task,{nodeId:f.nodes[2].id,mode:'manual'})
  writeFileSync(join(a.path,'README.md'),'Frontend requirement\n');writeFileSync(join(b.path,'README.md'),'Backend requirement\n')
  await sara.work.finish(a.runId);await rahim.work.finish(b.runId)
  for(const run of f.attempts.values())run.state='accepted'
  await expect(you.work.start(you.binding,f.project,f.task,{nodeId:f.nodes[3].id,mode:'manual'})).rejects.toThrow('conflict')
  const retained=you.work.snapshot().at(-1)!
  expect(retained.state).toBe('failed');expect(you.calls).toHaveLength(0)
  writeFileSync(join(retained.path,'README.md'),'Frontend and backend requirements resolved together\n')
  git(retained.path,['add','README.md']);git(retained.path,['-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-m','Resolve both requirements'])
  const retry=await you.work.start(you.binding,f.project,f.task,{nodeId:f.nodes[3].id,mode:'manual',resumeFrom:retained.id})
  expect(readFileSync(join(retry.path,'README.md'),'utf8')).toContain('resolved together')
  await you.work.finish(retry.runId)
  expect(you.work.snapshot().at(-1)?.state).toBe('submitted')
  expect(existsSync(retained.path)).toBe(true)
})

it('retains interrupted work on shutdown and never replays it when local history is reloaded',async()=>{
  const f=await fixture(),[sara]=f.clients
  const run=await sara.work.start(sara.binding,f.project,f.task,{nodeId:f.nodes[1].id,mode:'manual'})
  writeFileSync(join(run.path,'unfinished.txt'),'Retain my work\n')
  sara.work.shutdown()
  const operations=f.operations.length
  const restarted=new DistributedWork(join(f.root,'team-0'),sara.workspace,sara.execution,{} as TerminalHost,()=>({} as SupabaseClient),async()=>{throw new Error('Unexpected automatic operation')},()=>({}),()=>{})
  expect(restarted.snapshot()[0].state).toBe('interrupted')
  expect(readFileSync(join(run.path,'unfinished.txt'),'utf8')).toContain('Retain my work')
  expect(f.operations).toHaveLength(operations)
  expect(f.attempts.get(run.runId)?.state).toBe('running')
  restarted.shutdown()
})

it('verifies an ordinary Git merge without pushing or creating another integration commit',async()=>{
  const f=await fixture(),[sara,,you]=f.clients
  const run=await sara.work.start(sara.binding,f.project,f.task,{nodeId:f.nodes[1].id,mode:'manual'})
  writeFileSync(join(run.path,'manual-merge.txt'),'Merged using Git\n')
  await sara.work.finish(run.runId);f.attempts.get(run.runId)!.state='accepted'
  await expect(you.work.integrate(you.binding,f.project,f.task,false)).rejects.toThrow('not included')
  const commit=f.attempts.get(run.runId)!.result!.commit
  git(sara.workspace.getSnapshot().projects[0].repoPath,['push','origin',`${commit}:refs/heads/faiaz`])
  const before=git(f.root,['--git-dir',f.bare,'rev-parse','faiaz'])
  const receipt=await you.work.integrate(you.binding,f.project,f.task,false)
  expect(receipt.commit).toBe(before)
  expect(git(f.root,['--git-dir',f.bare,'rev-parse','faiaz'])).toBe(before)
  expect(git(f.root,['--git-dir',f.bare,'rev-parse','main'])).toBe(f.main)
})
