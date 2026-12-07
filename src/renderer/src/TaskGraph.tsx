import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  CircleStop,
  GitBranch,
  LoaderCircle,
  Plus,
  RefreshCw,
  Settings2,
  Save,
  ShieldCheck,
  Trash2,
  UserRound,
  TriangleAlert,
  Clock3,
  Play,
  X,
} from 'lucide-react'
import {
  makeWorkflowNode,
  type GraphDocument,
  type GraphSnapshot,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeType,
} from '../../shared/graph'
import {
  resolveNodeModel,
  validateGraph,
  validateTopology,
} from '../../shared/graph-validation'
import type { AgentProfile, CatalogSnapshot } from '../../shared/catalog'
import { effortSchema, type Effort, ModelOption } from '../../shared/contracts'
import type { ProjectModelDefaults } from '../../shared/model-settings'
import { terminalAttentionLabel } from '../../shared/terminal'
import { useCatalog } from './catalog-store'
import { SkillSelector } from './components/CatalogSelectors'
import { refreshDiagnostics, unwrap, useAppStore } from './store'
import { useWorkspaceStore } from './workspace-store'
import { executionAction, useExecutionSnapshot } from './execution-store'
import { readGraphView, writeGraphView } from './graph-view'
import { NodeWorkspace, nodeStatus } from './NodeWorkspace'
import { ReviewPanel, WorkflowControls } from './WorkflowControls'
import { ManagerChat } from './ManagerChat'
import { TimedUndoButton } from './components/Modal'
import { GraphTeamAssignment, useGraphTeam, GraphTaskAssignment } from './GraphTeamAssignment'
import { memberName, nodeAssignment } from '../../shared/team-permissions'
import {
  workflowStatusLabel,
  type WorkflowNodeStatus,
} from '../../shared/workflow'

const kinds = {
  start: { label: 'Start', icon: GitBranch, color: 'var(--success)' },
  agent: { label: 'Agent task', icon: Bot, color: 'var(--accent)' },
  review: { label: 'Human review', icon: UserRound, color: 'var(--warning)' },
  end: { label: 'End', icon: CircleStop, color: 'var(--text-secondary)' },
}
type CanvasNode = Node<
  {
    node: WorkflowNode
    subtitle: string
    issueCount: number
    status: WorkflowNodeStatus
    attention?: string
    assignee?: string
  },
  'workflow'
>
function WorkflowCard({
  data,
  selected,
  isConnectable,
}: NodeProps<CanvasNode>) {
  const { node } = data
  const kind = kinds[node.type],
    Icon = kind.icon
  const StatusIcon =
    data.attention
      ? TriangleAlert
      : data.status === 'completed'
        ? Check
        : data.status === 'failed'
          ? TriangleAlert
          : data.status === 'running'
            ? LoaderCircle
            : data.status === 'ready'
              ? Play
              : Clock3
  return (
    <div
      className={`workflow-node ${node.type} state-${data.status} ${data.attention ? 'requires-attention' : ''} ${selected ? 'selected' : ''} ${data.issueCount ? 'has-issues' : ''}`}
    >
      {node.type !== 'start' && (
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={isConnectable}
        />
      )}
      <div className="workflow-node-type">
        <Icon size={14} />
        {kind.label}
        <span>{data.issueCount ? `${data.issueCount} to fix` : null}</span>
      </div>
      <strong>{node.data.title || 'Untitled node'}</strong>
      <p>{data.subtitle}</p>
      {data.assignee && <div className="workflow-node-assignee"><UserRound size={12}/><span>{data.assignee}</span></div>}
      <div className="workflow-node-state" role="status">
        <StatusIcon
          size={12}
          className={!data.attention && data.status === 'running' ? 'spin' : ''}
        />
        {data.attention ? 'Attention required' : workflowStatusLabel[data.status]}
      </div>
      {data.attention && <div className="workflow-node-attention-detail">{data.attention}</div>}
      {node.type !== 'end' && (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable={isConnectable}
        />
      )}
    </div>
  )
}
const nodeTypes = { workflow: WorkflowCard }

export function TaskGraphPage() {
  const { projectId, taskId } = useParams()
  if (!projectId || !taskId) return null
  return (
    <ReactFlowProvider key={`${projectId}:${taskId}`}>
      <GraphEditor projectId={projectId} taskId={taskId} />
    </ReactFlowProvider>
  )
}

