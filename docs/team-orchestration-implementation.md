# AgentConstella: team orchestration implementation plan

> Historical proposal from the earlier SDK-based checkout. The updated audit and implementation status are in [plan.md](../plan.md); use the [run guide](team-runbook.md) for the current native Codex/Claude team flow. The old assumptions about missing Claude support and terminal survival are superseded.

Date: 2026-11-06

Status: proposed implementation plan. The team features below are not implemented by this document.

## 1. Goal in plain language

Today, one person's computer stores the board, decides what runs next, and runs the agents. Other people cannot reliably share that board or control the same workflow.

The team version splits those responsibilities:

1. **The desktop app is the team's control panel.** People create tasks, inspect progress, and review results here.
2. **Supabase is the shared coordinator and record keeper.** It stores team membership, projects, tasks, dependencies, job ownership, approvals, and history.
3. **A runner is the computer that does the work.** It runs Codex or Claude, edits an authorized repository, executes tests, and reports the result.
4. **Git distributes the code.** A shared repository holds branches and integrated changes. Supabase holds their coordination data and review evidence.

Example: Alice creates a task. Bob sees it on his desktop. Alice starts its workflow. The project's designated runner claims the job and runs Codex. Both see progress. Bob reviews the exact result. Once the approved code reaches the project's shared target branch, the task becomes Done and dependent tasks can proceed.

If the runner is offline, the job stays queued. Supabase can keep the board available, but it cannot execute commands on a sleeping computer.

## 2. What already exists

The inspected project already supplies substantial reusable behavior:

| Existing implementation | Team adaptation |
| --- | --- |
| Electron and React interface | Add sign-in, organization selection, members, runner status, and shared updates. |
| Local SQLite and application services | Move shared authoritative records to Postgres; retain local machine state and cache. |
| Task graphs, validation, revisions, history, and Undo | Preserve these rules behind authenticated commands and tenant checks. |
| `WorkflowService` dependency scheduling | Extract transition decisions and replace process-local coordination with transactional shared coordination. |
| `NodeExecutionService` and Codex SDK integration | Adapt execution into a registered runner with a provider interface. |
| Per-node worktrees, tests, and task result combination | Keep these on the runner; publish commit IDs, diffs, and test evidence. |
| Human acceptance and branch integration | Record real reviewer identities and integrate against a shared Git target. |
| Scoped manager/worker MCP tools | Preserve scoped capabilities and route shared mutations through server commands. |

Important current assumptions: `projects.repoPath` identifies a local folder; active-run tracking and several locks live in memory; restarting Electron interrupts local execution. Current human decision records identify a generic human rather than a team user.

Use current source and [parallel workflow notes](parallel-workflows.md) as the execution reference. Older scheduling milestone notes include historical behavior.

## 3. MVP architecture decisions

- Use **one Supabase project per deployment/environment**, with many customer organizations separated by membership and Row Level Security (RLS).
- Use Supabase Auth, Postgres, Realtime, private Storage, Edge Functions, and transactional database functions.
- Start with **one designated runner per project**. That runner may run independent nodes concurrently within the configured limits.
- Start with the existing Codex execution path. Add Claude behind the same runner contract after the first team workflow works.
- Keep the runner in Electron's main process for the first pilot. Running requires that application process to remain alive. Extract a background service when execution must survive closing the app.
- Treat Postgres as the authority for team projects. SQLite retains local paths, cache, process recovery details, and explicitly personal projects.
- Use a Postgres `jobs` table with atomic claims for MVP dispatch. Supabase Queues can replace the delivery mechanism later if needed.
- Keep graph documents as versioned JSONB. Store statuses, tenant IDs, revisions, leases, and other scheduling fields in typed columns.
- Keep integration explicit. Team-mode Done means the accepted result has reached the configured shared Git target branch.
- Require an online connection for team mutations in the MVP. Retained offline drafts must be reconciled before submission.

Defer arbitrary multi-machine handoffs, simultaneous graph co-editing, private-project ACLs, enterprise SSO, billing, and a general-purpose workflow engine. All active organization members can read organization projects in the initial model.

## 4. Component responsibilities

```mermaid
flowchart TD
    UI[Team desktop apps]
    CMD[Command handlers: Edge Functions and SQL]
    SB[Supabase: Auth, Postgres, RLS, Realtime, Storage]
    RUN[Designated runner: provider, Git, worktrees, tests]
    GIT[Shared Git repository]

    UI -->|Edit, start, approve, cancel| CMD
    CMD <-->|Authorize and commit| SB
    SB -->|Shared reads and live updates| UI
    RUN <-->|Claim, heartbeat, events, results| CMD
    RUN <-->|Fetch and push branches| GIT
```

