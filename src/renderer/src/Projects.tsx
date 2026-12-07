import React, {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import logoUrl from '../../../docs/assets/brand/agentconstella-logo.png'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Activity,
  Archive,
  Bot,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  Minus,
  Circle,
  Clock3,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GripVertical,
  Layers3,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Target,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import type { Project, Task, TaskStatus } from '../../shared/workspace'
import { effortSchema, type Effort, type Failure } from '../../shared/contracts'
import type { WorkflowSummary } from '../../shared/workflow'
import { refreshDiagnostics, useAppStore } from './store'
import { Modal } from './components/Modal'
import { ManagerChat } from './ManagerChat'
import { ProjectIdeButton, TaskIdeButton } from './TaskReview'
import {
  refreshWorkspace,
  useWorkspaceStore,
  workspaceAction,
} from './workspace-store'
import { useCatalog } from './catalog-store'
import { useGraphTeam } from './GraphTeamAssignment'
import { BoardTaskAssignment } from './BoardTaskAssignment'

const columns: { id: TaskStatus; title: string; caption: string }[] = [
  { id: 'todo', title: 'To Do', caption: 'Planned, not started yet' },
  { id: 'doing', title: 'In progress', caption: 'Agents are working on these' },
  { id: 'done', title: 'Done', caption: 'Merged into your code' },
]

const stages = ['Plan', 'Run', 'Review', 'Merge'] as const

/** Where a task is in its life: 0 Plan · 1 Run · 2 Review · 3 Merge · 4 done. */
function taskStage(task: Task, workflow?: WorkflowSummary): number {
  if (task.status === 'done' || workflow?.integration === 'integrated') return 4
  if (!workflow?.started) return 0
  if (workflow.phase === 'completed' || workflow.phase === 'integrating') return 3
  if (workflow.phase === 'waiting') return 2
  return 1
}

function StageTrack({ stage }: { stage: number }) {
  return (
    <div className="stage-track" aria-label={`Stage: ${stages[Math.min(stage, 3)]}`}>
      {stages.map((label, index) => (
        <span
          key={label}
          className={index < stage ? 'past' : index === stage ? 'now' : ''}
        >
          {label}
        </span>
      ))}
    </div>
  )
}

function taskWorkflowLabel(workflow: WorkflowSummary) {
  if (workflow.running)
    return `${workflow.running} agent${workflow.running === 1 ? '' : 's'} running`
  if (workflow.phase === 'completed')
    return workflow.integration === 'integrated'
      ? 'Integrated'
      : 'Awaiting integration'
  if (workflow.blockers.some((message) => message.startsWith('Waiting for “')))
    return 'Waiting for prerequisites'
  if (workflow.phase === 'waiting')
    return workflow.scheduling === 'manual' && !workflow.blockers.length
      ? 'Choose a ready node'
      : 'Waiting for acceptance / review'
  return workflow.phase
}

function RepositoryButton({ create = false }: { create?: boolean }) {
  const navigate = useNavigate()
  const pending = useWorkspaceStore((state) => state.pending)
  const [opening, setOpening] = useState(false)
  async function open() {
    setOpening(true)
    try {
      const project = await workspaceAction((api) =>
        create ? api.chooseNewProject() : api.chooseRepository(),
      )
      if (project) navigate(`/projects/${project.id}`)
    } catch {
      /* Shared error notice keeps the native picker failure visible. */
    } finally {
      setOpening(false)
    }
  }
  return (
    <button
      className={`button ${create ? 'primary' : 'secondary'}`}
      title={
        create
          ? 'Create a new project folder and initialize Git'
          : 'Open an existing folder and initialize Git if needed'
      }
      disabled={pending > 0}
      onClick={() => void open()}
    >
      {opening ? (
        <LoaderCircle size={15} className="spin" />
      ) : create ? (
        <Plus size={15} />
      ) : (
        <FolderOpen size={15} />
      )}
      {create ? 'Create project' : 'Open folder'}
    </button>
  )
}

function ProjectActions() {
  return (
    <div className="project-entry-actions">
      <RepositoryButton />
      <RepositoryButton create />
    </div>
  )
}

export function ProjectsPage() {
  const { snapshot, loading } = useWorkspaceStore()
  const [search, setSearch] = useState('')
  const projects = snapshot?.projects ?? []
  const visible = projects.filter((project) =>
    `${project.name} ${project.repoPath} ${project.description}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  )
  const tasks = snapshot?.tasks.filter((task) => !task.archivedAt) ?? []
  return (
    <main className="projects-page">
      <section className="dash-hero" aria-label="Workspace overview">
        <div className="dash-hero-copy">
          <span className="eyebrow">
            <span className="eyebrow-dot" /> Local agent command center
          </span>
          <h1>
            Orchestrate your agents.
            <br />
            <span className="dash-hero-dim">Ship the work.</span>
          </h1>
          <p>
            Plan on a board, draw the workflow, and run Codex or Claude Code in
            isolated worktrees — all on this device.
          </p>
          <div className="dash-hero-actions">
            <ProjectActions />
          </div>
        </div>
        <div className="dash-orbit" aria-hidden="true">
          <span className="orbit-ring ring-1" />
          <span className="orbit-ring ring-2" />
          <span className="orbit-core">
            <img src={logoUrl} alt="AgentConstella" draggable={false} />
          </span>
          <span className="orbit-chip chip-a">
            <GitBranch size={14} /> worktree
          </span>
          <span className="orbit-chip chip-b">
            <Zap size={14} /> codex
          </span>
          <span className="orbit-chip chip-c">
            <Target size={14} /> claude
          </span>
        </div>
      </section>
      <section className="dash-stats" aria-label="Workspace summary">
        <DashStat
          icon={<FolderGit2 size={16} />}
          value={projects.length}
          label={projects.length === 1 ? 'Repository' : 'Repositories'}
          tag="[ LOCAL ]"
        />
        <DashStat
          icon={<Layers3 size={16} />}
          value={tasks.filter((task) => task.status === 'todo').length}
          label="Queued tasks"
          tag="[ TO DO ]"
        />
        <DashStat
          icon={<Clock3 size={16} />}
          value={tasks.filter((task) => task.status === 'doing').length}
          label="In motion"
          tag="[ DOING ]"
          live
        />
        <DashStat
          icon={<CheckCheck size={16} />}
          value={tasks.filter((task) => task.status === 'done').length}
          label="Integrated"
          tag="[ DONE ]"
        />
      </section>
      <GettingStarted variant="dashboard" />
      <QuickAgents />
      <div className="projects-toolbar">
        <span className="section-title">
          Repositories <small>{String(projects.length).padStart(2, '0')}</small>
        </span>
        <label className="workspace-search">
          <Search size={14} />
          <input
            aria-label="Search projects"
            placeholder="Find a project…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>
      {loading && !snapshot ? (
        <LoadingWorkspace />
      ) : !snapshot ? (
        <div className="workspace-empty">
          <h2>Workspace could not be loaded</h2>
          <button
            className="button secondary"
            onClick={() => void refreshWorkspace()}
          >
            <RefreshCw size={14} />
            Try again
          </button>
        </div>
      ) : projects.length === 0 ? (
        <div className="workspace-empty first-project">
          <div className="empty-project-icon">
            <FolderGit2 size={32} />
          </div>
          <h2>No repositories yet.</h2>
          <p>
            Create a project folder or open one you already have. We’ll set up
            Git and its board so you can start capturing the work.
          </p>
          <span className="empty-footnote">
            Project files stay in place. Boards and settings are saved locally.
          </span>
        </div>
      ) : (
        <div className="project-cards">
          {visible.length > 0 && (
            <div className="project-list-header" aria-hidden="true">
              <span>Repository</span>
              <span>Workload</span>
              <span />
            </div>
          )}
          {visible.map((project) => {
            const projectTasks = tasks.filter(
              (task) => task.projectId === project.id,
            )
            const done = projectTasks.filter(
              (task) => task.status === 'done',
            ).length
            return (
              <Link
                to={`/projects/${project.id}`}
                key={project.id}
                className="project-card"
              >
                <div className="project-identity">
                  <span className="project-monogram" aria-hidden="true">
                    <FolderGit2 size={20} />
                  </span>
                  <div>
                    <h2>{project.name}</h2>
                    <p className="project-card-path" title={project.repoPath}>
                      <GitBranch size={12} />
                      <span>{project.repoPath}</span>
                    </p>
                    <p className="project-card-description">
                      {project.description ||
                        'Add a project brief in settings to give the work context.'}
                    </p>
                  </div>
                </div>
                <div className="project-card-work">
                  <span>
                    <strong>{projectTasks.length}</strong>{' '}
                    {projectTasks.length === 1 ? 'task' : 'tasks'}
                  </span>
                  <span className="project-completion">{done} done</span>
                  <div className="project-progress" aria-hidden="true">
                    <span
                      style={{
                        transform: `scaleX(${projectTasks.length ? done / projectTasks.length : 0})`,
                      }}
                    />
                  </div>
                </div>
                <span className="project-open" aria-hidden="true">
                  Open project <ArrowRight size={16} />
                </span>
              </Link>
            )
          })}
          {visible.length === 0 && (
            <div className="workspace-empty">
              <h2>No matching projects</h2>
              <p>Try another name or repository path.</p>
            </div>
          )}
        </div>
      )}
    </main>
  )
}

function DashStat({
  icon,
  value,
  label,
  tag,
  live = false,
}: {
  icon: React.ReactNode
  value: number
  label: string
  tag: string
  live?: boolean
}) {
  return (
    <div className={`dash-stat${live && value > 0 ? ' is-live' : ''}`}>
      <div className="dash-stat-top">
        <span className="dash-stat-icon">{icon}</span>
        <span className="dash-stat-tag">{tag}</span>
      </div>
      <strong className="dash-stat-value">{String(value).padStart(2, '0')}</strong>
      <span className="dash-stat-label">{label}</span>
    </div>
  )
}

function QuickAgents() {
  const { snapshot } = useCatalog(null)
  const profiles = (snapshot?.profiles ?? []).filter((p) => !p.removedAt)
  if (!profiles.length) return null
  return (
    <section className="dash-agents" aria-label="Agent profiles">
      <div className="projects-toolbar">
        <span className="section-title">
          Agents <small>{String(profiles.length).padStart(2, '0')}</small>
        </span>
        <Link className="dash-link" to="/agents">
          Manage agents <ArrowRight size={14} />
        </Link>
      </div>
      <div className="dash-agent-row">
        {profiles.slice(0, 4).map((profile) => (
          <Link to="/agents" key={profile.id} className="dash-agent">
            <span className="dash-agent-avatar">
              <Bot size={18} />
            </span>
            <div>
              <strong>{profile.name}</strong>
              <span className="dash-agent-meta">
                <span>
                  <Zap size={11} />
                  {profile.skillIds.length}{' '}
                  {profile.skillIds.length === 1 ? 'skill' : 'skills'}
                </span>
                <span>{profile.model ?? 'Default model'}</span>
              </span>
            </div>
            <span className="dash-agent-go" aria-hidden="true">
              <ArrowRight size={14} />
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}

function LoadingWorkspace() {
  return (
    <div className="workspace-loading" role="status">
      <span className="sr-only">Loading your workspace…</span>
      {[0, 1, 2].map((row) => (
        <div className="workspace-skeleton" key={row} aria-hidden="true">
          <span />
          <div>
            <i />
            <i />
          </div>
          <span />
        </div>
      ))}
    </div>
  )
}

export function ProjectBoardPage() {
  const { projectId } = useParams()
  const team = useGraphTeam(projectId ?? '', '')
  const { snapshot, loading, pending } = useWorkspaceStore()
  const project = snapshot?.projects.find((project) => project.id === projectId)
  const [editor, setEditor] = useState<Task | TaskStatus | null>(null)
  const [settings, setSettings] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropColumn, setDropColumn] = useState<TaskStatus | null>(null)
  const [undo, setUndo] = useState<Task | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (searchParams.get('settings') === '1') {
      setSettings(true)
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])
  useEffect(() => {
    setEditor(null)
    if (searchParams.get('settings') !== '1') setSettings(false)
    setArchiveOpen(false)
    setSearch('')
    setUndo(null)
    setDragged(null)
  }, [projectId])
  if (loading && !snapshot) return <LoadingWorkspace />
  if (!project)
    return (
      <main className="projects-page">
        <div className="workspace-empty">
          <FolderGit2 size={30} />
          <h2>Project not found</h2>
          <p>Choose a repository from your saved projects.</p>
          <Link className="button secondary" to="/projects">
            <ArrowLeft size={14} />
            All projects
          </Link>
        </div>
      </main>
    )
  const projectTasks = snapshot!.tasks.filter(
    (task) => task.projectId === project.id,
  )
  const activeTasks = projectTasks.filter((task) => !task.archivedAt)
  const archived = projectTasks
    .filter((task) => task.archivedAt)
    .sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!))
  const done = activeTasks.filter((task) => task.status === 'done').length

  async function move(
    task: Task,
    status: TaskStatus,
    beforeTaskId: string | null = null,
  ) {
    try {
      await workspaceAction((api) =>
        api.moveTask({
          projectId: task.projectId,
          taskId: task.id,
          expectedRevision: task.revision,
          status,
          beforeTaskId,
        }),
      )
    } catch {
      /* Failed mutations keep the committed board intact. */
    }
  }
  async function archive(task: Task) {
    try {
      const saved = await workspaceAction((api) =>
        api.archiveTask({
          projectId: task.projectId,
          taskId: task.id,
          expectedRevision: task.revision,
        }),
      )
      setUndo(saved)
      setEditor(null)
    } catch {
      /* The shared notice explains why archiving failed. */
    }
  }
  async function restore(task: Task) {
    try {
      await workspaceAction((api) =>
        api.restoreTask({
          projectId: task.projectId,
          taskId: task.id,
          expectedRevision: task.revision,
        }),
      )
      if (undo?.id === task.id) setUndo(null)
    } catch {
      /* The archive remains available after a failed restore. */
    }
  }
  function drop(
    event: DragEvent,
    status: TaskStatus,
    beforeTaskId: string | null = null,
  ) {
    event.preventDefault()
    event.stopPropagation()
    const taskId = event.dataTransfer.getData('application/x-constella-task')
    const task = activeTasks.find((task) => task.id === taskId)
    setDragged(null)
    setDropColumn(null)
    if (task && !pending && task.id !== beforeTaskId)
      void move(task, status, beforeTaskId)
  }

  return (
    <main className="project-board-page">
      <Link to="/projects" className="back-link">
        <ArrowLeft size={13} />
        All projects
      </Link>
      <div className="page-heading board-heading">
        <div>
          <div className="board-title-row">
            <h1>{project.name}</h1>
            <button
              type="button"
              className="board-settings-gear"
              onClick={() => setSettings(true)}
              disabled={pending > 0}
              title="Project settings"
              aria-label="Project settings"
            >
              <Settings2 size={16} />
            </button>
          </div>
          <p className="board-repo-path" title={project.repoPath}>
            {project.repoPath}
          </p>
        </div>
        <div className="heading-actions">
          <ManagerChat projectId={project.id} taskId={null} />
          <ProjectIdeButton projectId={project.id} />
          <button
            className="button secondary board-settings-button"
            onClick={() => setSettings(true)}
            disabled={pending > 0}
          >
            <Settings2 size={14} />
            Project settings
          </button>
          <button
            className="button primary"
            onClick={() => setEditor('todo')}
            disabled={pending > 0}
          >
            <Plus size={15} />
            New task
          </button>
        </div>
      </div>
      <NextStep
        project={project}
        tasks={activeTasks}
        onNewTask={() => setEditor('todo')}
      />
      {project.description && (
        <p className="project-brief">{project.description}</p>
      )}
      <div className="board-toolbar">
        <div className="board-tab">
          <FolderGit2 size={14} />
          Board<span>{activeTasks.length}</span>
        </div>
        <span className="board-progress-text">
          {done} of {activeTasks.length} done
        </span>
        <span className="toolbar-spacer" />
        <Link
          className="button archive-toggle"
          to={`/skills?project=${project.id}`}
        >
          <Zap size={13} />
          Skills
        </Link>
        <Link
          className="button archive-toggle"
          to={`/agents?project=${project.id}`}
        >
          <Bot size={13} />
          Agents
        </Link>
        <label className="workspace-search">
          <Search size={13} />
          <input
            aria-label="Search tasks"
            placeholder="Filter tasks…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              className="icon-button"
              onClick={() => setSearch('')}
              aria-label="Clear task filter"
            >
              <X size={12} />
            </button>
          )}
        </label>
        <button
          className={`button archive-toggle ${archiveOpen ? 'active' : ''}`}
          onClick={() => setArchiveOpen((value) => !value)}
        >
          <Archive size={14} />
          Archive<span>{archived.length}</span>
        </button>
      </div>
      <div className="kanban-board">
        {columns.map((column) => {
          const all = activeTasks
            .filter((task) => task.status === column.id)
            .sort((a, b) => a.position - b.position)
          const visible = all.filter((task) =>
            `${task.title} ${task.description} ${task.acceptanceCriteria}`
              .toLowerCase()
              .includes(search.toLowerCase()),
          )
          return (
            <section
              key={column.id}
              className={`kanban-column ${column.id} ${dropColumn === column.id ? 'drop-active' : ''}`}
              aria-label={`${column.title} column`}
              onDragOver={(event) => {
                if (dragged && !search && !pending) {
                  event.preventDefault()
                  setDropColumn(column.id)
                }
              }}
              onDragLeave={(event) => {
                if (
                  !event.currentTarget.contains(
                    event.relatedTarget as Node | null,
                  )
                )
                  setDropColumn(null)
              }}
              onDrop={(event) => drop(event, column.id)}
            >
              <div className="column-heading">
                <span className="column-icon" aria-hidden="true">
                  {column.id === 'todo' ? (
                    <Circle size={14} />
                  ) : column.id === 'doing' ? (
                    <Activity
                      size={14}
                      className={all.length ? 'pulse-soft' : ''}
                    />
                  ) : (
                    <CheckCheck size={14} />
                  )}
                </span>
                <h2>{column.title}</h2>
                <span className="column-count">{all.length}</span>
                <button
                  className="icon-button"
                  aria-label={`Add task to ${column.title}`}
                  onClick={() => setEditor(column.id)}
                  disabled={pending > 0 || column.id === 'done'}
                  title={
                    column.id === 'done'
                      ? 'Tasks move here after integration'
                      : undefined
                  }
                >
                  <Plus size={15} />
                </button>
              </div>
              <p className="column-caption">{column.caption}</p>
              <div className="column-cards">
                {visible.map((task) => {
                  const index = all.findIndex((row) => row.id === task.id)
                  return (
                    <article
                      key={task.id}
                      className={`task-card ${dragged === task.id ? 'dragging' : ''}`}
                      draggable={!pending && !search}
                      onDragStart={(event) => {
                        event.dataTransfer.setData(
                          'application/x-constella-task',
                          task.id,
                        )
                        event.dataTransfer.effectAllowed = 'move'
                        setDragged(task.id)
                      }}
                      onDragEnd={() => {
                        setDragged(null)
                        setDropColumn(null)
                      }}
                      onDragOver={(event) => {
                        if (dragged && !pending && !search)
                          event.preventDefault()
                      }}
                      onDrop={(event) => drop(event, column.id, task.id)}
                    >
                      <div className="task-card-meta">
                        <span>AC-{task.id.slice(0, 6).toUpperCase()}</span>
                        <GripVertical size={13} />
                      </div>
                      <button
                        className="task-open"
                        onClick={() => setEditor(task)}
                      >
                        <h3>{task.title}</h3>
                        {task.description && <p>{task.description}</p>}
                      </button>
                      {task.acceptanceCriteria && (
                        <span className="task-criteria">
                          <Target size={11} />
                          Acceptance criteria added
                        </span>
                      )}
                      <StageTrack
                        stage={taskStage(
                          task,
                          snapshot?.workflows?.find(
                            (workflow) => workflow.taskId === task.id,
                          ),
                        )}
                      />
                      {(() => {
                        const workflow = snapshot?.workflows?.find(
                          (workflow) => workflow.taskId === task.id,
                        )
                        if (!workflow?.started) return null
                        const merged = workflow.integration === 'integrated'
                        const tone = merged
                          ? 'merged'
                          : workflow.running
                            ? 'live'
                            : workflow.phase === 'completed'
                              ? 'merge'
                              : workflow.phase === 'waiting'
                                ? 'you'
                                : 'idle'
                        return (
                          <Link
                            className={`task-status-chip tone-${tone}`}
                            to={`/projects/${project.id}/tasks/${task.id}/graph`}
                            title={workflow.blockers.join('\n') || 'Open workflow'}
                          >
                            <span className="task-status-icon" aria-hidden="true">
                              {tone === 'live' ? (
                                <span className="run-state-meter">
                                  <i />
                                  <i />
                                  <i />
                                  <i />
                                </span>
                              ) : tone === 'merged' ? (
                                <CheckCheck size={13} />
                              ) : tone === 'you' ? (
                                <Target size={13} />
                              ) : (
                                <GitBranch size={13} />
                              )}
                            </span>
                            <span className="task-status-text">
                              <strong>
                                {merged
                                  ? 'Merged'
                                  : tone === 'merge'
                                    ? 'Ready to merge'
                                    : tone === 'you'
                                      ? 'Needs your review'
                                      : taskWorkflowLabel(workflow)}
                              </strong>
                              <small>
                                {merged
                                  ? 'View receipt'
                                  : workflow.integration === 'conflicts'
                                    ? 'Merge conflicts — open to resolve'
                                    : (workflow.blockers[0] ??
                                      `${workflow.accepted} of ${workflow.total} steps done`)}
                              </small>
                            </span>
                            <ArrowRight size={13} className="task-status-go" />
                          </Link>
                        )
                      })()}
                      {(task.dependencyIds ?? []).length > 0 && (
                        <p className="task-dependency-note">
                          Depends on:{' '}
                          {task.dependencyIds
                            .map(
                              (id) =>
                                projectTasks.find((other) => other.id === id)
                                  ?.title ?? 'Missing task',
                            )
                            .join(', ')}
                        </p>
                      )}
                      <BoardTaskAssignment team={team} projectId={project.id} taskId={task.id} blocked={pending > 0} />
                      <div className="task-card-actions">
                        <Link
                          className="task-graph-link"
                          to={`/projects/${project.id}/tasks/${task.id}/graph`}
                          aria-label={`Open graph for ${task.title}`}
                        >
                          <GitBranch size={12} />
                          Graph
                        </Link>
                        <div className="task-order-controls">
                          <button
                            className="icon-button"
                            aria-label={`Move ${task.title} up`}
                            disabled={pending > 0 || index === 0 || !!search}
                            onClick={() =>
                              void move(
                                task,
                                task.status,
                                all[index - 1]?.id ?? null,
                              )
                            }
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            className="icon-button"
                            aria-label={`Move ${task.title} down`}
                            disabled={
                              pending > 0 ||
                              index === all.length - 1 ||
                              !!search
                            }
                            onClick={() =>
                              void move(
                                task,
                                task.status,
                                all[index + 2]?.id ?? null,
                              )
                            }
                          >
                            <ArrowDown size={12} />
                          </button>
                        </div>
                        <select
                          aria-label={`Status for ${task.title}`}
                          value={task.status}
                          disabled={
                            pending > 0 ||
                            !!snapshot?.workflows?.find(
                              (workflow) =>
                                workflow.taskId === task.id && workflow.started,
                            )
                          }
                          title={
                            snapshot?.workflows?.some(
                              (workflow) =>
                                workflow.taskId === task.id && workflow.started,
                            )
                              ? 'Status follows workflow progression. Use the graph to continue or revise.'
                              : undefined
                          }
                          onChange={(event) =>
                            void move(task, event.target.value as TaskStatus)
                          }
                        >
                          {columns.map((option) => (
                            <option
                              key={option.id}
                              value={option.id}
                              disabled={
                                option.id === 'done' && task.status !== 'done'
                              }
                            >
                              {option.title}
                            </option>
                          ))}
                        </select>
                        <TaskIdeButton
                          identity={{ projectId: project.id, taskId: task.id }}
                          iconOnly
                          label={`Open ${task.title} in IDE`}
                        />
                        <button
                          className="icon-button task-archive"
                          aria-label={`Archive ${task.title}`}
                          disabled={pending > 0}
                          onClick={() => void archive(task)}
                        >
                          <Archive size={12} />
                        </button>
                      </div>
                    </article>
                  )
                })}
                {visible.length === 0 &&
                  (column.id === 'todo' && !search ? (
                    <button
                      type="button"
                      className="empty-column empty-add"
                      disabled={pending > 0}
                      onClick={() => setEditor('todo')}
                    >
                      <Plus size={20} />
                      <strong>
                        {all.length ? 'Add another task' : 'Add your first task'}
                      </strong>
                      <span>Describe what you want built</span>
                    </button>
                  ) : (
                    <div className="empty-column quiet">
                      <p>
                        {search
                          ? 'No matching tasks'
                          : column.id === 'doing'
                            ? 'Tasks move here when their agents start.'
                            : 'Merged tasks land here.'}
                      </p>
                    </div>
                  ))}
              </div>
              {column.id === 'todo' && visible.length > 0 && (
                <button
                  className="column-add"
                  disabled={pending > 0}
                  onClick={() => setEditor('todo')}
                >
                  <Plus size={13} />
                  Add task
                </button>
              )}
            </section>
          )
        })}
      </div>
      <div className="board-footer">
        <span>
          <Check size={12} />
          Changes saved locally
        </span>
        <span>Drag to reorder or move between columns</span>
      </div>
      {archiveOpen && (
        <section className="archive-panel">
          <div className="archive-heading">
            <div>
              <Archive size={16} />
              <h2>Archived tasks</h2>
              <span>{archived.length}</span>
            </div>
            <button
              className="icon-button"
              onClick={() => setArchiveOpen(false)}
              aria-label="Close archive"
            >
              <X size={16} />
            </button>
          </div>
          {archived.length === 0 ? (
            <p className="archive-empty">No archived tasks in this project.</p>
          ) : (
            archived.map((task) => (
              <div className="archive-row" key={task.id}>
                <div>
                  <strong>{task.title}</strong>
                  <span>
                    {columns.find((column) => column.id === task.status)?.title}{' '}
                    · Archived {new Date(task.archivedAt!).toLocaleDateString()}
                  </span>
                </div>
                <button
                  className="button secondary"
                  disabled={pending > 0}
                  onClick={() => void restore(task)}
                >
                  <RotateCcw size={13} />
                  Restore
                </button>
              </div>
            ))
          )}
        </section>
      )}
      {undo && (
        <div className="undo-toast" role="status">
          <Archive size={15} />
          <span>Task archived</span>
          <button disabled={pending > 0} onClick={() => void restore(undo)}>
            Undo
          </button>
          <button
            className="icon-button"
            aria-label="Dismiss undo"
            onClick={() => setUndo(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}
      {editor !== null && (
        <TaskEditor
          key={typeof editor === 'string' ? `new-${editor}` : editor.id}
          project={project}
          task={typeof editor === 'string' ? undefined : editor}
          status={typeof editor === 'string' ? editor : editor.status}
          onClose={() => setEditor(null)}
          onArchive={archive}
        />
      )}
      {settings && (
        <ProjectSettings
          key={project.id}
          project={project}
          onClose={() => setSettings(false)}
        />
      )}
    </main>
  )
}

function TaskEditor({
  project,
  task,
  status,
  onClose,
  onArchive,
}: {
  project: Project
  task?: Task
  status: TaskStatus
  onClose: () => void
  onArchive: (task: Task) => Promise<void>
}) {
  const [failure, setFailure] = useState<Failure>()
  const [title, setTitle] = useState(task?.title ?? '')
  const [description, setDescription] = useState(task?.description ?? '')
  const [criteria, setCriteria] = useState(task?.acceptanceCriteria ?? '')
  const [dependencyIds, setDependencyIds] = useState(task?.dependencyIds ?? [])
  const [requiredFiles, setRequiredFiles] = useState(
    (task?.requiredFiles ?? []).join('\n'),
  )
  const snapshot = useWorkspaceStore((state) => state.snapshot)
  const prerequisites =
    snapshot?.tasks.filter(
      (other) =>
        other.projectId === project.id &&
        other.id !== task?.id &&
        (!other.archivedAt || dependencyIds.includes(other.id)),
    ) ?? []
  const busy = useWorkspaceStore((state) => state.pending > 0)
  async function save(event: FormEvent) {
    event.preventDefault()
    try {
      if (task)
        await workspaceAction((api) =>
          api.updateTask({
            projectId: project.id,
            taskId: task.id,
            expectedRevision: task.revision,
            title,
            description,
            acceptanceCriteria: criteria,
            dependencyIds,
            requiredFiles: requiredFiles
              .split('\n')
              .map((path) => path.trim())
              .filter(Boolean),
          }),
        )
      else
        await workspaceAction((api) =>
          api.createTask({
            projectId: project.id,
            title,
            description,
            acceptanceCriteria: criteria,
            dependencyIds,
            requiredFiles: requiredFiles
              .split('\n')
              .map((path) => path.trim())
              .filter(Boolean),
            status,
          }),
        )
      onClose()
    } catch {
      setFailure(useAppStore.getState().error)
    }
  }
  return (
    <Modal
      title={task ? 'Edit task' : 'Create a task'}
      subtitle={`${project.name} / ${columns.find((column) => column.id === status)?.title}`}
      onClose={onClose}
      busy={busy}
    >
      <form className="workspace-form" onSubmit={(event) => void save(event)}>
        <fieldset disabled={busy}>
          <label htmlFor="task-title">
            Title<span>Required</span>
          </label>
          <input
            id="task-title"
            autoFocus
            required
            maxLength={180}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="What needs to happen?"
          />
          <label htmlFor="task-description">Description</label>
          <textarea
            id="task-description"
            maxLength={30000}
            rows={5}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Give this task context: the problem, the goal, and any useful details."
          />
          <label htmlFor="task-criteria">Acceptance criteria</label>
          <textarea
            id="task-criteria"
            maxLength={20000}
            rows={4}
            value={criteria}
            onChange={(event) => setCriteria(event.target.value)}
            placeholder="Describe what a successful result should look like."
          />
          <label>Depends on todos</label>
          <div className="task-dependencies">
            {prerequisites.length ? (
              prerequisites.map((other) => (
                <label key={other.id} className="dependency-choice">
                  <input
                    type="checkbox"
                    checked={dependencyIds.includes(other.id)}
                    onChange={(event) =>
                      setDependencyIds((ids) =>
                        event.target.checked
                          ? [...ids, other.id]
                          : ids.filter((id) => id !== other.id),
                      )
                    }
                  />
                  <span>
                    {other.title} ·{' '}
                    {snapshot?.workflows?.some(
                      (workflow) =>
                        workflow.taskId === other.id &&
                        workflow.integration === 'integrated' &&
                        workflow.phase === 'completed',
                    )
                      ? 'Integrated'
                      : 'Awaiting integration'}
                  </span>
                </label>
              ))
            ) : (
              <p className="form-helper">
                Create another todo to select a prerequisite.
              </p>
            )}
          </div>
          <p className="form-helper">
            This task waits until every prerequisite has been integrated. The
            project manager can also set these dependencies.
          </p>
          <label htmlFor="required-files">Required input files</label>
          <textarea
            id="required-files"
            rows={3}
            value={requiredFiles}
            onChange={(event) => setRequiredFiles(event.target.value)}
            placeholder="project_plan.md"
          />
          <p className="form-helper">
            One relative file path per line. A missing file blocks the agent
            before implementation starts.
          </p>
        </fieldset>
        {failure && <FormFailure failure={failure} />}
        <footer>
          {task && (
            <Link
              className="button secondary"
              to={`/projects/${project.id}/tasks/${task.id}/graph`}
            >
              <GitBranch size={13} />
              Open graph
            </Link>
          )}
          {task && (
            <button
              type="button"
              className="button subtle-danger"
              disabled={busy}
              onClick={() =>
                void onArchive(task).then(() =>
                  setFailure(useAppStore.getState().error),
                )
              }
            >
              <Archive size={13} />
              Archive task
            </button>
          )}
          <span />
          <button
            className="button secondary"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button className="button primary" disabled={busy || !title.trim()}>
            {busy ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <Check size={14} />
            )}
            {task ? 'Save changes' : 'Create task'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function ProjectSettings({
  project,
  onClose,
}: {
  project: Project
  onClose: () => void
}) {
  const navigate = useNavigate()
  const [failure, setFailure] = useState<Failure>()
  const [expectedRevision] = useState(project.revision)
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description)
  const [instructions, setInstructions] = useState(project.instructions)
  const [devCommand, setDevCommand] = useState(project.devCommand)
  const [testCommand, setTestCommand] = useState(project.testCommand)
  const [ideCommand, setIdeCommand] = useState(project.ideCommand ?? '')
  const [maxParallelAgents, setMaxParallelAgents] = useState(
    project.maxParallelAgents ?? 4,
  )
  const [defaultProvider, setDefaultProvider] = useState<'codex' | 'claude'>(
    project.defaultProvider ?? 'codex',
  )
  const [defaultModel, setDefaultModel] = useState(project.defaultModel ?? '')
  const [defaultEffort, setDefaultEffort] = useState<Effort | ''>(
    project.defaultEffort ?? '',
  )
  const busy = useWorkspaceStore((state) => state.pending > 0)
  async function deleteProject() {
    setFailure(undefined)
    try {
      const deleted = await workspaceAction((api) =>
        api.deleteProject({ projectId: project.id, expectedRevision }),
      )
      if (deleted) {
        onClose()
        navigate('/projects', { replace: true })
      }
    } catch {
      setFailure(useAppStore.getState().error)
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    try {
      await workspaceAction((api) =>
        api.updateProject({
          projectId: project.id,
          expectedRevision,
          name,
          description,
          instructions,
          devCommand,
          testCommand,
          ideCommand,
          maxParallelAgents,
          defaultProvider,
          defaultModel: defaultModel || null,
          defaultEffort: defaultEffort || null,
        }),
      )
      onClose()
    } catch {
      setFailure(useAppStore.getState().error)
    }
  }
  return (
    <Modal
      title="Project settings"
      subtitle="The shared brief for work in this repository."
      onClose={onClose}
      busy={busy}
      wide
    >
      <form className="workspace-form" onSubmit={(event) => void save(event)}>
        <fieldset disabled={busy}>
          <label htmlFor="project-name">
            Project name<span>Required</span>
          </label>
          <input
            id="project-name"
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <label>Repository</label>
          <div className="settings-repository">
            <FolderGit2 size={15} />
            <code>{project.repoPath}</code>
          </div>
          <label htmlFor="ide-command">IDE command</label>
          <input
            id="ide-command"
            className="command-input"
            maxLength={2000}
            value={ideCommand}
            onChange={(event) => setIdeCommand(event.target.value)}
            placeholder="code --new-window"
          />
          <p className="form-helper">
            Use code, zed, or an executable path with optional arguments. Open
            in IDE appends the workspace path. Quote executable paths containing
            spaces.
          </p>
          <label htmlFor="parallel-agents">Maximum simultaneous agents</label>
          <NumberStepper
            id="parallel-agents"
            min={1}
            max={8}
            value={maxParallelAgents}
            onChange={setMaxParallelAgents}
          />
          <label htmlFor="project-default-provider">
            Default agent provider
          </label>
          <select
            id="project-default-provider"
            value={defaultProvider}
            onChange={(event) => {
              setDefaultProvider(event.target.value as 'codex' | 'claude')
              setDefaultModel('')
              setDefaultEffort('')
            }}
          >
            <option value="codex">Codex CLI</option>
            <option value="claude">Claude Code</option>
          </select>
          <p className="form-helper">
            New agent and manager terminals use this CLI. Existing terminals
            keep their provider. Install and sign in to the CLI on this
            computer.
          </p>
          <div className="command-fields">
            <div>
              <label htmlFor="project-default-model">Default model</label>
              <input
                id="project-default-model"
                value={defaultModel}
                maxLength={160}
                placeholder="Use the CLI’s configured default"
                onChange={(event) => {
                  setDefaultModel(event.target.value)
                  setDefaultEffort('')
                }}
              />
            </div>
            <div>
              <label htmlFor="project-default-effort">
                Default reasoning effort
              </label>
              <select
                id="project-default-effort"
                value={defaultEffort}
                disabled={!defaultModel}
                onChange={(event) =>
                  setDefaultEffort(event.target.value as Effort | '')
                }
              >
                <option value="">Use the CLI’s configured default</option>
                {effortSchema.options.map((effort) => (
                  <option key={effort} value={effort}>
                    {effort}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="form-helper">
            Node and profile overrides still apply. Model and effort support is
            validated by your chosen CLI.
          </p>
          <label htmlFor="project-description">Project brief</label>
          <textarea
            id="project-description"
            maxLength={20000}
            rows={3}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What does this project do? What matters most?"
          />
          <label htmlFor="project-instructions">Project instructions</label>
          <textarea
            id="project-instructions"
            maxLength={40000}
            rows={4}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="Conventions, constraints, and context for future agents."
          />
          <div className="command-fields">
            <div>
              <label htmlFor="dev-command">Development command</label>
              <input
                id="dev-command"
                className="command-input"
                maxLength={2000}
                value={devCommand}
                onChange={(event) => setDevCommand(event.target.value)}
                placeholder="npm run dev"
              />
            </div>
            <div>
              <label htmlFor="test-command">Test command</label>
              <input
                id="test-command"
                className="command-input"
                maxLength={2000}
                value={testCommand}
                onChange={(event) => setTestCommand(event.target.value)}
                placeholder="npm test"
              />
            </div>
          </div>
          <p className="form-helper">
            Node runs use the development command as context and execute the
            test command in each agent workspace after successful turns and on
            combined results when needed. Saving settings does not run either
            command.
          </p>
        </fieldset>
        {failure && <FormFailure failure={failure} />}
        <footer>
          <button
            className="button subtle-danger"
            type="button"
            disabled={busy}
            onClick={() => void deleteProject()}
            title="Delete this project's saved app data. A confirmation dialog opens before deletion."
          >
            <Trash2 size={14} />
            Delete project
          </button>
          <span />
          <button
            className="button secondary"
            type="button"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button className="button primary" disabled={busy || !name.trim()}>
            {busy ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <Check size={14} />
            )}
            Save settings
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function FormFailure({ failure }: { failure: Failure }) {
  return (
    <div className="form-error" role="alert">
      <strong>{failure.message}</strong>
      <p>{failure.hint}</p>
    </div>
  )
}

type Provider = 'codex' | 'claude'

const providerInfo: Record<Provider, { name: string; install: string; login: string }> = {
  codex: { name: 'Codex CLI', install: 'npm i -g @openai/codex', login: 'codex login' },
  claude: {
    name: 'Claude Code',
    install: 'npm i -g @anthropic-ai/claude-code',
    login: 'claude auth login',
  },
}

function CopyLine({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="gs-command">
      <span className="gs-prompt">$</span>
      <code>{command}</code>
      <button
        type="button"
        aria-label={`Copy ${command}`}
        onClick={(event) => {
          event.stopPropagation()
          void navigator.clipboard?.writeText(command)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1400)
        }}
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
      </button>
    </div>
  )
}

const DISMISS_KEY = 'constella:getting-started-dismissed'

/**
 * First-run checklist (Onboarding Checklist style): collapsible card with a
 * bar-style progress meter. Steps tick off on their own as the user works.
 */
export function GettingStarted({
  variant,
  provider: controlledProvider,
  onProviderChange,
}: {
  variant: 'dashboard' | 'lab'
  provider?: Provider
  onProviderChange?: (provider: Provider) => void
}) {
  const navigate = useNavigate()
  const diagnostics = useAppStore((store) => store.state?.diagnostics)
  const runCount = useAppStore((store) => store.state?.session?.runs.length ?? 0)
  const checking = useAppStore((store) => store.checking)
  const snapshot = useWorkspaceStore((store) => store.snapshot)
  const [localProvider, setLocalProvider] = useState<Provider>('codex')
  const provider = controlledProvider ?? localProvider
  const setProvider = onProviderChange ?? setLocalProvider
  const [expanded, setExpanded] = useState(variant === 'lab')
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1'
    } catch {
      return false
    }
  })
  const info = providerInfo[provider]
  const installed = !!diagnostics?.providers?.find(
    (item) => item.provider === provider,
  )?.available
  const signedInKey = `constella:signed-in:${provider}`
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>((): Record<string, boolean> => {
    try {
      return {
        codex: localStorage.getItem('constella:signed-in:codex') === '1',
        claude: localStorage.getItem('constella:signed-in:claude') === '1',
      }
    } catch {
      return {}
    }
  })
  // The app cannot read the CLI's login, so sign-in is confirmed by the user
  // or proven by a completed run.
  const signedIn =
    diagnostics?.auth.status === 'signed-in' || !!confirmed[provider] || runCount > 0
  const projects = snapshot?.projects ?? []
  const tasks = (snapshot?.tasks ?? []).filter((task) => !task.archivedAt)
  const steps: {
    id: string
    title: string
    done: boolean
    body: React.ReactNode
  }[] = [
    {
      id: 'install',
      title: `Install ${info.name}`,
      done: installed,
      body: (
        <>
          <CopyLine command={info.install} />
          <p>Run it in any terminal, then restart this app.</p>
        </>
      ),
    },
    {
      id: 'signin',
      title: 'Sign in',
      done: signedIn,
      body: (
        <>
          <CopyLine command={info.login} />
          <p>Finish the sign-in in your browser, then confirm here.</p>
          <button
            type="button"
            className="gs-go"
            disabled={!installed}
            onClick={() => {
              try {
                localStorage.setItem(signedInKey, '1')
              } catch {
                /* Remember for this session only. */
              }
              setConfirmed((current) => ({ ...current, [provider]: true }))
            }}
          >
            I’ve signed in <Check size={12} />
          </button>
        </>
      ),
    },
    {
      id: 'project',
      title: 'Create your first project',
      done: projects.length > 0,
      body: (
        <button type="button" className="gs-go" onClick={() => navigate('/projects')}>
          Open projects <ArrowRight size={12} />
        </button>
      ),
    },
    {
      id: 'task',
      title: 'Add a task to the board',
      done: tasks.length > 0,
      body: (
        <button
          type="button"
          className="gs-go"
          onClick={() =>
            navigate(projects[0] ? `/projects/${projects[0].id}` : '/projects')
          }
        >
          {projects[0] ? `Open ${projects[0].name}` : 'Create a project first'}
          <ArrowRight size={12} />
        </button>
      ),
    },
    {
      id: 'run',
      title: 'Run your first agent',
      done: runCount > 0 || tasks.some((task) => task.status !== 'todo'),
      body: (
        <button type="button" className="gs-go" onClick={() => navigate('/playground')}>
          Try it in the Connectivity lab <ArrowRight size={12} />
        </button>
      ),
    },
  ]
  const completed = steps.filter((step) => step.done).length
  const allDone = completed === steps.length
  const firstOpen = steps.find((step) => !step.done)?.id ?? ''
  const [openStep, setOpenStep] = useState(firstOpen)
  useEffect(() => setOpenStep(firstOpen), [firstOpen])
  useEffect(() => {
    if (installed || !window.constella) return
    if (!diagnostics) void refreshDiagnostics()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshDiagnostics()
    }, 8000)
    return () => window.clearInterval(timer)
  }, [installed, diagnostics])
  if (variant === 'dashboard' && allDone && dismissed) return null
  const bars = 14
  const filled = Math.round((completed / steps.length) * bars)
  return (
    <MotionConfig
      reducedMotion="user"
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
    >
      <motion.section
        layout
        className={`gs-card gs-${variant} ${allDone ? 'is-done' : ''}`}
        aria-label="Getting started"
      >
        <motion.button
          layout="position"
          type="button"
          className="gs-header"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <motion.span
            className="gs-chevron"
            animate={{ rotate: expanded ? 0 : -90 }}
          >
            <ChevronDown size={15} />
          </motion.span>
          <span className="gs-title">
            {allDone ? 'You’re all set' : 'Getting started'}
            {!allDone && checking && <span className="gs-live">checking…</span>}
          </span>
          <span className="gs-meter" aria-hidden="true">
            {Array.from({ length: bars }, (_, index) => (
              <i key={index} className={index < filled ? 'on' : ''} />
            ))}
          </span>
          <span className="gs-count">
            {completed}/{steps.length}
          </span>
        </motion.button>
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              key="list"
              className="gs-panel"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
            >
              <div className="gs-provider" role="group" aria-label="Agent">
                {(Object.keys(providerInfo) as Provider[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={provider === id ? 'selected' : ''}
                    onClick={() => setProvider(id)}
                  >
                    {providerInfo[id].name}
                  </button>
                ))}
              </div>
              <ol className="gs-steps">
                {steps.map((step, index) => {
                  const isOpen = openStep === step.id && !step.done
                  return (
                    <li
                      key={step.id}
                      className={`${step.done ? 'done' : ''} ${isOpen ? 'open' : ''}`}
                    >
                      <button
                        type="button"
                        className="gs-row"
                        aria-expanded={isOpen}
                        onClick={() => setOpenStep(isOpen ? '' : step.id)}
                      >
                        <span className="gs-num">
                          <AnimatePresence mode="popLayout" initial={false}>
                            {step.done ? (
                              <motion.span
                                key="check"
                                initial={{ scale: 0, rotate: -45 }}
                                animate={{ scale: 1, rotate: 0 }}
                                exit={{ scale: 0 }}
                              >
                                <Check size={12} strokeWidth={3} />
                              </motion.span>
                            ) : (
                              <motion.span key="num" exit={{ scale: 0 }}>
                                {String(index + 1).padStart(2, '0')}
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </span>
                        <span className="gs-step-title">{step.title}</span>
                        {!step.done && (
                          <ChevronDown size={14} className="gs-row-chevron" />
                        )}
                      </button>
                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            className="gs-body"
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                          >
                            <div className="gs-body-inner">{step.body}</div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </li>
                  )
                })}
              </ol>
              {allDone && variant === 'dashboard' && (
                <button
                  type="button"
                  className="gs-dismiss"
                  onClick={() => {
                    try {
                      localStorage.setItem(DISMISS_KEY, '1')
                    } catch {
                      /* Storage can be unavailable; hiding for now is fine. */
                    }
                    setDismissed(true)
                  }}
                >
                  Hide this checklist
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </MotionConfig>
  )
}

const digitVariants = {
  enter: (direction: number) => ({
    y: direction * 18,
    opacity: 0,
    scale: 0.5,
    filter: 'blur(2px)',
  }),
  center: { y: 0, opacity: 1, scale: 1, filter: 'blur(0px)' },
  exit: (direction: number) => ({
    y: direction * -18,
    opacity: 0,
    scale: 0.5,
    filter: 'blur(2px)',
  }),
}

/** Pill number input with rolling digits (Stepper style). */
export function NumberStepper({
  id,
  value,
  min,
  max,
  onChange,
}: {
  id?: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const previous = useRef(value)
  const direction = value >= previous.current ? 1 : -1
  useEffect(() => {
    previous.current = value
  }, [value])
  const step = (delta: number) =>
    onChange(Math.min(max, Math.max(min, value + delta)))
  return (
    <div
      className="num-stepper"
      id={id}
      role="spinbutton"
      tabIndex={0}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
          event.preventDefault()
          step(1)
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
          event.preventDefault()
          step(-1)
        }
      }}
    >
      <motion.button
        type="button"
        aria-label="Decrease"
        tabIndex={-1}
        disabled={value <= min}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.92 }}
        onClick={() => step(-1)}
      >
        <Minus size={15} />
      </motion.button>
      <span className="num-stepper-value">
        <AnimatePresence mode="popLayout" initial={false} custom={direction}>
          <motion.span
            key={value}
            custom={direction}
            variants={digitVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: 'spring', stiffness: 200, damping: 16, mass: 1.2 }}
          >
            {value}
          </motion.span>
        </AnimatePresence>
      </span>
      <motion.button
        type="button"
        aria-label="Increase"
        tabIndex={-1}
        disabled={value >= max}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.92 }}
        onClick={() => step(1)}
      >
        <Plus size={15} />
      </motion.button>
      <span className="num-stepper-hint">agents at once</span>
    </div>
  )
}

/**
 * One clear "what to do now" line for the board, derived from the project's
 * real state. It always offers exactly one next action.
 */
function NextStep({
  project,
  tasks,
  onNewTask,
}: {
  project: Project
  tasks: Task[]
  onNewTask: () => void
}) {
  const navigate = useNavigate()
  const diagnostics = useAppStore((store) => store.state?.diagnostics)
  const workflows = useWorkspaceStore((store) => store.snapshot?.workflows)
  const pending = useWorkspaceStore((store) => store.pending)
  useEffect(() => {
    if (!diagnostics && window.constella) void refreshDiagnostics()
  }, [diagnostics])
  const provider = project.defaultProvider ?? 'codex'
  const other = provider === 'codex' ? 'claude' : 'codex'
  const has = (id: 'codex' | 'claude') =>
    !!diagnostics?.providers?.find((item) => item.provider === id)?.available
  const name = (id: 'codex' | 'claude') => (id === 'codex' ? 'Codex' : 'Claude Code')
  const graph = (task: Task) =>
    navigate(`/projects/${project.id}/tasks/${task.id}/graph`)
  const summary = (task: Task) =>
    workflows?.find((workflow) => workflow.taskId === task.id)
  async function switchProvider(id: 'codex' | 'claude') {
    try {
      await workspaceAction((api) =>
        api.updateProject({
          projectId: project.id,
          expectedRevision: project.revision,
          name: project.name,
          description: project.description,
          instructions: project.instructions,
          devCommand: project.devCommand,
          testCommand: project.testCommand,
          ideCommand: project.ideCommand ?? '',
          maxParallelAgents: project.maxParallelAgents ?? 4,
          defaultProvider: id,
          defaultModel: null,
          defaultEffort: null,
        }),
      )
    } catch {
      /* The shared notice explains a failed save. */
    }
  }
  let step: {
    tone: 'warn' | 'live' | 'you' | 'go' | 'done'
    title: string
    hint: string
    action?: { label: string; run: () => void }
  }
  const open = tasks.filter((task) => task.status !== 'done')
  const waiting = open.find((task) => {
    const flow = summary(task)
    return flow?.started && flow.phase === 'waiting'
  })
  const running = open.find((task) => summary(task)?.phase === 'running')
  const mergeable = open.find((task) => {
    const flow = summary(task)
    return flow?.phase === 'completed' && flow.integration !== 'integrated'
  })
  const unstarted = open.find((task) => !summary(task)?.started)
  if (diagnostics && !has(provider))
    step = has(other)
      ? {
          tone: 'warn',
          title: `This project is set to ${name(provider)}, which isn’t installed`,
          hint: `${name(other)} is ready on this computer.`,
          action: { label: `Use ${name(other)}`, run: () => void switchProvider(other) },
        }
      : {
          tone: 'warn',
          title: 'Install a coding agent to run tasks',
          hint: 'Codex CLI or Claude Code — the setup takes a minute.',
          action: { label: 'Open setup', run: () => navigate('/playground') },
        }
  else if (!tasks.length)
    step = {
      tone: 'go',
      title: 'Add your first task',
      hint: 'Use the dashed box in To Do below — describe what you want built.',
    }
  else if (waiting)
    step = {
      tone: 'you',
      title: `“${waiting.title}” is waiting for you`,
      hint: 'Review the agent’s work and approve or request changes.',
      action: { label: 'Review', run: () => graph(waiting) },
    }
  else if (mergeable)
    step = {
      tone: 'you',
      title: `“${mergeable.title}” is ready to merge`,
      hint: 'Preview the changes, then integrate them into your branch.',
      action: { label: 'Integrate', run: () => graph(mergeable) },
    }
  else if (running)
    step = {
      tone: 'live',
      title: `Agents are working on “${running.title}”`,
      hint: 'Open the graph to watch progress or answer the agent.',
      action: { label: 'Watch', run: () => graph(running) },
    }
  else if (unstarted)
    step = {
      tone: 'go',
      title: `Next: plan and start “${unstarted.title}”`,
      hint: 'Open its graph, pick an agent for each step, then press Start.',
      action: { label: 'Open graph', run: () => graph(unstarted) },
    }
  else
    step = {
      tone: 'done',
      title: 'Everything here is merged',
      hint: 'Nice work. Add the next task when you’re ready.',
      action: { label: 'New task', run: onNewTask },
    }
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={step.title}
        className={`next-step tone-${step.tone}`}
        role="status"
        initial={{ opacity: 0, y: 6, filter: 'blur(4px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
        transition={{ duration: 0.25 }}
      >
        <span className="next-step-icon" aria-hidden="true">
          {step.tone === 'warn' ? (
            <Zap size={15} />
          ) : step.tone === 'live' ? (
            <span className="run-state-meter">
              <i />
              <i />
              <i />
              <i />
            </span>
          ) : step.tone === 'done' ? (
            <CheckCheck size={15} />
          ) : step.tone === 'you' ? (
            <Target size={15} />
          ) : (
            <ArrowRight size={15} />
          )}
        </span>
        <span className="next-step-text">
          <span className="next-step-kicker">Next step</span>
          <strong>{step.title}</strong>
          <small>{step.hint}</small>
        </span>
        {step.action && (
          <button
            type="button"
            className="button primary next-step-action"
            disabled={pending > 0}
            onClick={step.action.run}
          >
            {step.action.label}
            <ArrowRight size={14} />
          </button>
        )}
      </motion.div>
    </AnimatePresence>
  )
}