function GraphEditor({
  projectId,
  taskId,
}: {
  projectId: string
  taskId: string
}) {
  const [saved, setSaved] = useState<GraphSnapshot>()
  const [draft, setDraft] = useState<GraphDocument>()
  const [selectedNode, setSelectedNode] = useState<string>()
  const [selectedEdge, setSelectedEdge] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [panelTab, setPanelTab] = useState<'step' | 'workflow'>('workflow')
  const team = useGraphTeam(projectId, taskId)
  useEffect(() => {
    setPanelTab(selectedNode || selectedEdge ? 'step' : 'workflow')
  }, [selectedNode, selectedEdge])
  useEffect(() => {
    // Informational notices fade on their own instead of lingering.
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 8000)
    return () => window.clearTimeout(timer)
  }, [notice])
  const [connectionError, setConnectionError] = useState('')
  const [externalChange, setExternalChange] = useState(false)
  const [openNode, setOpenNode] = useState<string>()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedNode = searchParams.get('node')
  useEffect(() => {
    if (!saved || !requestedNode) return
    const node = saved.document.nodes.find((node) => node.id === requestedNode)
    if (!node) return
    setSelectedNode(node.id)
    setSelectedEdge(undefined)
    setOpenNode(node.type === 'agent' ? node.id : undefined)
  }, [saved?.task.id, requestedNode, location.key])
  const [view, setView] = useState(() => readGraphView({ projectId, taskId }))
  useEffect(
    () => writeGraphView({ projectId, taskId }, view),
    [projectId, taskId, view],
  )
  const { snapshot: execution, refresh: refreshExecution } =
    useExecutionSnapshot(
      { projectId, taskId },
      (api) => api.getTask({ projectId, taskId }),
      `${projectId}:${taskId}`,
    )
  const taskActive = execution?.active?.taskId === taskId
  const workflow = execution?.workflow
  // React Flow measurements are view state. Retain them across controlled-node
  // updates without storing library-specific fields in the graph document.
  const [measurements, setMeasurements] = useState<
    Record<string, { width: number; height: number }>
  >({})
  const { snapshot: catalog } = useCatalog(projectId)
  const models = useAppStore((state) => state.state?.diagnostics?.models)
  const task = useWorkspaceStore((state) =>
    state.snapshot?.tasks.find((task) => task.id === taskId),
  )
  const project = useWorkspaceStore((state) =>
    state.snapshot?.projects.find((project) => project.id === projectId),
  )
  const flow = useReactFlow<CanvasNode>()
  const dirty =
    !!draft && JSON.stringify(draft) !== JSON.stringify(saved?.document)
  const refs = useRef({ saved, draft, dirty, alive: true })
  refs.current = { saved, draft, dirty, alive: true }
  const requestNumber = useRef(0)
  const refresh = useCallback(
    async (discard = false) => {
      const request = ++requestNumber.current
      try {
        const api = window.constella?.graphs
        if (!api)
          throw new Error(
            'The graph bridge is unavailable. Quit Electron and restart npm run dev.',
          )
        const next = await unwrap(api.get({ projectId, taskId }))
        if (!refs.current.alive || request !== requestNumber.current) return
        if (discard || !refs.current.draft || !refs.current.dirty) {
          setSaved(next)
          setDraft(next.document)
          setExternalChange(false)
        } else if (next.revision !== refs.current.saved?.revision)
          setExternalChange(true)
        else setSaved(next)
      } catch (error) {
        if (!useAppStore.getState().error)
          useAppStore.getState().setError({
            code: 'GRAPH_LOAD',
            message: String(error),
            hint: 'Open this graph from its project board and retry.',
          })
      } finally {
        if (refs.current.alive) setLoading(false)
      }
    },
    [projectId, taskId],
  )
  useEffect(() => {
    refs.current.alive = true
    void refresh()
    const unsubscribe = window.constella?.graphs?.onChange((identity) => {
      if (identity.projectId === projectId && identity.taskId === taskId)
        void refresh()
    })
    return () => {
      refs.current.alive = false
      requestNumber.current++
      unsubscribe?.()
    }
  }, [refresh, projectId, taskId])
  useEffect(() => {
    if (catalog) void refresh()
  }, [catalog?.revision, task?.revision, project?.revision, models, refresh])
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => {
      if (refs.current.dirty) event.preventDefault()
    }
    const preventNavigation = (event: MouseEvent) => {
      const link =
        event.target instanceof Element ? event.target.closest('a') : null
      if (
        refs.current.dirty &&
        link?.hash &&
        link.hash !== location.hash &&
        !event.metaKey &&
        !event.ctrlKey
      ) {
        event.preventDefault()
        event.stopPropagation()
        setNotice('Save your draft or reload the saved graph before leaving.')
      }
    }
    window.addEventListener('beforeunload', prevent)
    document.addEventListener('click', preventNavigation, true)
    return () => {
      window.removeEventListener('beforeunload', prevent)
      document.removeEventListener('click', preventNavigation, true)
    }
  }, [])
  const validation = useMemo(
    () =>
      draft && catalog
        ? validateGraph(draft, {
            project: project ?? saved?.project,
            catalog,
            models: models ?? [],
            archived: !!(task?.archivedAt ?? saved?.task.archivedAt),
          })
        : undefined,
    [
      draft,
      catalog,
      models,
      saved?.task.archivedAt,
      task?.archivedAt,
      project,
      saved?.project,
    ],
  )
  const editable =
    !busy &&
    !taskActive &&
    !!catalog &&
    !(task?.archivedAt ?? saved?.task.archivedAt)
  const runBlockers = [
    ...(dirty
      ? [
          'There are unsaved graph changes. Return to the graph and click Save graph.',
        ]
      : []),
    ...(externalChange
      ? [
          'A newer graph revision is saved. Reload the saved graph before running this node.',
        ]
      : []),
    ...(!validation
      ? ['Graph settings are still loading.']
      : validation.issues.map((issue) => {
          const title = draft?.nodes.find((node) => node.id === issue.nodeId)
            ?.data.title
          return title && !issue.message.includes(title)
            ? `${title}: ${issue.message}`
            : issue.message
        })),
  ]
  const node = draft?.nodes.find((node) => node.id === selectedNode)
  const edge = draft?.edges.find((edge) => edge.id === selectedEdge)
  function runtimeStatus(node: WorkflowNode): WorkflowNodeStatus {
    const state = workflow?.nodes[node.id]
    const previous = execution?.nodeStates.find(
      (state) => state.nodeId === node.id,
    )
    if (!workflow?.startedAt && node.type === 'agent' && previous)
      return previous.status === 'completed'
        ? 'awaiting-acceptance'
        : previous.status === 'failed'
          ? 'failed'
          : previous.status === 'cancelled'
            ? 'stopped'
            : previous.status === 'interrupted'
              ? 'interrupted'
              : 'running'
    return state?.status ?? 'pending'
  }
  function inspect(id: string) {
    setSelectedNode(id)
    setSelectedEdge(undefined)
    const node = saved?.document.nodes.find((node) => node.id === id)
    if (node?.type === 'agent') setOpenNode(id)
  }
  function attentionReason(node: WorkflowNode) {
    const previous = execution?.nodeStates.find((state) => state.nodeId === node.id)
    if (previous?.status === 'running' && previous.attention)
      return terminalAttentionLabel[previous.attention]
    const status = runtimeStatus(node)
    if (status === 'awaiting-acceptance' || status === 'waiting-review')
      return workflowStatusLabel[status]
  }
  const canvasNodes: CanvasNode[] = (draft?.nodes ?? []).map((node) => ({
    id: node.id,
    type: 'workflow',
    position: view.positions[node.id] ?? node.position,
    measured: measurements[node.id],
    selected: node.id === selectedNode,
    data: {
      node,
      status: runtimeStatus(node),
      attention: attentionReason(node),
      assignee: team.state?.user && team.project?.execution_mode === 'distributed' && team.task && ['agent', 'review'].includes(node.type)
        ? memberName(team.state.members.find(m => m.organization_id === team.project!.organization_id && m.user_id === nodeAssignment(team.state!, team.task!.id, node.id)?.assignee_id)) ?? 'Unassigned'
        : undefined,
      subtitle:
        node.type === 'agent'
          ? (catalog?.profiles.find(
              (profile) => profile.id === node.data.profileId,
            )?.name ??
              (node.data.profileId ? 'Unavailable profile' : 'Default agent')) +
            (!attentionReason(node) && execution?.nodeStates.find((state) => state.nodeId === node.id)
              ? ` · ${nodeStatus(execution.nodeStates.find((state) => state.nodeId === node.id)!.status)}`
              : '')
          : node.type === 'review'
            ? 'Waits for your decision'
            : node.type === 'start'
              ? 'Workflow entry point'
              : 'All required work accepted',
      issueCount:
        validation?.issues.filter((issue) => issue.nodeId === node.id).length ??
        0,
    },
  }))
  const canvasEdges: Edge[] = (draft?.edges ?? []).map((edge) => ({
    ...edge,
    selected: edge.id === selectedEdge,
    type: 'smoothstep',
    animated: workflow?.nodes[edge.source]?.status === 'running',
    markerEnd: { type: MarkerType.ArrowClosed },
    style:
      workflow?.nodes[edge.source]?.status === 'completed'
        ? { stroke: 'var(--success)' }
        : workflow?.nodes[edge.source]?.status === 'failed'
          ? { stroke: 'var(--danger)', strokeDasharray: '5 4' }
          : undefined,
    ariaLabel: `Connection from ${draft?.nodes.find((node) => node.id === edge.source)?.data.title} to ${draft?.nodes.find((node) => node.id === edge.target)?.data.title}`,
  }))
  function edit(update: (document: GraphDocument) => GraphDocument) {
    if (!editable) return
    setDraft((current) => (current ? update(current) : current))
    setNotice('')
  }
  function updateNode(next: WorkflowNode) {
    edit((document) => ({
      ...document,
      nodes: document.nodes.map((node) => (node.id === next.id ? next : node)),
    }))
  }
  function removeNode(id: string) {
    edit((document) => ({
      ...document,
      nodes: document.nodes.filter((node) => node.id !== id),
      edges: document.edges.filter(
        (edge) => edge.source !== id && edge.target !== id,
      ),
    }))
    setSelectedNode(undefined)
    setSelectedEdge(undefined)
  }
  function connect(connection: Connection, replacing?: string) {
    if (!draft || !editable) return
    if (!replacing && draft.edges.length >= 400) {
      setConnectionError('A workflow can have at most 400 connections.')
      return
    }
    const edge: WorkflowEdge = {
      id: replacing ?? crypto.randomUUID(),
      source: connection.source,
      target: connection.target,
    }
    const next = {
      ...draft,
      edges: [...draft.edges.filter((edge) => edge.id !== replacing), edge],
    }
    const result = validateTopology(next)
    if (!result.canSave) {
      setConnectionError(
        result.issues
          .filter((issue) => issue.blocksSave)
          .map((issue) => issue.message)
          .join(' '),
      )
      return
    }
    edit(() => next)
    setConnectionError('')
    setSelectedEdge(edge.id)
    setSelectedNode(undefined)
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setNotice('')
    useAppStore.getState().setError(undefined)
    try {
      await action()
    } catch (error) {
      if (!useAppStore.getState().error)
        useAppStore.getState().setError({
          code: 'GRAPH',
          message: String(error),
          hint: 'Your draft is retained. Check the graph and retry.',
        })
    } finally {
      if (refs.current.alive) setBusy(false)
    }
  }
  async function save() {
    if (!draft || !saved) return
    await perform(async () => {
      const next = await unwrap(
        window.constella!.graphs.save({
          projectId,
          taskId,
          expectedRevision: saved.revision,
          commandId: crypto.randomUUID(),
          document: {
            ...draft,
            nodes: draft.nodes.map((node) => ({
              ...node,
              position: view.positions[node.id] ?? node.position,
            })),
            viewport: flow.getViewport(),
          },
        }),
      )
      if (!refs.current.alive) return
      setSaved(next)
      setDraft(next.document)
      setExternalChange(false)
      setNotice(`Graph saved · revision ${next.revision}`)
    })
  }
  async function prepare() {
    if (!saved || dirty) return
    await perform(async () => {
      const result = await unwrap(
        window.constella!.graphs.prepareStart({
          projectId,
          taskId,
          expectedRevision: saved.revision,
        }),
      )
      if (!refs.current.alive) return
      setNotice(
        `Revision ${result.revision} passed readiness checks. Select an agent and click Run node, or start the workflow.`,
      )
      await refresh()
    })
  }
  function addNode(type: WorkflowNodeType) {
    const center = flow.screenToFlowPosition({
      x: window.innerWidth * 0.52,
      y: window.innerHeight * 0.47,
    })
    const next = makeWorkflowNode(type, crypto.randomUUID(), {
      x: Math.round(center.x),
      y: Math.round(center.y),
    })
    edit((document) => ({ ...document, nodes: [...document.nodes, next] }))
    setSelectedNode(next.id)
    setSelectedEdge(undefined)
  }
  const blockedParents =
    node?.type === 'agent' && workflow
      ? (draft?.edges
          .filter((edge) => edge.target === node.id)
          .map((edge) => workflow.nodes[edge.source])
          .filter(
            (parent) =>
              !parent ||
              (!(parent.status === 'completed' && parent.acceptanceId) &&
                !(parent.type === 'start' && !workflow.startedAt)),
          ) ?? [])
      : []
  const nodeRunReason =
    runBlockers[0] ??
    (blockedParents.length
      ? `Waiting for completed and accepted prerequisites: ${blockedParents.map((parent) => parent?.title ?? 'Unknown node').join(', ')}.`
      : execution?.activeRuns?.some((active) => active.nodeId === node?.id)
        ? 'This agent is already running.'
        : execution?.persistenceError?.message)
  async function runSelectedNode() {
    if (node?.type !== 'agent' || !saved || nodeRunReason) return
    const selected = node
    await perform(async () => {
      const identity = { projectId, taskId, nodeId: selected.id }
      const current = await executionAction((api) => api.get(identity))
      const last = current.runs.at(-1)
      const mode = !last
        ? 'run'
        : ['failed', 'cancelled', 'interrupted'].includes(last.status)
          ? 'retry'
          : current.threadId
            ? 'followup'
            : 'restart'
      await executionAction((api) =>
        api.start({
          ...identity,
          expectedGraphRevision: saved.revision,
          mode,
          ...(mode === 'followup' ? { message: selected.data.prompt } : {}),
        }),
      )
      setOpenNode(selected.id)
      await refreshExecution()
    })
  }
  if (!draft || !saved)
    return (
      <main className="graph-loading">
        <LoaderCircle size={22} className={loading ? 'spin' : ''} />
        <p>
          {loading ? 'Opening task graph…' : 'The graph could not be opened.'}
        </p>
        <button className="button secondary" onClick={() => void refresh()}>
          Retry
        </button>
        <Link to={`/projects/${projectId}`}>Back to board</Link>
      </main>
    )
  return (
    <main className="graph-page">
      <header className="graph-heading">
        <div>
          <Link
            className="graph-back"
            to={`/projects/${projectId}`}
            onClick={(event) => {
              if (dirty) {
                event.preventDefault()
                setNotice(
                  'Save your draft or reload the saved graph before leaving.',
                )
              }
            }}
          >
            <ArrowLeft size={13} />
            {saved.project.name} / Board
          </Link>
          <h1>{saved.task.title}</h1>
          <p>
            Task workflow <span>·</span> Revision {saved.revision}{' '}
            <span>·</span>{' '}
            {dirty
              ? 'Unsaved draft'
              : saved.prepared
                ? 'Readiness checked'
                : 'Saved on this device'}
          </p>
        </div>
        <div className="graph-actions">
          <Link
            className="button secondary"
            to={`/projects/${projectId}?settings=1`}
            title="Open this project's settings"
            onClick={(event) => {
              if (dirty) {
                event.preventDefault()
                setNotice('Save your changes or discard them before leaving.')
              }
            }}
          >
            <Settings2 size={14} />
            Project settings
          </Link>
          <ManagerChat
            projectId={projectId}
            taskId={taskId}
            selectedNodeId={
              saved.document.nodes.some((node) => node.id === selectedNode)
                ? selectedNode
                : undefined
            }
            blockedReason={
              dirty
                ? 'Save your graph draft or discard it before asking the manager to edit.'
                : undefined
            }
          />
          {dirty ? (
            <>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() => void refresh(true)}
                title="Throw away your edits and load the saved graph"
              >
                <RefreshCw size={14} />
                Discard changes
              </button>
              <button
                className="button primary"
                disabled={!editable || !validation?.canSave}
                onClick={() => void save()}
              >
                <Save size={14} />
                Save changes
              </button>
            </>
          ) : (
            !saved.prepared &&
            (!workflow || workflow.phase === 'idle') && (
              <button
                className="button secondary"
                disabled={busy || externalChange || !validation?.valid}
                onClick={() => void prepare()}
                title="Optional: double-check agents, skills and settings before starting"
              >
                {busy ? (
                  <LoaderCircle size={14} className="spin" />
                ) : (
                  <ShieldCheck size={14} />
                )}
                Check setup
              </button>
            )
          )}
        </div>
      </header>
      <WorkflowControls
        workflow={workflow}
        graphRevision={saved.revision}
        blocked={dirty || !validation?.valid || externalChange || taskActive}
        onInspect={inspect}
        worktreeReady={execution?.worktree?.state === 'ready'}
      />
      {(notice || externalChange || saved.task.archivedAt || taskActive) && (
        <div className="graph-notice" role="status">
          {taskActive
            ? 'A node is active in this task. Graph editing is paused until its attempt settles.'
            : externalChange
              ? 'A newer graph revision is saved. Your draft is retained; reload to review the saved version.'
              : saved.task.archivedAt
                ? 'This task is archived. Restore it on the board to edit its graph.'
                : notice}
        </div>
      )}
      <div className="graph-workspace">
        <section className="graph-surface" aria-label="Workflow graph editor">
          <div className="graph-palette">
            <span>Add a step</span>
            {(Object.keys(kinds) as WorkflowNodeType[]).map((type) => {
              const Icon = kinds[type].icon
              return (
                <button
                  key={type}
                  disabled={
                    !editable ||
                    draft.nodes.length >= 100 ||
                    ((type === 'start' || type === 'end') &&
                      draft.nodes.some((node) => node.type === type))
                  }
                  onClick={() => addNode(type)}
                >
                  <Icon size={14} />
                  {kinds[type].label}
                  <Plus size={11} />
                </button>
              )
            })}
          </div>
          <div className="graph-canvas">
            <ReactFlow<CanvasNode>
              nodes={canvasNodes}
              edges={canvasEdges}
              nodeTypes={nodeTypes}
              defaultViewport={view.viewport ?? draft.viewport}
              minZoom={0.1}
              maxZoom={2.5}
              colorMode="light"
              nodesDraggable
              nodesConnectable={!!editable}
              edgesReconnectable={!!editable}
              deleteKeyCode={null}
              onNodesChange={(changes) => {
                const dimensions = changes.filter(
                  (change) => change.type === 'dimensions' && change.dimensions,
                )
                if (dimensions.length)
                  setMeasurements((current) => {
                    const next = { ...current }
                    for (const change of dimensions)
                      if (change.type === 'dimensions' && change.dimensions)
                        next[change.id] = change.dimensions
                    return next
                  })
                if (changes.some((change) => change.type === 'position'))
                  setView((current) => {
                    const positions = { ...current.positions }
                    for (const change of changes)
                      if (change.type === 'position' && change.position)
                        positions[change.id] = change.position
                    return { ...current, positions }
                  })
              }}
              onMoveEnd={(_, viewport) =>
                setView((current) => ({ ...current, viewport }))
              }
              onNodeClick={(_, node) => {
                setSelectedNode(node.id)
                setSelectedEdge(undefined)
              }}
              onEdgeClick={(_, edge) => {
                setSelectedEdge(edge.id)
                setSelectedNode(undefined)
              }}
              onPaneClick={() => {
                setSelectedNode(undefined)
                setSelectedEdge(undefined)
              }}
              onConnect={(connection) => connect(connection)}
              onReconnect={(edge, connection) => connect(connection, edge.id)}
              onInit={(instance) => {
                if (saved.revision === 1 && !view.viewport)
                  void instance.fitView({ padding: 0.2, maxZoom: 1 })
              }}
              proOptions={{ hideAttribution: true }}
            >
              <Background color="var(--line-strong)" gap={22} size={1} />
              <Controls showInteractive={false} />
            </ReactFlow>
            <div className="graph-canvas-tip">
              Drag to move · Drag from a dot to connect · Click a step to edit it
            </div>
            {connectionError && (
              <div className="graph-connection-error" role="alert">
                <span>{connectionError}</span>
                <button
                  className="icon-button"
                  aria-label="Dismiss connection error"
                  onClick={() => setConnectionError('')}
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
          <section className="graph-validation" aria-label="Graph validation">
            <header>
              <strong>
                {validation?.valid
                  ? 'Graph is valid'
                  : `${validation?.issues.length ?? '…'} items to resolve`}
              </strong>
              <span>
                {dirty
                  ? 'Save before checking readiness'
                  : 'Select an agent to open its conversation'}
              </span>
            </header>
            {validation?.issues.length ? (
              <ul>
                {validation.issues.map((issue, index) => (
                  <li key={`${issue.code}:${index}`}>
                    <button
                      onClick={() => {
                        setSelectedNode(issue.nodeId)
                        setSelectedEdge(issue.edgeId)
                        if (issue.nodeId)
                          void flow.fitView({
                            nodes: [{ id: issue.nodeId }],
                            maxZoom: 1,
                            duration: 200,
                          })
                      }}
                    >
                      <span className={issue.blocksSave ? 'hard-issue' : ''}>
                        {issue.blocksSave ? 'Fix' : 'Draft'}
                      </span>
                      {issue.message}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                Every node is on a path from Start to End. Current assignments
                are valid.
              </p>
            )}
          </section>
        </section>
        <aside className="graph-details" aria-label="Node details">
          <header>
            <div>
              <span className="panel-kicker">
                {node ? kinds[node.type].label : edge ? 'Connection' : 'Overview'}
              </span>
              <h2>
                {node
                  ? node.data.title || kinds[node.type].label
                  : edge
                    ? 'Connection'
                    : 'Your workflow'}
              </h2>
            </div>
          </header>
          <div className="panel-tabs" role="tablist" aria-label="Panel">
            <button
              type="button"
              role="tab"
              aria-selected={panelTab === 'step'}
              className={panelTab === 'step' ? 'selected' : ''}
              disabled={!node && !edge}
              title={!node && !edge ? 'Click a step on the canvas' : undefined}
              onClick={() => setPanelTab('step')}
            >
              Step
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelTab === 'workflow'}
              className={panelTab === 'workflow' ? 'selected' : ''}
              onClick={() => setPanelTab('workflow')}
            >
              Workflow <span>{draft.nodes.length}</span>
            </button>
          </div>
          <GraphTaskAssignment team={team} blocked={busy || dirty || externalChange} />
          {panelTab === 'step' && node && ['agent', 'review'].includes(node.type) && (
            <GraphTeamAssignment key={node.id} team={team} node={node} projectId={projectId}
              blocked={busy || dirty || externalChange || !!(task?.archivedAt ?? saved.task.archivedAt)} />
          )}
          {panelTab === 'step' && node?.type === 'review' && workflow && (
            <ReviewPanel
              key={`review:${node.id}`}
              workflow={workflow}
              nodeId={node.id}
              onInspect={inspect}
              disabled={runBlockers.length > 0}
              worktreeReady={execution?.worktree?.state === 'ready'}
            />
          )}
          {panelTab === 'step' && node?.type === 'agent' && (
            <div className="graph-node-work">
              <button
                className={`button ${
                  workflow?.nodes[node.id]?.status === 'completed' ||
                  workflow?.integration?.status === 'integrated'
                    ? 'secondary'
                    : 'primary'
                } graph-run-node`}
                disabled={
                  busy ||
                  !!nodeRunReason ||
                  !execution ||
                  !saved.document.nodes.some((item) => item.id === node.id)
                }
                title={
                  nodeRunReason ??
                  'Run only this node using its saved settings. Other ready nodes wait for you.'
                }
                onClick={() => void runSelectedNode()}
              >
                {workflow?.nodes[node.id]?.status === 'completed' ||
                workflow?.integration?.status === 'integrated' ? (
                  <>
                    <RefreshCw size={14} />
                    Run again
                  </>
                ) : (
                  <>
                    <Play size={14} />
                    Run this step
                  </>
                )}
              </button>
              <button
                className="button secondary"
                disabled={
                  !saved.document.nodes.some((item) => item.id === node.id)
                }
                onClick={() => setOpenNode(node.id)}
              >
                <Bot size={14} />
                Conversation & runs
              </button>
              <p>
                {!saved.document.nodes.some((item) => item.id === node.id)
                  ? 'Save your changes first.'
                  : (nodeRunReason ??
                    (workflow?.nodes[node.id]?.status === 'completed' ||
                    workflow?.integration?.status === 'integrated'
                      ? 'This step is finished. Running it again redoes the work, and you’ll need to review it again.'
                      : 'Run just this step, or open its conversation.'))}
              </p>
            </div>
          )}
          {panelTab === 'step' && node && catalog ? (
            <details
              key={`edit:${node.id}`}
              className="step-edit"
              open={
                node.type === 'agent' && (!workflow || workflow.phase === 'idle')
                  ? true
                  : undefined
              }
            >
              <summary>Edit this step</summary>
              <NodeSettings
                key={`settings:${node.id}`}
                node={node}
                catalog={catalog}
                models={models ?? []}
                project={project ?? saved.project}
                disabled={!editable}
                onChange={updateNode}
                onRemove={() => removeNode(node.id)}
              />
            </details>
          ) : panelTab === 'step' && edge ? (
            <div className="graph-settings">
              <EdgeSettings
                key={edge.id}
                edge={edge}
                nodes={draft.nodes}
                disabled={!editable}
                onChange={(connection) => connect(connection, edge.id)}
                onRemove={() => {
                  edit((document) => ({
                    ...document,
                    edges: document.edges.filter((item) => item.id !== edge.id),
                  }))
                  setSelectedEdge(undefined)
                }}
              />
            </div>
          ) : panelTab === 'step' ? null : (
            <div className="graph-settings">
              <p className="graph-intro">
                Click a step on the canvas to edit it.
              </p>
              <details className="graph-task-brief">
                <summary>Task brief</summary>
                <p>{saved.task.description || 'No description yet.'}</p>
                {saved.task.acceptanceCriteria && (
                  <>
                    <strong>Acceptance criteria</strong>
                    <p>{saved.task.acceptanceCriteria}</p>
                  </>
                )}
              </details>
            </div>
          )}
          {panelTab === 'workflow' && (
          <div className="graph-structure">
            <h3>
              Nodes <span>{draft.nodes.length}</span>
            </h3>
            {draft.nodes.map((node) => {
              const Icon = kinds[node.type].icon
              return (
                <button
                  key={node.id}
                  className={node.id === selectedNode ? 'selected' : ''}
                  onClick={() => {
                    setSelectedNode(node.id)
                    setSelectedEdge(undefined)
                    void flow.fitView({
                      nodes: [{ id: node.id }],
                      maxZoom: 1,
                      duration: 200,
                    })
                  }}
                >
                  <Icon size={13} />
                  <span>{node.data.title || 'Untitled node'}</span>
                  <small>{kinds[node.type].label}</small>
                </button>
              )
            })}
            <h3>
              Connections <span>{draft.edges.length}</span>
            </h3>
            {draft.edges.map((edge) => (
              <button
                key={edge.id}
                className={edge.id === selectedEdge ? 'selected' : ''}
                onClick={() => {
                  setSelectedEdge(edge.id)
                  setSelectedNode(undefined)
                }}
              >
                <span>
                  {
                    draft.nodes.find((node) => node.id === edge.source)?.data
                      .title
                  }
                </span>
                <ArrowRight size={12} />
                <span>
                  {
                    draft.nodes.find((node) => node.id === edge.target)?.data
                      .title
                  }
                </span>
              </button>
            ))}
            <ConnectionForm
              nodes={draft.nodes}
              disabled={!editable || draft.edges.length >= 400}
              onConnect={(connection) => connect(connection)}
            />
          </div>
          )}
        </aside>
      </div>
      {(() => {
        const node = saved.document.nodes.find((node) => node.id === openNode)
        return node?.type === 'agent' ? (
          <NodeWorkspace
            key={node.id}
            graph={saved}
            node={node}
            runBlockers={runBlockers}
            onClose={() => {
              setOpenNode(undefined)
              if (requestedNode) {
                const next = new URLSearchParams(searchParams)
                next.delete('node')
                setSearchParams(next, { replace: true })
              }
            }}
          />
        ) : null
      })()}
    </main>
  )
}

function NodeSettings({
  node,
  catalog,
  models,
  project,
  disabled,
  onChange,
  onRemove,
}: {
  node: WorkflowNode
  catalog: CatalogSnapshot
  models: ModelOption[]
  project: ProjectModelDefaults
  disabled: boolean
  onChange: (node: WorkflowNode) => void
  onRemove: () => void
}) {
  const profile =
    node.type === 'agent'
      ? catalog.profiles.find((profile) => profile.id === node.data.profileId)
      : undefined
  return (
    <div className="graph-settings">
      <fieldset disabled={disabled}>
        <label htmlFor="graph-node-title">Title</label>
        <input
          id="graph-node-title"
          maxLength={180}
          value={node.data.title}
          onChange={(event) => {
            const next = structuredClone(node)
            next.data.title = event.target.value
            onChange(next)
          }}
        />
        {node.type === 'agent' && (
          <>
            <label htmlFor="graph-node-profile">Agent profile (optional)</label>
            <select
              id="graph-node-profile"
              value={node.data.profileId ?? ''}
              onChange={(event) =>
                onChange({
                  ...node,
                  data: { ...node.data, profileId: event.target.value || null },
                })
              }
            >
              <option value="">Default agent</option>
              {node.data.profileId && (!profile || profile.removedAt) && (
                <option value={node.data.profileId}>Unavailable profile</option>
              )}
              {catalog.profiles
                .filter((profile) => !profile.removedAt)
                .map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name} · {profile.projectId ? 'Project' : 'Global'}
                  </option>
                ))}
            </select>
            {!node.data.profileId && (
              <p className="helper">
                Default agent adds no custom role or profile skills. It uses
                your task and project context, including the project's model and
                effort defaults unless overridden below.
              </p>
            )}
            <Link
              className="graph-catalog-link"
              to={`/agents?project=${catalog.projectId}`}
            >
              Manage agent profiles <ArrowRight size={11} />
            </Link>
            {profile && (
              <details className="graph-inherited">
                <summary>Profile instructions & style guide</summary>
                <pre>{profile.roleInstructions}</pre>
                {profile.styleGuide && <pre>{profile.styleGuide}</pre>}
              </details>
            )}
            <label htmlFor="graph-node-prompt">Initial prompt</label>
            <textarea
              id="graph-node-prompt"
              rows={6}
              maxLength={32000}
              value={node.data.prompt}
              onChange={(event) =>
                onChange({
                  ...node,
                  data: { ...node.data, prompt: event.target.value },
                })
              }
              placeholder="What should this agent accomplish?"
            />
            <label htmlFor="graph-node-criteria">Acceptance criteria</label>
            <textarea
              id="graph-node-criteria"
              rows={4}
              maxLength={20000}
              value={node.data.acceptanceCriteria}
              onChange={(event) =>
                onChange({
                  ...node,
                  data: {
                    ...node.data,
                    acceptanceCriteria: event.target.value,
                  },
                })
              }
              placeholder="What must be true when this work is complete?"
            />
            <NodeModelFields
              node={node}
              profile={profile}
              models={models}
              project={project}
              onChange={onChange}
            />
            <label htmlFor="graph-node-acceptance">Acceptance</label>
            <select
              id="graph-node-acceptance"
              value={node.data.acceptance}
              onChange={(event) =>
                onChange({
                  ...node,
                  data: {
                    ...node.data,
                    acceptance: event.target.value as 'auto' | 'manual',
                  },
                })
              }
            >
              <option value="manual">Accept manually</option>
              <option value="auto">Auto accept successful work</option>
            </select>
            <p className="helper">
              Auto accept applies to this agent's successful result. Human
              review gates always require your decision.
            </p>
            <label>Skills</label>
            <SkillSelector
              skills={catalog.skills}
              selected={[
                ...new Set([
                  ...(profile?.skillIds ?? []),
                  ...node.data.skillIds,
                ]),
              ]}
              requiredIds={profile?.skillIds ?? []}
              onChange={(ids) =>
                onChange({
                  ...node,
                  data: {
                    ...node.data,
                    skillIds: ids.filter(
                      (id) => !profile?.skillIds.includes(id),
                    ),
                  },
                })
              }
              disabled={disabled}
            />
          </>
        )}
        {node.type === 'review' && (
          <>
            <label htmlFor="graph-review-instructions">
              Review instructions
            </label>
            <textarea
              id="graph-review-instructions"
              rows={7}
              maxLength={20000}
              value={node.data.instructions}
              onChange={(event) =>
                onChange({
                  ...node,
                  data: { ...node.data, instructions: event.target.value },
                })
              }
            />
            <div className="graph-human-note">
              <UserRound size={15} />
              <p>
                This gate requires a human to approve or request changes. It
                cannot auto accept.
              </p>
            </div>
          </>
        )}
        {node.type === 'start' && (
          <p className="helper">
            One entry point per workflow. Connect Start to the first tasks.
          </p>
        )}
        {node.type === 'end' && (
          <p className="helper">
            One finish point per workflow. End waits for every incoming
            dependency to be accepted. Integrate the accepted result to move the
            task to Done.
          </p>
        )}
        <TimedUndoButton
          className="graph-delete"
          label="Delete node & its connections"
          icon={<Trash2 size={13} />}
          pendingLabel="Deleting node"
          seconds={4}
          onConfirm={onRemove}
        />
      </fieldset>
    </div>
  )
}

