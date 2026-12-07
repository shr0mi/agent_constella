import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { TeamService, validateTeamConfig } from '../src/main/team/service'
import { openWorkspaceDatabase } from '../src/main/db/database'
import { WorkspaceService } from '../src/main/application/workspace-service'
import { CatalogService } from '../src/main/application/catalog-service'
import { GraphService } from '../src/main/application/graph-service'
import { WorkflowService } from '../src/main/application/workflow-service'
import { NodeExecutionService } from '../src/main/application/node-execution-service'
import type { AgentClient, ThreadEvent, ThreadOptions } from '../src/main/terminal/types'
import type { TerminalHost } from '../src/main/terminal/host'
import type { TeamTask } from '../src/shared/team'

const transport = vi.hoisted(() => ({ client: {} as unknown }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => transport.client }))
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const stop of cleanup.splice(0)) await stop() })
const publicKey = 'sb_publishable_fixture_public_key'

it('accepts only public connection keys and safe URL schemes', () => {
  expect(validateTeamConfig({ url:'https://fixture.supabase.co/path',publicKey }).url).toBe('https://fixture.supabase.co')
  expect(() => validateTeamConfig({ url:'http://remote.example',publicKey })).toThrow('HTTPS')
  expect(() => validateTeamConfig({ url:'https://user:pass@fixture.supabase.co',publicKey })).toThrow('HTTPS')
  expect(() => validateTeamConfig({ url:'https://fixture.supabase.co',publicKey:'sb_secret_private_key_not_for_clients' })).toThrow('secret')
  const token = (role:string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({role})).toString('base64url')}.signature`
  expect(() => validateTeamConfig({ url:'https://fixture.supabase.co',publicKey:token('service_role') })).toThrow('service_role')
  expect(validateTeamConfig({ url:'http://127.0.0.1:54321',publicKey:token('anon') }).publicKey).toContain('eyJ')
})

async function fixture() {
  const root=mkdtempSync(join(tmpdir(),'constella-team-')), owner=randomUUID(), org=randomUUID()
  const database=openWorkspaceDatabase(join(root,'app','workspace.sqlite'))
  const workspace=new WorkspaceService(database), project=await workspace.createProject({path:join(root,'project')})
  execFileSync('git',['-C',project.repoPath,'switch','-c','faiaz'])
  const catalog=new CatalogService(database,join(root,'app')), graphs=new GraphService(database,catalog)
  const calls: string[]=[]
  const thread=(options:ThreadOptions) => ({ runStreamed:async () => ({ events:(async function*():AsyncGenerator<ThreadEvent> {
    calls.push('inference')
    writeFileSync(join(options.workingDirectory!,'feature.txt'),'Implemented by the fixture\n')
    yield {type:'thread.started',thread_id:'fixture-thread'}
    yield {type:'item.completed',item:{id:randomUUID(),type:'agent_message',text:'Implemented feature.txt.'}}
    yield {type:'turn.completed'}
  })() }) })
  const client:AgentClient={startThread:thread,resumeThread:(_id,options)=>thread(options)}
  const execution=new NodeExecutionService(database,graphs,catalog,join(root,'app'),client)
  await execution.initialize()
  const workflow=new WorkflowService(database,graphs,catalog,execution,workspace)
  await workflow.initialize()
  const rows:Record<string,Record<string,unknown>[]>={
    team_organizations:[{id:org,name:'Fixture team',owner_user_id:owner}],
    team_members:[{organization_id:org,user_id:owner,email:'owner@example.test',role:'admin'}],
    team_invitations:[],team_runners:[],team_projects:[],team_tasks:[],team_commands:[],team_events:[],team_node_attempts:[],team_project_devices:[],team_merge_runs:[],
  }
  const cloud = {
    auth:{getSession:async()=>({data:{session:{user:{id:owner,email:'owner@example.test'}}},error:null}),onAuthStateChange:()=>{},stopAutoRefresh:()=>{},signOut:async()=>({error:null})},
    realtime:{disconnect:()=>{}},channel:()=>({on(){return this},subscribe(){return this}}),
    from(table:string) { return {
      select() { return { order(){return this},limit:async()=>({data:structuredClone(rows[table]),error:null}) } },
      insert(input:Record<string,unknown>) { const row={id:randomUUID(),local_id:null,status:'todo',graph:null,workflow:null,result:null,revision:1,created_by:owner,updated_at:new Date().toISOString(),...input}; rows[table].push(row); rows.team_commands.push({id:randomUUID(),project_id:input.project_id,action:'task.sync',payload:{taskId:row.id},status:'queued',requested_by:owner}); return {select(){return {single:async()=>({data:row,error:null})}}} },
    } },
    async rpc(name:string,args:Record<string,unknown>) {
      calls.push(name)
      if(name==='team_distributed'){
        const input=args.input as Record<string,unknown>,project=rows.team_projects.find(p=>p.id===args.project)!
        calls.push('distributed:'+String(args.operation))
        if(args.operation==='enable'){for(const t of rows.team_tasks){t.graph_version=Number(t.graph_version ?? 1)+1;if(t.graph){const g=t.graph as {nodes:unknown[];edges:unknown[];viewport:unknown};t.graph={edges:g.edges,viewport:g.viewport,nodes:g.nodes}}}project.execution_mode='distributed';project.snapshot=input.snapshot;rows.team_project_devices.push({project_id:project.id,organization_id:project.organization_id,runner_id:project.runner_id})}
        if(args.operation==='connect'){rows.team_runners.push({id:input.runner,organization_id:project.organization_id,owner_user_id:owner,name:input.name,enabled:true,last_seen_at:new Date().toISOString()});rows.team_project_devices.push({project_id:project.id,organization_id:project.organization_id,runner_id:input.runner})}
        if(args.operation==='graph.save'){const t=rows.team_tasks.find(t=>t.id===input.taskId)!;t.graph=input.document;t.graph_version=Number(t.graph_version ?? 1)+1;return {data:{revision:t.graph_version},error:null}}
        if(args.operation==='task.publish'){rows.team_tasks.push({id:input.id,organization_id:project.organization_id,project_id:project.id,title:input.title,description:input.description,acceptance_criteria:input.acceptanceCriteria,dependency_ids:input.dependencyIds,required_files:input.requiredFiles,graph:input.document,graph_version:1,revision:1});return {data:{created:true,graphVersion:1},error:null}}
        return {data:{},error:null}
      }
      if(name==='team_register_runner') rows.team_runners.push({id:args.runner,organization_id:args.org,owner_user_id:owner,name:args.runner_name,enabled:true,last_seen_at:new Date().toISOString()})
      if(name==='team_create_project') rows.team_projects.push({id:args.project,organization_id:args.org,name:args.project_name,target_branch:args.target,repository_url:args.repository,runner_id:args.runner,revision:1,snapshot:{}})
      if(name==='team_claim') { const job=rows.team_commands.find(j=>j.status==='queued'); if(job) job.status='running'; return {data:{generation:1,command:job ?? null},error:null} }
      if(name==='team_command') rows.team_commands.push({id:args.command,project_id:args.project,action:args.operation,payload:args.input,status:'queued',requested_by:owner})
      if(name==='team_finish_command') { const job=rows.team_commands.find(j=>j.id===args.command)!; job.status=args.failure ? 'failed':'succeeded';job.error=args.failure }
      if(name==='team_publish') for(const t of args.task_snapshots as Record<string,unknown>[]) {
        let row=rows.team_tasks.find(row=>row.id===t.id)
        if(!row){row={id:t.id,organization_id:org,project_id:args.project,title:t.title,description:t.description,acceptance_criteria:t.acceptanceCriteria,dependency_ids:t.dependencyIds,required_files:t.requiredFiles,revision:1};rows.team_tasks.push(row)}
        Object.assign(row,{local_id:t.localId,status:t.status,graph:t.graph,workflow:t.workflow,result:t.result,node_results:t.nodeResults})
        if(!rows.team_commands.some(j=>j.action==='task.sync' && (j.payload as {taskId:string}).taskId===t.id && ['queued','running'].includes(String(j.status))))Object.assign(row,{title:t.title,description:t.description,acceptance_criteria:t.acceptanceCriteria,dependency_ids:t.dependencyIds,required_files:t.requiredFiles})
      }
      return {data:null,error:null}
    },
  }
  transport.client=cloud
  const team=new TeamService(join(root,'team'),{available:()=>false,encrypt:()=>Buffer.alloc(0),decrypt:()=>''},workspace,graphs,workflow,execution,{} as TerminalHost)
  cleanup.push(async()=>{team.shutdown();await workflow.shutdown();database.close();rmSync(root,{recursive:true,force:true})})
  await team.configure({url:'https://fixture.supabase.co',publicKey})
  return {root,team,workspace,project,rows,org,calls,workflow}
}

it('imports shared tasks with stable IDs, runs the existing workflow engine, and publishes real evidence',async()=>{
  const f=await fixture()
  const remote=join(f.root,'remote.git')
  execFileSync('git',['init','--bare',remote])
  execFileSync('git',['-C',f.project.repoPath,'remote','add','origin',remote])
  execFileSync('git',['-C',f.project.repoPath,'push','origin','main:main'])
  const originalMain=execFileSync('git',['--git-dir',remote,'rev-parse','main'],{encoding:'utf8'}).trim()
  await f.team.publish({organizationId:f.org,localProjectId:f.project.id,targetBranch:'faiaz',name:'Fixture runner'})
  await f.team.createTask({projectId:f.project.id,title:'Build a feature',description:'Create feature.txt',acceptanceCriteria:'File exists',dependencyIds:[],requiredFiles:[]})
  await f.team.synchronize()
  let task=f.rows.team_tasks[0] as unknown as TeamTask
  const id=task.id
  expect(f.workspace.getSnapshot().tasks.find(t=>t.id===id)?.title).toBe('Build a feature')
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'task.sync',payload:{taskId:id}})
  await f.team.synchronize()
  expect(f.workspace.getSnapshot().tasks.filter(t=>t.id===id)).toHaveLength(1)
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'workflow.start',payload:{taskId:id,expectedGraphRevision:task.workflow!.graphRevision}})
  await f.team.synchronize()
  await f.workflow.waitForIdle()
  await f.team.synchronize()
  task=f.rows.team_tasks[0] as unknown as TeamTask
  expect(f.calls.filter(c=>c==='inference')).toHaveLength(1)
  const node=Object.values(task.workflow!.nodes).find(n=>n.type==='agent')!
  expect(node.status).toBe('awaiting-acceptance')
  expect(task.node_results?.[node.id].files).toContain('feature.txt')
  expect(task.node_results?.[node.id].diffs[0].modified).toContain('Implemented by the fixture')
  expect(task.status).toBe('doing')
  expect(()=>f.team.assertLocalHumanDecision({projectId:f.project.id})).toThrow('Team workspace')
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'workflow.accept',payload:{taskId:id,nodeId:node.id,runId:node.runId,expectedRevision:task.workflow!.revision}})
  await f.team.synchronize()
  await f.workflow.waitForIdle()
  expect(Object.values(f.workflow.get({projectId:f.project.id,taskId:id}).nodes).find(n=>n.type==='review')?.status).toBe('waiting-review')
  await f.team.synchronize()
  task=f.rows.team_tasks[0] as unknown as TeamTask
  const review=Object.values(task.workflow!.nodes).find(n=>n.type==='review')!
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'workflow.review',payload:{taskId:id,nodeId:review.id,expectedRevision:task.workflow!.revision,decision:'approve',note:'Reviewed the fixture evidence.'}})
  await f.team.synchronize()
  await f.workflow.waitForIdle()
  await f.team.synchronize()
  const completed=f.workflow.get({projectId:f.project.id,taskId:id})
  expect(completed.phase).toBe('completed')
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'workflow.integrate',payload:{taskId:id,expectedRevision:completed.revision}})
  await f.team.synchronize()
  task=f.rows.team_tasks[0] as unknown as TeamTask
  expect(task.status).toBe('done')
  const remoteFaiaz=execFileSync('git',['--git-dir',remote,'rev-parse','faiaz'],{encoding:'utf8'}).trim()
  expect(remoteFaiaz).toBe(f.workflow.get({projectId:f.project.id,taskId:id}).integration?.commit)
  expect(execFileSync('git',['--git-dir',remote,'rev-parse','main'],{encoding:'utf8'}).trim()).toBe(originalMain)
  expect(existsSync(join(f.root,'team','session.encrypted'))).toBe(false)
  expect(readFileSync(join(f.root,'team','config.json'),'utf8')).not.toContain('runner:')
  expect(f.rows.team_commands.every(j=>j.status==='succeeded')).toBe(true)
})

it('refuses protected targets, credential-bearing remotes, and raw privileged RPC forwarding',async()=>{
  const f=await fixture()
  await expect(f.team.publish({organizationId:f.org,localProjectId:f.project.id,targetBranch:'main',name:'Runner'})).rejects.toThrow('development branch')
  expect(f.rows.team_projects).toHaveLength(0)
  await expect(f.team.rpc({name:'team_finish_command',args:{}})).rejects.toThrow('not exposed')
  expect(f.calls).not.toContain('team_finish_command')
  execFileSync('git',['-C',f.project.repoPath,'remote','add','origin','https://fixture-user:fixture-token@example.test/repo.git'])
  await expect(f.team.publish({organizationId:f.org,localProjectId:f.project.id,targetBranch:'faiaz',name:'Runner'})).rejects.toThrow('embedded credentials')
  expect(f.rows.team_runners).toHaveLength(0)
  expect(f.rows.team_projects).toHaveLength(0)
})

it('preserves cloud edits when runner input sync fails and refuses executing the older inputs',async()=>{
  const f=await fixture()
  await f.team.publish({organizationId:f.org,localProjectId:f.project.id,targetBranch:'faiaz',name:'Fixture runner'})
  await f.team.createTask({projectId:f.project.id,title:'Edit safely',description:'Original context',acceptanceCriteria:'Works',dependencyIds:[],requiredFiles:[]})
  await f.team.synchronize()
  const task=f.rows.team_tasks[0] as unknown as TeamTask
  task.description='New shared context that must not disappear'
  vi.spyOn(f.workspace,'updateTask').mockImplementationOnce(()=>{throw new Error('Task is active; pause before editing inputs.')})
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'task.sync',payload:{taskId:task.id}})
  await f.team.synchronize()
  expect(f.rows.team_tasks[0].description).toBe('New shared context that must not disappear')
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'workflow.start',payload:{taskId:task.id,expectedGraphRevision:1}})
  await f.team.synchronize()
  expect(f.calls).not.toContain('inference')
  expect(f.rows.team_commands.at(-1)?.error).toContain('inputs differ')
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'task.sync',payload:{taskId:task.id}})
  await f.team.synchronize()
  expect(f.workspace.getSnapshot().tasks.find(t=>t.id===task.id)?.description).toBe('New shared context that must not disappear')
})

it('keeps distributed projects out of the legacy scheduler, connects a different local identity, and rejects stale local-tree publication',async()=>{
  const f=await fixture(),remote=join(f.root,'shared.git')
  execFileSync('git',['init','--bare',remote],{stdio:'pipe'})
  execFileSync('git',['-C',f.project.repoPath,'remote','add','origin',remote])
  execFileSync('git',['-C',f.project.repoPath,'push','origin','faiaz:faiaz'],{stdio:'pipe'})
  const initialPlan=f.workspace.createTask({projectId:f.project.id,title:'Existing local plan',description:'Preserve this tree'})
  await f.team.publish({organizationId:f.org,localProjectId:f.project.id,targetBranch:'faiaz',name:'Owner computer',distributed:true})
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'graph.publish',payload:{taskId:initialPlan.id}})
  expect(f.team.snapshot().projects[0].execution_mode).toBe('distributed')
  const claims=f.calls.filter(n=>n==='team_claim').length
  await f.team.synchronize()
  expect(f.calls.filter(n=>n==='team_claim')).toHaveLength(claims)
  expect(()=>f.team.assertLocalExecution({projectId:f.project.id})).toThrow('Team workspace')
  const localTask=f.workspace.createTask({projectId:f.project.id,title:'AI-planned frontend',description:'Build login screen'})
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'project.publishPlan',payload:{}})
  expect(f.rows.team_tasks.find(t=>t.id===localTask.id)?.title).toBe('AI-planned frontend')
  const shared=f.rows.team_tasks.find(t=>t.id===localTask.id)!
  await f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'graph.publish',payload:{taskId:localTask.id}})
  shared.graph_version=Number(shared.graph_version)+1
  await f.team.refresh()
  await expect(f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'graph.publish',payload:{taskId:localTask.id}})).rejects.toThrow('current shared version')
  await expect(f.team.command({projectId:f.project.id,commandId:randomUUID(),action:'node.start',payload:{taskId:localTask.id,nodeId:randomUUID(),expectedGraphRevision:1}})).rejects.toThrow('tree changed')
  const teammate=await fixture()
  execFileSync('git',['-C',teammate.project.repoPath,'remote','add','origin',remote])
  teammate.rows.team_projects.push(structuredClone(f.rows.team_projects[0]))
  await teammate.team.refresh()
  await teammate.team.command({projectId:f.project.id,commandId:randomUUID(),action:'project.connect',payload:{localProjectId:teammate.project.id,name:'Teammate computer'}})
  expect(teammate.team.snapshot().bindings[0]).toMatchObject({projectId:f.project.id,localProjectId:teammate.project.id})
  expect(teammate.project.id).not.toBe(f.project.id)
})
