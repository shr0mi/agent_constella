import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { TeamBridge, TeamProject, TeamSnapshot, TeamTask } from '../../shared/team'
import { memberName, canAssignTeamTask, taskAssignmentRestricted, canEditTeamNode, canWorkTeamNode, canManageMember, memberRank, nodeAssignment, teamMember } from '../../shared/team-permissions'
import type { WorkflowNode } from '../../shared/graph'

type Request=(action:Parameters<TeamBridge['command']>[0]['action'],payload:Record<string,unknown>)=>Promise<void>
export function TaskAssignmentControl({state,task,busy,request}:{state:TeamSnapshot;task:TeamTask;busy:boolean;request:Request}) {
  const [selected,setSelected]=useState(task.assignee_id ?? '')
  useEffect(()=>setSelected(task.assignee_id ?? ''),[task.id,task.assignee_id])
  const actor=teamMember(state,task.organization_id)
  const editable=canAssignTeamTask(state,task)
  const owner=state.members.find(m=>m.organization_id===task.organization_id && m.user_id===task.assignee_id)
  const active=state.attempts?.some(a=>a.task_id===task.id && a.state==='running') || state.merges?.some(m=>m.task_id===task.id && m.state==='running')
  const disabled=busy || active || task.status==='done' || !!task.archived_at
  return <section className="team-task-assignment" aria-label="Whole task assignment">
    <h3>{editable?'Assign whole task':'Task assignment'}</h3>
    <p>Responsible: {owner?.username || owner?.email || (task.assignee_id?'Former teammate':'Unassigned')}</p>
    {editable ? <>
    <p>Applies to every current work and review node, replacing their individual assignments.</p>
    <label>Teammate for all nodes<select value={selected} disabled={disabled} onChange={e=>setSelected(e.target.value)}>
      <option value="">Unassigned</option>{state.members.filter(m=>m.organization_id===task.organization_id && memberRank(m)>0 && canManageMember(actor,m)).map(m=><option key={m.user_id} value={m.user_id}>{memberName(m)}</option>)}
    </select></label>
    <button className="button secondary" disabled={disabled} onClick={()=>void request('task.assign',{taskId:task.id,assigneeId:selected || null,expectedRevision:task.revision,expectedGraphRevision:task.graph_version ?? 1})}>Assign task and all nodes</button>
    {active && <p>Stop active work before changing the whole task assignment.</p>}
    </> : <p>{taskAssignmentRestricted}</p>}
  </section>
}