| Component | Owns |
| --- | --- |
| Renderer | User interaction, drafts, cached views, and displaying authoritative state. |
| Electron main process | Secure desktop authentication callbacks, local repository mapping, IDE launching, and pilot runner lifecycle. |
| Server commands | Authorization, version checks, valid state transitions, job admission, concurrency, approvals, and audit events. |
| Postgres | Shared persistence, transactions, constraints, durable dispatch, and lease ownership. |
| Runner | Filesystem access, provider sessions, worktrees, execution, checks, cancellation, and result publication. |
| Realtime | Promptly notifying clients about changes; clients reload persisted state after reconnecting. |
| Git remote | Sharing source commits and establishing the authoritative integrated target. |

Clients can read shared state under RLS. Shared mutations go through authorized commands. No desktop independently advances the shared workflow merely because it received a live event.

## 5. MVP data model

Use UUIDs for application identities and server-generated timestamps. Add `organization_id` to shared tenant-owned records. Authentication identity comes from Supabase Auth.

| Table | Minimum information |
| --- | --- |
| `organizations` | `id`, `name`, `owner_user_id`, settings, timestamps. |
| `organization_members` | Organization, user, role, membership status; unique organization/user pair. |
| `invitations` | Organization, normalized email, proposed role, token hash, expiry, inviter, acceptance time. |
| `projects` | Organization, repository identity/remote, target branch, instructions, approved commands, concurrency limit, revision. |
| `tasks` | Organization/project, creator, optional assignee, description, acceptance criteria, required files, board state, revision, archive time. |
| `task_dependencies` | Organization/project, task, prerequisite task; unique pair; no self-reference. |
| `workflow_versions` | Task, version number, immutable graph JSONB, configuration fingerprint, creator. |
| `workflow_runs` | Task, pinned workflow version, configuration snapshot, base commit, scheduling mode, phase, revision, initiator. |
| `node_runs` | Workflow run, graph node, attempt number, provider, runner, status, input/result commits, check summary, provider-session reference. |
| `jobs` | Workflow/node or integration operation, status, runner binding, attempt, lease generation/expiry, retry time, cancellation request, idempotency key. |
| `runners` | Organization, registering user, public identity, capabilities, enabled/revoked state, last heartbeat. |
| `runner_projects` | Organization, runner, project, authorization policy; one enabled designated runner per project initially. |
| `approvals` | Workflow/node, exact attempt/result commit, authenticated reviewer, decision, note, workflow revision, time. |
| `events` | Organization/project, event type, actor kind/ID, run/job references, sequence, payload, time. Append-only. |
| `artifacts` | Run, private object reference, artifact type, content hash, size, creation time. |

Retain and adapt agent profiles, skills, manager conversations, worker conversations, messages, and change history. Add tenant ownership and actor identity. Shared skill content must be versioned or snapshotted for reproducible runs.

### Data rules

- Use composite foreign keys or equivalent transactional validation to prevent cross-organization and cross-project relationships.
- Validate dependency cycles atomically against the current task/graph revision. Concurrent edits must not create a cycle.
- Keep immutable workflow versions separate from active execution state. A run pins prompts, profile/skill versions, model settings, commands, and input commits.
- Allow only one active attempt for a node within a workflow run. Enforce command idempotency with unique constraints scoped to organization and operation.
- Separate successful execution, accepted results, workflow completion, and Git integration. They are distinct facts.
- Keep raw local checkout paths and IDE settings in the runner's local database. The shared project identifies the repository.
- Keep machine-specific provider session files local. A shared transcript or thread ID alone does not make a provider conversation resumable on another machine.
- Archive team records before destructive deletion. Define retention and cleanup for logs and artifacts.

## 6. Roles and authority

Use three human roles initially:

| Role | Allowed actions |
| --- | --- |
| Owner/Admin | Manage members, runner bindings, project execution policy, and executable commands; approve integrations. Only the owner transfers ownership or deletes the organization. |
| Member | Create/edit tasks and workflows, start permitted runs, request cancellation, inspect results, and perform assigned reviews. |
| Viewer | Read project boards, progress, evidence, and permitted history. |

