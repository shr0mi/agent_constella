-- Additive distributed mode. Existing personal and legacy project execution stays intact.
alter table public.team_projects add column execution_mode text not null default 'legacy' check(execution_mode in ('legacy','distributed'));
alter table public.team_tasks add column graph_version integer not null default 1;
alter table public.team_tasks add column base_commit text;
create table public.team_project_devices (
  project_id uuid not null, organization_id uuid not null, runner_id uuid not null,
  created_at timestamptz not null default now(), primary key(project_id,runner_id),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id),
  foreign key(runner_id,organization_id) references public.team_runners(id,organization_id)
);
create table public.team_node_attempts (
  id uuid primary key, organization_id uuid not null, project_id uuid not null, task_id uuid not null,
  node_id uuid not null, graph_version integer not null, input_revision integer not null,
  owner_id uuid not null references auth.users, runner_id uuid not null,
  mode text not null check(mode in ('manual','agent')), state text not null default 'running'
    check(state in ('running','submitted','accepted','failed','cancelled','stale')),
  base_commit text not null check(base_commit ~ '^[a-f0-9]{40,64}$'),
  inputs jsonb not null default '[]', result jsonb, error text,
  lease_expires_at timestamptz not null default now()+interval '45 seconds',
  created_at timestamptz not null default now(), finished_at timestamptz,
  foreign key(task_id,project_id) references public.team_tasks(id,project_id),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id),
  foreign key(project_id,runner_id) references public.team_project_devices(project_id,runner_id)
);
create unique index team_one_active_node on public.team_node_attempts(task_id,node_id) where state='running';
create index team_node_history on public.team_node_attempts(task_id,node_id,created_at desc);
create index team_node_owner on public.team_node_attempts(owner_id);
create index team_node_device on public.team_node_attempts(project_id,runner_id);
create index team_node_org on public.team_node_attempts(organization_id);
create table public.team_node_decisions (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null, project_id uuid not null,
  task_id uuid not null, node_id uuid not null, graph_version integer not null, input_revision integer not null,
  actor_id uuid not null references auth.users, attempt_id uuid references public.team_node_attempts,
  decision text not null check(decision in ('accept','approve','changes')), note text not null default '',
  valid boolean not null default true, created_at timestamptz not null default now(),
  foreign key(task_id,project_id) references public.team_tasks(id,project_id),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id)
);
create index team_decisions_node on public.team_node_decisions(task_id,node_id,created_at desc);
create index team_decisions_org on public.team_node_decisions(organization_id);
create index team_decisions_actor on public.team_node_decisions(actor_id);
create index team_decisions_attempt on public.team_node_decisions(attempt_id);
create table public.team_merge_runs (
  id uuid primary key, organization_id uuid not null, project_id uuid not null, task_id uuid not null,
  runner_id uuid not null, owner_id uuid not null references auth.users,
  graph_version integer not null, input_revision integer not null, inputs jsonb not null,
  state text not null default 'running' check(state in ('running','merged','cancelled')),
  lease_expires_at timestamptz not null default now()+interval '45 seconds',
  result jsonb, created_at timestamptz not null default now(),
  foreign key(task_id,project_id) references public.team_tasks(id,project_id),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id),
  foreign key(project_id,runner_id) references public.team_project_devices(project_id,runner_id)
);
create unique index team_one_merge on public.team_merge_runs(project_id) where state='running';
create index team_merge_org on public.team_merge_runs(organization_id);
create index team_merge_device on public.team_merge_runs(project_id,runner_id);
create index team_merge_owner on public.team_merge_runs(owner_id);
create index team_merge_task on public.team_merge_runs(task_id,project_id);

