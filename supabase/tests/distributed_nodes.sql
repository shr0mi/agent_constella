-- Run after bootstrap + both migrations in a disposable database only.
begin;
create function pg_temp.assert(ok boolean,message text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'Assertion: %',message;end if;end$$;
create function pg_temp.denied(statement text) returns void language plpgsql as $$begin begin execute statement;exception when others then return;end;raise exception 'Expected rejection: %',statement;end$$;
insert into auth.users(id) values('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002'),('10000000-0000-4000-8000-000000000003'),('10000000-0000-4000-8000-000000000004'),('10000000-0000-4000-8000-000000000005');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"email":"owner@example.test"}',true);
select set_config('test.org',public.team_create_organization('Distributed fixture')::text,true);
insert into public.team_members select current_setting('test.org')::uuid,'10000000-0000-4000-8000-000000000002','frontend@example.test','member';
insert into public.team_members select current_setting('test.org')::uuid,'10000000-0000-4000-8000-000000000003','backend@example.test','member';
insert into public.team_members select current_setting('test.org')::uuid,'10000000-0000-4000-8000-000000000004','viewer@example.test','viewer';
select public.team_register_runner(current_setting('test.org')::uuid,'20000000-0000-4000-8000-000000000001','Owner Mac',repeat('s',64));
select public.team_create_project(current_setting('test.org')::uuid,'30000000-0000-4000-8000-000000000001','Shared website','https://example.test/repo','faiaz','20000000-0000-4000-8000-000000000001');
set local role authenticated;
select public.team_distributed('30000000-0000-4000-8000-000000000001','enable','{}');
reset role;
insert into public.team_tasks(id,organization_id,project_id,title,description,acceptance_criteria) values('40000000-0000-4000-8000-000000000001',current_setting('test.org')::uuid,'30000000-0000-4000-8000-000000000001','Build website','Build frontend and backend','Both are checked');
set local role authenticated;
select pg_temp.assert((select graph is not null and workflow->'nodes' is not null from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'cloud creates initial tree without an online creator');
select public.team_distributed('30000000-0000-4000-8000-000000000001','graph.save',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','expectedRevision',1,'document',jsonb_build_object(
'viewport',jsonb_build_object('x',0,'y',0,'zoom',1),
'nodes',(select jsonb_agg(jsonb_build_object('id',id,'type',kind,'position',jsonb_build_object('x',0,'y',0),'data',case when kind='agent' then jsonb_build_object('title',title,'prompt','Implement '||title,'acceptanceCriteria','Checks pass','profileId',null,'skillIds','[]'::jsonb,'acceptance','manual') when kind='review' then jsonb_build_object('title',title,'instructions','Review results') else jsonb_build_object('title',title) end)) from (values
('50000000-0000-4000-8000-000000000001','start','Start'),('50000000-0000-4000-8000-000000000002','agent','Frontend'),('50000000-0000-4000-8000-000000000003','agent','Backend'),('50000000-0000-4000-8000-000000000004','agent','Integration tests'),('50000000-0000-4000-8000-000000000005','review','Senior review'),('50000000-0000-4000-8000-000000000006','end','End')) n(id,kind,title)),
'edges',(select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'source','50000000-0000-4000-8000-'||lpad(s::text,12,'0'),'target','50000000-0000-4000-8000-'||lpad(t::text,12,'0'))) from (values(1,2),(1,3),(2,4),(3,4),(4,5),(5,6)) e(s,t)))));
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select public.team_distributed('30000000-0000-4000-8000-000000000001','connect','{"runner":"20000000-0000-4000-8000-000000000002","name":"Frontend laptop","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss"}');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select public.team_distributed('30000000-0000-4000-8000-000000000001','connect','{"runner":"20000000-0000-4000-8000-000000000003","name":"Backend laptop","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss"}');
-- Owner and frontend teammate claim independent nodes of the same tree simultaneously.
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.claim',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000002','runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId','60000000-0000-4000-8000-000000000001','mode','manual','base',repeat('a',40),'graphVersion',2));
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.claim',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000003','runner','20000000-0000-4000-8000-000000000002','secret',repeat('s',64),'runId','60000000-0000-4000-8000-000000000002','mode','manual','base',repeat('a',40),'graphVersion',2));
select pg_temp.assert((select count(*)=2 from public.team_node_attempts where state='running'),'independent nodes execute on different devices');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
update public.team_tasks set assignee_id='10000000-0000-4000-8000-000000000003' where id='40000000-0000-4000-8000-000000000001';
select pg_temp.assert((select revision=2 and input_version=1 and workflow->'nodes'->'50000000-0000-4000-8000-000000000002'->>'status'='running' from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'responsibility edits preserve input version and running work');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',true);
select pg_temp.denied($q$update public.team_node_attempts set state='accepted'$q$);
select pg_temp.denied($q$update public.team_tasks set description='Changed during work' where id='40000000-0000-4000-8000-000000000001'$q$);
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','node.claim','{"taskId":"40000000-0000-4000-8000-000000000001","nodeId":"50000000-0000-4000-8000-000000000002","runner":"20000000-0000-4000-8000-000000000002","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","runId":"60000000-0000-4000-8000-000000000099","mode":"manual","base":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","graphVersion":2}')$q$);
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','node.claim','{"taskId":"40000000-0000-4000-8000-000000000001","nodeId":"50000000-0000-4000-8000-000000000004","runner":"20000000-0000-4000-8000-000000000002","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","runId":"60000000-0000-4000-8000-000000000098","mode":"manual","base":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","graphVersion":2}')$q$);
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','node.finish','{"taskId":"40000000-0000-4000-8000-000000000001","runner":"20000000-0000-4000-8000-000000000002","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","runId":"60000000-0000-4000-8000-000000000001","failure":"not mine"}')$q$);
-- Finish requires a real authorized object, not merely a claimed commit hash.
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','node.finish','{"taskId":"40000000-0000-4000-8000-000000000001","runner":"20000000-0000-4000-8000-000000000002","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","runId":"60000000-0000-4000-8000-000000000002","result":{}}')$q$);
-- Each owner uploads their own immutable contribution; another member cannot do so.
select set_config('test.bundle2',current_setting('test.org')||'/30000000-0000-4000-8000-000000000001/40000000-0000-4000-8000-000000000001/60000000-0000-4000-8000-000000000002.bundle',true);
insert into storage.objects(bucket_id,name) values('team-contributions',current_setting('test.bundle2'));
select pg_temp.denied($q$insert into storage.objects(bucket_id,name) values('team-contributions',current_setting('test.org')||'/30000000-0000-4000-8000-000000000001/40000000-0000-4000-8000-000000000001/60000000-0000-4000-8000-000000000001.bundle')$q$);
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.finish',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','runner','20000000-0000-4000-8000-000000000002','secret',repeat('s',64),'runId','60000000-0000-4000-8000-000000000002','result',jsonb_build_object('base',repeat('a',40),'commit',repeat('b',40),'sha256',repeat('b',64),'bundle',current_setting('test.bundle2'),'summary','Backend finished','tests',jsonb_build_object('status','not-run','command',''),'files','[]'::jsonb,'diffs','[]'::jsonb)));
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select set_config('test.bundle1',current_setting('test.org')||'/30000000-0000-4000-8000-000000000001/40000000-0000-4000-8000-000000000001/60000000-0000-4000-8000-000000000001.bundle',true);
insert into storage.objects(bucket_id,name) values('team-contributions',current_setting('test.bundle1'));
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.finish',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId','60000000-0000-4000-8000-000000000001','result',jsonb_build_object('base',repeat('a',40),'commit',repeat('c',40),'sha256',repeat('c',64),'bundle',current_setting('test.bundle1'),'summary','Frontend finished','tests',jsonb_build_object('status','not-run','command',''),'files','[]'::jsonb,'diffs','[]'::jsonb)));
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.accept',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000002','runId','60000000-0000-4000-8000-000000000001','expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.accept',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000003','runId','60000000-0000-4000-8000-000000000002','expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
select pg_temp.assert((select workflow->'nodes'->'50000000-0000-4000-8000-000000000004'->>'status'='ready' from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'join releases only after both exact accepted results');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',true);
select set_config('test.join',public.team_distributed('30000000-0000-4000-8000-000000000001','node.claim',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000004','runner','20000000-0000-4000-8000-000000000003','secret',repeat('s',64),'runId','60000000-0000-4000-8000-000000000003','mode','manual','base',repeat('a',40),'graphVersion',2))::text,true);
select pg_temp.assert(jsonb_array_length(current_setting('test.join')::jsonb->'inputs')=2,'third computer receives both contribution receipts');
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','merge.claim','{"taskId":"40000000-0000-4000-8000-000000000001","runner":"20000000-0000-4000-8000-000000000003","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","runId":"60000000-0000-4000-8000-000000000099"}')$q$);
reset role;
update public.team_node_attempts set lease_expires_at=now()-interval '1 second' where id='60000000-0000-4000-8000-000000000003';
set local role authenticated;
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','node.heartbeat','{"taskId":"40000000-0000-4000-8000-000000000001","runner":"20000000-0000-4000-8000-000000000003","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","runId":"60000000-0000-4000-8000-000000000003"}')$q$);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.release','{"taskId":"40000000-0000-4000-8000-000000000001","nodeId":"50000000-0000-4000-8000-000000000004"}');
select pg_temp.assert((select state='cancelled' from public.team_node_attempts where id='60000000-0000-4000-8000-000000000003'),'expired attempt needs explicit release');
-- Complete a join, request a real upstream revision, and verify only its descendants are invalidated.
create function pg_temp.do_work(node uuid, run uuid, letter text) returns void language plpgsql as $$
declare receipt jsonb; key text;
begin
  receipt:=public.team_distributed('30000000-0000-4000-8000-000000000001','node.claim',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId',node,'runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId',run,'mode','manual','base',repeat('a',40),'graphVersion',2));
  perform set_config('test.lastClaim',receipt::text,true);
  key:=current_setting('test.org')||'/30000000-0000-4000-8000-000000000001/40000000-0000-4000-8000-000000000001/'||run::text||'.bundle';
  insert into storage.objects(bucket_id,name) values('team-contributions',key);
  perform public.team_distributed('30000000-0000-4000-8000-000000000001','node.finish',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId',run,'result',jsonb_build_object('base',repeat('a',40),'commit',repeat(letter,40),'sha256',repeat(letter,64),'bundle',key,'summary','Reviewed contribution','tests',jsonb_build_object('status','not-run','command',''),'files','[]'::jsonb,'diffs','[]'::jsonb)));
  perform public.team_distributed('30000000-0000-4000-8000-000000000001','node.accept',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId',node,'runId',run,'expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
end $$;
select pg_temp.do_work('50000000-0000-4000-8000-000000000004','60000000-0000-4000-8000-000000000004','d');
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.review',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000005','targetNodeId','50000000-0000-4000-8000-000000000002','decision','changes','note','Improve frontend','expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
select pg_temp.assert((select workflow->'nodes'->'50000000-0000-4000-8000-000000000002'->>'status'='stale' and workflow->'nodes'->'50000000-0000-4000-8000-000000000003'->>'status'='completed' and workflow->'nodes'->'50000000-0000-4000-8000-000000000004'->>'status'='stale' from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'request changes invalidates affected descendants, retaining independent acceptance');
select pg_temp.do_work('50000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000005','e');
select pg_temp.assert(current_setting('test.lastClaim')::jsonb->'previous'->>'id'='60000000-0000-4000-8000-000000000001','revision can retrieve the prior accepted code with identical parent inputs');
select pg_temp.assert(current_setting('test.lastClaim')::jsonb->>'revisionNote'='Improve frontend','review note reaches the revising contributor');
select pg_temp.do_work('50000000-0000-4000-8000-000000000004','60000000-0000-4000-8000-000000000006','f');
select pg_temp.assert(current_setting('test.lastClaim')::jsonb->'previous'='null'::jsonb,'changed predecessor inputs do not silently reuse a stale joined result');
select public.team_distributed('30000000-0000-4000-8000-000000000001','node.review',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','nodeId','50000000-0000-4000-8000-000000000005','decision','approve','note','Reviewed exact current contributions','expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
select pg_temp.assert((select workflow->>'phase'='completed' and status<>'done' from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'End still waits for Git integration');
select public.team_distributed('30000000-0000-4000-8000-000000000001','merge.claim',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId','70000000-0000-4000-8000-000000000001','expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
select pg_temp.denied($q$update public.team_tasks set description='Edited during integration' where id='40000000-0000-4000-8000-000000000001'$q$);
reset role;
update public.team_merge_runs set lease_expires_at=now()-interval '1 second' where id='70000000-0000-4000-8000-000000000001';
set local role authenticated;
select public.team_distributed('30000000-0000-4000-8000-000000000001','merge.release','{"taskId":"40000000-0000-4000-8000-000000000001"}');
select public.team_distributed('30000000-0000-4000-8000-000000000001','merge.claim',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId','70000000-0000-4000-8000-000000000002','expectedRevision',(select (workflow->>'revision')::int from public.team_tasks where id='40000000-0000-4000-8000-000000000001')));
select public.team_distributed('30000000-0000-4000-8000-000000000001','merge.finish',jsonb_build_object('taskId','40000000-0000-4000-8000-000000000001','runner','20000000-0000-4000-8000-000000000001','secret',repeat('s',64),'runId','70000000-0000-4000-8000-000000000002','commit',repeat('a',40),'remoteHead',repeat('a',40),'checks',jsonb_build_object('command','','status','not-run')));
select pg_temp.assert((select status='done' from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'Done follows the explicit remote receipt');
select pg_temp.assert(not exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='team_distributed' and prosecdef),'public distributed RPC is invoker only');
select pg_temp.denied($q$select public.team_claim('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',repeat('s',64))$q$);
update public.team_tasks set description='New execution requirement' where id='40000000-0000-4000-8000-000000000001';
select pg_temp.assert((select input_version=2 and revision=3 and status='todo' and result is null from public.team_tasks where id='40000000-0000-4000-8000-000000000001'),'content changes create new input version and clear only derived current-result state');
select pg_temp.assert((select count(*)>0 from public.team_node_attempts where state='stale' and result is not null),'previous code evidence is retained as stale history');
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000004',true);
select pg_temp.denied($q$select public.team_distributed('30000000-0000-4000-8000-000000000001','connect','{"runner":"20000000-0000-4000-8000-000000000009","secret":"ssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssssss","name":"Viewer"}')$q$);
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000005',true);
select pg_temp.assert((select count(*)=0 from public.team_node_attempts),'outsider cannot read another team attempts');
select pg_temp.assert((select count(*)=0 from storage.objects where bucket_id='team-contributions'),'outsider cannot download source contributions');
rollback;
