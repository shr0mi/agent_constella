import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { UserRound } from 'lucide-react'
import { canEditTeamTask } from '../../shared/team-permissions'
import type { TeamBridge } from '../../shared/team'
import { useGraphTeam } from './GraphTeamAssignment'
import { TaskAssignmentControl } from './TeamDistributed'
import { unwrap } from './store'

export function BoardTaskAssignment({team,projectId,taskId,blocked}:{
  team:ReturnType<typeof useGraphTeam>;projectId:string;taskId:string;blocked:boolean
}) {
  const {state,project,loading,error,refresh}=team
  const task=state?.tasks.find(t=>t.project_id===project?.id && (t.id===taskId || t.local_id===taskId))
  const person=state?.members.find(m=>m.organization_id===project?.organization_id && m.user_id===task?.assignee_id)
  const [busy,setBusy]=useState(false),[failure,setFailure]=useState(''),[message,setMessage]=useState(''),[orgId,setOrgId]=useState('')
  useEffect(()=>{setFailure('');setMessage('')},[state?.user?.id,taskId])
  const organizations=state?.organizations.filter(o=>state.members.some(m=>m.organization_id===o.id && m.user_id===state.user?.id && m.role==='admin')) ?? []
  const organization=organizations.find(o=>o.id===orgId) ?? organizations[0]
  const admin=state?.members.some(m=>m.organization_id===project?.organization_id && m.user_id===state.user?.id && m.role==='admin')
  async function act(action:()=>Promise<unknown>,success:string) {
    if(busy || blocked)return
    setBusy(true);setFailure('');setMessage('')
    try{await action();await refresh();setMessage(success)}
    catch(e){setFailure(e instanceof Error?e.message:String(e));await refresh().catch(()=>{})}
    finally{setBusy(false)}
  }
  function request(action:Parameters<TeamBridge['command']>[0]['action'],payload:Record<string,unknown>) {
    return act(()=>unwrap(window.constella!.team.command({projectId:project!.id,commandId:crypto.randomUUID(),action,payload})),'Task and all nodes assigned.')
  }
  return <div className="board-task-assignment" draggable={false} onDragStart={e=>{e.preventDefault();e.stopPropagation()}}>
    <p className="board-task-owner" title={person?.email}>
      <UserRound size={13}/><span>{loading?'Loading assignment…':task?.assignee_id?`Assigned to ${person?.username || person?.email || 'Former teammate'}`:'Unassigned'}</span>
    </p>
    <details>
      <summary>Assign task</summary>
      {loading?<p>Loading team connection…</p>:error?<p role="alert">{error}</p>:!state?.user?
        <Link to="/team/signin">Sign in to assign tasks</Link>:!project?<>
          <p>Share this project to assign its tasks. No Git setup is needed.</p>
          {organization?<>
            <label>Team<select value={organization.id} disabled={busy || blocked} onChange={e=>setOrgId(e.target.value)}>{organizations.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
            <button className="button secondary" disabled={busy || blocked} onClick={()=>void act(()=>unwrap(window.constella!.team.publish({organizationId:organization.id,localProjectId:projectId,targetBranch:'faiaz',name:'My computer',distributed:true})),'Project shared. Choose a teammate below.')}>Share project to assign</button>
          </>:<Link to="/team">Create or join a team</Link>}
        </>:project.execution_mode!=='distributed'?<Link to="/team">Enable node assignments in Team workspace</Link>:!task?<>
          <p>Publish your new local tasks to assign them to teammates.</p>
          {admin?<button className="button secondary" disabled={busy || blocked} onClick={()=>void request('project.publishPlan',{})}>Publish local tasks</button>:<p>A team Admin can publish this task.</p>}
        </>:canEditTeamTask(state,task)?<TaskAssignmentControl state={state} task={task} busy={busy || blocked} request={request}/>:<p>Your team permissions allow viewing this assignment.</p>}
      {message && <p role="status">{message}</p>}{failure && <p className="board-assignment-error" role="alert">{failure}</p>}
    </details>
  </div>
}