do $$ declare tab text; begin
  foreach tab in array array['team_project_devices','team_node_attempts','team_node_decisions','team_merge_runs'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from public,anon,authenticated',tab);
    execute format('grant select on public.%I to authenticated',tab);
    execute format('create policy team_read on public.%I for select to authenticated using (private.team_role(organization_id) is not null)',tab);
  end loop;
end $$;

create function private.dist_validate(g jsonb) returns boolean language plpgsql set search_path='' as $$
declare n jsonb; e jsonb; done text[]:='{}'; next_ids text[]; count_nodes int; ready boolean:=true;
begin
  if jsonb_typeof(g->'nodes') is distinct from 'array' or jsonb_typeof(g->'edges') is distinct from 'array' then raise exception 'A graph needs nodes and edges.'; end if;
  count_nodes:=jsonb_array_length(g->'nodes');
  if count_nodes>100 or jsonb_array_length(g->'edges')>400 then raise exception 'Graph exceeds its node/edge limit.'; end if;
  if count_nodes<>(select count(distinct x->>'id') from jsonb_array_elements(g->'nodes') x) or
     jsonb_array_length(g->'edges')<>(select count(distinct x->>'id') from jsonb_array_elements(g->'edges') x) then raise exception 'Duplicate graph IDs.'; end if;
  for n in select value from jsonb_array_elements(g->'nodes') loop
    perform (n->>'id')::uuid;
    if n->>'type' not in ('start','agent','review','end') or n->>'type' is null then raise exception 'Unknown node type.'; end if;
    if length(coalesce(n->'data'->>'title',''))>180 then raise exception 'Node title too long.'; end if;
    if btrim(coalesce(n->'data'->>'title',''))='' or (n->>'type'='agent' and btrim(coalesce(n->'data'->>'prompt',''))='') then ready:=false; end if;
  end loop;
  for e in select value from jsonb_array_elements(g->'edges') loop
    perform (e->>'id')::uuid;
    if e->>'source'=e->>'target' or not exists(select 1 from jsonb_array_elements(g->'nodes') n1 where n1->>'id'=e->>'source')
       or not exists(select 1 from jsonb_array_elements(g->'nodes') n1 where n1->>'id'=e->>'target') then raise exception 'Invalid graph edge.'; end if;
    if exists(select 1 from jsonb_array_elements(g->'nodes') n1 where (n1->>'id'=e->>'source' and n1->>'type'='end') or (n1->>'id'=e->>'target' and n1->>'type'='start')) then raise exception 'Start/end edge direction is invalid.'; end if;
  end loop;
  loop
    select coalesce(array_agg(n1->>'id'),'{}') into next_ids from jsonb_array_elements(g->'nodes') n1
      where not (n1->>'id'=any(done)) and not exists(select 1 from jsonb_array_elements(g->'edges') e1 where e1->>'target'=n1->>'id' and not (e1->>'source'=any(done)));
    exit when cardinality(next_ids)=0;
    done:=done||next_ids;
  end loop;
  if cardinality(done)<>count_nodes then raise exception 'Graph dependency cycle.'; end if;
  if (select count(*) from jsonb_array_elements(g->'nodes') x where x->>'type'='start')>1 or
     (select count(*) from jsonb_array_elements(g->'nodes') x where x->>'type'='end')>1 then raise exception 'Only one Start and End are allowed.'; end if;
  if (select count(*) from jsonb_array_elements(g->'nodes') x where x->>'type'='start')<>1 or
     (select count(*) from jsonb_array_elements(g->'nodes') x where x->>'type'='end')<>1 then return false; end if;
  if (with recursive reachable(id) as (
    select x->>'id' from jsonb_array_elements(g->'nodes') x where x->>'type'='start'
    union select e1->>'target' from jsonb_array_elements(g->'edges') e1 join reachable r on e1->>'source'=r.id
  ) select count(*) from reachable)<>count_nodes then return false; end if;
  if (with recursive reachable(id) as (
    select x->>'id' from jsonb_array_elements(g->'nodes') x where x->>'type'='end'
    union select e1->>'source' from jsonb_array_elements(g->'edges') e1 join reachable r on e1->>'target'=r.id
  ) select count(*) from reachable)<>count_nodes then return false; end if;
  return ready;
end $$;

create function private.dist_inputs(task uuid, node uuid default null) returns jsonb language sql stable set search_path='' as $$
  with recursive ancestors(id) as (
    select e->>'source' from public.team_tasks t, jsonb_array_elements(t.graph->'edges') e where t.id=task and e->>'target'=node::text
    union select e->>'source' from public.team_tasks t, jsonb_array_elements(t.graph->'edges') e join ancestors a on e->>'target'=a.id where t.id=task
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'nodeId',a.node_id,'result',a.result) order by a.node_id),'[]')
  from public.team_node_attempts a join public.team_tasks t on t.id=a.task_id
  where a.task_id=task and a.state='accepted' and a.graph_version=t.graph_version and a.input_revision=t.revision
    and (node is null or a.node_id::text in (select id from ancestors))
$$;

create function private.dist_rebuild(task uuid) returns void language plpgsql set search_path='' as $$
declare t public.team_tasks; n jsonb; nodes jsonb:='{}'; evidence jsonb:='{}'; results jsonb:='{}'; a public.team_node_attempts;
  state text; phase text; blocked boolean; changed boolean; i int; total int:=0; accepted int:=0; started boolean:=false;
