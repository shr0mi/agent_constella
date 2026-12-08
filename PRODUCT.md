# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Individual developers managing native Codex CLI and Claude Code workflows, with optional team collaboration. A developer can use the local personal workspace or share repository projects through Team workspace. Teammates see the same task tree, work on independent ready nodes using their own desktop, coding tools or manual IDE, inspect shared evidence, and make permitted acceptance and review decisions.

The primary job is to organize coding tasks, coordinate agent work, understand progress and blockers, review changes, and integrate accepted results into a repository.

## Product Purpose

Manage repository tasks, coordinate coding agents through visible workflows, review their changes, and integrate approved work locally.

Success means the developer can follow work from a task through execution, review, and integration, with clear evidence of what changed and which decisions still require their attention.

## Positioning

AgentConstella connects persistent task boards and editable workflow graphs to real native CLI terminals, isolated Git worktrees, code review, and explicit local branch integration. Agent profiles and reusable skills provide context for the work; human review nodes make required decisions part of the workflow.

Optional Team workspace adds Supabase accounts, team roles, shared task and graph state, attributable decisions, and distributed node work across personal repository clones. Supabase coordinates the plan; Git bundles carry accepted code between computers; an Admin explicitly publishes completed work to the approved development branch or verifies accepted commits already published there. Original personal workflows and manual/AI planning remain available.

## Confirmed Collaboration Goal

Different teammates work on eligible nodes in the same shared tree on their own computers, using their own local tools and configured provider accounts, or working manually in an IDE. Supabase is the only hosted backend: Auth, Postgres, authenticated functions, Realtime and private Storage coordinate shared planning, permissions, progress, review and contribution exchange. Git carries and combines code. Independent ready nodes can run on different desktops without an always-on shared runner.

This behavior is implemented on the `faiaz` checkout and its database migrations are deployed. Each participant explicitly connects their clone and claims one ready node with a temporary execution lease. Agent and review nodes can have persistent assignees; claiming unassigned work assigns it to the claimant. Task responsibility remains separate planning metadata. Accepted predecessor contributions are verified and combined into the downstream node's isolated worktree before work begins.

New sharing through the interface enables distributed mode. Existing designated-runner projects retain their original mode until an Admin explicitly enables work from multiple computers. The first live multi-account, multi-computer/provider session remains a pilot checkpoint; implemented behavior and automated evidence are not a completed live-team validation. See [the implementation plan](plan.md) and [Team runbook](docs/team-runbook.md).

## Operating Context

- The product is an Electron desktop application with a React renderer. The `web` platform value describes its HTML/CSS interface; it does not imply a standalone browser application.
- Developers work with local Git repositories, task and agent worktrees, terminals, and their preferred IDE.
- Project settings, task boards, workflow configuration, conversations, and execution records persist locally. Workspace metadata is stored in SQLite.
- Team mode stores shared membership, task inputs, graph versions, node attempts, decisions, activity and bounded execution evidence in Supabase. Private Storage contains immutable Git contribution bundles. Local paths, native terminal sessions, profiles, skills and provider credentials remain on each computer.
- Each active participant keeps their own app open and computer awake for local tools, checks, lease renewal and synchronization. Supabase coordination and creation of default shared trees do not require the task creator's desktop. Detached CLI processes can survive app exit; reopening does not automatically replay work or take over another computer's attempt.
- Each participating clone needs the published committed base, a credential-free origin URL and local Git credentials. Ignored environment files and dependencies are not copied automatically. Manual IDE work does not require a provider subscription; agent work uses that person's locally configured account.
- Provider inference uses the installed CLI and its configured account and requires provider connectivity. Local storage and Git workflows do not imply offline inference.
- Full application flows require the Electron preload bridge. Opening the renderer URL alone does not provide repository or Codex access.
- The existing development entry point is `npm run dev`; production builds use `npm run build` and `npm start`.

## Capabilities and Constraints

Existing capabilities are documented in `README.md` and implemented in the repository:

- Create or open repository projects and manage persistent To Do, Doing, and Done boards.
- Configure project briefs, instructions, development and test commands, model settings, and an IDE command.
- Manage global and project-scoped skills and agent profiles.
- Edit task graphs with agent nodes, human review nodes, dependencies, prompts, and acceptance settings.
- Execute ready agent work in isolated branches and worktrees, subject to dependencies and the configured concurrency limit.
- Inspect conversations, execution state, checks, code changes, and review outcomes.
- Use project and task manager chats to make supported task, configuration, and graph edits, with saved change history and scoped Undo.
- Preview and explicitly integrate accepted task results into the repository's base branch.
- Optionally sign into Team workspace, create or join a team, manage Admin/Member/Viewer roles and in-app invitations, share a local project, and connect each participant's own clone. Invitations are accepted in the app; invitation email delivery is not implemented.
- Use dedicated `/team/signup` and `/team/signin` screens with email/password fields, signup password confirmation, email-confirmation guidance and authenticated navigation to `/team`. App accounts are separate from Supabase dashboard and coding-provider accounts. Only Admins set Member levels to Junior or Senior; new Members default to Junior.
- Create and edit shared tasks, optionally set responsibility/reviewers, edit saved workflow trees, and inspect bounded summaries, checks and text diffs. Distributed tasks receive a default tree from the database, including when an authorized owner inserts task inputs directly in Supabase.
- Assign a selected agent or review node through **Node assignment → Assigned teammate**. Assignments persist independently of execution leases, use optimistic revisions and cannot change during active work. The original graph's Step sidebar also supports assignments and inline Admin project sharing with `faiaz` as the integration branch. Sharing tasks/trees and assigning nodes require no Git remote, published branch or branch switch; an Admin can connect the code repository later without replacing assignments. Verified Git setup remains required for code execution and integration.
- Whole-task assignment and changes to task responsibility require an Admin or an eligible Senior; Juniors retain their assigned-node editing, execution and result submission capabilities.
- Assign an entire shared task and all current work/review nodes atomically through **Assign whole task** in either graph or Team workspace, retaining hierarchy and active-work restrictions. Team members can save their own team username in settings; assignment labels use it instead of full email addresses, with the email's local part as the initial fallback. Email authentication and invitations are unchanged.
- Assign tasks directly on original project board cards through **Assign task**, with persistent visible ownership using username or full email fallback. Cards also offer sharing/publishing for unshared plans without Git setup and retain original board and individual node controls.
- A persistent account indicator in the top bar shows the signed-in username or email on every screen, follows account changes, and links to Team workspace. The full email is available in its tooltip when a username is shown; signed-out and unavailable states are explicit.
- Assignment visibility follows team membership independently of ownership of the computer's coding registration. Read-only local/shared project links let teammates viewing the same local board or graph see task/node owners after switching accounts; execution bindings and local run access remain restricted to their owner. Members without task-management permission still see the task's responsible person.
- Import a shared tree into the original local editor for manual or AI planning, then explicitly publish its saved version under the same hierarchy permissions as shared-tree edits. Tree structure changes require an Admin or an eligible Senior who can manage every existing work node. Admins publish new local tasks/trees and project settings explicitly; stale tree publication is rejected.
- Claim a ready agent node on the connected computer in agent or manual mode. Independent nodes remain available to other computers. Work starts from verified shared base and accepted predecessor Git code in an isolated worktree.
- Finish a node with checks, a Git checkpoint and an immutable private contribution bundle; inspect the full result in an IDE and retain prior attempt evidence and workspaces.
- Submit authenticated exact-result acceptance and human review decisions, request revision from a selected accepted upstream agent, and invalidate affected descendants while preserving independent accepted results.
- Explicitly integrate and publish completed contributions to the approved development branch, or verify their accepted commits already merged and published through normal Git tools. Shared Done requires verified remote ancestry and configured combined checks.

Behavior future UI work must accurately represent:

- A successful agent turn is distinct from accepting its result, completing required human review, and integrating the task.
- Reaching workflow End leaves a task awaiting integration. Integration moves it to Done.
- Human Review nodes require a human decision. Manager chat tools do not start workflows, accept results, approve human reviews, or integrate branches.
- Shared-project human acceptance, review and integration use authenticated Team workspace controls tied to current saved inputs and exact results. Admins retain full control. Junior Members work on and edit their own assigned nodes and can claim open work. Senior Members can also manage Junior-owned nodes across the team; same-level peers cannot edit each other's assigned nodes. Viewers read shared plans and evidence. Selected node and task reviewers restrict human review, with higher-level override. These roles do not require two different people to approve every result.
- Hierarchy permissions apply in both the interface and Postgres to node assignment/work, saved-tree edits, review and task-input updates. They govern shared-app changes; GitHub permissions govern direct Git pushes, and the app does not impose filesystem or GitHub file-level access controls.
- Distributed node work claims only the selected node. The original whole-workflow scheduler is guarded for distributed projects; the original editor, AI managers, profiles, skills, models and personal execution remain available. Legacy designated-runner requests remain asynchronous: queued does not mean started.
- Sharing a project does not push source. App publication requires an explicit Admin action, combines accepted contributions in a separate worktree, runs configured checks, pushes without force, and verifies the remote. The alternative verification action fetches and checks accepted commit ancestry without pushing; squash/cherry-pick equivalence is not implemented.
- Team integration refuses `main`/`master` targets. The approved target for this checkout is `faiaz`; no publication action authorizes changing main. Shared Done follows successful remote verification, not merely reaching End, submitting a bundle or marking a database row complete.
- Unsaved task and graph drafts block execution and approval actions that depend on their saved state. Drafts are retained in memory across task and route changes for the signed-in account; they are not durable storage across app exit.
- Per-node leases prevent concurrent claims of the same work. Expiry does not automatically replay an attempt; an Admin can release expired work. Stop, interruption and merge conflicts retain code for inspection and explicit continuation when tree/input versions still match. Unsubmitted edits remain on their original computer.
- Remote teammates do not receive raw terminal keyboard control. Native permission prompts stay on the computer doing the work. Automatic replacement-computer takeover and hosted agent execution are not implemented.
- Changing responsibility/reviewer metadata does not interrupt work. Node reassignment is blocked during active work and preserves existing evidence. Actual input/tree changes invalidate derived results and preserve stale history; content edits are blocked while attempts are active.
- Contribution bundles are limited to 50 MiB. Shared evidence is limited to eight text diffs per node and 20,000 characters per file side; full contribution review uses Git or **Inspect full result in my IDE**. Record fetches are bounded; large-team pagination and retention remain follow-up work.
- Stopping execution retains work already performed; it does not roll back repository changes. Metadata Undo does not roll back code or restore prior approvals.
- Graph review gates are separate from runtime command permissions. Native CLI terminals own runtime permission prompts and conversation history; the app records workflow handoffs and check results.
- Project settings selects the default Codex/Claude provider for new terminals. Existing sessions retain their provider.
- UI refinements must preserve existing repository data, saved work, and workflow semantics.

The owner confirmed the audience and core purpose, the Supabase-only hosted backend, independent local node work in one shared tree, preservation of original planning/workflow tools, and explicit Git completion on `faiaz`. Cloud execution, remote terminal control, shared catalog authoring, enterprise identity, billing, automatic PR creation and additional platforms remain open decisions or future work.

## Brand Commitments

The existing product name is AgentConstella. The owner's stated UI goal is to make the interface feel less generic and less AI generated. This Team extension preserves the incumbent dark workspace, lime actions, Geist typography and existing visual tokens. It is a functional extension of that interface, without a redesign, new artwork or motion.

## Evidence on Hand