function NodeModelFields({
  node,
  profile,
  models,
  project,
  onChange,
}: {
  node: Extract<WorkflowNode, { type: 'agent' }>
  profile?: AgentProfile
  models: ModelOption[]
  project: ProjectModelDefaults
  onChange: (node: WorkflowNode) => void
}) {
  const effective = resolveNodeModel(node, profile, project)
  const option = models.find((model) => model.id === effective.model)
  const modelValue =
    node.data.model === undefined
      ? '__inherit__'
      : (node.data.model ?? '__default__')
  const effortValue =
    node.data.effort === undefined
      ? '__inherit__'
      : (node.data.effort ?? '__default__')
  return (
    <>
      <label htmlFor="graph-node-model">Model</label>
      <select
        id="graph-node-model"
        value={modelValue}
        onChange={(event) =>
          onChange({
            ...node,
            data: {
              ...node.data,
              model:
                event.target.value === '__inherit__'
                  ? undefined
                  : event.target.value === '__default__'
                    ? null
                    : event.target.value === '__custom__'
                      ? 'custom-model'
                      : event.target.value,
              effort: undefined,
            },
          })
        }
      >
        <option value="__inherit__">
          Inherit agent/project default (
          {profile?.model ?? project.defaultModel ?? 'configured runtime'})
        </option>
        <option value="__default__">Configured default</option>
        <option value="__custom__">Specify a model…</option>
        {node.data.model &&
          !models.some((model) => model.id === node.data.model) && (
            <option value={node.data.model}>
              {node.data.model} (CLI setting)
            </option>
          )}
        {models.map((model) => (
          <option key={model.id} value={model.id}>
            {model.name}
          </option>
        ))}
      </select>
      {node.data.model && (
        <input
          aria-label="Custom node model"
          value={node.data.model}
          maxLength={160}
          onChange={(event) =>
            onChange({
              ...node,
              data: { ...node.data, model: event.target.value },
            })
          }
        />
      )}
      <label htmlFor="graph-node-effort">Reasoning effort</label>
      <select
        id="graph-node-effort"
        value={effortValue}
        onChange={(event) =>
          onChange({
            ...node,
            data: {
              ...node.data,
              effort:
                event.target.value === '__inherit__'
                  ? undefined
                  : event.target.value === '__default__'
                    ? null
                    : (event.target.value as Effort),
            },
          })
        }
      >
        <option value="__inherit__">
          Inherit agent/project effort when model matches
        </option>
        <option value="__default__">Model default</option>
        {node.data.effort &&
          option &&
          !option.efforts.includes(node.data.effort) && (
            <option value={node.data.effort}>
              {node.data.effort} (CLI setting)
            </option>
          )}
        {(option?.efforts ?? effortSchema.options).map((effort) => (
          <option key={effort} value={effort}>
            {effort}
          </option>
        ))}
      </select>
      <p className="helper">
        Effective: {effective.model ?? 'configured default'} /{' '}
        {effective.effort ?? 'model default'}
      </p>
      <button
        className="graph-catalog-link"
        type="button"
        onClick={() => void refreshDiagnostics()}
      >
        <RefreshCw size={11} />
        Refresh model options
      </button>
    </>
  )
}