begin
  select * into t from public.team_tasks where id=task for update;
  if t.graph is null then return; end if;
  for n in select value from jsonb_array_elements(t.graph->'nodes') loop
    state:='pending';
    if n->>'type'='start' then state:='completed';
    elsif n->>'type'='agent' then
      select * into a from public.team_node_attempts where task_id=task and node_id=(n->>'id')::uuid and graph_version=t.graph_version and input_revision=t.revision order by created_at desc,id desc limit 1;
      if a.id is not null then
        started:=true;
        state:=case a.state when 'accepted' then 'completed' when 'submitted' then 'awaiting-acceptance' when 'running' then 'running' when 'cancelled' then 'stopped' else a.state end;
        if a.result is not null then results:=results||jsonb_build_object(n->>'id',a.result||jsonb_build_object('runId',a.id,'status',a.state)); end if;
      end if;
    elsif n->>'type'='review' and exists(select 1 from public.team_node_decisions d where d.task_id=task and d.node_id=(n->>'id')::uuid and d.graph_version=t.graph_version and d.input_revision=t.revision and d.valid and d.decision='approve') then state:='completed';
    end if;
    nodes:=nodes||jsonb_build_object(n->>'id',jsonb_strip_nulls(jsonb_build_object('id',n->>'id','type',n->>'type','title',n->'data'->>'title','status',state,'signature',t.graph_version::text,'runId',case when n->>'type'='agent' then a.id else null end)));
    a:=null;
  end loop;
  for i in 1..100 loop
    changed:=false;
    for n in select value from jsonb_array_elements(t.graph->'nodes') loop
      state:=nodes->(n->>'id')->>'status';
      if state='pending' then
        blocked:=exists(select 1 from jsonb_array_elements(t.graph->'edges') e where e->>'target'=n->>'id' and nodes->(e->>'source')->>'status' is distinct from 'completed');
        if not blocked then
          state:=case n->>'type' when 'end' then 'completed' when 'review' then 'waiting-review' else 'ready' end;
          nodes:=jsonb_set(nodes,array[n->>'id','status'],to_jsonb(state));changed:=true;
        end if;
      end if;
    end loop;
    exit when not changed;
  end loop;
  for n in select value from jsonb_array_elements(t.graph->'nodes') loop
    if n->>'type'<>'start' then total:=total+1;if nodes->(n->>'id')->>'status'='completed' then accepted:=accepted+1; end if; end if;
    evidence:=evidence||jsonb_build_object(n->>'id',(select coalesce(jsonb_agg(jsonb_build_object('nodeId',x->>'nodeId','runId',x->>'id','title',coalesce((select n1->'data'->>'title' from jsonb_array_elements(t.graph->'nodes') n1 where n1->>'id'=x->>'nodeId'),'Accepted agent'),'status','completed','summary',x->'result'->>'summary')),'[]') from jsonb_array_elements(private.dist_inputs(task,(n->>'id')::uuid)) x));
  end loop;
  phase:=case when t.archived_at is not null then 'archived' when not private.dist_validate(t.graph) then 'blocked'
    when accepted=total then 'completed' when exists(select 1 from jsonb_each(nodes) x where x.value->>'status'='running') then 'running' else 'waiting' end;
  perform set_config('constella.runner_update','1',true);
  update public.team_tasks set status=case when status='done' then 'done' when started then 'doing' else 'todo' end,
    workflow=jsonb_build_object('projectId',t.project_id,'taskId',t.id,'revision',coalesce((t.workflow->>'revision')::int,0)+1,'graphRevision',t.graph_version,'phase',phase,'nodes',nodes,'updatedAt',now(),'evidence',evidence,
      'summary',jsonb_build_object('projectId',t.project_id,'taskId',t.id,'phase',phase,'started',started,'accepted',accepted,'total',total,'blockers',case when phase='blocked' then '["Complete and validate the workflow before starting."]'::jsonb else '[]'::jsonb end)),
    node_results=results,updated_at=now() where id=task;
end $$;

-- Distributed tasks get a cloud-side default tree, including owner dashboard entries.
create function private.dist_task_change() returns trigger language plpgsql security definer set search_path='' as $$
declare ids uuid[]; g jsonb; mode text;
begin
  if current_setting('constella.runner_update',true)='1' then return new; end if;
  select execution_mode into mode from public.team_projects where id=new.project_id;
  if mode<>'distributed' then return new; end if;
  if exists(select 1 from public.team_node_attempts where task_id=new.id and state='running') or exists(select 1 from public.team_merge_runs where task_id=new.id and state='running') then raise exception 'Stop active node work before editing task inputs.'; end if;
  perform set_config('constella.runner_update','1',true);
  if new.graph is null then
    ids:=array[gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()];
    g:=jsonb_build_object('viewport',jsonb_build_object('x',0,'y',0,'zoom',1),'nodes',jsonb_build_array(
      jsonb_build_object('id',ids[1],'type','start','position',jsonb_build_object('x',0,'y',100),'data',jsonb_build_object('title','Start')),
      jsonb_build_object('id',ids[2],'type','agent','position',jsonb_build_object('x',270,'y',100),'data',jsonb_build_object('title','Agent task','prompt',new.description,'acceptanceCriteria',new.acceptance_criteria,'profileId',null,'skillIds','[]'::jsonb,'acceptance','manual')),
      jsonb_build_object('id',ids[3],'type','review','position',jsonb_build_object('x',540,'y',100),'data',jsonb_build_object('title','Human review','instructions','Review accepted upstream code and checks.')),
      jsonb_build_object('id',ids[4],'type','end','position',jsonb_build_object('x',810,'y',100),'data',jsonb_build_object('title','End'))),
      'edges',(select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'source',ids[i],'target',ids[i+1])) from generate_series(1,3) i));
    update public.team_tasks set graph=g where id=new.id;
    insert into public.team_workflow_versions(task_id,project_id,organization_id,revision,document) values(new.id,new.project_id,new.organization_id,new.graph_version,g) on conflict do nothing;
  end if;
  update public.team_commands set status='succeeded',finished_at=now(),result='{"mode":"distributed"}' where project_id=new.project_id and payload->>'taskId'=new.id::text and action='task.sync' and status='queued';
  perform private.dist_rebuild(new.id);
  perform set_config('constella.runner_update','0',true);
  return new;