Reviewer assignment is a capability within these roles. Keep integration permission restricted initially. Prevent removing the owner without transferring ownership.

Runner identity is a separate machine identity. Agent profiles such as manager and worker describe execution capabilities; they are not human membership roles.

### Authorization requirements

- Verify current membership for each command. Do not accept a client-provided actor ID, role, or `desktop-human` marker as authority.
- Protect exposed tables with RLS and appropriate grants. Clients cannot write run state, leases, approvals, membership privileges, or audit events directly.
- Apply tenant access checks to private Storage objects and realtime channels as well as database rows.
- Keep privileged database helpers narrowly scoped; harden any security-definer function and verify the caller explicitly.
- Never embed Supabase secret/service-role keys or database passwords in the distributed desktop app or runner.
- Pair runners through an authenticated administrator action. Store the runner credential securely and exchange it for short-lived, scoped access. Validate identity, project binding, and current lease on every execution callback.
- The runner owner explicitly permits execution for a project. Team membership alone must not register or control another member's computer.
- Pass a minimal environment to provider and test subprocesses. Do not inherit Supabase administrative secrets or runner credentials into agent-accessible execution.
- Recheck authorization and job validity when claiming, acknowledging results, approving, and integrating. Revoked runners cannot claim new work; active work is instructed to stop and later reports are rejected.

## 7. Server command contracts

Use Edge Functions for authenticated request handling and reusable TypeScript domain logic. Use transactional SQL functions for the atomic state changes and invariants. Keep SQL as the final enforcement boundary for competing commands.

| Command family | Required behavior |
| --- | --- |
| Organization create/invite/accept/change role | Validate identity, invitation target and expiry, owner rules, and audit the result. |
| Project/task/graph edit | Validate membership, scope, referenced records, expected revision, and immutable version creation where applicable. |
| Workflow start/resume/pause | Pin a valid configuration; enforce prerequisites and policy; persist scheduling intent and jobs. |
| Runner register/bind/revoke | Authorize the human actor and the runner's allowed organization/project scope. |
| Job claim/heartbeat | Atomically grant or renew a lease for an eligible runner, subject to capacity and current authorization. |
| Run events/finish | Validate run, attempt, event sequence, lease generation, and allowed transition; deduplicate repeated submissions. |
| Cancel | Persist cancellation intent, notify the runner, and await acknowledgement. |
| Accept/review | Derive reviewer identity; bind the decision to the exact current result and workflow revision. |
| Preview/integrate | Validate accepted evidence, target commit, authorization, integration serialization, and final integration receipt. |

Mutation requests carry a stable `command_id` and the relevant expected revision. Idempotency records include a request hash: reuse of the same ID with a different payload is rejected. Return the committed revision, stable error code, and updated resource reference.

Use RLS-protected queries for reads. Runner callbacks use machine authorization, not a human session with broad editing rights.

## 8. Scheduling and failure behavior

### Admission and progression

1. Start validates membership, the saved workflow, provider/runner availability, and configuration references.
2. Persist the run and scheduling intent. Unmet task prerequisites produce a visible waiting state.
3. When prerequisites are met, create jobs only for eligible nodes. Use transaction locks and uniqueness constraints so simultaneous requests cannot admit duplicate work.
4. Claiming a job checks project and runner capacity atomically and reserves an execution slot. A job cannot be claimed by a second runner while the lease is valid.
5. The runner prepares an isolated worktree from the recorded input commit and verifies required files before inference.
6. The runner executes the provider, performs checks, collects changes, and publishes evidence. Combining node results remains serialized per task.
7. Server logic accepts completion only for the current attempt and lease. Manual nodes wait for human acceptance; automatic acceptance is an explicit saved policy evaluated by server logic.
8. Human-review nodes record a reviewer decision. End is reached only when required results and review gates are satisfied.
9. Integration publishes the accepted task result to the shared target. Only verified integration makes the task Done and releases task-level dependents.

Preserve both dependency rules: graph predecessors require current acceptance; prerequisite tasks require verified integration. When upstream work changes, invalidate affected downstream acceptance and retain the history and code evidence.

Use short, idempotent state-change handlers plus a periodic reconciliation scan. A transaction can update state and create durable jobs together. Triggers can record events or invoke this bounded work. Realtime broadcasts are notifications, not durable dispatch.

### Recovery rules

