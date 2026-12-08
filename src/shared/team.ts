import { z } from 'zod'
import type { Result } from './contracts'
import type { GraphDocument } from './graph'
import type { WorkflowSnapshot } from './workflow'

export const teamRoleSchema = z.enum(['admin', 'member', 'viewer'])
export type TeamRole = z.infer<typeof teamRoleSchema>
export const teamConfigSchema = z.object({
  url: z.string().url(),
  publicKey: z.string().trim().min(20).max(4096),
}).strict()
export const teamAuthSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(8).max(1024),
}).strict()
export const teamCommandSchema = z.object({
  projectId: z.uuid(),
  commandId: z.uuid(),
  action: z.enum(['task.assign', 'task.sync', 'task.archive', 'task.restore', 'graph.save', 'workflow.start', 'workflow.pause', 'node.start', 'node.stop', 'workflow.accept', 'workflow.review', 'workflow.integrate', 'workflow.verify', 'assignment.finish', 'project.connect', 'project.distribute', 'project.repository', 'project.settings', 'project.publishPlan', 'graph.publish', 'node.open', 'node.inspect', 'node.release', 'merge.release', 'node.assign']),
  payload: z.record(z.string(), z.unknown()),
}).strict()
export interface TeamOrganization { id: string; name: string; owner_user_id: string }
export interface TeamMember { organization_id: string; user_id: string; email: string; username?: string | null; role: TeamRole; level?: 'senior'|'junior' }
export interface TeamInvitation { id: string; organization_id: string; email: string; role: TeamRole; expires_at: string; accepted_at: string | null }
export interface TeamRunner { id: string; organization_id: string; name: string; owner_user_id: string; enabled: boolean; last_seen_at: string }
export interface TeamTask {
  id: string; project_id: string; organization_id: string; local_id: string | null
  title: string; description: string; acceptance_criteria: string
  dependency_ids: string[]; required_files: string[]; revision: number
  status: 'todo' | 'doing' | 'done'; graph: GraphDocument | null
  workflow: WorkflowSnapshot | null; result: { summary?: string; checks?: string; commit?: string; files?: string[]; diff?: string } | null
  created_by: string; updated_at: string
  assignee_id?: string | null; reviewer_id?: string | null
  archived_at?: string | null
  node_results?: Record<string, { runId: string; status: string; summary: string; checks: string; commit?: string; files: string[]; diffs: { path: string; original: string; modified: string; binary: boolean }[] }>
  input_version?: number
  graph_version?: number
  base_commit?: string | null
}
export interface TeamProject {
  id: string; organization_id: string; name: string; repository_url: string
  target_branch: string; runner_id: string; revision: number
  snapshot: { description?: string; instructions?: string; provider?: string; maxParallelAgents?: number; testCommand?:string }
  lease_expires_at: string | null; last_synced_at: string | null
  execution_mode?: 'legacy' | 'distributed'
}
export interface TeamNodeAssignment { task_id:string; node_id:string; organization_id:string; project_id:string; assignee_id:string|null; assigned_by:string; revision:number; updated_at:string }
export interface TeamAttempt {
  id:string; project_id:string; task_id:string; node_id:string; owner_id:string; runner_id:string
  graph_version:number; input_revision:number; mode:'manual'|'agent'; state:'running'|'submitted'|'accepted'|'failed'|'cancelled'|'stale'
  base_commit:string; lease_expires_at:string; created_at:string; error?:string|null
  result?: { commit:string; base:string; bundle:string; sha256:string; summary:string; files:string[]; tests:{command:string;status:string;output:string}; diffs:NonNullable<TeamTask['node_results']>[string]['diffs'] } | null
}
export interface TeamLocalRun {
  id:string; projectId:string; taskId:string; nodeId:string; title:string; path:string; terminalId?:string
  mode:'manual'|'agent'; state:'preparing'|'running'|'testing'|'submitted'|'failed'|'stopped'|'interrupted'; error?:string
}
export interface TeamJob {
  id: string; project_id: string; action: string; payload: Record<string, unknown>
  status: 'queued' | 'running' | 'succeeded' | 'failed'; requested_by: string
  error: string | null; created_at: string; result?: Record<string, unknown>
}
export interface TeamEvent { id: number; organization_id: string; project_id: string | null; actor_id: string; action: string; detail: Record<string, unknown>; created_at: string }
export interface TeamSnapshot {
  config?: { url: string; publicKey: string; dashboardUrl: string }
  user?: { id: string; email: string }
  organizations: TeamOrganization[]; members: TeamMember[]; invitations: TeamInvitation[]
  runners: TeamRunner[]; projects: TeamProject[]; tasks: TeamTask[]; jobs: TeamJob[]; events: TeamEvent[]
  localProjects: { id: string; name: string }[]
  bindings: { projectId: string; localProjectId: string; enabled: boolean; runnerId?:string }[]
  // Read-only plan associations; these grant no runner or execution access.
  projectLinks?: { projectId: string; localProjectId: string }[]
  syncing: boolean; lastError?: string; lastRefreshedAt?: string
  nodeAssignments?:TeamNodeAssignment[]
  attempts?:TeamAttempt[]
  devices?:{project_id:string;runner_id:string;organization_id:string}[]
  localRuns?:TeamLocalRun[]
  localProfiles?:{id:string;projectId:string|null;name:string}[]
  localTaskIds?:string[]
  merges?:{id:string;project_id:string;task_id:string;state:'running'|'merged'|'cancelled';lease_expires_at:string;owner_id:string}[]
}
export interface TeamBridge {
  get(): Promise<Result<TeamSnapshot>>
  configure(input: z.infer<typeof teamConfigSchema>): Promise<Result<TeamSnapshot>>
  signIn(input: z.infer<typeof teamAuthSchema>): Promise<Result<TeamSnapshot>>
  signUp(input: z.infer<typeof teamAuthSchema>): Promise<Result<{ message: string }>>
  signOut(): Promise<Result<void>>
  rpc(input: { name: string; args: Record<string, unknown> }): Promise<Result<unknown>>
  publish(input: { organizationId: string; localProjectId: string; targetBranch: string; name: string; distributed?:boolean }): Promise<Result<void>>
  setRunner(input: { projectId: string; enabled: boolean }): Promise<Result<void>>
  command(input: z.infer<typeof teamCommandSchema>): Promise<Result<unknown>>
  createTask(input: { projectId: string; title: string; description: string; acceptanceCriteria: string; dependencyIds: string[]; requiredFiles: string[] }): Promise<Result<unknown>>
  updateTask(input: { taskId: string; revision: number; title: string; description: string; acceptanceCriteria: string; assigneeId: string | null; reviewerId: string | null }): Promise<Result<unknown>>
  openDashboard(): Promise<Result<void>>
  onChange(callback: (snapshot: TeamSnapshot) => void): () => void
}