end $$;
create trigger distributed_task_inputs after insert or update of title,description,acceptance_criteria,dependency_ids,required_files,assignee_id,reviewer_id on public.team_tasks for each row execute function private.dist_task_change();

-- Legacy executors must never claim an entire distributed project.
alter function private.team_runner(uuid,uuid,text,bigint) rename to team_legacy_runner;
create function private.team_runner(project uuid, runner uuid, secret text, generation bigint default null) returns public.team_projects language plpgsql security definer set search_path='' as $$
declare p public.team_projects; begin
  select * into p from public.team_projects where id=project;
  if p.execution_mode='distributed' then raise exception 'Use node-scoped distributed execution for this project.'; end if;
  return private.team_legacy_runner(project,runner,secret,generation);
end $$;

create function private.dist_device(project uuid, runner uuid, secret text) returns void language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.team_project_devices d join public.team_runners r on r.id=d.runner_id
    where d.project_id=project and d.runner_id=runner and r.owner_user_id=auth.uid() and r.enabled
      and r.secret_hash=encode(extensions.digest(secret,'sha256'),'hex') and private.team_role(d.organization_id) in ('admin','member')) then
    raise exception 'This computer is disconnected, disabled or belongs to another person.' using errcode='42501';
  end if;
  update public.team_runners set last_seen_at=now() where id=runner;
end $$;