- `README.md`: current capabilities, desktop workflows, setup, and documented limitations.
- `docs/projects-and-kanban.md`, `docs/skills-and-agents.md`, and `docs/task-graphs.md`: project, catalog, and graph behavior.
- `docs/node-execution.md`, `docs/workflow-scheduling.md`, and `docs/parallel-workflows.md`: execution, dependencies, worktrees, and integration.
- `docs/manager-chats.md` and `docs/native-terminals.md`: manager tools, runtime behavior, and transport limitations.
- `src/renderer/src/`: existing interface implementation and terminology.
- `scripts/check-graph-ui.cjs` and `scripts/check-workflow-ui.cjs`: automated desktop flow checks with screenshot support.
- [Team runbook](docs/team-runbook.md) and [implementation and release checklist](plan.md): team setup, operating limits, database deployment status, and completed versus pending verification.
- [Team interface](src/renderer/src/Team.tsx), [account screens](src/renderer/src/TeamAuth.tsx), [distributed and node-assignment controls](src/renderer/src/TeamDistributed.tsx), [hierarchy permissions](src/shared/team-permissions.ts), [Team styles](src/renderer/src/team.css), [local execution and Git adapter](src/main/team/distributed.ts), [Team coordination](src/main/team/service.ts), and [shared contracts](src/shared/team.ts): implemented controls and execution boundaries.
- [Team desktop checks](scripts/check-team-ui.cjs) and [interaction evidence](.impeccable/review/team-distributed.checks.json): isolated renderer/preload requests with synthetic state at 1440 and 1000 pixel widths.
- Distributed desktop captures: [connect](.impeccable/review/team-distributed.connect.desktop.png), [local work](.impeccable/review/team-distributed.local-work.desktop.png), [merge ready](.impeccable/review/team-distributed.merge-ready.desktop.png), and [bounded evidence](.impeccable/review/team-distributed.distributed-evidence.desktop.png).
- Distributed narrow desktop captures: [connect](.impeccable/review/team-distributed.connect.narrow.png), [local work](.impeccable/review/team-distributed.local-work.narrow.png), [merge ready](.impeccable/review/team-distributed.merge-ready.narrow.png), and [bounded evidence](.impeccable/review/team-distributed.distributed-evidence.narrow.png).
- The current visual authority is the incumbent [tokens](src/renderer/src/design-tokens.css), [global styles](src/renderer/src/styles.css) and [app shell](src/renderer/src/App.tsx). Existing `DESIGN.md`, its sidecar and the prior surface brief describe an older light/cobalt system; that pre-existing documentation drift is not repaired by this functional extension.

Repository documentation includes pending manual desktop checkpoints. Do not present those checkpoints as completed user validation, or invent customer evidence, performance claims, or guarantees.

The earlier distributed release recorded type checks/build, 192 tests in 17 files, real Git/SQLite tests, both actual Postgres authorization/lifecycle regression suites, and Team/native-terminal interface checks. Original graph and full workflow UI checks also passed after their scripts were adapted to pre-existing app label/tab changes. Git publication checks use disposable local repositories; implementation verification did not publish to GitHub or change remote `main`/`faiaz`.

For the signup/assignment update, build/type checks, six permission unit tests, five Team service tests, real Postgres hierarchy regressions and focused new-interface checks passed. The full application suite was not rerun, as requested. Migrations `20261129155127` and `20261129155414` are deployed; all 16 Team tables have row-level security, the contribution bucket remains private, and the hosted security advisor is clear. These results do not establish live email signup/confirmation, provider authentication or a real multi-computer execution/publication flow; those manual checkpoints remain pending.

The earlier focused visual re-review returned a ship verdict for wrapping publication actions and distributed evidence guidance. The signup/assignment finish review also returned a ship verdict for its scoped interface, with no material fixes. These verdicts cover only their reviewed surfaces. The earlier detector was attempted but unavailable because its engine/cache and network access were unavailable; there is no detector verdict. Synthetic captures and automated checks are not customer validation or a broad release guarantee.

## Product Principles

1. Keep the developer in control of execution, required reviews, and integration.
2. Make task state, dependencies, blockers, and the next available action understandable.
3. Ground progress and completion in saved state, checks, and inspectable changes.
4. Preserve repository work and make the consequences of stop, Undo, acceptance, and integration clear.
5. Keep project context and agent responsibilities available where the developer makes decisions.
