# Run AgentConstella: original project creation and team node work

Updated 2026-12-07. Supabase is the only hosted application backend. Each teammate works on selected nodes from their own computer. The original personal project and manual/AI planning features remain available.

## A three-person example

You, Sara and Rahim are building one website. You create its project and ask the original AI manager to draw a tree, or draw it yourself:

```text
                  ┌─ Frontend ─┐
Start ────────────┤            ├─ Connect and test ─ Human review ─ End
                  └─ Backend ──┘
```

Sara selects Frontend on her computer. Rahim selects Backend on his computer. An authorized teammate can assign these nodes beforehand. They can use their own coding agents or write the code themselves. Starting an unassigned node assigns it to its claimant; active execution still records its own person/computer.

Their work lives in separate Git worktrees. They finish, run checks and submit their contributions. Accepted code is saved as private Git bundles. When you select Connect and test, your computer downloads and combines both accepted contributions before opening your agent or IDE. It gets their real files and commits, not just a message saying their work is finished.

You review the combined result and either request changes to a specific upstream node or approve. An Admin explicitly publishes to `faiaz`, or merges the accepted commits through Git and asks the app to verify them. Only then does the shared task become Done.

If Sara closes her computer after submitting, her submitted code remains available. Rahim and you can continue. While Sara is actively working, her own app must stay open for coordination; nobody’s computer must remain open for the entire project. Supabase remembers the shared state while people are offline. It does not run their local coding tools.

## Your Supabase access

