# Team orchestration: implementation and operating plan

Updated 2026-11-29. Distributed node work is implemented locally on `faiaz`, and the database migrations are deployed to AgentConstella in Supabase. Real users still need to sign in, connect their clones and perform the first live multi-computer/provider session.

## The goal in plain language

Supabase remembers the shared plan and progress. Everyone sees the same tree. A person chooses a ready node and does that part on their own computer, using their own coding agent or IDE. Other people can work on independent nodes simultaneously. A dependent node receives the actual accepted Git code from its predecessors before work begins.

Nodes can be assigned beforehand. Open work remains claimable; starting an unassigned node assigns it to its claimant. The attempt separately records its executing person/computer. Admins control team permissions; Senior Members can edit Junior-owned nodes, while Junior Members edit their own. Same-level peers cannot edit each other’s assigned nodes. Task responsibility remains separate planning metadata.

The senior engineer can continue drawing the tree manually or asking the existing AI manager to build it. Those original features remain available.

## What already existed

Previous main supplied local repositories/projects and boards; task dependencies and required files; graph editing and validation; profiles, skills and model settings; project/task AI managers; native Codex/Claude terminals and handoff; isolated Git worktrees; checks, acceptance, review and integration; and local persistence/recovery.

The first team foundation added Supabase accounts, organizations, invitations/roles, shared tasks/graphs/evidence, authenticated commands and a designated desktop runner. Existing shared projects retain that legacy mode. New sharing through the interface enables distributed mode; existing projects have an explicit **Enable work from multiple computers** action.

## Implemented architecture

```text
                    Supabase
    Auth + Postgres/RLS + RPC + Realtime + private Storage
          /                  |                  \
     Faiaz’s app         Sara’s app         Rahim’s app
     own clone           own clone          own clone
     planning/review     frontend node      backend node
     own CLI or IDE      own CLI or IDE     own CLI or IDE
          \                  |                  /
               accepted Git contributions
               explicit integration to faiaz
```

| Responsibility | Where it runs |
| --- | --- |
| Accounts, invitations and application permissions | Supabase Auth, Postgres and row-level security |
| Shared tasks, tree versions, dependencies and decisions | Postgres; authenticated functions validate atomic transitions |
| Shared updates | Realtime notifications trigger desktop refresh; periodic refresh supports recovery |
| Default task tree and input invalidation | Database triggers; creator’s computer need not be online |
| Temporary ownership and expiry | Per-node leases in Postgres |
| Codex/Claude processes, editing, checks and Git | Each participating desktop and its installed tools |
| Accepted code transfer between computers | Immutable private Storage Git bundles, verified by SHA-256, commit and base ancestry |
| Final combination/publication or verification | A connected Admin’s computer with an integration lease |

No extra hosted Node/Express server or cloud worker is required by this MVP. Supabase cannot launch a local CLI or access a teammate’s files. The desktop execution adapter is therefore necessary on each computer doing work. A hosted worker would only be needed for future cloud execution.

## Implemented workflow

1. Create/open the project through the original Projects flow. Commit and publish its base to an approved development branch with a credential-free origin URL.
2. Sign in to Team workspace, create a team, invite teammates and share the project with target `faiaz`. Sharing does not push source.
3. Each teammate opens their own clone in Projects and chooses **Connect this checkout**. Local project IDs and paths may differ.
4. Create shared tasks, publish new local tasks/trees, or insert task inputs in Supabase. Distributed tasks get a default tree in the database.
5. An Admin edits the shared tree, or imports it into the original editor, uses manual/AI planning, and explicitly publishes against the recorded shared version. Stale publication is rejected.
6. A Member chooses a ready agent node and agent/manual mode. Only that node is claimed and prepared locally. Other ready nodes remain available to other computers.
7. The app verifies the shared base, downloads accepted predecessor bundles and merges their actual code before work starts. Conflicts retain code and require explicit resolution.
8. Finishing runs checks, checkpoints code and uploads a private bundle with bounded evidence. Acceptance and human review are separate authenticated actions.
9. Requested changes invalidate the selected result and descendants; independent results remain accepted. Historical code and workspaces are retained.
10. After reviews and End, an Admin explicitly integrates/publishes to `faiaz`, or verifies accepted commits already merged there. Shared Done requires remote verification and configured checks.

Exact clicks and recovery are in [the runbook](docs/team-runbook.md).

## MVP data model

All 16 tables have row-level security enabled. App sessions use constrained RPC operations for runtime writes.

| Table | Purpose |
| --- | --- |
| `team_organizations` | Team and owner |
| `team_members` | Auth user, organization and role |
| `team_invitations` | Expiring in-app email invitation |
| `team_runners` | Device owner, identity and hashed credential |
| `team_projects` | Repository, approved branch, settings and execution mode |
| `team_tasks` | Inputs/dependencies, optional responsibility/reviewer, current tree/state |
| `team_commands` | Legacy asynchronous command lifecycle |
| `team_approvals` | Legacy authenticated approvals |
| `team_events` | Shared activity/audit trail |
| `team_workflow_versions` | Versioned trees |
| `team_run_records` | Legacy bounded execution snapshots |
| `team_project_devices` | Multiple connected computers per project |
| `team_node_attempts` | Exact node/version/input, temporary owner/lease and contribution |
| `team_node_decisions` | Acceptance/review tied to exact results |
| `team_merge_runs` | Final integration lease and publication receipt |
| `team_node_assignments` | Persistent work/review-node assignee and assignment revision |