function EdgeSettings({
  edge,
  nodes,
  disabled,
  onChange,
  onRemove,
}: {
  edge: WorkflowEdge
  nodes: WorkflowNode[]
  disabled: boolean
  onChange: (connection: Connection) => void
  onRemove: () => void
}) {
  return (
    <fieldset disabled={disabled}>
      <p className="helper">
        The target waits for the source to complete and be accepted. Multiple
        incoming edges require all predecessors.
      </p>
      <label htmlFor="graph-edge-source">From</label>
      <select
        id="graph-edge-source"
        value={edge.source}
        onChange={(event) =>
          onChange({
            source: event.target.value,
            target: edge.target,
            sourceHandle: null,
            targetHandle: null,
          })
        }
      >
        {nodes
          .filter((node) => node.type !== 'end')
          .map((node) => (
            <option key={node.id} value={node.id}>
              {node.data.title || 'Untitled node'}
            </option>
          ))}
      </select>
      <label htmlFor="graph-edge-target">To</label>
      <select
        id="graph-edge-target"
        value={edge.target}
        onChange={(event) =>
          onChange({
            source: edge.source,
            target: event.target.value,
            sourceHandle: null,
            targetHandle: null,
          })
        }
      >
        {nodes
          .filter((node) => node.type !== 'start')
          .map((node) => (
            <option key={node.id} value={node.id}>
              {node.data.title || 'Untitled node'}
            </option>
          ))}
      </select>
      <TimedUndoButton
        className="graph-delete"
        label="Delete connection"
        icon={<Trash2 size={13} />}
        pendingLabel="Deleting connection"
        seconds={4}
        onConfirm={onRemove}
      />
    </fieldset>
  )
}
function ConnectionForm({
  nodes,
  disabled,
  onConnect,
}: {
  nodes: WorkflowNode[]
  disabled: boolean
  onConnect: (connection: Connection) => void
}) {
  const [source, setSource] = useState(''),
    [target, setTarget] = useState('')
  return (
    <form
      className="graph-connect-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (
          nodes.some((node) => node.id === source) &&
          nodes.some((node) => node.id === target)
        )
          onConnect({ source, target, sourceHandle: null, targetHandle: null })
      }}
    >
      <fieldset disabled={disabled}>
        <label htmlFor="graph-connect-source">Add connection</label>
        <select
          id="graph-connect-source"
          value={source}
          onChange={(event) => setSource(event.target.value)}
        >
          <option value="">From…</option>
          {nodes
            .filter((node) => node.type !== 'end')
            .map((node) => (
              <option key={node.id} value={node.id}>
                {node.data.title || 'Untitled node'}
              </option>
            ))}
        </select>
        <select
          aria-label="Connection target"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        >
          <option value="">To…</option>
          {nodes
            .filter((node) => node.type !== 'start')
            .map((node) => (
              <option key={node.id} value={node.id}>
                {node.data.title || 'Untitled node'}
              </option>
            ))}
        </select>
        <button
          type="submit"
          className="button secondary"
          disabled={!source || !target || disabled}
        >
          <Plus size={12} />
          Connect
        </button>
      </fieldset>
    </form>
  )
}
