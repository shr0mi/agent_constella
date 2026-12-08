import { canAssignTeamTask, canWorkTeamNode, taskAssignmentRestricted } from '../../shared/team-permissions'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { hostname } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify, isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { teamAuthSchema, teamCommandSchema, teamConfigSchema, type TeamJob, type TeamSnapshot, type TeamTask } from '../../shared/team'
import { graphDocumentSchema } from '../../shared/graph'
import type { WorkspaceService } from '../application/workspace-service'
import type { GraphService } from '../application/graph-service'
import type { WorkflowService } from '../application/workflow-service'
import type { NodeExecutionService } from '../application/node-execution-service'
import type { TerminalHost } from '../terminal/host'
import { runChecks } from '../application/run-checks'
import { DistributedWork, repositoryIdentity, type DistributedOptions } from './distributed'
import { validateTopology } from '../../shared/graph-validation'

const exec = promisify(execFile)
type Secure = { available(): boolean; encrypt(value: string): Buffer; decrypt(value: Buffer): string }
type Binding = { projectId: string; localProjectId: string; organizationId: string; runnerId: string; enabled: boolean }
type Settings = { config?: z.infer<typeof teamConfigSchema>; bindings: Binding[] }
const empty = (): TeamSnapshot => ({ organizations: [], members: [], invitations: [], runners: [], projects: [], tasks: [], jobs: [], events: [], localProjects: [], bindings: [], syncing: false })
const publicTables = ['team_organizations', 'team_members', 'team_invitations', 'team_runners', 'team_projects', 'team_tasks', 'team_commands', 'team_events']
const publicRPCs = new Set(['team_create_organization', 'team_invite', 'team_accept_invitation', 'team_set_member', 'team_set_level', 'team_set_runner', 'team_set_username'])