- Job delivery and HTTP callbacks may repeat. Completion, approval, and integration handlers must tolerate duplicates.
- Renew leases using server time. Reject expired or superseded lease generations on callbacks.
- A missed heartbeat means execution is uncertain, not proven dead. The runner watchdog stops execution on lease loss; reconcile local process and Git state before authorizing a new attempt with side effects.
- Fencing stale database reports does not stop an old operating-system process. Keep lease-loss shutdown in the runner and serialize Git publication. Do not promise exactly-once execution.
- Persist provider/test failures and require explicit retry for MVP. Do not automatically repeat uncertain coding or integration operations.
- Cancellation moves through `cancel_requested` to an acknowledged terminal state. Do not display Cancelled merely because a desktop sent a request.
- Runner restart reconciles its own known attempts. It must not pause every workflow merely because one viewing desktop restarted.
- Buffer events locally with stable IDs/sequences and replay them safely after reconnecting. Never resume a side-effecting operation solely from a cached UI state.
- A recovery scan identifies expired leases, stuck cancellation, offline runners, and unpublished integration outcomes. It records actionable states instead of blindly rerunning jobs.

## 9. Shared code and integration

The first team release needs an explicit shared repository contract:

1. Bind a project to its Git remote and target branch. The designated runner keeps an authorized local checkout and fetches before preparation.
2. Name result branches with stable task/run identifiers to avoid collisions between machines or repeated titles.
3. Publish result branches and private review evidence. Restrict runner credentials to the intended repositories.
4. Before integrating, combine the approved result with the current target in an isolated workspace and run configured checks on that final combination.
5. Compare the target head again before publishing. If it moved, prepare and validate the new combination.
6. Publish through the repository's allowed process: a pull request where required, or an explicitly configured protected integration path. Respect branch protection and never force-push the target.
7. Verify the accepted result is represented in the shared target, record the remote target commit, and then mark the task integrated. Handle squash/rebase merges through provider merge evidence rather than assuming the original commit remains an ancestor.
8. Acknowledge and reconcile cases where the Git operation succeeded but its database callback failed. An idempotent retry records the receipt instead of applying the change again.

Local-only personal projects may retain existing local integration behavior. Team-mode status must clearly identify the shared target. Database state and a Git push cannot be one transaction, so integration requires durable intent and reconciliation.

## 10. Delivery phases and completion checks

Implement these phases in order. Each phase should produce a reviewable, working increment.

### Phase 0: isolate reusable logic

- [ ] Introduce a team-mode boundary while retaining existing personal behavior.
- [ ] Extract pure graph validation and transition planning from Electron-dependent orchestration.
- [ ] Define shared command, runner, provider, and event contracts.
- [ ] Separate repository identity from local checkout configuration in the types.
- [ ] Preserve current acceptance, dependency, revision, worktree, and history behavior as reference cases.

**Complete when:** a workflow transition can be evaluated without Electron, a filesystem, or a live provider; existing personal workflows still behave as before.

### Phase 1: shared team board

- [ ] Add versioned Supabase migrations, tenant constraints, and RLS policies.
- [ ] Add desktop sign-in with a secure callback/session flow, sign-out, and organization selection.
- [ ] Add organization creation, invitations, membership management, and the three roles.
- [ ] Move team projects/tasks and their edits to authenticated shared commands.
- [ ] Subscribe to shared updates and reload state after reconnecting.
- [ ] Retain drafts when a save is rejected because another person edited the resource.

**Complete when:** Alice and Bob see the same board on different machines; an unrelated user cannot read or modify it; a Viewer cannot mutate it; stale edits do not overwrite newer changes.

### Phase 2: durable workflow coordination

- [ ] Store immutable workflow versions and run snapshots.
- [ ] Add jobs, atomic claims, capacity reservation, revisions, and idempotency.
- [ ] Implement start, pause, cancellation intent, completion, acceptance, and review commands.
- [ ] Move authoritative progression out of client-side scheduler pumps.
- [ ] Add reconciliation scans and explicit uncertain/interrupted execution states.
- [ ] Persist human and runner identities in audit events.

**Complete when:** two clients starting the same task produce one active workflow; a fake runner can demonstrate dependencies, waiting review, cancellation, duplicate callbacks, and recovery without provider spending.

### Phase 3: connect the existing Codex runner

- [ ] Add runner registration, revocation, project binding, and local execution consent.
- [ ] Adapt `NodeExecutionService` to claimed jobs and scoped callbacks.
- [ ] Keep worktrees, provider authentication, local session files, and process handles on the runner.
- [ ] Add heartbeats, lease-loss shutdown, event replay, and acknowledged cancellation.
- [ ] Upload authorized diffs, reports, and transcript events to shared storage.
- [ ] Make the UI show the machine running each job and why queued work is waiting.