create function private.dist_dispatch(project uuid, operation text, input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.team_projects; t public.team_tasks; a public.team_node_attempts; m public.team_merge_runs;
  n jsonb; args jsonb; prior jsonb; actor uuid:=auth.uid(); run uuid; runner uuid; node uuid; target uuid; version int; g jsonb; affected text[]; ready boolean; result jsonb:='{}';
begin
  if input is null or jsonb_typeof(input)<>'object' or octet_length(input::text)>1048576 then raise exception 'Invalid distributed request.'; end if;
  select * into p from public.team_projects where id=project for update;
  perform private.team_require(p.organization_id,array['admin','member']);
  if operation='enable' then
    perform private.team_require(p.organization_id,array['admin']);
    if p.execution_mode='distributed' then return '{}'; end if;
    perform 1 from public.team_projects where id=project for update;
    if exists(select 1 from public.team_commands where project_id=project and status='running') then raise exception 'Wait for active legacy requests before switching mode.'; end if;
    update public.team_projects set execution_mode='distributed',snapshot=coalesce(input->'snapshot',snapshot) where id=project;
    insert into public.team_project_devices values(project,p.organization_id,p.runner_id,now()) on conflict do nothing;
    update public.team_commands set status='failed',finished_at=now(),error='Project switched to distributed node execution. Start explicitly on your computer.' where project_id=project and status='queued';
    perform set_config('constella.runner_update','1',true);
    for t in select * from public.team_tasks where project_id=project loop
      select greatest(coalesce(max(v.revision),0),t.graph_version)+1 into version from public.team_workflow_versions v where v.task_id=t.id;
      update public.team_tasks set graph_version=version,workflow=case when workflow is null then null else jsonb_set(workflow,'{graphRevision}',to_jsonb(version)) end where id=t.id;
      if t.graph is not null then insert into public.team_workflow_versions(task_id,organization_id,project_id,revision,document) values(t.id,p.organization_id,project,version,t.graph); end if;
      if t.status<>'done' then perform private.dist_rebuild(t.id);end if;
    end loop;
    return '{}';
  end if;
  if p.execution_mode<>'distributed' then raise exception 'This project uses the preserved legacy execution mode.'; end if;
  if operation='connect' then
    runner:=(input->>'runner')::uuid;
    if coalesce(length(input->>'secret'),0)<32 or coalesce(length(input->>'name'),0) not between 1 and 100 then raise exception 'Invalid device registration.'; end if;
    if exists(select 1 from public.team_runners where id=runner) then raise exception 'Device ID already registered.'; end if;
    insert into public.team_runners(id,organization_id,owner_user_id,name,secret_hash) values(runner,p.organization_id,actor,input->>'name',encode(extensions.digest(input->>'secret','sha256'),'hex'));
    insert into public.team_project_devices values(project,p.organization_id,runner,now());
    return '{}';
  end if;
  if operation='device.toggle' then
    runner:=(input->>'runner')::uuid;
    if not exists(select 1 from public.team_project_devices d join public.team_runners r on r.id=d.runner_id where d.project_id=project and r.id=runner and (r.owner_user_id=actor or private.team_role(p.organization_id)='admin')) then raise exception 'Not your connected computer.'; end if;
    update public.team_runners set enabled=(input->>'enabled')::boolean where id=runner;return '{}';
  end if;
  if operation='task.publish' then
    perform private.team_require(p.organization_id,array['admin']);
    target:=(input->>'id')::uuid;
    if exists(select 1 from public.team_tasks where id=target and project_id<>project) then raise exception 'Task identity belongs to another project.'; end if;
    if exists(select 1 from public.team_tasks where id=target) then return jsonb_build_object('id',target,'created',false); end if;
    g:=input->'document';ready:=private.dist_validate(g);
    insert into public.team_tasks(id,organization_id,project_id,title,description,acceptance_criteria,dependency_ids,required_files,graph)
      values(target,p.organization_id,project,input->>'title',coalesce(input->>'description',''),coalesce(input->>'acceptanceCriteria',''),
        array(select jsonb_array_elements_text(coalesce(input->'dependencyIds','[]')))::uuid[],array(select jsonb_array_elements_text(coalesce(input->'requiredFiles','[]'))),g);
    insert into public.team_workflow_versions(task_id,organization_id,project_id,revision,document) values(target,p.organization_id,project,1,g) on conflict do nothing;
    return jsonb_build_object('id',target,'created',true,'graphVersion',1);
  end if;
  if operation='project.settings' then
    perform private.team_require(p.organization_id,array['admin']);
    if exists(select 1 from public.team_node_attempts where project_id=project and state='running') or exists(select 1 from public.team_merge_runs where project_id=project and state='running') then raise exception 'Stop active shared work before publishing project settings.'; end if;
    if jsonb_typeof(input->'snapshot') is distinct from 'object' or length(coalesce(input->'snapshot'->>'testCommand',''))>2000 then raise exception 'Invalid shared project settings.'; end if;
    update public.team_projects set snapshot=input->'snapshot',revision=revision+1 where id=project;
    insert into public.team_events(organization_id,project_id,actor_id,action) values(p.organization_id,project,actor,'distributed.project.settings');
    return '{}';
  end if;
  select * into t from public.team_tasks where id=(input->>'taskId')::uuid and project_id=project for update;
  if t.id is null then raise exception 'Unknown shared task.'; end if;
  if operation='graph.save' then
    perform private.team_require(p.organization_id,array['admin']);
    if t.graph_version is distinct from (input->>'expectedRevision')::int then raise exception 'Graph changed. Retain your draft and reload.'; end if;
    if exists(select 1 from public.team_node_attempts where task_id=t.id and state='running') or exists(select 1 from public.team_merge_runs where task_id=t.id and state='running') then raise exception 'Stop active node work before editing the shared tree.'; end if;
    g:=input->'document';ready:=private.dist_validate(g);
    perform set_config('constella.runner_update','1',true);
    update public.team_node_attempts set state='stale' where task_id=t.id and state in ('submitted','accepted');
    update public.team_node_decisions set valid=false where task_id=t.id;
    update public.team_tasks set graph=g,graph_version=graph_version+1,status='todo',base_commit=null where id=t.id;
    insert into public.team_workflow_versions values(t.id,p.organization_id,project,t.graph_version+1,g,now());
    result:=jsonb_build_object('revision',t.graph_version+1,'ready',ready);
  elsif operation in ('task.archive','task.restore') then
    if exists(select 1 from public.team_node_attempts where task_id=t.id and state='running') or exists(select 1 from public.team_merge_runs where task_id=t.id and state='running') then raise exception 'Stop active work before archiving.'; end if;
    perform set_config('constella.runner_update','1',true);
    update public.team_tasks set archived_at=case when operation='task.archive' then now() else null end where id=t.id;
  elsif operation in ('node.claim','node.heartbeat','node.finish','node.cancel','merge.claim','merge.heartbeat','merge.finish','merge.cancel') then
    runner:=(input->>'runner')::uuid;
    perform private.dist_device(project,runner,input->>'secret');
    run:=(input->>'runId')::uuid;
    if operation like 'merge.%' then
      perform private.team_require(p.organization_id,array['admin']);
      perform 1 from public.team_projects where id=project for update;
      select * into m from public.team_merge_runs where id=run and project_id=project and task_id=t.id;
      if operation='merge.claim' then
        if (input->>'expectedRevision')::int is distinct from (t.workflow->>'revision')::int then raise exception 'Workflow changed before integration.';end if;
        if t.status='done' or t.workflow->>'phase'<>'completed' then raise exception 'Complete required acceptance and human reviews before integration.'; end if;
        if m.id is not null or exists(select 1 from public.team_merge_runs where project_id=project and state='running') then raise exception 'Integration already claimed. Reconcile the previous attempt explicitly.'; end if;
        insert into public.team_merge_runs(id,organization_id,project_id,task_id,runner_id,owner_id,graph_version,input_revision,inputs)
          values(run,p.organization_id,project,t.id,runner,actor,t.graph_version,t.revision,private.dist_inputs(t.id));
        return jsonb_build_object('inputs',private.dist_inputs(t.id),'base',t.base_commit);
      end if;
      if m.id is null or m.owner_id<>actor or m.runner_id<>runner or m.state<>'running' then raise exception 'Integration is not owned by this computer.'; end if;
      if operation='merge.cancel' then update public.team_merge_runs set state='cancelled' where id=run;return '{}'; end if;
      if m.lease_expires_at<now() or m.graph_version<>t.graph_version or m.input_revision<>t.revision or m.inputs<>private.dist_inputs(t.id) then raise exception 'Integration lease or reviewed results changed.'; end if;
      if operation='merge.heartbeat' then update public.team_merge_runs set lease_expires_at=now()+interval '45 seconds' where id=run;return '{}'; end if;
      if coalesce(input->>'commit','') !~ '^[a-f0-9]{40,64}$' or coalesce(input->>'remoteHead','') !~ '^[a-f0-9]{40,64}$' then raise exception 'Missing verified Git receipt.'; end if;
      if coalesce(p.snapshot->>'testCommand','')<>'' and (input->'checks'->>'status' is distinct from 'passed' or input->'checks'->>'command' is distinct from p.snapshot->>'testCommand') then raise exception 'Final combined checks are required.'; end if;
      update public.team_merge_runs set state='merged',result=input-'secret' where id=run;
      perform set_config('constella.runner_update','1',true);
      update public.team_tasks set status='done',result=jsonb_build_object('commit',input->>'commit','summary','Accepted code integrated and remote ancestry verified.') where id=t.id;
      result:=jsonb_build_object('commit',input->>'commit');
    else
      select * into a from public.team_node_attempts where id=run and project_id=project and task_id=t.id;
      if operation='node.claim' then
        node:=(input->>'nodeId')::uuid;
        if t.archived_at is not null or t.status='done' then raise exception 'Task is archived or already integrated.'; end if;
        if not private.dist_validate(t.graph) then raise exception 'Complete the graph before starting.'; end if;
        if t.graph_version is distinct from (input->>'graphVersion')::int then raise exception 'Graph changed. Refresh before starting.'; end if;
        select value into n from jsonb_array_elements(t.graph->'nodes') where value->>'id'=node::text;
        if n->>'type' is distinct from 'agent' then raise exception 'Choose an agent/work node.'; end if;
        if a.id is not null or exists(select 1 from public.team_node_attempts where task_id=t.id and node_id=node and state='running') then raise exception 'This node already has active work. Stop or reconcile it explicitly.'; end if;
        if coalesce(t.workflow->'nodes'->node::text->>'status','') not in ('ready','failed','stopped','stale') then raise exception 'This node is waiting for predecessors or acceptance.'; end if;
        if exists(select 1 from public.team_tasks d where d.id=any(t.dependency_ids) and d.status<>'done') then raise exception 'Waiting for prerequisite tasks to be integrated.'; end if;
        if coalesce(input->>'base','') !~ '^[a-f0-9]{40,64}$' then raise exception 'A verified repository base is required.'; end if;
        if t.base_commit is null then perform set_config('constella.runner_update','1',true);update public.team_tasks set base_commit=input->>'base' where id=t.id;t.base_commit:=input->>'base';end if;
        args:=private.dist_inputs(t.id,node);
        insert into public.team_node_attempts(id,organization_id,project_id,task_id,node_id,graph_version,input_revision,owner_id,runner_id,mode,base_commit,inputs)
          values(run,p.organization_id,project,t.id,node,t.graph_version,t.revision,actor,runner,input->>'mode',t.base_commit,args);
        select jsonb_build_object('id',old.id,'nodeId',old.node_id,'result',old.result) into prior from public.team_node_attempts old
          where old.task_id=t.id and old.node_id=node and old.id<>run and old.state='stale' and old.result is not null
          and old.graph_version=t.graph_version and old.input_revision=t.revision and old.inputs=args order by old.created_at desc,old.id desc limit 1;
        result:=jsonb_build_object('id',run,'base',t.base_commit,'inputs',args,'previous',prior,'revisionNote',(select note from public.team_node_decisions where task_id=t.id and decision='changes' and graph_version=t.graph_version order by created_at desc limit 1),'node',n,'task',to_jsonb(t));
      else
        if a.id is null then raise exception 'Unknown attempt.'; end if;
        if a.owner_id<>actor or a.runner_id<>runner then raise exception 'Only the initiating computer can finish or cancel this attempt.' using errcode='42501'; end if;
        if operation='node.cancel' then
          if a.state='running' then update public.team_node_attempts set state='cancelled',finished_at=now(),error='Cancelled explicitly; local code is retained.' where id=run;end if;
        else
          if a.state<>'running' or a.lease_expires_at<now() or a.graph_version<>t.graph_version or a.input_revision<>t.revision or a.inputs<>private.dist_inputs(t.id,a.node_id) then raise exception 'Attempt lease, graph or predecessor input changed. Stop and reconcile.'; end if;
          if operation='node.heartbeat' then update public.team_node_attempts set lease_expires_at=now()+interval '45 seconds' where id=run;return '{}'; end if;
          args:=input->'result';
          if input->>'failure' is not null then
            update public.team_node_attempts set state='failed',error=left(input->>'failure',4000),finished_at=now() where id=run;
          else
            if args->>'base' is distinct from a.base_commit or coalesce(args->>'commit','') !~ '^[a-f0-9]{40,64}$' or coalesce(args->>'sha256','') !~ '^[a-f0-9]{64}$' or
              args->>'bundle' is distinct from p.organization_id::text||'/'||project::text||'/'||t.id::text||'/'||run::text||'.bundle' then raise exception 'Invalid contribution receipt.'; end if;
            if not exists(select 1 from storage.objects o where o.bucket_id='team-contributions' and o.name=args->>'bundle') then raise exception 'Upload the real Git contribution before finishing.'; end if;
            if octet_length(args::text)>512000 or coalesce(args->'tests'->>'status','') not in ('passed','not-run') then raise exception 'Checks failed or evidence is too large.'; end if;
            if coalesce(p.snapshot->>'testCommand','')<>'' and (args->'tests'->>'command' is distinct from p.snapshot->>'testCommand' or args->'tests'->>'status' is distinct from 'passed') then raise exception 'Run the approved project checks before finishing.'; end if;
            select value into n from jsonb_array_elements(t.graph->'nodes') where value->>'id'=a.node_id::text;
            update public.team_node_attempts set state=case when n->'data'->>'acceptance'='auto' then 'accepted' else 'submitted' end,result=args,finished_at=now() where id=run;
          end if;
        end if;
      end if;
    end if;
  elsif operation='merge.release' then
    perform private.team_require(p.organization_id,array['admin']);
    perform 1 from public.team_projects where id=project for update;
    update public.team_merge_runs set state='cancelled' where project_id=project and task_id=t.id and state='running' and lease_expires_at<now();
  elsif operation in ('node.accept','node.review','node.release') then
    node:=(input->>'nodeId')::uuid;
    if operation='node.release' then
      perform private.team_require(p.organization_id,array['admin']);
      update public.team_node_attempts set state='cancelled',finished_at=now(),error='Expired attempt released by admin; previous local code is retained.' where task_id=t.id and node_id=node and state='running' and lease_expires_at<now();
    else
      if t.reviewer_id is not null and t.reviewer_id<>actor and private.team_role(p.organization_id)<>'admin' then raise exception 'This task has a different reviewer.' using errcode='42501'; end if;
      if (input->>'expectedRevision')::int is distinct from (t.workflow->>'revision')::int then raise exception 'Workflow changed. Refresh before reviewing.'; end if;
      if operation='node.accept' then
        select * into a from public.team_node_attempts where id=(input->>'runId')::uuid and task_id=t.id and node_id=node and state='submitted' and graph_version=t.graph_version and input_revision=t.revision;
        if a.id is null or a.inputs<>private.dist_inputs(t.id,node) then raise exception 'Exact result is no longer awaiting acceptance.'; end if;
        update public.team_node_attempts set state='accepted' where id=a.id;
        insert into public.team_node_decisions(organization_id,project_id,task_id,node_id,graph_version,input_revision,actor_id,attempt_id,decision,note) values(p.organization_id,project,t.id,node,t.graph_version,t.revision,actor,a.id,'accept',left(coalesce(input->>'note',''),8000));
      else
        if t.workflow->'nodes'->node::text->>'status' is distinct from 'waiting-review' then raise exception 'This review is not ready.'; end if;
        if coalesce(input->>'decision','') not in ('approve','changes') then raise exception 'Choose approve or request changes.'; end if;
        if input->>'decision'='changes' then
          target:=(input->>'targetNodeId')::uuid;
          if btrim(coalesce(input->>'note',''))='' or not exists(select 1 from jsonb_array_elements(private.dist_inputs(t.id,node)) x where x->>'nodeId'=target::text) then raise exception 'Choose an accepted upstream agent and explain the changes.'; end if;
          with recursive descendants(id) as (
            select target::text union select e->>'target' from jsonb_array_elements(t.graph->'edges') e join descendants d on e->>'source'=d.id
          ) select array_agg(id) into affected from descendants;
          update public.team_node_attempts set state='stale' where task_id=t.id and node_id::text=any(affected) and graph_version=t.graph_version;
          update public.team_node_decisions set valid=false where task_id=t.id and node_id::text=any(affected);
        end if;
        insert into public.team_node_decisions(organization_id,project_id,task_id,node_id,graph_version,input_revision,actor_id,decision,note)
          values(p.organization_id,project,t.id,node,t.graph_version,t.revision,actor,input->>'decision',left(coalesce(input->>'note',''),8000));
      end if;
    end if;
  else raise exception 'Unknown distributed operation.';
  end if;
  perform private.dist_rebuild(t.id);
  insert into public.team_events(organization_id,project_id,actor_id,action,detail) values(p.organization_id,project,actor,'distributed.'||operation,jsonb_build_object('taskId',t.id,'nodeId',input->>'nodeId','runId',input->>'runId'));
  return result;
end $$;

-- Immutable, private Git bundles move real code without requiring additional remote push branches.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('team-contributions','team-contributions',false,52428800,array['application/octet-stream']) on conflict(id) do nothing;
create function private.dist_storage_read(name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.team_members m where m.organization_id::text=split_part($1,'/',1) and m.user_id=(select auth.uid()))
$$;
create function private.dist_storage_write(name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.team_node_attempts a join public.team_runners r on r.id=a.runner_id
  where a.organization_id::text=split_part($1,'/',1) and a.project_id::text=split_part($1,'/',2) and a.task_id::text=split_part($1,'/',3)
  and a.id::text||'.bundle'=split_part($1,'/',4) and array_length(string_to_array($1,'/'),1)=4
  and a.owner_id=(select auth.uid()) and a.state='running' and a.lease_expires_at>now() and r.enabled
  and private.team_role(a.organization_id) in ('admin','member'))
$$;
create policy contribution_read on storage.objects for select to authenticated using(bucket_id='team-contributions' and private.dist_storage_read(name));
create policy contribution_insert on storage.objects for insert to authenticated with check(bucket_id='team-contributions' and private.dist_storage_write(name));

create function private.team_distributed(project uuid, operation text, input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; old_flag text:=coalesce(current_setting('constella.runner_update',true),'0');
begin
  result:=private.dist_dispatch(project,operation,input);
  perform set_config('constella.runner_update',old_flag,true);
  return result;
end $$;
revoke all on function private.dist_dispatch(uuid,text,jsonb) from public,anon,authenticated;

create function public.team_distributed(project uuid, operation text, input jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.team_distributed(project,operation,input)$$;
revoke all on function public.team_distributed(uuid,text,jsonb) from public,anon;
grant execute on function public.team_distributed(uuid,text,jsonb) to authenticated;
-- Private implementations require explicit authenticated identity and never expose credentials.
revoke all on function private.team_distributed(uuid,text,jsonb),private.dist_device(uuid,uuid,text),private.dist_validate(jsonb),private.dist_inputs(uuid,uuid),private.dist_rebuild(uuid),private.dist_task_change(),private.dist_storage_read(text),private.dist_storage_write(text),private.team_runner(uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function private.team_distributed(uuid,text,jsonb),private.dist_storage_read(text),private.dist_storage_write(text) to authenticated;

create index team_devices_project_org on public.team_project_devices(project_id,organization_id);
create index team_devices_runner_org on public.team_project_devices(runner_id,organization_id);
create index team_attempts_project_org on public.team_node_attempts(project_id,organization_id);
create index team_attempts_task_project on public.team_node_attempts(task_id,project_id);
create index team_decisions_project_org on public.team_node_decisions(project_id,organization_id);
create index team_decisions_task_project on public.team_node_decisions(task_id,project_id);
create index team_merge_project_org on public.team_merge_runs(project_id,organization_id);