export function validateTeamConfig(raw: unknown) {
  const value = teamConfigSchema.parse(raw)
  const url = new URL(value.url)
  if (url.username || url.password || url.search || url.hash || !(['https:'].includes(url.protocol) || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) throw new Error('Use an HTTPS Supabase project URL, or localhost for development.')
  if (value.publicKey.startsWith('sb_secret_')) throw new Error('Use the publishable key, never a secret/service-role key.')
  if (value.publicKey.startsWith('eyJ')) {
    try {
      const claims = JSON.parse(Buffer.from(value.publicKey.split('.')[1], 'base64url').toString())
      if (claims.role !== 'anon') throw new Error('Wrong key')
    } catch { throw new Error('Use a publishable key or a legacy anon key, never service_role.') }
  } else if (!value.publicKey.startsWith('sb_publishable_')) throw new Error('This is not a Supabase publishable key.')
  return { ...value, url: url.origin }
}

export class TeamService {
  private settings: Settings = { bindings: [] }
  private secrets: Record<string, string> = {}
  private client?: SupabaseClient
  private state = empty()
  private listeners = new Set<(state: TeamSnapshot) => void>()
  private timer?: ReturnType<typeof setInterval>
  private busy = false
  private stopped = false
  private publishHashes = new Map<string, string>()
  private generations = new Map<string, number>()
  private evidenceCache = new Map<string, NonNullable<TeamTask['node_results']>[string]>()
  private distributed: DistributedWork
  constructor(private readonly directory: string, private readonly secure: Secure,
    private readonly workspace: WorkspaceService, private readonly graphs: GraphService,
    private readonly workflow: WorkflowService, private readonly execution: NodeExecutionService,
    private readonly terminals: TerminalHost, private readonly distributedOptions:DistributedOptions={}) {
    this.distributed=new DistributedWork(join(directory,'distributed'),workspace,execution,terminals,()=>this.cloud(),
      (project,operation,input)=>this.distributedCall(project,operation,input),binding=>({runner:binding.runnerId,secret:this.secrets[`runner:${binding.runnerId}`]}),()=>this.emit(),distributedOptions)
  }
  private distributedCall(project:string,operation:string,input:Record<string,unknown>){return this.call('team_distributed',{project,operation,input})}
  hasActiveProject(projectId:string){return this.distributed.hasActive(projectId)}
  assertLocalExecution(raw:unknown){
    const {projectId}=z.object({projectId:z.uuid()}).passthrough().parse(raw)
    if(this.settings.bindings.some(b=>b.localProjectId===projectId && this.state.projects.some(p=>p.id===b.projectId && p.execution_mode==='distributed')))
      throw new Error('This is a distributed shared project. Use Team workspace → Work on this computer so node ownership and predecessor code are checked. The original tree editor and AI planning remain available here.')
  }

  private save() {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    writeFileSync(join(this.directory, 'config.json'), JSON.stringify(this.settings), { mode: 0o600 })
    if (this.secure.available()) {
      const file = join(this.directory, 'session.encrypted')
      writeFileSync(file + '.tmp', this.secure.encrypt(JSON.stringify(this.secrets)), { mode: 0o600 })
      renameSync(file + '.tmp', file)
    }
  }
  async initialize() {
    try {
      if (existsSync(join(this.directory, 'config.json'))) this.settings = JSON.parse(readFileSync(join(this.directory, 'config.json'), 'utf8'))
      if (this.secure.available() && existsSync(join(this.directory, 'session.encrypted'))) this.secrets = JSON.parse(this.secure.decrypt(readFileSync(join(this.directory, 'session.encrypted'))))
    } catch { this.state.lastError = 'Saved team connection could not be read. Reconnect and sign in.' }
    try {
      if (!this.settings.config && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY) this.settings.config = validateTeamConfig({ url: process.env.SUPABASE_URL, publicKey: process.env.SUPABASE_PUBLISHABLE_KEY })
      if (this.settings.config) await this.connect()
    } catch (error) { this.fail(error) }
    this.timer = setInterval(() => { void this.tick() }, 4000)
    this.timer.unref()
  }
  private async connect() {
    this.client?.realtime.disconnect()
    void this.client?.auth.stopAutoRefresh()
    const config = validateTeamConfig(this.settings.config)
    this.client = createClient(config.url, config.publicKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false,
        storage: {
          getItem: key => this.secrets[key] ?? null,
          setItem: (key, value) => { this.secrets[key] = value; this.save() },
          removeItem: key => { delete this.secrets[key]; this.save() },
        },
      },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000) }) },
    })
    this.client.auth.onAuthStateChange(() => { setTimeout(() => { void this.refresh().catch(error => this.fail(error)) }, 0) })
    // Polling is retained as a reconnect fallback, and works before Realtime is enabled.
    this.client.channel('team-workspace').on('postgres_changes', { event: '*', schema: 'public', table: 'team_events' }, () => { void this.refresh().catch(error => this.fail(error)) }).subscribe()
    await this.refresh().catch(error => this.fail(error))
  }
  subscribe(listener: (state: TeamSnapshot) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  assertLocalHumanDecision(raw: unknown) {
    const { projectId } = z.object({ projectId: z.uuid() }).passthrough().parse(raw)
    if (this.settings.bindings.some(binding => binding.localProjectId === projectId)) {
      throw new Error('This is a shared project. Accept, review, and integrate from Team workspace so the authenticated decision and exact result are recorded for the team.')
    }
  }
  snapshot(): TeamSnapshot {
    const config = this.settings.config
    return { ...this.state,
      ...(config ? { config: { ...config, dashboardUrl: this.dashboardUrl() } } : {}),
      localProjects: this.workspace.getSnapshot().projects.map(({ id, name }) => ({ id, name })),
      projectLinks: this.settings.bindings.filter(b=>
        this.state.user && this.state.projects.some(p=>p.id===b.projectId) &&
        this.state.members.some(m=>m.organization_id===b.organizationId && m.user_id===this.state.user?.id)
      ).map(({projectId,localProjectId})=>({projectId,localProjectId})),
      bindings: this.settings.bindings.filter(b=>!this.state.projects.some(p=>p.id===b.projectId && p.execution_mode==='distributed') || this.state.runners.some(r=>r.id===b.runnerId && r.owner_user_id===this.state.user?.id)).map(({ projectId, localProjectId, enabled, runnerId }) => ({ projectId, localProjectId, enabled, runnerId })),
      localRuns:this.distributed.snapshot().filter(r=>this.state.attempts?.some(a=>a.id===r.id && a.owner_id===this.state.user?.id)),
      localProfiles:this.distributedOptions.catalog ? [...new Map([null,...this.settings.bindings.map(b=>b.localProjectId).filter(id=>this.workspace.getSnapshot().projects.some(p=>p.id===id))].flatMap(projectId=>this.distributedOptions.catalog!.getSnapshot({projectId}).profiles).filter(p=>!p.removedAt).map(p=>[p.id,p])).values()].map(({id,projectId,name})=>({id,projectId,name})) : [],
      localTaskIds:this.workspace.getSnapshot().tasks.map(t=>t.id),
    }
  }
  private emit() { for (const listener of this.listeners) listener(this.snapshot()) }
  private fail(error: unknown) { this.state.lastError = error instanceof Error ? error.message : String(error); this.emit() }
  dashboardUrl() {
    const hostname = this.settings.config ? new URL(this.settings.config.url).hostname : ''
    return /^[a-z0-9]+\.supabase\.co$/.test(hostname) ? `https://supabase.com/dashboard/project/${hostname.split('.')[0]}` : 'https://supabase.com/dashboard'
  }
  async configure(input: unknown) {
    const config = validateTeamConfig(input)
    if (this.settings.config && this.settings.config.url !== config.url) {
      await this.signOut()
      this.settings.bindings = []
      this.secrets = {}
    }
    this.settings.config = config; this.save(); await this.connect(); return this.snapshot()
  }
  private cloud() { if (!this.client) throw new Error('Connect your Supabase project first.'); return this.client }
  async signIn(input: unknown) {
    const { email, password } = teamAuthSchema.parse(input)
    const { error } = await this.cloud().auth.signInWithPassword({ email, password })
    if (error) throw error
    await this.refresh(); return this.snapshot()
  }
  async signUp(input: unknown) {
    const { email, password } = teamAuthSchema.parse(input)
    const { data, error } = await this.cloud().auth.signUp({ email, password })
    if (error) throw error
    await this.refresh()
    return { message: data.session ? 'Account created. Create or join your team.' : 'Check your email to confirm your account, then sign in here.' }
  }
  async signOut() {
    await this.distributed.stopAll()
    for (const binding of this.settings.bindings.filter(b => b.enabled)) await this.pauseProject(binding.localProjectId)
    await this.client?.auth.signOut()
    this.state = empty(); this.publishHashes.clear(); this.emit()
  }
  async refresh() {
    if (!this.client) return this.snapshot()
    const { data: { session }, error } = await this.client.auth.getSession()
    if (error) throw error
    if (!session) { this.state = empty(); this.emit(); return this.snapshot() }
    const responses = await Promise.all(publicTables.map(table => {
      const columns = table === 'team_runners' ? 'id,organization_id,owner_user_id,name,enabled,last_seen_at' : '*'
      const query = this.cloud().from(table).select(columns)
      return table === 'team_events' || table === 'team_commands' ? query.order('created_at', { ascending: false }).limit(100) : query.limit(1000)
    }))
    for (const response of responses) if (response.error) throw new Error(`${response.error.message} Apply the team migration if this is a new project.`)
    const rows = responses.map(response => response.data ?? [])
    this.state = { ...this.state, user: { id: session.user.id, email: session.user.email ?? '' }, organizations: rows[0], members: rows[1], invitations: rows[2], runners: rows[3], projects: rows[4], tasks: rows[5], jobs: rows[6], events: rows[7], lastError: undefined, lastRefreshedAt: new Date().toISOString() } as unknown as TeamSnapshot
    if(this.state.projects.some(p=>p.execution_mode==='distributed')){
      const [attempts,devices,merges,assignments]=await Promise.all([this.cloud().from('team_node_attempts').select('*').order('created_at',{ascending:false}).limit(300),this.cloud().from('team_project_devices').select('*').limit(1000),this.cloud().from('team_merge_runs').select('id,project_id,task_id,state,lease_expires_at,owner_id').order('created_at',{ascending:false}).limit(100),this.cloud().from('team_node_assignments').select('*').limit(1000)])
      if(attempts.error || devices.error || merges.error || assignments.error)throw new Error(attempts.error?.message ?? devices.error?.message ?? merges.error?.message ?? assignments.error!.message)
      this.state.attempts=attempts.data;this.state.devices=devices.data;this.state.merges=merges.data;this.state.nodeAssignments=assignments.data
    }else{this.state.attempts=[];this.state.devices=[];this.state.merges=[];this.state.nodeAssignments=[]}
    this.emit(); return this.snapshot()
  }
  private async call(name: string, args: Record<string, unknown>) {
    const { data, error } = await this.cloud().rpc(name, args)
    if (error) throw new Error(error.message)
    return data
  }
  async rpc(input: { name: string; args: Record<string, unknown> }) {
    if (!publicRPCs.has(input.name)) throw new Error('This operation is not exposed to the desktop.')
    const result = await this.call(input.name, input.args); await this.refresh(); return result
  }
  async createTask(input: { projectId: string; title: string; description: string; acceptanceCriteria: string; dependencyIds: string[]; requiredFiles: string[] }) {
    const project = this.state.projects.find(p => p.id === input.projectId)
    if (!project) throw new Error('Select a shared project.')
    const { data, error } = await this.cloud().from('team_tasks').insert({ organization_id: project.organization_id, project_id: project.id, title: input.title, description: input.description, acceptance_criteria: input.acceptanceCriteria, dependency_ids: input.dependencyIds, required_files: input.requiredFiles }).select().single()
    if (error) throw new Error(error.message)
    await this.refresh(); return data
  }
  async updateTask(input: { taskId: string; revision: number; title: string; description: string; acceptanceCriteria: string; assigneeId: string | null; reviewerId: string | null }) {
    z.uuid().parse(input.taskId)
    const task=this.state.tasks.find(t=>t.id===input.taskId)
    if(task && (task.assignee_id ?? null)!==input.assigneeId && !canAssignTeamTask(this.snapshot(),task))throw new Error(taskAssignmentRestricted)
    const { data, error } = await this.cloud().from('team_tasks').update({ title: input.title, description: input.description, acceptance_criteria: input.acceptanceCriteria, assignee_id: input.assigneeId, reviewer_id: input.reviewerId }).eq('id', input.taskId).eq('revision', input.revision).select('id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('This task changed or you do not have editing permission. Refresh and review your draft.')
    await this.refresh(); return data
  }
  async synchronize() { await this.tick(); return this.snapshot() }
  async command(raw: unknown) {
    const input = teamCommandSchema.parse(raw)
    if (input.action === 'graph.save') graphDocumentSchema.parse(input.payload.document)
    const project=this.state.projects.find(p=>p.id===input.projectId)
    if(project?.execution_mode==='distributed' || input.action==='project.distribute')return this.distributedCommand(project!,input)
    const result = await this.call('team_command', { project: input.projectId, command: input.commandId, operation: input.action, input: input.payload })
    await this.refresh(); return result
  }
  async publish(input: { organizationId: string; localProjectId: string; targetBranch: string; name: string; distributed?:boolean }) {
    z.uuid().parse(input.organizationId); z.uuid().parse(input.localProjectId)
    const project = this.workspace.getSnapshot().projects.find(p => p.id === input.localProjectId)
    if (!project) throw new Error('Local project is unavailable.')
    if (this.workflow.hasActiveProject(project.id)) throw new Error('Pause active project work before authorizing this runner or changing its development branch.')
    if (['main', 'master'].includes(input.targetBranch)) throw new Error('Choose a development branch. Main/master are protected team integration targets.')
    await exec('git', ['check-ref-format', '--branch', input.targetBranch])
    const repository = await exec('git', ['-C', project.repoPath, 'remote', 'get-url', 'origin']).then(r => r.stdout.trim()).catch(() => '')
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(repository)) {
      const url = new URL(repository)
      if (url.password || url.search || url.hash || (['http:','https:'].includes(url.protocol) && url.username)) {
        throw new Error('Remove embedded credentials and query parameters from the origin URL before sharing. Use your Git credential manager or SSH key instead.')
      }
    }
    // Sharing a distributed plan requires no remote, published base, or local branch change.
    // The original designated-runner branch behavior is retained.
    if (!input.distributed) {
      const branch = (await exec('git', ['-C', project.repoPath, 'branch', '--show-current'])).stdout.trim()
      if (branch !== input.targetBranch) {
        const exists = await exec('git', ['-C', project.repoPath, 'show-ref', '--verify', `refs/heads/${input.targetBranch}`]).then(() => true).catch(() => false)
        await exec('git', ['-C', project.repoPath, 'switch', ...(exists ? [] : ['--create']), input.targetBranch])
      }
    }
    const existing = this.state.projects.find(p => p.id === project.id)
    if (existing) throw new Error('This project is already shared. Re-enable its original runner instead of publishing a second copy.')
    const runnerId = randomUUID(), secret = randomBytes(32).toString('hex')
    await this.call('team_register_runner', { org: input.organizationId, runner: runnerId, runner_name: input.name || hostname(), secret })
    await this.call('team_create_project', { org: input.organizationId, project: project.id, project_name: project.name, repository, target: input.targetBranch, runner: runnerId })
    this.secrets[`runner:${runnerId}`] = secret
    this.settings.bindings.push({ organizationId: input.organizationId, projectId: project.id, localProjectId: project.id, runnerId, enabled: true })
    this.save(); await this.refresh()
    if(input.distributed){
      await this.enableDistributed(project.id)
      await this.distributedCommand(this.state.projects.find(p=>p.id===project.id)!,{
        projectId:project.id,commandId:randomUUID(),action:'project.publishPlan',payload:{},
      })
    }else await this.tick()
  }
  private async enableDistributed(projectId:string){
    const binding=this.settings.bindings.find(b=>b.projectId===projectId)
    if(!binding)throw new Error('Connect the existing project’s local checkout first.')
    if(this.workflow.hasActiveProject(binding.localProjectId))throw new Error('Pause local work before enabling distributed execution.')
    const local=this.workspace.getSnapshot().projects.find(p=>p.id===binding.localProjectId)!
    await this.distributedCall(projectId,'enable',{snapshot:{description:local.description,instructions:local.instructions,provider:local.defaultProvider,maxParallelAgents:local.maxParallelAgents,testCommand:local.testCommand}})
    await this.refresh()
    for(const task of this.state.tasks.filter(t=>t.project_id===projectId)){
      const own=this.workspace.getSnapshot().tasks.find(t=>t.id===task.id && t.projectId===binding.localProjectId)
      if(own && isDeepStrictEqual(this.graphs.get({projectId:binding.localProjectId,taskId:task.id}).document,graphDocumentSchema.parse(task.graph)))this.secrets[`tree:${projectId}:${task.id}`]=String(task.graph_version)
    }
    this.save()
  }
  private async distributedCommand(project:NonNullable<TeamSnapshot['projects'][number]>,input:z.infer<typeof teamCommandSchema>){
    if(!project)throw new Error('Select a shared project.')
    const data=input.payload
    let binding=this.settings.bindings.find(b=>b.projectId===project.id)
    if(input.action==='project.distribute'){await this.enableDistributed(project.id);await this.refresh();return {}}
    if(input.action==='project.repository'){
      if(!binding || !this.state.runners.some(r=>r.id===binding!.runnerId && r.owner_user_id===this.state.user?.id))throw new Error('Use your own connected computer to attach the code repository.')
      const local=this.workspace.getSnapshot().projects.find(p=>p.id===binding!.localProjectId)
      if(!local)throw new Error('Open the local project first.')
      const repository=await exec('git',['-C',local.repoPath,'remote','get-url','origin']).then(r=>r.stdout.trim()).catch(()=> '')
      if(!repository)throw new Error('Assignments are available now. To run code later, add an origin remote and publish your starting code to '+project.target_branch+', then connect the repository here.')
      repositoryIdentity(repository)
      if(project.repository_url && repositoryIdentity(project.repository_url)!==repositoryIdentity(repository))throw new Error('This project is already connected to a different code repository.')
      await exec('git',['-C',local.repoPath,'fetch','origin',`refs/heads/${project.target_branch}`],{timeout:30000,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}}).catch(()=>{throw new Error('Publish the starting code to '+project.target_branch+' before connecting it for coding work. Assignments are already saved.')})
      await exec('git',['-C',local.repoPath,'merge-base','--is-ancestor','HEAD','FETCH_HEAD']).catch(()=>{throw new Error('Publish your committed starting code to '+project.target_branch+' before running nodes. Assignments are already saved.')})
      if(!project.repository_url)await this.call('team_connect_repository',{project:project.id,repository})
      await this.refresh();return {}
    }
    if(input.action==='project.connect'){
      const localProjectId=z.uuid().parse(data.localProjectId),name=z.string().trim().min(1).max(100).parse(data.name)
      if(binding && this.state.runners.some(r=>r.id===binding!.runnerId && r.owner_user_id===this.state.user?.id))throw new Error('This project is already connected on this computer.')
      if(this.settings.bindings.some(b=>b.localProjectId===localProjectId && b.projectId!==project.id))throw new Error('This checkout is already connected to a different shared project.')
      const local=this.workspace.getSnapshot().projects.find(p=>p.id===localProjectId)
      if(!local)throw new Error('Open the local clone in Projects first.')
      const remote=(await exec('git',['-C',local.repoPath,'remote','get-url','origin'])).stdout.trim()
      if(repositoryIdentity(remote)!==repositoryIdentity(project.repository_url))throw new Error('Select a checkout of the same Git repository.')
      const runnerId=randomUUID(),secret=randomBytes(32).toString('hex')
      await this.distributedCall(project.id,'connect',{runner:runnerId,secret,name})
      this.settings.bindings=this.settings.bindings.filter(b=>b.projectId!==project.id)
      binding={projectId:project.id,localProjectId,organizationId:project.organization_id,runnerId,enabled:true}
      this.secrets[`runner:${runnerId}`]=secret;this.settings.bindings.push(binding);this.save();await this.refresh();return {}
    }
    if(input.action==='project.publishPlan'){
      if(!binding || !this.state.runners.some(r=>r.id===binding!.runnerId && r.owner_user_id===this.state.user?.id))throw new Error('Connect your own local checkout first.')
      const localTasks=this.workspace.getSnapshot().tasks.filter(t=>t.projectId===binding!.localProjectId && !t.archivedAt)
      const published=new Set(this.state.tasks.filter(t=>t.project_id===project.id).map(t=>t.id)),visiting=new Set<string>()
      const publish=async(id:string):Promise<void>=>{
        if(published.has(id))return
        if(visiting.has(id))throw new Error('Local task dependency cycle.')
        const task=localTasks.find(t=>t.id===id);if(!task)throw new Error('Publish the missing prerequisite task first.')
        visiting.add(id);for(const dep of task.dependencyIds)await publish(dep)
        const graph=this.graphs.get({projectId:binding!.localProjectId,taskId:id})
        const receipt=await this.distributedCall(project.id,'task.publish',{id,title:task.title,description:task.description,acceptanceCriteria:task.acceptanceCriteria,dependencyIds:task.dependencyIds,requiredFiles:task.requiredFiles,document:graph.document}) as {created:boolean;graphVersion:number}
        if(receipt.created)this.secrets[`tree:${project.id}:${id}`]=String(receipt.graphVersion)
        this.save()
        published.add(id);visiting.delete(id)
      }
      for(const task of localTasks)await publish(task.id)
      await this.refresh();return {}
    }
    if(input.action==='project.settings'){
      if(!binding)throw new Error('Connect the project’s local checkout first.')
      const local=this.workspace.getSnapshot().projects.find(p=>p.id===binding!.localProjectId)!
      const result=await this.distributedCall(project.id,'project.settings',{snapshot:{description:local.description,instructions:local.instructions,provider:local.defaultProvider,maxParallelAgents:local.maxParallelAgents,testCommand:local.testCommand}})
      await this.refresh();return result
    }
    const task=this.state.tasks.find(t=>t.id===data.taskId && t.project_id===project.id)
    if(!task)throw new Error('Select a shared task.')
    if(input.action==='task.assign'){
      if(!canAssignTeamTask(this.snapshot(),task))throw new Error(taskAssignmentRestricted)
      const result=await this.call('team_assign_task',{task:task.id,assignee:data.assigneeId ?? null,expected_revision:data.expectedRevision,expected_graph_revision:data.expectedGraphRevision})
      await this.refresh();return result
    }
    let result:unknown
    if(input.action==='graph.save'){
      const document=graphDocumentSchema.parse(data.document)
      const issues=validateTopology(document).issues.filter(i=>i.blocksSave)
      if(issues.length)throw new Error(issues.map(i=>i.message).join('\n'))
      result=await this.distributedCall(project.id,'graph.save',{...data,document})
    }else if(['node.assign','workflow.accept','workflow.review','node.release','merge.release','task.archive','task.restore'].includes(input.action)){
      const operation=input.action==='workflow.accept'?'node.accept':input.action==='workflow.review'?'node.review':input.action
      result=await this.distributedCall(project.id,operation,data)
    }else{
      if(!binding?.enabled || !this.secrets[`runner:${binding.runnerId}`])throw new Error('Connect and enable this computer’s checkout first.')
      if(!this.state.runners.some(r=>r.id===binding!.runnerId && r.owner_user_id===this.state.user?.id && r.enabled))throw new Error('Connect this checkout using your own team account before controlling local work.')
      if(['assignment.finish','node.stop','node.open'].includes(input.action)){
        const localRun=this.distributed.snapshot().find(r=>r.id===data.runId)
        if(localRun && (localRun.projectId!==project.id || localRun.taskId!==task.id))throw new Error('The local attempt belongs to a different shared task.')
      }
      if(input.action==='task.sync'){
        if(this.distributed.hasActive(binding.localProjectId,task.id))throw new Error('Stop local shared-node work before importing the tree.')
        this.syncTask(binding,task,new Set())
        const graph=this.graphs.get({projectId:binding.localProjectId,taskId:task.id})
        this.graphs.save({projectId:binding.localProjectId,taskId:task.id,expectedRevision:graph.revision,commandId:randomUUID(),document:graphDocumentSchema.parse(task.graph)})
        this.secrets[`tree:${project.id}:${task.id}`]=String(task.graph_version ?? 1);this.save()
        result={localProjectId:binding.localProjectId,taskId:task.id}
      }else if(input.action==='graph.publish'){
        if(this.secrets[`tree:${project.id}:${task.id}`]!==String(task.graph_version ?? 1))throw new Error('The local planning tree is not based on the current shared version. Compare and retain local edits, then import the current shared tree before publishing.')
        const graph=this.graphs.get({projectId:binding.localProjectId,taskId:task.id})
        result=await this.distributedCall(project.id,'graph.save',{taskId:task.id,expectedRevision:task.graph_version ?? 1,document:graph.document})
        this.secrets[`tree:${project.id}:${task.id}`]=String((result as {revision:number}).revision);this.save()
      }else if(input.action==='node.start'){
        if(Number(data.expectedGraphRevision)!==(task.graph_version ?? task.workflow?.graphRevision ?? 1))throw new Error('The tree changed. Refresh and inspect the saved node before starting.')
        if(!canWorkTeamNode(this.snapshot(),task,String(data.nodeId)))throw new Error('This node is assigned to another teammate. Only its assignee, a higher-level teammate, or an Admin can run it.')
        // Context is available to existing scoped worker MCP tools; execution remains in the team adapter.
        this.syncTask(binding,task,new Set())
        result=await this.distributed.start(binding,project,task,data)
      }else if(input.action==='assignment.finish')result=await this.distributed.finish(z.uuid().parse(data.runId),typeof data.summary==='string'?data.summary:undefined)
      else if(input.action==='node.stop'){const id=z.uuid().parse(data.runId);result=this.distributed.snapshot().some(r=>r.id===id)?await this.distributed.cancel(id):await this.distributedCall(project.id,'node.cancel',{taskId:task.id,runId:id,runner:binding.runnerId,secret:this.secrets[`runner:${binding.runnerId}`]})}
      else if(input.action==='node.inspect'){const attempt=this.state.attempts?.find(a=>a.id===data.runId && a.task_id===task.id);if(!attempt?.result)throw new Error('No contribution is available for inspection.');result=await this.distributed.inspect(binding,project,{id:attempt.id,nodeId:attempt.node_id,result:attempt.result})}
      else if(input.action==='node.open')result=await this.distributed.open(z.uuid().parse(data.runId))
      else if(input.action==='workflow.integrate' || input.action==='workflow.verify'){if(Number(data.expectedRevision)!==task.workflow?.revision)throw new Error('Workflow changed. Refresh and review before integrating.');result=await this.distributed.integrate(binding,project,task,input.action!=='workflow.verify')}
      else if(input.action==='workflow.pause'){await this.distributed.stopProject(binding.localProjectId,task.id);result={}}
      else throw new Error('Choose a node and Work on this computer. Shared workflows do not start every node on one machine.')
    }
    await this.refresh();return result
  }
  async setRunner(input: { projectId: string; enabled: boolean }) {
    const binding = this.settings.bindings.find(b => b.projectId === input.projectId)
    if(this.state.projects.find(p=>p.id===input.projectId)?.execution_mode==='distributed'){
      if(!binding)throw new Error('This computer is not connected.')
      if(!input.enabled)await this.distributed.stopProject(binding.localProjectId)
      await this.distributedCall(input.projectId,'device.toggle',{runner:binding.runnerId,enabled:input.enabled})
    }else await this.call('team_set_runner', { project: input.projectId, enabled: input.enabled })
    if (binding) { binding.enabled = input.enabled; this.save(); if (!input.enabled) await this.pauseProject(binding.localProjectId) }
    await this.refresh()
  }
  private async pauseProject(projectId: string) {
    for (const task of this.workspace.getSnapshot().tasks.filter(t => t.projectId === projectId && !t.archivedAt)) {
      if (this.execution.hasActiveTask({ projectId, taskId: task.id })) await this.workflow.pause({ projectId, taskId: task.id }).catch(() => {})
    }
  }
  private async tick() {
    if (this.busy || this.stopped || !this.client) return
    this.busy = true; this.state.syncing = true
    try {
      await this.refresh()
      if (!this.state.user) return
      for (const binding of this.settings.bindings.filter(b => b.enabled)) {
        if(this.state.projects.find(p=>p.id===binding.projectId)?.execution_mode==='distributed')continue
        const secret = this.secrets[`runner:${binding.runnerId}`]
        if (!secret) continue
        const lease = { project: binding.projectId, runner: binding.runnerId, secret }
        let generation: number
        try {
          const claim = await this.call('team_claim', lease) as { generation: number; command: TeamJob | null }
          generation = claim.generation; this.generations.set(binding.projectId, generation)
          if (claim.command?.id) {
            let failure: string | null = null, output: Record<string, unknown> = {}
            const heartbeat = setInterval(() => {
              void this.call('team_heartbeat', { ...lease, generation }).catch(async error => { this.fail(error); await this.pauseProject(binding.localProjectId) })
            }, 10_000)
            try { output = await this.execute(binding, claim.command, generation) }
            catch (error) { failure = error instanceof Error ? error.message : String(error) }
            finally { clearInterval(heartbeat) }
            await this.call('team_finish_command', { ...lease, generation, command: claim.command.id, failure, output })
          }
          await this.publishState(binding, generation)
        } catch (error) {
          await this.pauseProject(binding.localProjectId); this.fail(error)
        }
      }
      await this.refresh()
    } catch (error) { this.fail(error); for (const binding of this.settings.bindings.filter(b => b.enabled)) await this.pauseProject(binding.localProjectId) }
    finally { this.busy = false; this.state.syncing = false; this.emit() }
  }
  private async execute(binding: Binding, job: TeamJob, generation: number): Promise<Record<string, unknown>> {
    const projectId = binding.localProjectId
    const taskId = z.uuid().parse(job.payload.taskId)
    const identity = { projectId, taskId }
    const remoteTask = this.state.tasks.find(t => t.id === taskId && t.project_id === binding.projectId)
    if (!remoteTask) throw new Error('Refresh required: shared task is unavailable.')
    if (job.action === 'task.sync') {
      this.syncTask(binding, remoteTask, new Set())
      return { taskId }
    }
    if (!['workflow.pause','node.stop','task.archive','task.restore'].includes(job.action)) {
      const localTask = this.workspace.getSnapshot().tasks.find(t => t.id === taskId && t.projectId === projectId)
      if (!localTask || this.inputHash({ title:localTask.title, description:localTask.description, acceptanceCriteria:localTask.acceptanceCriteria, dependencyIds:localTask.dependencyIds, requiredFiles:localTask.requiredFiles }) !== this.inputHash({ title:remoteTask.title, description:remoteTask.description, acceptanceCriteria:remoteTask.acceptance_criteria, dependencyIds:remoteTask.dependency_ids, requiredFiles:remoteTask.required_files })) {
        throw new Error('Shared task inputs differ from the runner. Pause active work if needed, then use Sync task inputs before starting, reviewing or integrating this result.')
      }
    }
    const payload = { ...job.payload, ...identity }
    switch (job.action) {
      case 'graph.save': return { revision: this.graphs.save({ ...payload, commandId: job.id }).revision }
      case 'workflow.start': this.workflow.start(payload); break
      case 'workflow.pause': await this.workflow.pause(identity); break
      case 'task.archive': {
        await this.workflow.archive(identity)
        const localTask = this.workspace.getSnapshot().tasks.find(t => t.id === taskId && t.projectId === projectId)!
        this.workspace.archiveTask({ ...identity, expectedRevision: localTask.revision }); break
      }
      case 'task.restore': {
        const localTask = this.workspace.getSnapshot().tasks.find(t => t.id === taskId && t.projectId === projectId)!
        this.workspace.restoreTask({ ...identity, expectedRevision: localTask.revision }); break
      }
      case 'node.start': return this.workflow.startNode(payload)
      case 'node.stop': await this.execution.stop(payload); break
      case 'workflow.accept': this.workflow.accept(payload, 'desktop-human'); break
      case 'workflow.review': this.workflow.review(payload, 'desktop-human'); break
      case 'assignment.finish': {
        const nodeId = z.uuid().parse(job.payload.nodeId)
        const node = this.execution.get({ ...identity, nodeId })
        if (!node.active || !node.threadId?.startsWith('terminal:')) throw new Error('This node has no active terminal assignment.')
        if (job.payload.runId !== node.active.runId) throw new Error('Attempt changed. Refresh before handing back a result.')
        await this.terminals.finish({ sessionId: node.threadId.slice(9), summary: 'Handed back by an authenticated team member for checks and acceptance.' }); break
      }
      case 'workflow.integrate': return this.integrate(binding, remoteTask, generation, Number(job.payload.expectedRevision))
      default: throw new Error('Unknown runner command.')
    }
    return {}
  }
  private syncTask(binding: Binding, remote: TeamTask, visiting: Set<string>) {
    if (visiting.has(remote.id)) throw new Error('Task dependency cycle in shared inputs.')
    visiting.add(remote.id)
    for (const dependencyId of remote.dependency_ids) {
      if (!this.workspace.getSnapshot().tasks.some(t => t.id === dependencyId && t.projectId === binding.localProjectId)) {
        const dependency = this.state.tasks.find(t => t.id === dependencyId && t.project_id === binding.projectId)
        if (!dependency) throw new Error('Prerequisite task has not synchronized. Refresh and retry task input sync.')
        this.syncTask(binding, dependency, visiting)
      }
    }
    const projectId = binding.localProjectId
    const fields = { title: remote.title, description: remote.description, acceptanceCriteria: remote.acceptance_criteria, dependencyIds: remote.dependency_ids, requiredFiles: remote.required_files }
    const existing = this.workspace.getSnapshot().tasks.find(t => t.id === remote.id && t.projectId === projectId)
    if (existing) this.workspace.updateTask({ projectId, taskId: existing.id, expectedRevision: existing.revision, ...fields })
    else this.workspace.createTask({ projectId, ...fields }, remote.id)
    this.graphs.get({ projectId, taskId: remote.id })
    visiting.delete(remote.id)
  }
  private inputHash(value: { title:string; description:string; acceptanceCriteria:string; dependencyIds:string[]; requiredFiles:string[] }) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
  }
  private async integrate(binding: Binding, task: TeamTask, generation: number, expectedRevision: number) {
    const project = this.state.projects.find(p => p.id === binding.projectId)!
    const identity = { projectId: binding.localProjectId, taskId: task.id }
    const before = this.workflow.get(identity)
    if (before.revision !== expectedRevision) throw new Error('Workflow changed before integration. Refresh and review again.')
    const preview = await this.workflow.previewIntegration({ ...identity, expectedRevision: before.revision })
    if (preview.targetBranch !== project.target_branch || ['main','master'].includes(preview.targetBranch ?? '')) throw new Error('Integration target does not match the approved development branch. Main/master are protected.')
    if (preview.status !== 'ready' && preview.status !== 'integrated') throw new Error(preview.message)
    const local = this.workspace.getSnapshot().projects.find(p => p.id === identity.projectId)!
    // Check the actual merged tree, not just the independently tested node branches.
    if (preview.status === 'ready' && preview.mergedTree && local.testCommand.trim()) {
      const worktree = this.execution.worktrees.get(task.id)!
      // A temporary detached worktree gives checks the exact merged tree without moving target refs.
      const commit = (await exec('git', ['-C', local.repoPath, 'commit-tree', preview.mergedTree, '-p', preview.targetHead!, '-m', 'Team integration verification'], { env: { ...process.env, GIT_AUTHOR_NAME: 'AgentConstella', GIT_AUTHOR_EMAIL: 'constella@localhost', GIT_COMMITTER_NAME: 'AgentConstella', GIT_COMMITTER_EMAIL: 'constella@localhost' } })).stdout.trim()
      const path = join(this.directory, `integration-${randomUUID()}`)
      await exec('git', ['-C', local.repoPath, 'worktree', 'add', '--detach', path, commit])
      try {
        const tests = await runChecks(local.testCommand, path, new AbortController().signal, () => {})
        if (tests.status !== 'passed') throw new Error(`Final combined checks failed: ${tests.output}`)
      } finally { await exec('git', ['-C', worktree.path, 'worktree', 'remove', path]).catch(() => {}) }
    }
    await this.call('team_heartbeat', { project: binding.projectId, runner: binding.runnerId, secret: this.secrets[`runner:${binding.runnerId}`], generation })
    const plan = preview.status === 'integrated' ? preview : await this.workflow.integrate({ ...identity, expectedRevision: preview.workflowRevision, targetBranch: preview.targetBranch, targetHead: preview.targetHead }, 'desktop-human')
    if (plan.status !== 'integrated' || !plan.commit) throw new Error(plan.message)
    if (!project.repository_url) throw new Error('Integrated locally; configure an origin remote, then retry publication. Shared Done requires a verified remote branch.')
    const remote = (await exec('git', ['-C', local.repoPath, 'remote', 'get-url', 'origin'])).stdout.trim()
    if (remote !== project.repository_url) throw new Error('The origin URL changed. Inspect the shared repository binding before publishing.')
    await exec('git', ['-C', local.repoPath, 'push', 'origin', `refs/heads/${project.target_branch}:refs/heads/${project.target_branch}`], { timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
    const remoteHead = (await exec('git', ['-C', local.repoPath, 'ls-remote', '--heads', 'origin', project.target_branch], { timeout: 30_000 })).stdout.split(/\s/)[0]
    if (remoteHead !== plan.commit) throw new Error('Remote branch differs from the integration receipt. Inspect it before retrying.')
    this.secrets[`receipt:${task.id}`] = plan.commit; this.save()
    return { commit: plan.commit, targetBranch: project.target_branch }
  }
  private async publishState(binding: Binding, generation: number) {
    const snapshot = this.workspace.getSnapshot(), project = snapshot.projects.find(p => p.id === binding.localProjectId)
    if (!project) throw new Error('Runner project folder is no longer registered locally.')
    const tasks = await Promise.all(snapshot.tasks.filter(t => t.projectId === project.id).map(async task => {
      const identity = { projectId: project.id, taskId: task.id }, graph = this.graphs.get(identity), workflow = this.workflow.get(identity)
      const runs = graph.document.nodes.filter(n => n.type === 'agent').flatMap(node => this.execution.get({ ...identity, nodeId: node.id }).runs).sort((a,b) => a.startedAt.localeCompare(b.startedAt))
      const latest = runs.at(-1)
      const localInputs = { title:task.title,description:task.description,acceptanceCriteria:task.acceptanceCriteria,dependencyIds:task.dependencyIds,requiredFiles:task.requiredFiles }
      const remote = this.state.tasks.find(t => t.id === task.id && t.project_id === binding.projectId)
      const remoteInputs = remote && { title:remote.title,description:remote.description,acceptanceCriteria:remote.acceptance_criteria,dependencyIds:remote.dependency_ids,requiredFiles:remote.required_files }
      const localHash = this.inputHash(localInputs), remoteHash = remoteInputs && this.inputHash(remoteInputs)
      const preserveRemote = !!remoteInputs && remoteHash !== localHash && remoteHash !== this.secrets[`inputs:${task.id}`]
      const nodeResults: NonNullable<TeamTask['node_results']> = {}
      for (const run of new Map(runs.map(run => [run.nodeId,run])).values()) {
        const cacheKey = `${run.id}:${run.changes?.after.commit ?? ''}:${run.status}`
        const cached = this.evidenceCache.get(cacheKey)
        if (cached) { nodeResults[run.nodeId] = cached; continue }
        const diffs = []
        for (const file of run.changes?.files.slice(0,8) ?? []) {
          const diff = await this.execution.getDiff({ ...identity, nodeId: run.nodeId, runId: run.id, path: file.path }).catch(() => null)
          if (diff) diffs.push({ path: file.path, original: diff.original.slice(0,20000), modified: diff.modified.slice(0,20000), binary: diff.binary })
        }
        nodeResults[run.nodeId] = { runId: run.id, status: run.status, summary: run.items.filter(i => i.type === 'agent_message').map(i => i.text).join('\n').slice(-32000), checks: run.tests.output.slice(-16000), commit: run.changes?.after.commit, files: run.changes?.files.map(f => f.path) ?? [], diffs }
        if (run.changes && ['completed','failed','cancelled','interrupted'].includes(run.status)) this.evidenceCache.set(cacheKey,nodeResults[run.nodeId])
      }
      return { id: task.id, localId: task.id, ...(preserveRemote ? remoteInputs : localInputs),
        inputBaseline: preserveRemote ? null : localHash,
        status: task.status === 'done' && this.secrets[`receipt:${task.id}`] !== workflow.integration?.commit ? 'doing' : task.status,
        graph: graph.document, workflow, nodeResults, archivedAt: task.archivedAt,
        runRecords: runs.map(run => ({ id: run.id, nodeId: run.nodeId, graphRevision: run.graphRevision, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt, prompt: run.prompt, options: run.options, summary: run.items.filter(i => i.type === 'agent_message').map(i => i.text).join('\n').slice(-32000), checks: run.tests, changes: run.changes })),
        result: latest ? { summary: latest.items.filter(item => item.type === 'agent_message').map(item => item.text).join('\n').slice(-32000), checks: latest.tests.output.slice(-16000), commit: latest.changes?.after.commit, files: latest.changes?.files.map(f => f.path) ?? [] } : null,
      }
    }))
    const projectSnapshot = { description: project.description, instructions: project.instructions, provider: project.defaultProvider, maxParallelAgents: project.maxParallelAgents }
    const hash = createHash('sha256').update(JSON.stringify([projectSnapshot,tasks])).digest('hex')
    if (this.publishHashes.get(project.id) === hash) return
    await this.call('team_publish', { project: binding.projectId, runner: binding.runnerId, secret: this.secrets[`runner:${binding.runnerId}`], generation, project_snapshot: projectSnapshot, task_snapshots: tasks })
    for (const task of tasks) if (task.inputBaseline) this.secrets[`inputs:${task.id}`] = task.inputBaseline
    this.save()
    this.publishHashes.set(project.id, hash)
  }
  shutdown() { this.stopped = true;this.distributed.shutdown(); if (this.timer) clearInterval(this.timer); this.client?.realtime.disconnect(); this.client?.auth.stopAutoRefresh() }
}