**Complete when:** a user on a second computer can start a permitted Codex task on the designated runner and see its durable progress and evidence. Going offline does not silently launch a second attempt.

### Phase 4: team review and shared Git integration

- [ ] Add assigned reviewers and exact-result approvals.
- [ ] Publish result branches and support the chosen repository integration process.
- [ ] Check the final merged combination and serialize integration operations.
- [ ] Verify shared target integration before Done or prerequisite release.
- [ ] Extend manager MCP tools to authenticated team commands with scoped authority.
- [ ] Migrate shared profiles, skills, chats, and change history needed for feature parity.

**Complete when:** Alice starts work, Bob reviews it, approved code reaches the shared target, and a dependent task starts from the integrated code. Neither a worker nor a manager agent can impersonate a human reviewer.

### Phase 5: broader execution options

- [ ] Add Claude using the same provider contract: capabilities, start/resume, event stream, stop, and result mapping.
- [ ] Extract the runner into a background service when close-window execution is required.
- [ ] Offer an always-on runner for teams that need unattended work.
- [ ] Add stronger process/filesystem/secret isolation before hosting execution for unrelated tenants.
- [ ] Evaluate multiple runners per project only after artifact transfer, session placement, repository publication, and stale-process recovery are defined.

**Complete when:** supported execution environments preserve the same authorization, dependency, review, and recovery guarantees. Provider-specific features are surfaced as capabilities rather than silently assumed to work everywhere.

## 11. Suggested source changes

The new paths below are proposals, not existing files.

| Area | Proposed implementation work |
| --- | --- |
| `src/shared/` | Add organization, identity, command, runner, job, and event contracts. Separate shared project fields from local configuration. |
| `src/domain/orchestration/` | New pure validation, readiness, invalidation, and transition-planning functions reusable by server handlers and tests. |
| `src/main/application/workflow-service.ts` | Retain personal adapter; extract reusable decisions; stop using its local pump as team authority. |
| `src/main/application/node-execution-service.ts` | Reuse execution behavior behind the runner's job contract. |
| `src/main/application/task-worktrees.ts` and `branch-integration.ts` | Preserve local safety checks; add recorded input commits, remote publication, and integration reconciliation. |
| `src/main/application/manager-service.ts`, `manager-tools.ts`, and `src/main/mcp/server.ts` | Route team actions through server commands; preserve per-project/task grants; deny human approval capabilities to agents. |
| `src/main/team/` | New desktop auth/session handling, shared API adapter, subscriptions, and organization-scoped cache. |
| `src/main/runner/` | New lifecycle, project bindings, claim/heartbeat loop, local journal, and Codex/Claude adapters. |
| `src/renderer/src/` | Sign-in, team switcher, members, runner connection/status, shared board state, reviews, and conflict recovery. |
| `src/main/db/` | Preserve personal data; add local runner/cache migrations as needed. Do not rewrite applied SQLite migrations. |
| `supabase/migrations/` | New Postgres schema, constraints, policies, grants, command functions, and reconciliation scheduling. |
| `supabase/functions/` | New authenticated command handlers, runner endpoints, and verified Git webhook handlers if used. |

Reuse shared contracts through the build process; do not copy domain rules into separate Electron and server implementations. Verify shared code has no unsupported Node/Electron dependency before using it in Edge Functions.

## 12. Verification required before a team pilot

| Scenario | Expected outcome |
| --- | --- |
| User from another organization requests task, artifact, or event data | Access denied through API, database, storage, and realtime paths. |
| Viewer calls mutation endpoints directly | Server rejects the request. |
| Invitation accepted by the wrong identity or after expiry | No membership granted. |
| Membership or runner authorization is revoked | New commands/claims fail; active execution follows stop/reconciliation policy. |
| Two users start the same task simultaneously | One active run and one logical job per eligible node. |
| Two users edit the same graph revision | One succeeds; the other retains a recoverable conflicting draft. |
| Concurrent dependency edits could create a cycle | The combined invalid state cannot commit. |
| Concurrent job claims reach the configured limit | No capacity oversubscription. |
| Graph joins, required files, or prerequisite tasks are unmet | Execution remains blocked with a specific reason. |
| A result is successful but lacks required human acceptance | Successors do not start. |
| Upstream result changes after approval | Affected approvals and downstream acceptance become stale. |
| Duplicate events, finish callbacks, or approval submissions arrive | One logical effect with consistent history. |
| Runner disconnects, lease expires, then old completion arrives | Old report rejected; uncertain side effects reconciled before retry. |
| A viewing desktop closes | Shared work continues if the designated runner remains alive. |
| Pilot runner process closes during execution | Work becomes interrupted/uncertain; no silent replay. |
| Cancellation is requested during a test/provider turn | UI shows requested until the runner confirms the terminal state. |
| Target branch changes after integration preview | Revalidate and test against the changed target. |
| Git integration succeeds but database acknowledgement fails | Reconciliation records success without duplicate integration. |
| Agent output or MCP call claims to be a reviewer | Human approval remains unauthorized. |

