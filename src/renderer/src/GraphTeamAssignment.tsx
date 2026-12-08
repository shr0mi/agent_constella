import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { WorkflowNode } from '../../shared/graph'
import type { TeamBridge, TeamSnapshot } from '../../shared/team'
import { NodeAssignmentControl, TaskAssignmentControl } from './TeamDistributed'
import { unwrap } from './store'

export function GraphTaskAssignment({team,blocked}:{team:ReturnType<typeof useGraphTeam>;blocked:boolean}) {
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('')
  const {state,project,task,refresh}=team
  useEffect(()=>{setMessage('');setError('')},[task?.id,state?.user?.id])
  if(!state?.user || !project || !task || project.execution_mode!=='distributed')return null
  return <div className="graph-node-assignment">
    <TaskAssignmentControl state={state} task={task} busy={busy || blocked} request={async(action,payload)=>{
      if(busy || blocked)return
      setBusy(true);setMessage('');setError('')
      try{await unwrap(window.constella!.team.command({projectId:project.id,commandId:crypto.randomUUID(),action,payload}));await refresh();setMessage('Task and all nodes assigned.')}
      catch(e){setError(e instanceof Error?e.message:String(e));await refresh().catch(()=>{})}
      finally{setBusy(false)}
    }}/>
    {message && <p role="status">{message}</p>}{error && <p className="graph-assignment-error" role="alert">{error}</p>}
  </div>
}

function nodeSettings(node: WorkflowNode) {
  // Postgres JSON objects need not preserve the editor's property order.
  return JSON.stringify(node.data, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
    : value)
}

export function useGraphTeam(projectId: string, taskId: string) {
  const [state, setState] = useState<TeamSnapshot>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  async function refresh() {
    if (!window.constella?.team) throw new Error('Restart the app to load team assignments.')
    const next = await unwrap(window.constella.team.get())
    setState(next)
    setError('')
  }

  useEffect(() => {
    let alive = true, changed = false
    const api = window.constella?.team
    if (!api) { setLoading(false); return }
    const unsubscribe = api.onChange(next => {
      changed = true
      if (alive) { setState(next); setError(''); setLoading(false) }
    })
    void unwrap(api.get()).then(next => {
      if (alive && !changed) setState(next)
    }).catch(e => {
      if (alive && !changed) setError(e instanceof Error ? e.message : String(e))
    }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false; unsubscribe() }
  }, [])

  const link = state?.projectLinks?.find(p => p.localProjectId === projectId)
    ?? state?.bindings.find(b => b.localProjectId === projectId)
  const project = state?.projects.find(p => p.id === (link?.projectId ?? projectId))
  const task = state?.tasks.find(t => t.project_id === project?.id && (t.id === taskId || t.local_id === taskId))
  return { state, project, task, loading, error, refresh }
}

export function GraphTeamAssignment({ team, node, projectId, blocked }: {
  team: ReturnType<typeof useGraphTeam>
  node: WorkflowNode
  projectId: string
  blocked: boolean
}) {
  const { state, project, task, loading, error, refresh } = team
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [failure, setFailure] = useState('')
  const [organizationId, setOrganizationId] = useState('')
  const organizations = state?.organizations.filter(o => state.members.some(m =>
    m.organization_id === o.id && m.user_id === state.user?.id && m.role === 'admin')) ?? []
  const organization = organizations.find(o => o.id === organizationId) ?? organizations[0]

  useEffect(() => { setFeedback(''); setFailure('') }, [state?.user?.id, node.id])

  async function act(action: () => Promise<unknown>, message: string) {
    if (busy) return
    setBusy(true); setFeedback(''); setFailure('')
    try { await action(); await refresh(); setFeedback(message) }
    catch (e) {
      setFailure(e instanceof Error ? e.message : String(e))
      // Revision conflicts retain the assignment and reload the current owner.
      await refresh().catch(() => {})
    } finally { setBusy(false) }
  }

  function request(action: Parameters<TeamBridge['command']>[0]['action'], payload: Record<string, unknown>) {
    return act(() => unwrap(window.constella!.team.command({
      projectId: project!.id, commandId: crypto.randomUUID(), action, payload,
    })), 'Node assignment saved.')
  }

  const sharedNode = task?.graph?.nodes.find(n => n.id === node.id && n.type === node.type)
  const unpublished = !sharedNode || nodeSettings(sharedNode) !== nodeSettings(node)

  return <div className="graph-node-assignment" aria-label="Team assignment">
    {loading ? <p role="status">Loading team assignments…</p> : error ? <>
      <h3>Node assignment</h3><p role="alert">{error}</p>
      <button className="button secondary" disabled={busy} onClick={() => void act(refresh, '')}>Retry connection</button>
    </> : !state?.user ? <>
      <h3>Node assignment</h3><p>Sign in to assign this step to a teammate.</p>
      <Link className="button secondary" to="/team/signin">Sign in to your team</Link>
    </> : !project ? <>
      <h3>Node assignment</h3><p>Share this project with your team to assign its steps.</p>
      {organization ? <>
        <label>Team<select value={organization.id} disabled={busy || blocked} onChange={e => setOrganizationId(e.target.value)}>
          {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select></label>
        <button className="button secondary" disabled={busy || blocked} onClick={() => void act(() => unwrap(window.constella!.team.publish({
          organizationId: organization.id, localProjectId: projectId, targetBranch: 'faiaz', name: 'My computer', distributed: true,
        })), 'Project shared. You can now assign its nodes.')}>
          {busy ? 'Sharing project…' : 'Share project with team'}
        </button>
        <p>No Git setup needed to assign nodes. Git is connected later for coding work. Integration branch: <strong>faiaz</strong>.</p>
        {blocked && <p>Save your graph changes before sharing.</p>}
      </> : <Link className="button secondary" to="/team">Open team workspace</Link>}
    </> : project.execution_mode !== 'distributed' ? <>
      <h3>Node assignment</h3><p>Enable work from multiple computers in Team workspace to assign individual nodes.</p>
      <Link className="button secondary" to="/team">Open team workspace</Link>
    </> : !task || unpublished ? <>
      <h3>Node assignment</h3><p>Save this step, then publish its tree in Team workspace before assigning it.</p>
      <Link className="button secondary" to="/team">Open team workspace</Link>
    </> : <>
      <NodeAssignmentControl state={state} project={project} task={task} node={sharedNode!}
        busy={busy || blocked || !!task.archived_at} request={request}/>
      {blocked && <p>Save or discard your graph changes before changing assignments.</p>}
    </>}
    {feedback && <p role="status">{feedback}</p>}
    {failure && <p className="graph-assignment-error" role="alert">{failure}</p>}
  </div>
}