`team_tasks.revision` protects concurrent editing. Separate `input_version` invalidates execution only when work inputs change. Editing responsibility/reviewer metadata does not interrupt active work. Content edits are blocked during active attempts; allowed edits retain old evidence as stale history.

The private `team-contributions` bucket accepts immutable bundles for fresh, owned attempts. Reads require membership. No service-role key is shipped to desktops.

## Application roles

| Role | Rights |
| --- | --- |
| Admin | Manage team/invitations, publish trees/settings, do node work, review, integrate and release expired work. Owner stays Admin. |
| Member | Create/edit task inputs, connect own clone, work on eligible nodes, inspect/accept results and perform permitted reviews. |
| Viewer | Read plans, status and bounded evidence. No execution or mutation. |

Backend/frontend/senior engineer are work responsibilities, not extra application permission roles. The product does not automatically force two different people to approve each result. An MVP can be maintained by one engineer, with database/security review and multi-device QA before a broader release.

## Preservation and safety

- Personal projects retain the original UI and engine. Distributed projects use per-node controls; the original whole-project scheduler is guarded from running everyone’s shared work on one machine.
- Original AI managers retain their normal scoped tools. Only distributed worker sessions use an optional read-only shared-context adapter; workers do not gain mutation/approval tools.
- Original project creation, graph editor, profiles/skills, model settings, native terminals, handoff, review and Git protections remain present.
- Isolated worktrees retain conflicts and partial code. Continuation requires a new explicit attempt with matching tree/input versions.
- Device ownership is checked before local effects. Expiry never automatically replays work or takes over another computer. Closing the app detaches native processes and retains files; coordination needs that person’s app open.
- Main/master are rejected integration targets; pushes are never forced. This checkout remains `faiaz`, its push refspec targets only `origin/faiaz`, and its local pre-push guard rejects other destination refs.
- No GitHub commit or push was made during implementation. Git publication tests use disposable local bare repositories.

## Deployment and evidence

Hosted project: `wqxmupkwiwkqwefiqtru`, Singapore, Faiaz-Iqbal. [Dashboard](https://supabase.com/dashboard/project/wqxmupkwiwkqwefiqtru).

Deployed migrations:

- `20261128151935_team_orchestration.sql`
- `20261128170208_distributed_nodes.sql`
- `20261128171510_distributed_input_versions.sql`
- `20261129155127_node_assignments_hierarchy.sql`
- `20261129155414_hierarchy_rpc_boundary.sql`

Optional `team_query_indexes` tuning was previously declined. It remains in `supabase/pending`, outside automatic migrations, and was not deployed here.

Validation: TypeScript/build; 192 tests in 17 files passed sequentially; real Postgres authorization/lifecycle regressions passed; Team renderer/preload checks passed at 1440px/1000px; original graph, full workflow and native terminal UI checks passed. Automated tests cover parallel work across clones, actual dependency code transfer, corrupt bundles, retained conflicts/continuation, restart without replay, manual Git merge verification without pushing, scoped worker context and stale plans. Postgres tests cover tenancy, Viewer/owner restrictions, simultaneous claims, exact-result review, metadata-vs-input changes and final integration. Hosted security advisor reports no findings after deployment.

Preservation audit: 121 original core files checked against the pre-distributed baseline; 120 unchanged, one additive optional MCP context hook. Shell/bridge changes remain integration points. This is targeted evidence, not a claim that every provider/environment has been exercised.

## Pilot limits and follow-up

- The first real multi-account/three-computer/provider session still needs the team’s own logins. Provider inference is injected in automated tests.
- Each active person keeps their own app open and machine awake. No always-on shared computer is required. Background supervision/automatic takeover is not implemented. Recover unfinished local-only edits before changing machines.
- Bundles: 50 MiB maximum. Evidence: eight bounded text diffs per node. Use Git or **Inspect full result in my IDE** for full review.
- Record fetches are bounded: up to 1,000 per main table, 300 recent shared attempts and 100 local runs; node UI shows 10 attempts. Pagination/retention/large-team scaling remain follow-up work.
- Verify-existing-Git requires the accepted commits in target ancestry. Squash/cherry-pick equivalence, automatic PRs and provider-specific protected-branch workflows are not implemented.
- Profiles, skills, provider logins and ignored dependency/environment files remain local. Configure them on every participating computer.
- Cloud execution, remote terminal control, shared catalog authoring, enterprise identity and billing are later product decisions.

The independent interface reviewer scored both requested fixes resolved and returned `ship` for that fix list. The current dark/lime interface was preserved. Existing DESIGN.md/surface descriptions still describe an earlier light/cobalt system; those unrelated design records were not rewritten.

## Signup and assignment update

Team workspace now has separate `/team/signup` and `/team/signin` screens, password confirmation, email-confirmation guidance and authenticated navigation back to the team. Existing provider and personal-project flows remain available. Only Admins set Member levels; signup never grants a seniority level. New Members default to Junior.

Node assignment, execution, shared-tree edits, review and direct task-input updates enforce hierarchy in Postgres, including requests made outside the interface. Assignment writes use optimistic revisions and reject active-work reassignment. Saving tree changes retains the existing behavior of invalidating prior results for that task. This hierarchy does not replace GitHub branch permissions.

This update passed compilation, six focused permission tests, the five Team service tests, the focused signup/assignment renderer check, and database authorization regressions. No full application test rerun was performed for this update, as requested. Hosted security advisor is clear after the public RPC was changed to an invoker wrapper around its protected private implementation.