Use existing repository tests for preserved personal behavior and add focused domain, database/RLS, runner, and two-client integration tests as implementation lands. Existing checks include `npm test`, `npm run typecheck`, `npm run test:graph-ui`, and `npm run test:workflow-ui`; run the checks relevant to each change. New server/RLS checks need their own documented setup.

## 13. Migration and rollout

1. Develop against a separate Supabase development environment, then stage migrations and commands before enabling team mode.
2. Preserve the personal SQLite database. Import selected project metadata explicitly into a selected organization with stable import IDs so retrying an import cannot duplicate records.
3. Import shared tasks, graphs, catalogs, and history selectively. Exclude credentials, local paths, environment files, and unrelated private conversations.
4. Keep historical anonymous human approvals as legacy evidence; require authenticated approval for new team execution or integration. Do not manufacture reviewer identities.
5. Register the designated runner and map the imported project to a local checkout and shared repository. Do not import active local processes as live distributed jobs.
6. Pilot one organization and one repository. Expand after the two-client and failure scenarios pass.
7. Back up Postgres and define artifact retention. Track queue age, offline runners, lease expiry, failed callbacks, execution failures, and integration failures.
8. Roll back by disabling new team starts, letting known work settle or explicitly stopping it, and preserving shared state for recovery. Do not automatically copy a stale cache over authoritative team records.

## 14. When additional services are justified

Supabase plus a designated runner is sufficient for the initial architecture. Custom SQL and Edge Function handlers are the backend; Supabase does not remove the need to write that logic.

Add a separate long-running orchestration service when coordination becomes too complex for short, bounded handlers, when you need persistent provider connections, or when operational requirements demand dedicated scheduling capacity. Keep authorization and atomic database invariants intact when moving handlers.

Add always-on execution when teams expect work to continue while laptops sleep. Reuse the runner protocol on a managed machine or isolated execution environment. Hosted multi-tenant execution needs per-job isolation and carefully scoped credentials; Git worktrees alone are not a tenant security boundary.

A focused pilot can be built by one experienced engineer. A practical small team is one backend/orchestration engineer and one Electron/runner/frontend engineer, with focused security and QA review before external rollout. These are human engineering responsibilities, separate from application roles.

## 15. First implementation slice

Start with **Phase 0 and Phase 1**, ending in this demonstration:

> Two signed-in people open the same organization project on different computers. One creates a task and the other sees it. A Viewer cannot edit it, an outsider cannot read it, and conflicting edits do not lose a draft.

Then demonstrate the same project with a fake runner before connecting real Codex execution. This creates a small, verifiable path from the current app to the full team workflow.

## References

Project references:

- [Application bootstrap](../src/main/index.ts)
- [Current SQLite schema](../src/main/db/schema.ts)
- [Workflow service](../src/main/application/workflow-service.ts)
- [Node execution service](../src/main/application/node-execution-service.ts)
- [Workflow contracts](../src/shared/workflow.ts)
- [Scoped MCP server](../src/main/mcp/server.ts)
- [Parallel workflow implementation notes](parallel-workflows.md)

Official platform references checked during the architecture discussion:

- [Supabase Auth](https://supabase.com/docs/guides/auth)
- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase Realtime](https://supabase.com/docs/guides/realtime)
- [Supabase Queues](https://supabase.com/docs/guides/queues)
- [Supabase database webhooks](https://supabase.com/docs/guides/database/webhooks)
- [Supabase Cron](https://supabase.com/docs/guides/cron)
- [Supabase Edge Function limits](https://supabase.com/docs/guides/functions/limits)
- [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk)
- [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)
