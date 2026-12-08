# Team database deployment and tests

The active project is AgentConstella (`wqxmupkwiwkqwefiqtru`). All eight files under `migrations` are deployed; their versions match the hosted migration history:

1. `20261128151935_team_orchestration.sql`: Auth/team/legacy orchestration foundation.
2. `20261128170208_distributed_nodes.sql`: multiple devices, per-node attempts, shared scheduling/review, private contributions and final integration.
3. `20261128171510_distributed_input_versions.sql`: separate execution inputs from optional responsibility metadata.
4. `20261129155127_node_assignments_hierarchy.sql`: node assignees, Junior/Senior levels and database-enforced edit/execution hierarchy.
5. `20261129155414_hierarchy_rpc_boundary.sql`: unprivileged public hierarchy RPC with an authenticated Admin-only private implementation.
6. `20261207155147_optional_repository_for_assignments.sql`: connect a code repository after planning and node assignments, without replacing the saved plan or weakening team permissions.
7. `20261207160159_task_assignment_usernames.sql`: team usernames and atomic whole-task assignment using the existing node hierarchy.
8. `20261208160605_restrict_whole_task_assignment.sql`: restrict whole-task assignment to Admins and eligible Seniors; preserve Junior execution and individual node permissions.

Apply migrations in filename order to a fresh Supabase environment. Supabase already supplies Auth/Storage roles and schemas. Use the Supabase CLI to create future migration filenames and keep applied migrations immutable.

`pending/20261128152028_team_query_indexes.sql` is optional tuning whose hosted application was declined. It is intentionally excluded from automatic migration discovery. It has not been deployed.

## Isolated PostgreSQL regression tests

`tests/bootstrap.sql` and `tests/storage-bootstrap.sql` supply minimal Auth/Storage fixtures for a disposable local database only. **Never apply either bootstrap to hosted Supabase.** The SQL regression tests create synthetic users/data and roll back their transactions. They cover actual authorization/functions/triggers, not a mocked database. Storage tests exercise database policies; the real HTTP storage service and live Auth signup need a separate account-level smoke test.

With a separate local PostgreSQL server, `psql`/`createdb` installed, and its connection configured through standard `PGHOST`, `PGPORT`, `PGUSER` variables, use a fresh database:

```sh
createdb constella_team_check
psql -d constella_team_check -v ON_ERROR_STOP=1 -c 'create role authenticated nologin'
psql -d constella_team_check -v ON_ERROR_STOP=1 -c 'create role anon nologin'
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/tests/bootstrap.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/tests/storage-bootstrap.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261128151935_team_orchestration.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261128170208_distributed_nodes.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261128171510_distributed_input_versions.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261129155127_node_assignments_hierarchy.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261129155414_hierarchy_rpc_boundary.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261207155147_optional_repository_for_assignments.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261207160159_task_assignment_usernames.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/migrations/20261208160605_restrict_whole_task_assignment.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/tests/team_orchestration.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/tests/distributed_nodes.sql
psql -d constella_team_check -v ON_ERROR_STOP=1 -f supabase/tests/node_assignments_hierarchy.sql
```

Roles belong to the local cluster, not a database. Skip the two role-creation commands when they already exist. Use an administrative role on the disposable local server; do not point these commands at production. Both suites passed against an isolated local PostgreSQL instance during implementation.

The desktop needs only a publishable API key and the signed-in app account. Owner access, team setup and direct task-entry instructions are in [the runbook](../docs/team-runbook.md).