export function DistributedConnection({state,project,editable,busy,request,toggle}:{state:TeamSnapshot;project:TeamProject;editable:boolean;busy:boolean;request:Request;toggle:()=>void}){
  const [localId,setLocalId]=useState(''),[name,setName]=useState('My computer')
  const binding=state.bindings.find(b=>b.projectId===project.id)
  const connected=state.devices?.filter(d=>d.project_id===project.id) ?? []
  return <section className="team-distributed-connection" aria-label="Local project connection">
    <h2>Work from your computer</h2>
    <p>Share the tree and assign nodes without Git setup. For coding work, each person connects their own repository copy and runs their assigned nodes locally.</p>
    {!project.repository_url && <p>Ready for task and node assignments. Connect a Git repository when you want to run code.</p>}
    {!project.repository_url && binding && state.members.some(m=>m.organization_id===project.organization_id && m.user_id===state.user?.id && m.role==='admin') && <button className="button secondary" disabled={busy} onClick={()=>void request('project.repository',{})}>Connect repository for coding</button>}
    {binding ? <div className="team-runner-status"><strong>{binding.enabled?'This computer is connected':'This computer is disabled'}</strong><span>{state.localProjects.find(p=>p.id===binding.localProjectId)?.name}</span><button className="button secondary" disabled={busy || !editable} onClick={toggle}>{binding.enabled?'Disable this computer':'Enable this computer'}</button></div> : editable ? <form className="team-inline" onSubmit={e=>{e.preventDefault();void request('project.connect',{localProjectId:localId || state.localProjects[0]?.id,name})}}>
      <label>Your local clone<select required value={localId || state.localProjects[0]?.id || ''} onChange={e=>setLocalId(e.target.value)}>{!state.localProjects.length && <option value="">Open a clone in Projects first</option>}{state.localProjects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Computer name<input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
      <button className="button secondary" disabled={busy || !state.localProjects.length}>Connect this checkout</button>
    </form> : <p>Viewers can inspect the tree and evidence. A Member or Admin can connect a computer.</p>}
    <p>{connected.length} connected {connected.length===1?'computer':'computers'} · Final publication: <code>{project.target_branch}</code></p>
  </section>
}

export function NodeAssignmentControl({state,project,task,node,busy,request}:{state:TeamSnapshot;project:TeamProject;task:TeamTask;node:WorkflowNode;busy:boolean;request:Request}) {
  const actor=teamMember(state,project.organization_id),assignment=nodeAssignment(state,task.id,node.id)
  const assignee=assignment?.assignee_id,person=state.members.find(m=>m.organization_id===project.organization_id && m.user_id===assignee)
  const active=state.attempts?.some(a=>a.task_id===task.id && a.node_id===node.id && a.state==='running') || state.merges?.some(m=>m.task_id===task.id && m.state==='running')
  const canAssign=memberRank(actor)>0 && (!assignee || canEditTeamNode(state,task,node.id))
  const choices=state.members.filter(m=>m.organization_id===project.organization_id && memberRank(m)>0 && canManageMember(actor,m))
  return <section className="team-node-assignment" aria-label="Node assignment">
    <h3>Node assignment</h3>
    <p>{person?`Assigned to ${memberName(person)}${person.role==='member'?` · ${person.level ?? 'junior'}`:''}`:'Unassigned — an eligible teammate can choose this node.'}</p>
    {canAssign ? <label>Assigned teammate<select value={assignee ?? ''} disabled={busy || active || task.status==='done'} onChange={e=>void request('node.assign',{taskId:task.id,nodeId:node.id,assigneeId:e.target.value || null,expectedGraphRevision:task.graph_version ?? 1,expectedAssignmentRevision:assignment?.revision ?? 0})}>
      <option value="">Unassigned</option>{choices.map(m=><option key={m.user_id} value={m.user_id}>{memberName(m)}{m.role==='member'?` · ${m.level ?? 'junior'}`:' · admin'}</option>)}
    </select></label>:<p>Only the assignee, a higher-level teammate, or an Admin can change this assignment.</p>}
    {active && <p className="team-blocker">Stop the active attempt before changing its assignment.</p>}
  </section>
}

export function DistributedNode({state,project,task,node,blocked,busy,request}:{state:TeamSnapshot;project:TeamProject;task:TeamTask;node:WorkflowNode;blocked:boolean;busy:boolean;request:Request}){
  const [mode,setMode]=useState<'manual'|'agent'>('agent'),[profile,setProfile]=useState('node'),[note,setNote]=useState(''),[target,setTarget]=useState('')
  const role=state.members.find(m=>m.organization_id===project.organization_id && m.user_id===state.user?.id)?.role
  const member=role==='admin'||role==='member',admin=role==='admin'
  const editable=member && canWorkTeamNode(state,task,node.id)
  const reviewerAllowed=editable && (!task.reviewer_id || canManageMember(teamMember(state,project.organization_id),teamMember(state,project.organization_id,task.reviewer_id)))
  const binding=state.bindings.find(b=>b.projectId===project.id)
  const runtime=task.workflow?.nodes[node.id]
  const attempts=state.attempts?.filter(a=>a.task_id===task.id && a.node_id===node.id) ?? []
  const current=attempts.find(a=>a.graph_version===(task.graph_version ?? 1) && a.input_revision===(task.input_version ?? task.revision))
  const local=state.localRuns?.filter(r=>r.projectId===project.id && r.taskId===task.id && r.nodeId===node.id).at(-1)
  const own=current?.owner_id===state.user?.id && current?.runner_id===binding?.runnerId
  const canStart=['ready','failed','stopped','stale'].includes(runtime?.status ?? '') && !attempts.some(a=>a.state==='running')
  const common={expectedAssignmentRevision:nodeAssignment(state,task.id,node.id)?.revision ?? 0,taskId:task.id,nodeId:node.id,expectedRevision:task.workflow?.revision,expectedGraphRevision:task.graph_version ?? task.workflow?.graphRevision ?? 1}
  const upstream=task.workflow?.evidence[node.id]?.filter(e=>task.workflow?.nodes[e.nodeId]?.type==='agent' && task.workflow.nodes[e.nodeId].status==='completed' && canEditTeamNode(state,task,e.nodeId)) ?? []
  return <section className="team-local-node" aria-label="Work on selected node">
    {node.type==='agent' && <>
      <h3>Work on this computer</h3>
      <p>Choose how to do this node. Other teammates can work on independent nodes on their own computers. Code starts from the shared Git base and accepted predecessor contributions.</p>
      {!project.repository_url && <p>Node assignments are ready. An Admin can connect the repository under Work from your computer before coding starts.</p>}
      {current && <p>Latest attempt: {current.state} · {memberName(state.members.find(m=>m.user_id===current.owner_id)) ?? current.owner_id} · {state.runners.find(r=>r.id===current.runner_id)?.name ?? 'Connected computer'}</p>}
      <div className="team-form-row"><label>How to work<select disabled={busy || !editable} value={mode} onChange={e=>setMode(e.target.value as 'manual'|'agent')}><option value="agent">Use my local coding agent</option><option value="manual">Work manually in my IDE</option></select></label>
      {mode==='agent' && <label>Local agent profile<select value={profile} disabled={busy || !editable} onChange={e=>setProfile(e.target.value)}><option value="node">Use the node’s profile</option><option value="default">Default local profile</option>{state.localProfiles?.filter(p=>!p.projectId || p.projectId===binding?.localProjectId).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}</div>
      <div className="team-actions"><button className="button primary" disabled={busy || blocked || !editable || !binding?.enabled || !canStart} onClick={()=>void request('node.start',{...common,mode,...(profile==='node'?{}:{profileId:profile==='default'?null:profile})})}>{mode==='manual'?'Open a manual work session':'Run this node here'}</button>
      {local && canStart && ['failed','stopped','interrupted','submitted'].includes(local.state) && <button className="button secondary" disabled={busy || blocked || !editable || !binding?.enabled} onClick={()=>void request('node.start',{...common,mode,resumeFrom:local.id,...(profile==='node'?{}:{profileId:profile==='default'?null:profile})})}>Continue retained code in a new attempt</button>}
      {current?.result && <button className="button secondary" disabled={busy || !member || !binding?.enabled} onClick={()=>void request('node.inspect',{...common,runId:current.id})}>Inspect full result in my IDE</button>}
      {local && <button className="button secondary" disabled={busy || !editable} onClick={()=>void request('node.open',{...common,runId:local.id})}>Open local workspace in IDE</button>}
      {own && member && current?.state==='running' && <><button className="button secondary" disabled={busy || blocked || !editable || local?.state!=='running'} onClick={()=>void request('assignment.finish',{...common,runId:current.id})}>Finish step & run checks</button><button className="button secondary" disabled={busy || !editable} onClick={()=>void request('node.stop',{...common,runId:current.id})}>Stop my attempt</button></>}
      {current?.state==='running' && Date.parse(current.lease_expires_at)<Date.now() && admin && <button className="button secondary" disabled={busy} onClick={()=>void request('node.release',common)}>Release expired attempt</button>}
      {runtime?.status==='awaiting-acceptance' && <button className="button primary" disabled={busy || blocked || !reviewerAllowed} onClick={()=>void request('workflow.accept',{...common,runId:runtime.runId})}>Accept exact result</button>}
      </div>
      {!editable && member && <p className="team-blocker">This node belongs to a teammate at the same or higher level. You can work on your own assigned nodes or open work.</p>}
      {!binding && editable && <p className="team-blocker">Connect your checkout above before starting local work.</p>}
      {runtime?.status==='pending' && <p className="team-blocker">Waiting for accepted predecessor work. Its actual Git changes will be fetched before this node starts.</p>}
      {local && <><p>Your retained workspace: <code className="team-path">{local.path}</code></p>{local.mode==='agent' && <Link className="button secondary" to="/terminals">Open native agent terminals</Link>}{local.error && <p className="team-blocker" role="status">{local.error}</p>}</>}
      {current?.error && <p className="team-blocker">{current.error}</p>}
      {current?.result && <p>Contribution commit: <code className="team-path">{current.result.commit}</code></p>}
      {!!attempts.length && <details><summary>Node attempt history</summary>{attempts.slice(0,10).map(a=><div key={a.id}><p>{a.state} · {memberName(state.members.find(m=>m.user_id===a.owner_id)) ?? a.owner_id} · {new Date(a.created_at).toLocaleString()}</p>{a.result && <><code className="team-path">{a.result.commit}</code><button className="button secondary" disabled={busy || !member || !binding?.enabled} onClick={()=>void request('node.inspect',{...common,runId:a.id})}>Inspect this contribution</button></>}{state.localRuns?.some(r=>r.id===a.id) && <button className="button secondary" disabled={busy || !editable || !binding?.enabled} onClick={()=>void request('node.open',{...common,runId:a.id})}>Open my retained workspace</button>}{a.error && <p className="team-blocker">{a.error}</p>}</div>)}</details>}
      <p>Finishing uploads a private Git bundle and check evidence. It does not push your development branch or approve a human review. The pilot accepts contributions up to 50 MiB.</p>
    </>}
    {node.type==='review' && <>
      <h3>Shared human review</h3><p>{node.data.instructions}</p>
      <label>Decision note<textarea value={note} onChange={e=>setNote(e.target.value)} disabled={!editable}/></label>
      <label>Accepted agent to revise<select value={target} onChange={e=>setTarget(e.target.value)} disabled={!editable}><option value="">Choose an upstream result</option>{upstream.map(e=><option key={e.nodeId} value={e.nodeId}>{task.graph?.nodes.find(n=>n.id===e.nodeId)?.data.title ?? e.nodeId}</option>)}</select></label>
      <div className="team-actions"><button className="button primary" disabled={busy || blocked || !reviewerAllowed || runtime?.status!=='waiting-review'} onClick={()=>void request('workflow.review',{...common,decision:'approve',note})}>Approve shared review</button><button className="button secondary" disabled={busy || blocked || !reviewerAllowed || !target || !note.trim() || runtime?.status!=='waiting-review'} onClick={()=>void request('workflow.review',{...common,decision:'changes',targetNodeId:target,note})}>Request shared changes</button></div>
    </>}
  </section>
}
