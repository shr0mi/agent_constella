\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$begin if value is distinct from true then raise exception 'ASSERTION FAILED: %',message;end if;end$$;
create function pg_temp.denied(statement text, fragment text default null) returns void language plpgsql as $$declare failed boolean:=false;begin begin execute statement;exception when others then failed:=true;if fragment is not null and position(fragment in sqlerrm)=0 then raise exception 'Wrong rejection: % (expected %)',sqlerrm,fragment;end if;end;if not failed then raise exception 'EXPECTED REJECTION: %',statement;end if;end$$;
insert into auth.users values
 ('91000000-0000-4000-8000-000000000001'),('91000000-0000-4000-8000-000000000002'),('91000000-0000-4000-8000-000000000003'),
 ('91000000-0000-4000-8000-000000000004'),('91000000-0000-4000-8000-000000000005'),('91000000-0000-4000-8000-000000000006'),('91000000-0000-4000-8000-000000000007');
set local role authenticated;
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"email":"owner@example.test"}',true);
select set_config('test.horg',public.team_create_organization('Hierarchy fixture')::text,true);
select public.team_register_runner(current_setting('test.horg')::uuid,'92000000-0000-4000-8000-000000000001','Admin computer',repeat('s',64));
select public.team_create_project(current_setting('test.horg')::uuid,'93000000-0000-4000-8000-000000000001','Hierarchy','https://example.test/hierarchy','faiaz','92000000-0000-4000-8000-000000000001');
select public.team_distributed('93000000-0000-4000-8000-000000000001','enable','{}');
select public.team_invite(current_setting('test.horg')::uuid,'senior@example.test','member') as inv2 \gset
select public.team_invite(current_setting('test.horg')::uuid,'peer@example.test','member') as inv3 \gset
select public.team_invite(current_setting('test.horg')::uuid,'junior@example.test','member') as inv4 \gset
select public.team_invite(current_setting('test.horg')::uuid,'other@example.test','member') as inv5 \gset
select public.team_invite(current_setting('test.horg')::uuid,'viewer@example.test','viewer') as inv6 \gset
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);select set_config('request.jwt.claims','{"email":"senior@example.test"}',true);select public.team_accept_invitation(:'inv2');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',true);select set_config('request.jwt.claims','{"email":"peer@example.test"}',true);select public.team_accept_invitation(:'inv3');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',true);select set_config('request.jwt.claims','{"email":"junior@example.test"}',true);select public.team_accept_invitation(:'inv4');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',true);select set_config('request.jwt.claims','{"email":"other@example.test"}',true);select public.team_accept_invitation(:'inv5');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000006',true);select set_config('request.jwt.claims','{"email":"viewer@example.test"}',true);select public.team_accept_invitation(:'inv6');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',true);
select public.team_set_level(current_setting('test.horg')::uuid,'91000000-0000-4000-8000-000000000002','senior');
select public.team_set_level(current_setting('test.horg')::uuid,'91000000-0000-4000-8000-000000000003','senior');
reset role;
insert into public.team_tasks(id,organization_id,project_id,title,description) values('94000000-0000-4000-8000-000000000001',current_setting('test.horg')::uuid,'93000000-0000-4000-8000-000000000001','Hierarchy task','Implement assigned work');
set local role authenticated;
select public.team_distributed('93000000-0000-4000-8000-000000000001','graph.save',jsonb_build_object('taskId','94000000-0000-4000-8000-000000000001','expectedRevision',1,'document','{"viewport":{"x":0,"y":0,"zoom":1},"nodes":[{"id":"95000000-0000-4000-8000-000000000001","type":"start","position":{"x":0,"y":0},"data":{"title":"Start"}},{"id":"95000000-0000-4000-8000-000000000002","type":"agent","position":{"x":200,"y":0},"data":{"title":"Senior work","prompt":"Build senior part","acceptanceCriteria":"Works","acceptance":"manual","profileId":null,"skillIds":[]}},{"id":"95000000-0000-4000-8000-000000000003","type":"agent","position":{"x":200,"y":200},"data":{"title":"Junior work","prompt":"Build junior part","acceptanceCriteria":"Works","acceptance":"manual","profileId":null,"skillIds":[]}},{"id":"95000000-0000-4000-8000-000000000004","type":"agent","position":{"x":200,"y":400},"data":{"title":"Open work","prompt":"Build open part","acceptanceCriteria":"Works","acceptance":"manual","profileId":null,"skillIds":[]}},{"id":"95000000-0000-4000-8000-000000000005","type":"review","position":{"x":450,"y":200},"data":{"title":"Review","instructions":"Inspect all work"}},{"id":"95000000-0000-4000-8000-000000000006","type":"end","position":{"x":700,"y":200},"data":{"title":"End"}}],"edges":[{"id":"169b7df0-9d73-49b7-9974-b9af7345d99f","source":"95000000-0000-4000-8000-000000000001","target":"95000000-0000-4000-8000-000000000002"},{"id":"a684ffab-a6d7-4f8b-96f8-a71cc8f10596","source":"95000000-0000-4000-8000-000000000001","target":"95000000-0000-4000-8000-000000000003"},{"id":"5806067e-284a-43e9-ac13-30f7c49f95ca","source":"95000000-0000-4000-8000-000000000001","target":"95000000-0000-4000-8000-000000000004"},{"id":"f3c54725-ee4f-499d-9004-8f3c5b645c2e","source":"95000000-0000-4000-8000-000000000002","target":"95000000-0000-4000-8000-000000000005"},{"id":"b2f642b0-030a-473c-b6ec-7524519a215e","source":"95000000-0000-4000-8000-000000000003","target":"95000000-0000-4000-8000-000000000005"},{"id":"05d3a404-73a9-4d37-80e4-16d714deff5b","source":"95000000-0000-4000-8000-000000000004","target":"95000000-0000-4000-8000-000000000005"},{"id":"d9dbd709-807c-4264-803b-650a206c953f","source":"95000000-0000-4000-8000-000000000005","target":"95000000-0000-4000-8000-000000000006"}]}'::jsonb));
create function pg_temp.assign_node(node integer, person integer, revision integer) returns jsonb language sql as $$select public.team_distributed('93000000-0000-4000-8000-000000000001','node.assign',jsonb_build_object('taskId','94000000-0000-4000-8000-000000000001','nodeId',('95000000-0000-4000-8000-'||lpad(node::text,12,'0')),'assigneeId',case when person is null then null else '91000000-0000-4000-8000-'||lpad(person::text,12,'0') end,'expectedAssignmentRevision',revision,'expectedGraphRevision',(select graph_version from public.team_tasks where id='94000000-0000-4000-8000-000000000001')))$$;
create function pg_temp.change_node(index integer, prompt text) returns jsonb language sql as $$select public.team_distributed('93000000-0000-4000-8000-000000000001','graph.save',jsonb_build_object('taskId',id,'expectedRevision',graph_version,'document',jsonb_set(graph,array['nodes',index::text,'data','prompt'],to_jsonb(prompt)))) from public.team_tasks where id='94000000-0000-4000-8000-000000000001'$$;
create function pg_temp.claim(node integer, device integer, attempt integer, assignment integer) returns jsonb language sql as $$select public.team_distributed('93000000-0000-4000-8000-000000000001','node.claim',jsonb_build_object('taskId','94000000-0000-4000-8000-000000000001','nodeId','95000000-0000-4000-8000-'||lpad(node::text,12,'0'),'runner','92000000-0000-4000-8000-'||lpad(device::text,12,'0'),'secret',repeat('s',64),'runId','96000000-0000-4000-8000-'||lpad(attempt::text,12,'0'),'mode','manual','base',repeat('a',40),'assignmentRevision',assignment,'graphVersion',(select graph_version from public.team_tasks where id='94000000-0000-4000-8000-000000000001')))$$;
create function pg_temp.cancel(device integer, attempt integer) returns jsonb language sql as $$select public.team_distributed('93000000-0000-4000-8000-000000000001','node.cancel',jsonb_build_object('taskId','94000000-0000-4000-8000-000000000001','runner','92000000-0000-4000-8000-'||lpad(device::text,12,'0'),'secret',repeat('s',64),'runId','96000000-0000-4000-8000-'||lpad(attempt::text,12,'0')))$$;
select pg_temp.assign_node(2,2,0);select pg_temp.assign_node(3,4,0);select pg_temp.assign_node(5,2,0);
select pg_temp.assert_true((select graph_version=2 and input_version=1 from public.team_tasks where id='94000000-0000-4000-8000-000000000001'),'assignment does not invalidate code inputs');
-- Junior: own-node edits work; Senior, peer and whole-task edits cannot bypass hierarchy.
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',true);
select pg_temp.change_node(2,'Junior changed own prompt');
select pg_temp.denied($q$select pg_temp.change_node(1,'Unauthorized senior edit')$q$,'own nodes');
select pg_temp.denied($q$select pg_temp.assign_node(2,4,1)$q$,'cannot change');
select pg_temp.denied($q$select pg_temp.assign_node(3,2,1)$q$,'lower-level');
select pg_temp.denied($q$select public.team_set_level(current_setting('test.horg')::uuid,'91000000-0000-4000-8000-000000000004','senior')$q$);
select pg_temp.denied($q$update public.team_members set level='senior' where user_id=auth.uid()$q$);
select pg_temp.denied($q$update public.team_tasks set description='Bypass protected tree' where id='94000000-0000-4000-8000-000000000001'$q$,'higher-level');
select pg_temp.denied($q$insert into public.team_node_assignments(task_id,node_id,organization_id,project_id,assignee_id,assigned_by) values('94000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000004',current_setting('test.horg')::uuid,'93000000-0000-4000-8000-000000000001',auth.uid(),auth.uid())$q$);
select public.team_distributed('93000000-0000-4000-8000-000000000001','connect',jsonb_build_object('runner','92000000-0000-4000-8000-000000000004','name','Junior computer','secret',repeat('s',64)));
select pg_temp.denied($q$select pg_temp.claim(2,4,90,1)$q$,'assigned to another');
select pg_temp.claim(3,4,1,1);
select pg_temp.assert_true((select owner_id=auth.uid() from public.team_node_attempts where id='96000000-0000-4000-8000-000000000001'),'assignee runs own node');
-- Senior can edit Junior work, cannot steal an active assignment, and must use fresh versions.
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);
select pg_temp.denied($q$select pg_temp.assign_node(3,2,1)$q$,'Stop active');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',true);select pg_temp.cancel(4,1);
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',true);
select pg_temp.change_node(2,'Senior improved Junior prompt');
select pg_temp.assign_node(3,4,1);
select pg_temp.denied($q$select pg_temp.assign_node(3,4,1)$q$,'Assignment changed');
-- Same-level peers are protected in either direction.
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',true);
select pg_temp.denied($q$select pg_temp.change_node(1,'Senior peer edit')$q$,'own nodes');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',true);
select pg_temp.denied($q$select pg_temp.change_node(2,'Junior peer edit')$q$,'own nodes');
select public.team_distributed('93000000-0000-4000-8000-000000000001','connect',jsonb_build_object('runner','92000000-0000-4000-8000-000000000005','name','Other computer','secret',repeat('s',64)));
select pg_temp.claim(4,5,2,0);
select pg_temp.assert_true((select assignee_id=auth.uid() from public.team_node_assignments where node_id='95000000-0000-4000-8000-000000000004'),'open work becomes assigned to its claimant');
select pg_temp.cancel(5,2);
-- Admin override still works; an old assignment snapshot cannot start new work.
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',true);
select pg_temp.assign_node(3,2,2);
select pg_temp.change_node(1,'Admin edited Senior prompt');
select pg_temp.denied($q$select pg_temp.claim(3,1,3,2)$q$,'Assignment changed');
select pg_temp.claim(3,1,3,3);select pg_temp.cancel(1,3);
select pg_temp.assert_true((select assignee_id='91000000-0000-4000-8000-000000000002'::uuid from public.team_node_assignments where node_id='95000000-0000-4000-8000-000000000003'),'higher-level execution does not silently reassign someone’s node');
-- Assigned review is protected too; Viewers and other teams cannot mutate assignments.
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',true);
select pg_temp.denied($q$select public.team_distributed('93000000-0000-4000-8000-000000000001','node.review','{"taskId":"94000000-0000-4000-8000-000000000001","nodeId":"95000000-0000-4000-8000-000000000005","decision":"approve","expectedRevision":1}')$q$,'assigned to another');
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000006',true);
select pg_temp.denied($q$select pg_temp.assign_node(2,6,1)$q$);
select set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000007',true);select set_config('request.jwt.claims','{"email":"outsider@example.test"}',true);
select public.team_create_organization('Other team');
select pg_temp.assert_true((select count(*)=0 from public.team_node_assignments),'outsider cannot read assignments');
select pg_temp.denied($q$select pg_temp.assign_node(2,7,1)$q$);
select pg_temp.assert_true(not has_function_privilege('anon','public.team_set_level(uuid,uuid,text)','execute'),'anonymous hierarchy writes denied');
rollback;