| Item | Value |
| --- | --- |
| Display name / organization | AgentConstella / Faiaz-Iqbal |
| Reference / region | `wqxmupkwiwkqwefiqtru` / Singapore |
| Dashboard | [Open project](https://supabase.com/dashboard/project/wqxmupkwiwkqwefiqtru) |
| Table Editor | [Browse/edit tables](https://supabase.com/dashboard/project/wqxmupkwiwkqwefiqtru/editor) |
| SQL Editor | [Write SQL](https://supabase.com/dashboard/project/wqxmupkwiwkqwefiqtru/sql/new) |
| API URL | `https://wqxmupkwiwkqwefiqtru.supabase.co` |
| Publishable API key | `sb_publishable_7jHF_wv_TioGrjMJOEMoZg_3E2qempi` |

The reference is a generated project address, separate from its display name. The public key identifies the project to the app; it does not give dashboard ownership or bypass permissions. Sign in to the website with your Supabase owner account to edit tables.

There are three independent logins:

1. Your Supabase website account administers the database project.
2. Your AgentConstella app account identifies your team membership through Supabase Auth.
3. Your locally configured Codex/Claude account runs your coding agent on your computer.

No secret/service-role key is needed. The app rejects those keys. Provider credentials stay local. App sessions and device secrets use encrypted OS storage when available; otherwise they remain in memory for that app session.

## 1. Start the app on each computer

In the AgentConstella source folder:

```sh
npm ci
npm run dev
```

Dependencies are already installed on this machine, so normally run only `npm run dev`. For a built preview, run `npm run build`, then `npm start`.

This checkout is on `faiaz`; default pushes and the local guard are restricted to that branch. Starting the app does not push code. Do not change the integration target to main/master.

The ignored `.env` here already contains the public Supabase connection. On another computer, copy `.env.example` to `.env` and enter the public values above, or enter them through **Team workspace → Supabase connection**. No separately hosted application server is required.

## 2. Create the project using the original process

1. Open **Projects** and create a new project or open an existing repository folder.
2. In **Project settings**, set the brief/instructions, local provider, model defaults, test command and IDE command as appropriate.
3. Install and sign in to the native coding CLI on this computer if you want agent mode. Check **Connectivity lab**. Manual IDE mode does not require an inference subscription.
4. Create tasks on the original board and draw their trees manually, or use the original project/task AI manager. Profiles, skills, model/reasoning choices, required files and dependencies remain available.
5. Share the project and assign nodes now; Git setup can wait. Before running code, give the project an `origin` remote and publish its committed starting code to the approved development branch, `faiaz` here. Use your normal Git client/credentials. Sharing does not perform this initial push.

The remote URL must not contain embedded passwords/tokens/query parameters. Use a Git credential manager or SSH key. Uncommitted starting files, installed dependencies and ignored `.env` files are not included in shared code. Each worktree needs its own dependencies/environment, or a local bootstrap/test command that installs them.

Personal projects can still use the original whole-workflow execution. Once explicitly shared in distributed mode, start code work through Team workspace’s selected-node controls.

## 3. Create app accounts and invite the team

1. Open **Team workspace**, confirm the connection and open the **Create account** tab and submit your email, a password of at least eight characters and matching password confirmation.
2. Confirm your email if required by Auth settings, then sign in to the desktop app. The confirmation link’s landing page is separate from app sign-in.
3. Choose **Create your team**. Its owner becomes Admin.
4. An Admin opens team settings, enters a teammate’s email/role and chooses **Invite**.
5. The teammate creates an app account with that email and accepts the pending invitation inside Team workspace.

Invitations are in-app records; this version does not send invitation emails. Share the setup instructions yourself. If signup/confirmation delivery is unavailable, the Supabase project owner can manage actual users in Authentication. Do not invent Auth IDs in membership tables.

| Role | Everyday meaning |
| --- | --- |
| Admin | Manages the team and shared tree/settings; can work/review and explicitly publish final code. |
| Member | Connects their computer, creates/edits task inputs, works on nodes and performs permitted reviews. |
| Viewer | Reads the shared plan, progress and bounded evidence. |

Backend developer, frontend developer and senior engineer describe work responsibilities. They are not additional app permission roles. Members also have a **Junior** or **Senior** level, set only by an Admin in **Members and hierarchy**. A Junior edits/runs their own assigned nodes and can claim open work. Seniors can also edit/run Junior-owned nodes; peers cannot edit each other’s assigned nodes. Admins retain full control. The optional task responsible-person field is separate from node assignments.

## 4. Share and connect the same project

On the first computer:

1. In team settings, select the local project under **Share a local project**.
2. Set **Integration branch** to `faiaz` and give this computer a recognizable name.
3. Choose **Share project for team work**. New sharing enables distributed mode and publishes the task trees for assignment without requiring an origin remote, published branch, or local branch switch. It does not push source.

On every other computer:

1. Clone the same repository and fetch its published `faiaz` branch using normal Git tools.
2. Open that clone in the app’s original **Projects** screen. Local project names, IDs and filesystem paths do not have to match the first computer.
3. Sign in to Team workspace and choose the same team/shared project.
4. Under **Work from your computer**, select the local clone, name this computer and choose **Connect this checkout**.
5. Check that **This computer is connected** appears. Configure your own provider/profile/skills/test command locally.

If a project was shared using the older designated-runner mode, an Admin on its authorized original computer can choose **Enable work from multiple computers**. This is explicit; existing projects are not silently converted. Stop active legacy work first. The approved remote branch is required when code execution starts.

## 5. Build and publish the shared tree

You can create a task in Team workspace; a default Start → Agent → Human review → End tree appears without waiting for the creator’s computer. Add agent/review nodes and connections, or use the original editor and AI planning:

1. Connect a local checkout.
2. For an existing shared task choose **Import shared tree for local planning**. This explicitly imports the shared plan into your local task/editor and records its shared version.
3. Choose **Open original tree editor & AI planning**. Draw the tree or ask the existing manager to edit it. Save the local graph.
4. Return to Team workspace and choose **Publish tree from local editor** with permission to edit those nodes. If somebody changed the shared tree meanwhile, publication is rejected; import the latest tree and reconcile your plan first.
5. If the original board/project AI manager created new tasks, choose **Publish new local tasks & trees**. It adds new tasks and their trees; it does not overwrite existing shared task plans. Publish changed existing trees individually.
6. To share changed brief/instructions/check settings choose **Publish local project settings** explicitly. Teammates must save the matching test command in their own local project settings before it can execute on their machines.

Shared project settings require Admin. Shared node edits, tree publication and task-input edits follow the hierarchy described below. Graphs must be valid and connected from Start to End. Save/reload task and tree drafts before execution/review. Drafts survive navigation in memory; save them before app restart/sign-out.

Set optional responsibility/reviewer through **Edit task and responsibility**. A selected reviewer restricts decisions, with Admin override. Changing these metadata fields does not erase finished work. Changing actual work inputs/tree invalidates outdated derived results and retains history; such edits are blocked while work is active.

## Assign nodes and set the hierarchy

Whole-task assignment and changes to the responsible person require an Admin or an eligible Senior. Juniors retain the ability to view assignments, edit/run their own nodes, work manually or through their local agent, and submit results. This restriction does not change individual node permissions or make Juniors Viewers.

For one person to own the whole task, use **Assign whole task → Teammate for all nodes → Assign task and all nodes** in the original graph sidebar or the shared task. This saves task responsibility and assigns every current work/review node together. It replaces individual assignments, respects the same hierarchy, and is blocked while work is active. You can still change individual node assignments afterward; reapply whole-task assignment to include nodes added later.

On the original project board, every task card also shows **Assigned to [username/email]** (or **Unassigned**) and an **Assign task** control. Expand it to choose the teammate and assign the whole task. If the project is not shared, choose a team and **Share project to assign** there; if this is a new local task in a shared project, an Admin can **Publish local tasks** from the same card. No Git setup is required for these planning actions.

All members of the same team can view task and node owners, including Juniors without reassignment permission. Switching accounts on a computer retains read-only access to the linked shared plan for authorized teammates; it does not grant access to another person's coding sessions. On another computer, shared plans are available in Team workspace before connecting a coding checkout.

Each person can open **Team workspace → team settings → Your username → Save username**. Usernames are unique within a team and use 2–32 letters, numbers, dots, underscores or hyphens. Task/node labels and assignee menus show the username; until one is saved, they show the short part of the email before `@`. Email remains the sign-in and invitation address.

1. An Admin opens team settings and sets each Member’s **Level** to **Junior** or **Senior**. New Members default to Junior; signup cannot choose or promote a level.
2. Select a work or review node in the original project graph or in Team workspace. In the original graph, open its **Step** tab. If the project is not shared yet, an Admin can choose a team and click **Share project with team**. Sharing the tree and assigning nodes require no origin remote, published branch, or local branch switch. The intended integration branch remains `faiaz`.
3. Under **Node assignment → Assigned teammate**, choose the person. The selection saves immediately and appears on both graphs. Save and publish new or changed node settings before assigning them. Assignment remains separate from the node's coding-agent profile; distributed execution still uses Team workspace's selected-node controls.
4. Admins can assign anyone. Seniors can assign themselves or Juniors on nodes they may manage. Juniors can claim an unassigned node for themselves or manage their own assignment.
5. Stop an active attempt before reassigning it. Changing an assignment does not erase its code evidence.
6. Edit permitted node prompts/criteria and save the workflow. Shared tree changes invalidate prior task results and are blocked during active work. Structure changes require Admin or a Senior who can manage the existing work; original editor/AI planning publication goes through the same database authorization.

The hierarchy governs shared-app changes. GitHub permissions still govern direct Git pushes, and the app does not control edits to somebody’s filesystem. Review assignment and task reviewer restrictions both apply; higher-level teammates can override a lower-level reviewer.

## 6. Work on a node from your computer

Before running code, set up the shared repository and publish its starting code to the integration branch. For a project shared before Git setup, its Admin selects **Work from your computer → Connect repository for coding** on the original computer. This attaches its origin without replacing the saved tree or assignments. Teammates then connect their own clones. Planning, task responsibility and node assignment remain available before this setup.

1. Select the task and a ready agent node, using the canvas or **Selected workflow step**.
2. Under **Work on this computer**, choose **Use my local coding agent** or **Work manually in my IDE**. In agent mode choose the node profile or a local override. Missing local profiles/skills must be configured or changed explicitly.
3. Click **Run this node here** or **Open a manual work session**. This claims only the selected node. Other computers can claim independent ready nodes in the same tree.
4. The app prepares an isolated Git worktree from the shared base and accepted predecessor code. It checks required input files before inference. Work in the displayed retained workspace, not an unrelated root folder.
5. Open the workspace in your IDE. For agent mode choose **Open native agent terminals** and answer native trust/permission/input prompts yourself. Terminal keyboard control stays on this computer.
6. When editing is complete, let the agent call `agent_report_done`, or choose **Finish step & run checks**. Do not finish while it is still writing files.
7. The app runs saved checks, checkpoints code and uploads its immutable private Git bundle and evidence. This does not push `faiaz` or approve human review.
8. Inspect the result and choose **Accept exact result** when manual acceptance is required. Automatic acceptance only applies when configured and successful checks permit it.

A downstream node stays blocked until all required predecessor results are accepted. Separate task dependencies wait for prerequisite tasks to finish integration. Failed attempts do not automatically replay.

To inspect complete code, use **Inspect full result in my IDE**. The contribution commit appears in the node, and **Node attempt history** includes older contributions/retained local workspaces. The shared diff is bounded; it is not a complete repository review.

## 7. Review, revisions and conflicts

Select a human-review node. Read its instructions and upstream evidence. Enter a decision note and choose **Approve shared review**, or choose an **Accepted agent to revise** and **Request shared changes**. The decision records the authenticated human and current workflow revision. Agent text/native prompts are never treated as human approval.

Requested changes invalidate that agent’s accepted result and affected descendants. Independent accepted nodes remain available. The revision can start with its prior accepted code when the predecessor inputs still match.

If combining predecessor code conflicts:

1. Open the retained failed workspace and inspect the conflicting files.
2. Resolve the conflict and commit the resolution using Git. The app does not discard it automatically.
3. Release/stop the old attempt if necessary.
4. Choose **Continue retained code in a new attempt**. The app verifies that the tree and predecessor inputs still match before reusing it. If they changed, start fresh from current inputs and deliberately carry over appropriate edits.

## 8. Finish through Git

Reaching End makes a task ready for integration. It does not by itself mark the shared task Done.

**App integration:** an Admin with a connected clone selects **Integrate & publish to faiaz**. This explicitly authorizes publication. The app combines accepted contributions in a separate integration worktree, runs configured combined checks, pushes the approved branch without force and verifies the remote commit/ancestry before recording Done. Dirty original files are not reset or overwritten. Your root checkout may need a normal fetch/fast-forward afterward when it is clean.

**Your own Git merge:** inspect/import the accepted contributions, merge their exact commits into the approved development branch using normal Git tools and publish it yourself. Then an Admin chooses **Verify changes already merged in Git**. The app fetches the target, confirms every accepted commit is an ancestor, runs checks in a fresh worktree and confirms the remote again. It does not push or add a new integration commit. Squash/cherry-pick equivalence is not implemented; preserve commit ancestry for this path.

Configure dependency installation in your checks/bootstrap process if a fresh worktree needs it. A missing dependency fails visibly rather than skipping checks. Direct app publication assumes a writable development branch; automatic PR creation and provider-specific protected-branch approval flows are not implemented.

After an uncertain push or interrupted integration, inspect the Git remote first. If the commits are already there, use verification. An Admin can release an expired integration lease before retrying. No operation here targets GitHub main.

## 9. Enter tasks directly in Supabase

As project owner, open [Table Editor](https://supabase.com/dashboard/project/wqxmupkwiwkqwefiqtru/editor), choose `team_tasks` and insert:

| Field | Value |
| --- | --- |
| `organization_id` | Team UUID from `team_organizations` |
| `project_id` | Shared project UUID from `team_projects` |
| `created_by` | Real active Admin/Member Auth UUID from `team_members` or Authentication → Users |
| `title` | Task title, at most 180 characters |
| `description` | Work instructions |
| `acceptance_criteria` | Conditions for success |
| `dependency_ids` | Optional same-project task UUID array, default empty |
| `required_files` | Optional safe relative file paths, default empty |

Leave IDs/timestamps and runtime fields at defaults. In distributed mode, the database creates its default tree immediately; no online creator/runner is required. A person still needs to choose local work—table insertion never starts inference automatically.

Example in SQL Editor, replacing all UUID placeholders:

```sql
insert into public.team_tasks (
  organization_id, project_id, created_by,
  title, description, acceptance_criteria
) values (
  'YOUR_ORGANIZATION_UUID'::uuid,
  'YOUR_SHARED_PROJECT_UUID'::uuid,
  'YOUR_ADMIN_OR_MEMBER_AUTH_UUID'::uuid,
  'Implement customer export',
  'Create a CSV export for the customer list.',
  'Headers and selected customer rows export correctly.'
);
```

You can edit task inputs there too. Use the app for runtime transitions/approvals; manually writing Done, leases, results or acceptance is not a substitute for the verified process. Dashboard ownership is more powerful than an app role.

Useful read queries:

```sql
select id, name, target_branch, execution_mode from public.team_projects;
select organization_id, user_id, email, role from public.team_members;
select id, title, status, revision, input_version, graph_version from public.team_tasks;
select task_id, node_id, owner_id, state, lease_expires_at
from public.team_node_attempts order by created_at desc limit 30;
select action, detail, created_at from public.team_events order by id desc limit 30;
```

## Recovery and pilot limits

- Each active person keeps their own app open and computer awake. Supabase is always available independently. No single desktop must run everyone’s work.
- Native CLI processes may survive app exit, but live heartbeats/MCP/checks/cloud coordination need the app. Reopening does not resend prompts or automatically restart a node. Inspect retained code/processes first, stop/release the old attempt, then continue explicitly.
- Attempts renew a 45-second lease every 10 seconds. A missed heartbeat is uncertain work, not proof it never ran. The owner can stop their attempt; an Admin can release an expired one. No automatic replacement-computer takeover is implemented.
- Changing machines is supported for future eligible work. Unsubmitted edits on the old computer remain local; recover/share them deliberately before relying on them elsewhere.
- Disable-computer/sign-out stops admission and cancels owned coordination. Stop/failed paths retain workspaces. Never delete one before recovering needed changes.
- Contributions are private but include repository code and relevant Git objects. Do not commit secrets; ignored `.env` files/provider credentials are not automatically copied.
- Bundle limit is 50 MiB. Shared evidence includes up to eight text diffs, 20,000 characters per side, plus bounded summaries/check output. Inspect Git/full result for larger changes.
- The pilot fetches up to 1,000 rows per main table, 300 recent shared attempts and 100 local runs; each node displays 10 attempts. Large-team pagination/retention are follow-up work.
- Live Auth signup, provider permissions and a real three-computer session still need your team’s accounts. Automated tests use injected inference; no shared provider subscription is required by the architecture.

## Verification and database files

The earlier distributed release passed its 192-test suite; real Git/SQLite/Postgres checks and the Team, original graph, full workflow and native-terminal interface checks passed. For the signup/assignment update, compilation, focused permission/UI checks and real database policy checks passed; the full suite was not rerun. When needed, run the integration suite sequentially:

```sh
npm test -- --maxWorkers=1 --testTimeout=20000
npm run test:team-ui
```

All five migrations in `supabase/migrations` are deployed. See [database setup/testing](../supabase/README.md) for isolated Postgres tests. Never apply the test Auth/Storage bootstraps to a hosted Supabase project. The optional tuning script under `supabase/pending` was declined and remains unapplied.
