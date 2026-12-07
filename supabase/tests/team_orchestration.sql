\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$begin if value is distinct from true then raise exception 'ASSERTION FAILED: %',message; end if; end$$;
create function pg_temp.expect_error(statement text) returns void language plpgsql as $$
declare failed boolean:=false; begin begin execute statement; exception when others then failed:=true; end; if not failed then raise exception 'EXPECTED REJECTION: %',statement; end if; end$$;
insert into auth.users values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002'),('00000000-0000-4000-8000-000000000003'),('00000000-0000-4000-8000-000000000004');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"email":"owner@example.test"}',true);
select public.team_create_organization('Team fixture') as org \gset
select public.team_register_runner(:'org','10000000-0000-4000-8000-000000000001','Fixture runner',repeat('a',64));
select public.team_create_project(:'org','20000000-0000-4000-8000-000000000001','Fixture project','https://example.test/repository','faiaz','10000000-0000-4000-8000-000000000001');
select pg_temp.expect_error(format('select public.team_create_project(%L,%L,%L,%L,%L,%L)',:'org','20000000-0000-4000-8000-000000000009','Forbidden main','https://example.test/repository','main','10000000-0000-4000-8000-000000000001'));
select public.team_invite(:'org','member@example.test','member') as member_invite \gset
select public.team_invite(:'org','viewer@example.test','viewer') as viewer_invite \gset
select pg_temp.expect_error('select secret_hash from public.team_runners');
select pg_temp.expect_error(format('select public.team_set_member(%L,%L,%L)',:'org','00000000-0000-4000-8000-000000000001','remove'));
-- Outsider cannot see another team's data or accept someone else's invitation.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"email":"outsider@example.test"}',true);
select pg_temp.assert_true((select count(*)=0 from public.team_projects),'outside organization must see zero projects');
select pg_temp.expect_error(format('select public.team_accept_invitation(%L)',:'member_invite'));
select pg_temp.expect_error(format('select public.team_invite(%L,%L,%L)',:'org','bad@example.test','admin'));
-- Member can accept an invitation and enter a task directly into the table.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"email":"member@example.test"}',true);
select public.team_accept_invitation(:'member_invite');
insert into public.team_tasks(organization_id,project_id,title,description) values(:'org','20000000-0000-4000-8000-000000000001','Shared task','Build the feature') returning id as task \gset
select pg_temp.assert_true((select count(*)=1 from public.team_commands where action='task.sync'),'table entry must enqueue exactly one task sync');
select pg_temp.expect_error(format('update public.team_tasks set status=%L where id=%L','done',:'task'));
select pg_temp.expect_error(format('update public.team_tasks set dependency_ids=array[%L::uuid] where id=%L',:'task',:'task'));
select pg_temp.expect_error(format('update public.team_tasks set required_files=array[%L] where id=%L','../secret',:'task'));
-- Viewer can inspect but cannot edit tasks or request execution.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"email":"viewer@example.test"}',true);
select public.team_accept_invitation(:'viewer_invite');
select pg_temp.assert_true((select count(*)=1 from public.team_tasks),'viewer must see team tasks');
select pg_temp.expect_error(format('insert into public.team_tasks(organization_id,project_id,title) values(%L,%L,%L)',:'org','20000000-0000-4000-8000-000000000001','Viewer task'));
select pg_temp.expect_error(format('select public.team_command(%L,gen_random_uuid(),%L,%L::jsonb)','20000000-0000-4000-8000-000000000001','workflow.start',jsonb_build_object('taskId',:'task')));
-- Runner authentication, leases, single command effects, and protected destinations.
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"email":"owner@example.test"}',true);
select pg_temp.expect_error('select public.team_claim(''20000000-0000-4000-8000-000000000001'',''10000000-0000-4000-8000-000000000001'',''wrong-secret'')');
select public.team_claim('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',repeat('a',64)) as claim \gset
select pg_temp.assert_true((:'claim'::jsonb->'command'->>'status')='running','runner should own the task sync');
select public.team_finish_command('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',repeat('a',64),(:'claim'::jsonb->>'generation')::bigint,(:'claim'::jsonb->'command'->>'id')::uuid,null);
select public.team_finish_command('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',repeat('a',64),(:'claim'::jsonb->>'generation')::bigint,(:'claim'::jsonb->'command'->>'id')::uuid,null);
select pg_temp.assert_true((select count(*)=1 from public.team_events where action='task.sync.applied'),'duplicate callback must have one event');
select public.team_command('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','workflow.start',jsonb_build_object('taskId',:'task','expectedGraphRevision',1));
select public.team_command('20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','workflow.start',jsonb_build_object('taskId',:'task','expectedGraphRevision',1));
select pg_temp.assert_true((select count(*)=1 from public.team_commands where action='workflow.start'),'idempotent starts must not duplicate');
select pg_temp.expect_error(format('select public.team_command(%L,%L,%L,%L::jsonb)','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','workflow.start',jsonb_build_object('taskId',:'task','expectedGraphRevision',1)));
select pg_temp.expect_error('select public.team_heartbeat(''20000000-0000-4000-8000-000000000001'',''10000000-0000-4000-8000-000000000001'',repeat(''a'',64),99999)');
-- Dashboard owner entry is permitted with an explicit valid created_by identity.
reset role;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
insert into public.team_tasks(organization_id,project_id,title,created_by) values(:'org','20000000-0000-4000-8000-000000000001','Dashboard entry','00000000-0000-4000-8000-000000000001');
select pg_temp.assert_true((select count(*)=1 from public.team_events where detail->>'source'='dashboard'),'dashboard edits must be recognizable in audit history');
rollback;
\echo 'Team database checks passed: isolation, roles, invitations, direct entries, input validation, leases, idempotency, main protection.'
