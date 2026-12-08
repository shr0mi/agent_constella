import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { RefreshCw, ExternalLink, Play, Pause, Check, GitMerge, Plus, Monitor, LogOut } from 'lucide-react'
import { ReactFlow, Background, Controls, type NodeChange, type Connection } from '@xyflow/react'
import type { TeamBridge, TeamProject, TeamSnapshot, TeamTask, TeamRole } from '../../shared/team'
import { makeWorkflowNode, type GraphDocument } from '../../shared/graph'
import { validateTopology } from '../../shared/graph-validation'
import { unwrap } from './store'
import './team.css'
import { TeamAuth } from './TeamAuth'
import { canAssignTeamTask, taskAssignmentRestricted, memberName, canEditTeamNode, canStructureTeamTree, canEditTeamTask, nodeAssignment } from '../../shared/team-permissions'
import { DistributedConnection, DistributedNode, NodeAssignmentControl, TaskAssignmentControl } from './TeamDistributed'

const connectionDefaults = { url: '', publicKey: '' }
type TaskDraft = { title:string; description:string; criteria:string; assignee:string; reviewer:string; revision:number; dirty:boolean }
type GraphDraft = { document:GraphDocument|null; revision:number; dirty:boolean; selectedId:string; notes:Record<string,string> }
// Kept in memory per signed-in account/task, including route and task changes.
const taskDraftCache = new Map<string,TaskDraft>()
const graphDraftCache = new Map<string,GraphDraft>()
export function TeamPage() {
  const route=useLocation(),navigate=useNavigate()
  const [state, setState] = useState<TeamSnapshot>()
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const [config, setConfig] = useState(connectionDefaults)
  const [orgId, setOrgId] = useState(''), [orgName, setOrgName] = useState(''), [projectId, setProjectId] = useState(''), [taskId, setTaskId] = useState('')
  const [inviteEmail, setInviteEmail] = useState(''), [inviteRole, setInviteRole] = useState<TeamRole>('member')
  const [localProjectId, setLocalProjectId] = useState(''), [runnerName, setRunnerName] = useState('My workstation'), [target, setTarget] = useState('faiaz')
  const [title, setTitle] = useState(''), [description, setDescription] = useState(''), [criteria, setCriteria] = useState(''), [dependencies, setDependencies] = useState<string[]>([]), [files, setFiles] = useState('')
  const [dirtyDrafts,setDirtyDrafts] = useState<Record<string,boolean>>({})
  const reportDirty = useCallback((key:string,dirty:boolean) => setDirtyDrafts(previous => previous[key] === dirty ? previous : { ...previous,[key]:dirty }),[])
  const api = () => { if (!window.constella?.team) throw new Error('Restart AgentConstella to load the team connection.'); return window.constella.team }
  const refresh = async () => { const next = await unwrap(api().get()); setState(next); return next }
  useEffect(() => {
    if (!window.constella?.team) { setError('Restart the desktop app to load the team connection.'); return }
    let alive = true
    const unsubscribe = window.constella.team.onChange(next => { if (alive) setState(next) })
    void unwrap(window.constella.team.get()).then(next => { if (alive) { setState(next); if (next.config) setConfig(next.config) } }).catch(e => setError(String(e)))
    return () => { alive = false; unsubscribe() }
  }, [])
  useEffect(()=>{if(state?.user && route.pathname!=='/team')navigate('/team',{replace:true})},[state?.user,route.pathname,navigate])
  async function act(action: () => Promise<unknown>, success = '') {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await action(); await refresh(); if (success) setMessage(success) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const organizationId = orgId || state?.organizations[0]?.id || ''
  const org = state?.organizations.find(o => o.id === organizationId)
  const role = state?.members.find(m => m.organization_id === organizationId && m.user_id === state?.user?.id)?.role
  const admin = role === 'admin', editable = role === 'admin' || role === 'member'
  const projects = state?.projects.filter(p => p.organization_id === organizationId) ?? []
  const project = projects.find(p => p.id === projectId) ?? projects[0]
  const allTasks = state?.tasks.filter(t => t.project_id === project?.id) ?? []
  const tasks = allTasks.filter(t => !t.archived_at)
  const task = tasks.find(t => t.id === taskId) ?? tasks[0]
  const draftScope = `${state?.config?.url ?? ''}:${state?.user?.id ?? ''}:`
  const draftKey = `${draftScope}${task?.id ?? ''}`
  const hasDraft = !!(dirtyDrafts[draftKey+':task'] || dirtyDrafts[draftKey+':graph'] || taskDraftCache.get(draftKey+':task')?.dirty || graphDraftCache.get(draftKey+':graph')?.dirty)
  const command = async (action: Parameters<TeamBridge['command']>[0]['action'], payload: Record<string, unknown>) => {
    if (!project) return
    return unwrap(api().command({ projectId: project.id, commandId: crypto.randomUUID(), action, payload }))
  }
  const rpc = (name: string, args: Record<string, unknown>) => unwrap(api().rpc({ name, args }))
  return <main className="team-page">
    <header className="team-heading"><div><h1>Team workspace</h1><p>Plan together. Work on your computer. Review shared results.</p></div>
      <div className="team-actions">
        <button className="button secondary" onClick={() => void act(() => unwrap(api().openDashboard()))}><ExternalLink size={14}/> Supabase dashboard</button>
        <button className="icon-button" aria-label="Refresh team" disabled={busy} onClick={() => void act(refresh)}><RefreshCw size={15}/></button>
        {state?.user && <button className="icon-button" aria-label="Sign out of team" disabled={busy} onClick={() => void act(async () => { await unwrap(api().signOut()); for(const cache of [taskDraftCache,graphDraftCache]) for(const key of cache.keys()) if(key.startsWith(draftScope)) cache.delete(key);setDirtyDrafts({}) })}><LogOut size={15}/></button>}
      </div>
    </header>
    {(error || state?.lastError) && <div className="team-feedback error" role="alert">{error || state?.lastError}</div>}
    {message && <div className="team-feedback" role="status">{message}</div>}
    {!state && !error && <p role="status">Loading team connection…</p>}
    {state && <>
      <details className="team-connection" open={!state.config}>
        <summary>Supabase connection {state.config ? `· ${new URL(state.config.url).hostname}` : '· setup required'}</summary>
        <form className="team-form" onSubmit={e => { e.preventDefault(); void act(() => unwrap(api().configure(config)), 'Connection saved. Sign in to your app account.') }}>
          <label>Project URL<input required type="url" value={config.url} onChange={e => setConfig({ ...config, url: e.target.value })} placeholder="https://your-project.supabase.co"/></label>
          <label>Publishable API key<input required value={config.publicKey} onChange={e => setConfig({ ...config, publicKey: e.target.value })} placeholder="sb_publishable_…" spellCheck={false}/></label>
          <p>The public key connects the app. Sign into Supabase’s website with your owner account to manage tables. Keep secret and service-role keys out of the app.</p>
          <button className="button secondary" disabled={busy}>Save connection</button>
        </form>
      </details>
      {!state.user ? <TeamAuth key={route.pathname} configured={!!state.config} busy={busy}
        signIn={async input=>{await unwrap(api().signIn(input));await refresh()}}
        signUp={async input=>{const result=await unwrap(api().signUp(input));await refresh();return result}}/> : <>
        <div className="team-identity"><span>{state.user.email}</span><span>{state.syncing ? 'Syncing…' : state.lastRefreshedAt ? `Updated ${new Date(state.lastRefreshedAt).toLocaleTimeString()}` : 'Connecting…'}</span></div>
        {state.invitations.filter(i => !i.accepted_at && i.email.toLowerCase() === state.user!.email.toLowerCase()).map(i => <div className="team-feedback" key={i.id}>Invitation to join a team as {i.role}. <button className="button secondary" disabled={busy} onClick={() => void act(() => rpc('team_accept_invitation', { invitation: i.id }))}>Accept invitation</button></div>)}
        <div className="team-selectors"><label>Team<select value={organizationId} onChange={e => { setOrgId(e.target.value); setProjectId(''); setTaskId('') }}>{!state.organizations.length && <option value="">Create or join a team</option>}{state.organizations.map(o => <option value={o.id} key={o.id}>{o.name}</option>)}</select></label>
          <details open={!org}><summary>{org ? 'Create another team' : 'Create your team'}</summary><form className="team-inline" onSubmit={e => { e.preventDefault(); void act(async () => { const id = await rpc('team_create_organization', { team_name: orgName }); setOrgId(String(id)); setOrgName('') }) }}><label>New team<input required maxLength={100} value={orgName} onChange={e => setOrgName(e.target.value)} placeholder="Your team name"/></label><button className="button secondary" disabled={busy || !orgName.trim()}><Plus size={14}/> Create team</button></form></details>
        </div>
        {org && <>
          <details className="team-settings"><summary>{org.name} settings · {role}</summary>
            <UsernameEditor key={organizationId+state.user.id} member={state.members.find(m=>m.organization_id===organizationId && m.user_id===state.user!.id)} busy={busy} save={username=>act(()=>rpc('team_set_username',{org:organizationId,username}),'Username saved.')} />
            <h2>Members and hierarchy</h2><p>Admins manage the team. Seniors can edit Juniors’ assigned nodes; Juniors can edit their own. Teammates at the same level cannot edit each other’s assigned nodes.</p><div className="team-member-list">{state.members.filter(m => m.organization_id === organizationId).map(m => <div key={m.user_id}><span title={m.email}>{memberName(m)}{m.user_id === org.owner_user_id ? ' · owner' : ''}</span>{admin && m.user_id !== org.owner_user_id ? <select aria-label={`Role for ${m.email}`} value={m.role} disabled={busy} onChange={e => void act(() => rpc('team_set_member', { org: organizationId, member: m.user_id, member_role: e.target.value }))}><option value="admin">Admin</option><option value="member">Member</option><option value="viewer">Viewer</option><option value="remove">Remove member</option></select> : <span>{m.role}{m.role==='member'?` · ${m.level ?? 'junior'}`:''}</span>}{m.role==='member' && admin && <label>Level<select aria-label={`Level for ${m.email}`} value={m.level ?? 'junior'} disabled={busy} onChange={e=>void act(()=>rpc('team_set_level',{org:organizationId,member:m.user_id,member_level:e.target.value}),'Team hierarchy updated.')}><option value="junior">Junior</option><option value="senior">Senior</option></select></label>}</div>)}</div>
            {admin && <form className="team-inline" onSubmit={e => { e.preventDefault(); void act(async () => { await rpc('team_invite', { org: organizationId, member_email: inviteEmail, member_role: inviteRole }); setInviteEmail('') }, 'Invitation saved. Ask your teammate to create an account with that email and accept the invitation here.') }}>
              <label>Invite email<input type="email" required value={inviteEmail} onChange={e => setInviteEmail(e.target.value)}/></label><label>Role<select value={inviteRole} onChange={e => setInviteRole(e.target.value as TeamRole)}><option value="member">Member</option><option value="viewer">Viewer</option><option value="admin">Admin</option></select></label><button className="button secondary" disabled={busy}>Invite</button>
            </form>}
            <h2>Share a local project</h2><p>Share the project and its existing tree. Each teammate can connect their own checkout and do their work locally. Keep your app open while your own work is running.</p>
            {admin ? <form className="team-form" onSubmit={e => { e.preventDefault(); void act(() => unwrap(api().publish({ organizationId, localProjectId: localProjectId || state.localProjects[0]?.id || '', targetBranch: target, name: runnerName, distributed:true })), 'Project shared. Teammates can connect their own checkouts.') }}>
              <div className="team-form-row"><label>Local project<select required value={localProjectId || state.localProjects[0]?.id || ''} onChange={e => setLocalProjectId(e.target.value)}>{!state.localProjects.length && <option value="">Create a project first</option>}{state.localProjects.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label><label>Integration branch<input value={target} required onChange={e => setTarget(e.target.value)}/></label><label>Runner name<input value={runnerName} required onChange={e => setRunnerName(e.target.value)}/></label></div>
              <p>Share tasks and their existing trees now, then assign teammates. Git setup is only needed when you start coding work. Sharing does not switch branches or push code; main and master are protected. Provider credentials and terminal login sessions stay local.</p>
              <button className="button secondary" disabled={busy || !state.localProjects.length}><Monitor size={14}/> Share project for team work</button>
            </form> : <p>An administrator can publish a project and authorize a runner.</p>}
          </details>
          {projects.length ? <>
            <label className="team-project-select">Shared project<select value={project?.id ?? ''} onChange={e => { setProjectId(e.target.value); setTaskId('') }}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            {project && (project.execution_mode==='distributed' ? <DistributedConnection state={state} project={project} editable={editable} busy={busy} request={(action,payload)=>act(()=>command(action,payload),'Shared request applied.')} toggle={()=>void act(()=>unwrap(api().setRunner({projectId:project.id,enabled:!state.bindings.find(b=>b.projectId===project.id)?.enabled})))} /> : <><ProjectStatus project={project} state={state} admin={admin} busy={busy} toggle={() => void act(() => unwrap(api().setRunner({ projectId: project.id, enabled: !state.runners.find(r => r.id === project.runner_id)?.enabled })))} />{admin && <button className="button secondary" disabled={busy} onClick={()=>void act(()=>command('project.distribute',{}),'Distributed node work enabled. Each teammate can connect their computer.')}>Enable work from multiple computers</button>}</>)}
            <div className="team-workspace"><aside className="team-task-list"><h2>Tasks</h2>{tasks.length ? tasks.map(t => <button className={task?.id === t.id ? 'selected' : ''} key={t.id} onClick={() => setTaskId(t.id)}><strong>{t.title}</strong><span>{t.status === 'doing' ? 'In progress' : t.status === 'done' ? 'Done' : 'To Do'} · {t.workflow?.phase ?? 'Waiting for runner sync'}</span></button>) : <p>No shared tasks yet.</p>}
              {editable && <details><summary>Create shared task</summary><form className="team-form" onSubmit={e => { e.preventDefault(); void act(async () => { await unwrap(api().createTask({ projectId: project!.id, title, description, acceptanceCriteria: criteria, dependencyIds: dependencies, requiredFiles: files.split('\n').map(s => s.trim()).filter(Boolean) })); setTitle(''); setDescription(''); setCriteria(''); setFiles(''); setDependencies([]) }, 'Task saved. Its shared workflow will appear shortly.') }}>
                <label>Title<input required maxLength={180} value={title} onChange={e => setTitle(e.target.value)}/></label><label>Description<textarea value={description} onChange={e => setDescription(e.target.value)}/></label><label>Acceptance criteria<textarea value={criteria} onChange={e => setCriteria(e.target.value)}/></label>
                <label>Prerequisite tasks<select multiple value={dependencies} onChange={e => setDependencies(Array.from(e.target.selectedOptions, option => option.value))}>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label><label>Required files, one per line<textarea value={files} onChange={e => setFiles(e.target.value)} placeholder="project_plan.md"/></label><button className="button primary" disabled={busy}>Create task</button>
              </form></details>}
              {!!allTasks.filter(t => t.archived_at).length && <details><summary>Archived tasks</summary>{allTasks.filter(t => t.archived_at).map(t => <p key={t.id}>{t.title} {editable && <button className="button secondary" disabled={busy} onClick={() => void act(() => command('task.restore', { taskId:t.id }), 'Restore requested. Work remains paused until explicitly resumed.')}>Restore</button>}</p>)}</details>}
            </aside><section className="team-task-detail">{task ? <>
              <div className="team-task-heading"><div><h2>{task.title}</h2><p>{task.description}</p></div><span className="team-state">{task.workflow?.phase ?? 'Waiting for runner'}</span></div>
              {task.acceptance_criteria && <p><strong>Acceptance criteria:</strong> {task.acceptance_criteria}</p>}
              <p>Responsible: {memberName(state.members.find(m => m.user_id === task.assignee_id)) ?? 'Unassigned'} · Reviewer: {memberName(state.members.find(m => m.user_id === task.reviewer_id)) ?? 'Any authorized reviewer'}</p>
              {project?.execution_mode==='distributed' && <TaskAssignmentControl state={state} task={task} busy={busy || hasDraft} request={(action,payload)=>act(()=>command(action,payload),'Task and all node assignments saved.')} />}
              {editable && (project?.execution_mode!=='distributed' || canEditTeamTask(state,task)) && <TeamTaskEditor key={draftKey+':task'} cacheKey={draftKey+':task'} reportDirty={reportDirty} task={task} canAssign={canAssignTeamTask(state,task)} members={state.members.filter(m => m.organization_id === organizationId && m.role !== 'viewer')} busy={busy} save={input => act(() => unwrap(api().updateTask(input)), 'Task inputs saved. Refresh and review the current workflow before executing.')} />}
              {project?.execution_mode==='distributed' && !canEditTeamTask(state,task) && taskDraftCache.get(draftKey+':task')?.dirty && <p className="team-blocker">Your retained task draft cannot be published with your current permissions. <button className="button secondary" onClick={()=>{taskDraftCache.delete(draftKey+':task');reportDirty(draftKey+':task',false)}}>Discard task draft</button></p>}
              {!!task.dependency_ids.length && <p>Depends on: {task.dependency_ids.map(id => tasks.find(t => t.id === id)?.title ?? id).join(', ')}</p>}
              <div className="team-actions">
                {project?.execution_mode!=='distributed' && <button className="button primary" disabled={busy || hasDraft || !editable || !task.graph || ['running','integrating'].includes(task.workflow?.phase ?? '')} onClick={() => void act(() => command('workflow.start', { taskId: task.id, expectedGraphRevision: task.workflow?.graphRevision ?? 1 }), 'Start requested. Watch the runner and task status.')}><Play size={14}/> Start / resume workflow</button>}
                <button className="button secondary" disabled={busy || !editable || !task.workflow} onClick={() => void act(() => command('workflow.pause', { taskId: task.id }), 'Pause requested; wait for the runner to confirm.')}><Pause size={14}/> {project?.execution_mode==='distributed'?'Stop my local work':'Pause'}</button>
                <button className="button secondary" disabled={busy || !editable} onClick={() => void act(() => command('task.sync', { taskId: task.id }), 'Task synchronization requested.')}>{project?.execution_mode==='distributed'?'Import shared tree for local planning':'Sync task inputs'}</button>
                <button className="button secondary" disabled={busy || !editable || project?.execution_mode==='distributed' && !canEditTeamTask(state,task)} onClick={() => void act(() => command('task.archive', { taskId: task.id }), 'Archive requested. Active work will be stopped by the runner.')}>Archive task</button>
                {admin && task.workflow?.phase === 'completed' && <button className="button secondary" disabled={busy || hasDraft || task.status === 'done'} onClick={() => void act(() => command('workflow.integrate', { taskId: task.id, expectedRevision: task.workflow!.revision }), `Integration requested into ${project!.target_branch}. GitHub main is not a target.`)}><GitMerge size={14}/> Integrate & publish to {project!.target_branch}</button>}
                {project?.execution_mode==='distributed' && admin && task.workflow?.phase==='completed' && <button className="button secondary" disabled={busy || hasDraft || task.status==='done'} onClick={()=>void act(()=>command('workflow.verify',{taskId:task.id,expectedRevision:task.workflow!.revision}),'Accepted commits verified in the remote development branch. No Git push was performed.')}>Verify changes already merged in Git</button>}
                {state.bindings.some(b=>b.projectId===project!.id) && (project?.execution_mode!=='distributed' || state.localTaskIds?.includes(task.id)) && <Link className="button secondary" to={`/projects/${state.bindings.find(b=>b.projectId===project!.id)!.localProjectId}/tasks/${task.id}/graph`}>{project?.execution_mode==='distributed'?'Open original tree editor & AI planning':'Open local workflow & terminal'}</Link>}
                {project?.execution_mode==='distributed' && editable && <button className="button secondary" disabled={busy || hasDraft || !state.bindings.some(b=>b.projectId===project!.id) || !state.localTaskIds?.includes(task.id)} onClick={()=>void act(()=>command('graph.publish',{taskId:task.id}),'Local tree published to the team. Prior results are invalidated by the new version.')}>Publish tree from local editor</button>}
              </div>
              {project?.execution_mode==='distributed' && <>
                <div className="team-actions">
                {admin && <button className="button secondary" disabled={busy || !state.bindings.some(b=>b.projectId===project.id)} onClick={()=>void act(()=>command('project.publishPlan',{}),'New local tasks and their trees published. Existing shared work was retained.')}>Publish new local tasks & trees</button>}
                {admin && <button className="button secondary" disabled={busy || !state.bindings.some(b=>b.projectId===project.id)} onClick={()=>void act(()=>command('project.settings',{}),'Local project settings published. Teammates must approve matching check commands in their own settings.')}>Publish local project settings</button>}
                </div>
                {state.merges?.some(m=>m.task_id===task.id && m.state==='running') && <p className="team-blocker">An integration is in progress. Wait for its receipt; after an interrupted attempt, inspect the Git remote before retrying.</p>}
                {admin && state.merges?.some(m=>m.task_id===task.id && m.state==='running' && Date.parse(m.lease_expires_at)<Date.now()) && <button className="button secondary" disabled={busy} onClick={()=>void act(()=>command('merge.release',{taskId:task.id}),'Expired integration released. Inspect remote Git state before trying again.')}>Release expired integration</button>}
                <p>Use the original tree editor or AI planning by importing this shared tree first, editing it locally, then publishing the local tree. Edit your assigned nodes, or lower-level teammates’ nodes if you are a Senior. Tree structure changes require an Admin or an eligible Senior.</p>
              </>}
              {hasDraft && <p className="team-blocker" role="status">Save or reload your task and workflow drafts before starting. Drafts are retained when you switch tasks.</p>}
              {task.workflow?.summary.blockers.map((b,i) => <p className="team-blocker" key={i}>{b}</p>)}
              <TeamWorkflow graphEditable={editable} distributedContext={project?.execution_mode==='distributed'?{state,project,request:(action,payload)=>act(()=>command(action,payload),'Shared request applied.')}:undefined} key={draftKey+':graph'} cacheKey={draftKey+':graph'} reportDirty={reportDirty} task={task} editable={editable} busy={busy} externalDraft={!!(dirtyDrafts[draftKey+':task'] || taskDraftCache.get(draftKey+':task')?.dirty)} submit={(action,payload) => act(() => command(action,payload), 'Request saved. The runner will validate and apply it.')} />
              {task.result && <details open><summary>Latest result and checks</summary><p>{task.result.summary || 'Result summary will appear after the assignment is handed back.'}</p><pre>{task.result.checks || 'No check output yet.'}</pre>{task.result.files?.length ? <p>Changed files: {task.result.files.join(', ')}</p> : null}{task.result.commit && <p>Result commit: <code>{task.result.commit}</code></p>}</details>}
            </> : <div className="team-empty"><h2>Plan your first shared task</h2><p>Create a task here, or add a row to team_tasks in Supabase. The same tree structure supports local work by multiple teammates.</p></div>}</section></div>
          </> : <div className="team-empty"><h2>Share your first project</h2><p>Create or open a project in <Link to="/projects">Projects</Link>, switch it to a development branch, then authorize it in team settings above.</p></div>}
          <details className="team-activity" open><summary>Recent requests and activity</summary>
            <div className="team-job-list">{state.jobs.filter(j => projects.some(p => p.id === j.project_id)).slice(0,12).map(j => <div key={j.id}><strong>{j.action}</strong><span>{j.status}</span>{j.error && <p role="alert">{j.error}</p>}</div>)}</div>
            <ol>{state.events.filter(e => e.organization_id === organizationId).slice(0,20).map(e => <li key={e.id}><span>{memberName(state.members.find(m => m.user_id === e.actor_id)) ?? e.actor_id}</span> · {e.action} <time>{new Date(e.created_at).toLocaleString()}</time></li>)}</ol>
          </details>
        </>}
      </>}
    </>}
  </main>
}

function ProjectStatus({ project, state, admin, busy, toggle }: { project: TeamProject; state: TeamSnapshot; admin: boolean; busy: boolean; toggle(): void }) {
  const runner = state.runners.find(r => r.id === project.runner_id)
  const online = !!runner?.enabled && Date.now() - Date.parse(runner.last_seen_at) < 45000
  return <div className="team-runner-status"><Monitor size={16}/><span><strong>{runner?.name ?? 'Runner'}</strong> · {runner?.enabled ? online ? 'Online' : 'Offline — keep the runner app open' : 'Disabled'}</span><span>Target: <code>{project.target_branch}</code></span>{admin && <button className="button secondary" disabled={busy} onClick={toggle}>{runner?.enabled ? 'Disable runner' : 'Enable runner'}</button>}</div>
}

function TeamTaskEditor({ task, canAssign, members, busy, save,cacheKey,reportDirty }: { task: TeamTask; canAssign:boolean; members: TeamSnapshot['members']; busy: boolean; save(input: Parameters<TeamBridge['updateTask']>[0]): Promise<void>; cacheKey:string;reportDirty(key:string,dirty:boolean):void }) {
  const fromTask = ():TaskDraft => ({title:task.title,description:task.description,criteria:task.acceptance_criteria,assignee:task.assignee_id ?? '',reviewer:task.reviewer_id ?? '',revision:task.revision,dirty:false})
  const [draft,setDraft] = useState<TaskDraft>(() => taskDraftCache.get(cacheKey) ?? fromTask())
  const change = (patch:Partial<TaskDraft>) => { const next={...draft,...patch,dirty:true};taskDraftCache.set(cacheKey,next);setDraft(next);reportDirty(cacheKey,true) }
  useEffect(() => {
    const current=fromTask()
    const sameValues=draft.title===current.title && draft.description===current.description && draft.criteria===current.criteria && draft.assignee===current.assignee && draft.reviewer===current.reviewer
    if(!draft.dirty || sameValues){taskDraftCache.set(cacheKey,current);reportDirty(cacheKey,false);if(JSON.stringify(current)!==JSON.stringify(draft))setDraft(current)}
    else { taskDraftCache.set(cacheKey,draft);reportDirty(cacheKey,true) }
  },[task,draft,cacheKey,reportDirty])
  const {title,description,criteria,assignee,reviewer,revision}=draft
  return <details className="team-task-editor"><summary>Edit task and responsibility</summary>
    {revision !== task.revision && <p className="team-blocker">This task changed. Your draft is retained. Reload its latest values before replacing newer edits.</p>}
    <form className="team-form" onSubmit={e => { e.preventDefault(); void save({ taskId:task.id,revision,title,description,acceptanceCriteria:criteria,assigneeId:assignee || null,reviewerId:reviewer || null }) }}>
      <label>Title<input value={title} maxLength={180} required onChange={e => change({title:e.target.value})}/></label>
      <label>Description<textarea value={description} maxLength={30000} onChange={e => change({description:e.target.value})}/></label>
      <label>Acceptance criteria<textarea value={criteria} maxLength={20000} onChange={e => change({criteria:e.target.value})}/></label>
      <div className="team-form-row"><label>Responsible person<select disabled={!canAssign || busy} value={assignee} onChange={e => change({assignee:e.target.value})}><option value="">Unassigned</option>{members.map(m => <option value={m.user_id} key={m.user_id}>{memberName(m)}</option>)}</select></label><label>Reviewer<select value={reviewer} onChange={e => change({reviewer:e.target.value})}><option value="">Any authorized reviewer</option>{members.map(m => <option value={m.user_id} key={m.user_id}>{memberName(m)}</option>)}</select></label></div>
      {!canAssign && <p>{taskAssignmentRestricted}</p>}
      <div className="team-actions"><button className="button secondary" disabled={busy}>Save task</button><button className="button secondary" type="button" onClick={() => { const next=fromTask();taskDraftCache.set(cacheKey,next);setDraft(next);reportDirty(cacheKey,false) }}>Reload latest values</button></div>
    </form>
  </details>
}

function TeamWorkflow({ task, editable, busy, submit,cacheKey,reportDirty,externalDraft,graphEditable,distributedContext }: { task: TeamTask; editable: boolean; busy: boolean; submit(action: Parameters<TeamBridge['command']>[0]['action'], payload: Record<string, unknown>): Promise<void>;cacheKey:string;reportDirty(key:string,dirty:boolean):void;externalDraft:boolean;graphEditable?:boolean;distributedContext?:{state:TeamSnapshot;project:TeamProject;request(action:Parameters<TeamBridge['command']>[0]['action'],payload:Record<string,unknown>):Promise<void>} }) {
  const cached=graphDraftCache.get(cacheKey)
  const [draft, setDraft] = useState<GraphDocument | null>(cached?.document ?? task.graph)
  const [selectedId, setSelectedId] = useState(cached?.selectedId ?? ''), [dirty, setDirty] = useState(cached?.dirty ?? false)
  const [notes,setNotes]=useState<Record<string,string>>(cached?.notes ?? {}),[revisionTarget,setRevisionTarget]=useState('')
  const note=notes[selectedId] ?? ''
  const [baseRevision, setBaseRevision] = useState(cached?.revision ?? task.graph_version ?? task.workflow?.graphRevision ?? 1)
  useEffect(()=>{graphDraftCache.set(cacheKey,{document:draft,revision:baseRevision,dirty,selectedId,notes});reportDirty(cacheKey,dirty)},[cacheKey,draft,baseRevision,dirty,selectedId,notes,reportDirty])
  useEffect(() => {
    if (!dirty || JSON.stringify(task.graph) === JSON.stringify(draft)) {
      setDraft(task.graph); setBaseRevision(task.graph_version ?? task.workflow?.graphRevision ?? 1); setDirty(false)
    }
  }, [task.graph, task.graph_version,task.workflow?.graphRevision, dirty, draft])
  if (!draft) return <p>Waiting for the runner to create this task’s workflow.</p>
  const selected = draft.nodes.find(n => n.id === selectedId)
  const runtime = selected && task.workflow?.nodes[selected.id]
  const evidence = selected && task.node_results?.[selected.id]
  const mutable = (graphEditable ?? editable) && !['running','integrating'].includes(task.workflow?.phase ?? '')
  const structural = mutable && (!distributedContext || canStructureTeamTree(distributedContext.state,task))
  const selectedEditable = mutable && (!distributedContext || !!selected && canEditTeamNode(distributedContext.state,task,selected.id))
  const change = (document: GraphDocument) => { graphDraftCache.set(cacheKey,{document,revision:baseRevision,dirty:true,selectedId,notes});setDraft(document);setDirty(true);reportDirty(cacheKey,true) }
  const add = (type: 'agent' | 'review') => {
    const node = makeWorkflowNode(type, crypto.randomUUID(), { x: 120 + draft.nodes.length * 50, y: 160 })
    if (node.type === 'agent') node.data = { ...node.data, prompt: task.description, acceptanceCriteria: task.acceptance_criteria }
    change({ ...draft, nodes: [...draft.nodes,node] }); setSelectedId(node.id)
  }
  const onNodesChange = (changes: NodeChange[]) => {
    const selected=changes.find(c=>c.type==='select' && c.selected)
    if(selected && selected.type==='select')setSelectedId(selected.id)
    if (!structural) return
    let next = draft
    for (const c of changes) {
      if (c.type === 'position' && c.position) next = { ...next, nodes: next.nodes.map(n => n.id === c.id ? { ...n, position: c.position! } : n) }
      if (c.type === 'remove') next = { ...next, nodes: next.nodes.filter(n => n.id !== c.id), edges: next.edges.filter(e => e.source !== c.id && e.target !== c.id) }
    }
    if (next !== draft) change(next)
  }
  const connect = (c: Connection) => { if (structural) change({ ...draft, edges: [...draft.edges, { id: crypto.randomUUID(), source: c.source, target: c.target }] }) }
  const issues = validateTopology(draft).issues
  const payload = { taskId: task.id, nodeId: selected?.id, expectedRevision: task.workflow?.revision }
  const revisionTargets=selected ? (task.workflow?.evidence[selected.id] ?? []).filter(item=>task.workflow?.nodes[item.nodeId]?.type==='agent' && task.workflow.nodes[item.nodeId].status==='completed') : []
  const targetId=revisionTargets.some(item=>item.nodeId===revisionTarget) ? revisionTarget : ''
  return <div className="team-workflow">
    <div className="team-actions"><strong>Workflow</strong><span>{dirty ? 'Unsaved draft' : `Saved version ${baseRevision}`}</span>
      <button className="button secondary" disabled={!structural || busy} onClick={() => add('agent')}>Add agent</button><button className="button secondary" disabled={!structural || busy} onClick={() => add('review')}>Add review</button>
      <button className="button secondary" disabled={!mutable || busy || !dirty || issues.some(i => i.blocksSave)} onClick={() => void submit('graph.save', { taskId: task.id, expectedRevision: baseRevision, document: draft })}>Save workflow</button>
      {dirty && <button className="button secondary" onClick={() => { setDirty(false); setDraft(task.graph); setBaseRevision(task.graph_version ?? task.workflow?.graphRevision ?? 1) }}>Reload saved graph</button>}
    </div>
    {dirty && baseRevision !== task.workflow?.graphRevision && <p className="team-blocker">A newer version exists. Your draft is retained; review it before saving.</p>}
    <label>Selected workflow step<select value={selectedId} onChange={e=>setSelectedId(e.target.value)}><option value="">Choose a step to inspect</option>{draft.nodes.map(node=><option key={node.id} value={node.id}>{node.data.title || node.type}</option>)}</select></label>
    <div className="team-graph"><ReactFlow fitView nodes={draft.nodes.map(n => ({ ...n,selected:n.id===selectedId, data: { label: `${n.data.title || n.type}${distributedContext && ['agent','review'].includes(n.type)?` · ${memberName(distributedContext.state.members.find(m=>m.user_id===nodeAssignment(distributedContext.state,task.id,n.id)?.assignee_id)) ?? 'Unassigned'}`:''} · ${task.workflow?.nodes[n.id]?.status ?? 'pending'}` }, style: { background: 'var(--surface)', color: 'var(--ink)', border: `1px solid ${n.id === selectedId ? 'var(--accent)' : 'var(--line-strong)'}`, borderRadius: 8, width: 200 } }))} edges={draft.edges.map(e => ({ ...e, style: { stroke: 'var(--text-secondary)' } }))} onNodesChange={onNodesChange} onNodeClick={(_e,n) => setSelectedId(n.id)} onConnect={connect} onEdgesDelete={edges => { if (structural) change({ ...draft, edges: draft.edges.filter(e => !edges.some(d => d.id === e.id)) }) }} nodesDraggable={structural} nodesConnectable={structural} deleteKeyCode={structural ? ['Backspace','Delete'] : null} elementsSelectable><Background color="var(--line-strong)"/><Controls showInteractive={false}/></ReactFlow></div>
    {!!issues.length && <p className="team-blocker">{issues.map(i => i.message).join(' ')}</p>}
    {selected && <div className="team-node-editor"><h3>{selected.data.title || selected.type}</h3><p>Status: {runtime?.status ?? 'Pending'}</p>
      {distributedContext && ['agent','review'].includes(selected.type) && <NodeAssignmentControl state={distributedContext.state} project={distributedContext.project} task={task} node={selected} busy={busy} request={distributedContext.request}/>}
      {distributedContext && !selectedEditable && <p className="team-blocker">Node instructions are read-only while work is active or outside your hierarchy permissions. Your own assigned nodes can be edited when work is stopped.</p>}
      {evidence && <details open>
        <summary>Node evidence · {evidence.status}</summary>
        <p>{evidence.summary || 'Waiting for an explicit result handoff.'}</p>
        <pre>{evidence.checks || 'Checks have not produced output.'}</pre>
        {evidence.diffs.map(diff => <details key={diff.path}>
          <summary>{diff.path}{diff.binary ? ' · binary file' : ''}</summary>
          {!diff.binary && <div className="team-diff">
            <div><strong>Before</strong><pre>{diff.original || '(empty)'}</pre></div>
            <div><strong>After</strong><pre>{diff.modified || '(empty)'}</pre></div>
          </div>}
        </details>)}
        <p>Evidence is bounded to eight text diffs per node and 20,000 characters per file side. {distributedContext ? 'Use Inspect full result in my IDE on this node for the complete contribution.' : 'Use the runner’s full diff or published branch for larger changes.'}</p>
      </details>}
      {selected.type === 'agent' && <>
        <label>Agent prompt<textarea readOnly={!selectedEditable} value={selected.data.prompt} onChange={e => change({ ...draft, nodes: draft.nodes.map(n => n.id === selected.id && n.type === 'agent' ? { ...n, data: { ...n.data, prompt: e.target.value } } : n) })}/></label>
        <label>Acceptance criteria<textarea readOnly={!selectedEditable} value={selected.data.acceptanceCriteria} onChange={e => change({ ...draft, nodes: draft.nodes.map(n => n.id === selected.id && n.type === 'agent' ? { ...n, data: { ...n.data, acceptanceCriteria: e.target.value } } : n) })}/></label>
        <label>Acceptance<select disabled={!selectedEditable} value={selected.data.acceptance} onChange={e => change({ ...draft, nodes: draft.nodes.map(n => n.id === selected.id && n.type === 'agent' ? { ...n, data: { ...n.data, acceptance: e.target.value as 'auto'|'manual' } } : n) })}><option value="manual">Human acceptance</option><option value="auto">Automatic after successful checks</option></select></label>
        {!distributedContext && <div className="team-actions"><button className="button secondary" disabled={busy || !editable || dirty || externalDraft || runtime?.status === 'running'} onClick={() => void submit('node.start', { taskId: task.id, nodeId: selected.id, expectedGraphRevision: baseRevision, mode: runtime?.status === 'failed' || runtime?.status === 'interrupted' || runtime?.status === 'stopped' ? 'retry' : 'run' })}>Run / retry node</button>
          {runtime?.status === 'running' && <button className="button secondary" disabled={busy || !editable} onClick={() => void submit('assignment.finish', { taskId: task.id, nodeId: selected.id, runId: runtime.runId })}>Finish step & run checks</button>}
          {runtime?.status === 'awaiting-acceptance' && <button className="button primary" disabled={busy || !editable || dirty || externalDraft} onClick={() => void submit('workflow.accept', { ...payload, runId: runtime.runId })}><Check size={14}/> Accept result</button>}
        </div>}
      </>}
      {selected.type === 'review' && !distributedContext && <>
        <p>{selected.data.instructions}</p><label>Review note<textarea value={note} onChange={e => setNotes(previous=>({...previous,[selectedId]:e.target.value}))} disabled={!editable}/></label>
        <label>Agent to revise<select value={targetId} disabled={!editable || !revisionTargets.length} onChange={e=>setRevisionTarget(e.target.value)}><option value="">Choose an accepted upstream agent</option>{revisionTargets.map(item=><option key={item.nodeId} value={item.nodeId}>{item.title}</option>)}</select></label>
        {!revisionTargets.length && <p className="team-blocker">No accepted upstream agent is available for a revision request. Wait for upstream acceptance or approve this review if its evidence is sufficient.</p>}
        <div className="team-actions"><button className="button primary" disabled={busy || !editable || dirty || externalDraft || runtime?.status !== 'waiting-review'} onClick={() => void submit('workflow.review', { ...payload, decision: 'approve', note })}>Approve review</button>
          <button className="button secondary" disabled={busy || !editable || dirty || externalDraft || !note.trim() || !targetId || runtime?.status !== 'waiting-review'} onClick={() => void submit('workflow.review', { ...payload, decision: 'changes', targetNodeId:targetId, note })}>Request changes</button></div>
      </>}
      {distributedContext && <DistributedNode key={selected.id} state={distributedContext.state} project={distributedContext.project} task={task} node={selected} blocked={dirty || externalDraft} busy={busy} request={distributedContext.request}/>}
    </div>}
  </div>
}

function UsernameEditor({member,busy,save}:{member?:TeamSnapshot['members'][number];busy:boolean;save:(username:string)=>Promise<void>}) {
  const [username,setUsername]=useState(member?.username ?? '')
  useEffect(()=>setUsername(member?.username ?? ''),[member?.username])
  return <form className="team-inline" onSubmit={e=>{e.preventDefault();void save(username.trim())}}>
    <label>Your username<input required minLength={2} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9_.-]{1,31}" autoComplete="username" value={username} disabled={busy} placeholder={memberName(member)} onChange={e=>setUsername(e.target.value)}/></label>
    <button className="button secondary" disabled={busy}>Save username</button>
    <p>Used for your task and node assignments in this team. Use 2–32 letters, numbers, dots, underscores or hyphens.</p>
  </form>
}
