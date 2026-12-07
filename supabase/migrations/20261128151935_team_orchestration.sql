-- Run once in the Supabase SQL Editor as the project owner.
-- Application users authenticate through Supabase Auth; no service-role key is shipped.
create schema if not exists private;
create extension if not exists pgcrypto with schema extensions;

create table public.team_organizations (
  id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 100),
  owner_user_id uuid not null references auth.users(id), created_at timestamptz not null default now()
);
create table public.team_members (
  organization_id uuid not null references public.team_organizations on delete cascade,
  user_id uuid not null references auth.users on delete cascade, email text not null,
  role text not null check(role in ('admin','member','viewer')), primary key(organization_id,user_id)
);
create table public.team_invitations (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.team_organizations on delete cascade,
  email text not null, role text not null check(role in ('admin','member','viewer')),
  expires_at timestamptz not null default now()+interval '7 days', accepted_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users
);
create table public.team_runners (
  id uuid primary key, organization_id uuid not null references public.team_organizations,
  owner_user_id uuid not null references auth.users, name text not null, secret_hash text not null,
  enabled boolean not null default true, last_seen_at timestamptz not null default now(),
  unique(id,organization_id)
);
create table public.team_projects (
  id uuid primary key, organization_id uuid not null references public.team_organizations,
  name text not null check(length(name) between 1 and 100), repository_url text not null default '',
  target_branch text not null check(target_branch !~ '(^|/)(main|master)$' and target_branch ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' and target_branch !~ '\.\.'),
  runner_id uuid not null, revision integer not null default 1,
  snapshot jsonb not null default '{}', lease_generation bigint not null default 0,
  lease_expires_at timestamptz, last_synced_at timestamptz,
  foreign key(runner_id,organization_id) references public.team_runners(id,organization_id), unique(id,organization_id)
);
create table public.team_tasks (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  project_id uuid not null, local_id uuid, title text not null check(length(title) between 1 and 180),
  description text not null default '' check(length(description)<=30000), acceptance_criteria text not null default '' check(length(acceptance_criteria)<=20000),
  assignee_id uuid references auth.users, reviewer_id uuid references auth.users,
  dependency_ids uuid[] not null default '{}', required_files text[] not null default '{}',
  status text not null default 'todo' check(status in ('todo','doing','done')),
  graph jsonb, workflow jsonb, result jsonb, node_results jsonb not null default '{}', revision integer not null default 1,
  created_by uuid not null default auth.uid() references auth.users,
  updated_at timestamptz not null default now(), archived_at timestamptz,
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id), unique(id,project_id)
);
create table public.team_commands (
  id uuid primary key, organization_id uuid not null, project_id uuid not null,
  action text not null, payload jsonb not null, requested_by uuid not null references auth.users,
  status text not null default 'queued' check(status in ('queued','running','succeeded','failed')),
  lease_generation bigint, created_at timestamptz not null default now(), finished_at timestamptz,
  error text, result jsonb,
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id)
);
create index team_commands_queue on public.team_commands(project_id,created_at) where status in ('queued','running');
create index team_tasks_project on public.team_tasks(project_id);
create table public.team_approvals (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null,
  project_id uuid not null, command_id uuid not null unique references public.team_commands,
  reviewer_id uuid not null references auth.users, task_id uuid not null,
  node_id uuid not null, run_id uuid, workflow_revision integer not null,
  decision text not null check(decision in ('accept','approve','changes')), note text not null default '', result_commit text,
  created_at timestamptz not null default now(),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id)
);
create table public.team_events (
  id bigint generated always as identity primary key, organization_id uuid not null references public.team_organizations,
  project_id uuid references public.team_projects, actor_id uuid not null references auth.users,
  action text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.team_workflow_versions (
  task_id uuid not null references public.team_tasks, organization_id uuid not null references public.team_organizations,
  project_id uuid not null references public.team_projects, revision integer not null, document jsonb not null,
  created_at timestamptz not null default now(), primary key(task_id,revision),
  foreign key(task_id,project_id) references public.team_tasks(id,project_id),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id)
);
create table public.team_run_records (
  id uuid primary key, organization_id uuid not null references public.team_organizations,
  project_id uuid not null references public.team_projects, task_id uuid not null references public.team_tasks,
  node_id uuid not null, snapshot jsonb not null, created_at timestamptz not null default now(),
  foreign key(task_id,project_id) references public.team_tasks(id,project_id),
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id)
);

create function private.team_role(org uuid) returns text language sql stable security definer set search_path='' as $$
  select role from public.team_members where organization_id=org and user_id=(select auth.uid())
$$;
create function private.team_require(org uuid, roles text[]) returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(private.team_role(org)=any(roles),false) then
    raise exception 'You do not have permission for this team action.' using errcode='42501';
  end if;
end $$;
create function private.team_runner(project uuid, runner uuid, secret text, generation bigint default null)
returns public.team_projects language plpgsql security definer set search_path='' as $$
declare p public.team_projects;
begin
  select * into p from public.team_projects where id=project for update;
  perform private.team_require(p.organization_id,array['admin','member']);
  if not exists(select 1 from public.team_runners r where r.id=runner and r.id=p.runner_id and r.enabled
    and r.owner_user_id=auth.uid() and r.secret_hash=encode(extensions.digest(secret,'sha256'),'hex')) then
    raise exception 'Runner is disabled, not yours, or its credential is invalid.' using errcode='42501';
  end if;
  if generation is not null and (p.lease_generation<>generation or p.lease_expires_at<now()) then
    raise exception 'Runner lease expired. Stop and reconcile this project before continuing.';
  end if;
  return p;
end $$;

do $$ declare t text; begin
  foreach t in array array['team_organizations','team_members','team_invitations','team_runners','team_projects','team_tasks','team_commands','team_approvals','team_events','team_workflow_versions','team_run_records'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy team_read on public.%I for select to authenticated using (private.team_role(%s) is not null)',t,
      case when t='team_organizations' then 'id' else 'organization_id' end);
  end loop;
end $$;
revoke select on public.team_runners from authenticated;
grant select(id,organization_id,owner_user_id,name,enabled,last_seen_at) on public.team_runners to authenticated;
create policy own_invitation on public.team_invitations for select to authenticated
  using(lower(email)=lower(auth.jwt()->>'email'));
-- Users can add/edit task inputs in Table Editor or through the signed-in client.
-- Runtime state, ownership and approvals are only written by the command functions.
grant insert(organization_id,project_id,title,description,acceptance_criteria,dependency_ids,required_files) on public.team_tasks to authenticated;
grant update(title,description,acceptance_criteria,dependency_ids,required_files,assignee_id,reviewer_id) on public.team_tasks to authenticated;
create policy task_insert on public.team_tasks for insert to authenticated with check(private.team_role(organization_id) in ('admin','member') and created_by=auth.uid());
create policy task_update on public.team_tasks for update to authenticated using(private.team_role(organization_id) in ('admin','member')) with check(private.team_role(organization_id) in ('admin','member'));

create function private.team_task_input() returns trigger language plpgsql security definer set search_path='' as $$
declare d uuid; changed boolean; sync_required boolean; actor uuid;
begin
  if current_setting('constella.runner_update',true)='1' then return new; end if;
  actor:=auth.uid();
  if actor is null and (session_user in ('postgres','supabase_admin') or exists(select 1 from pg_catalog.pg_roles where rolname=session_user and rolsuper)) then
    actor:=new.created_by;
    if not exists(select 1 from public.team_members where organization_id=new.organization_id and user_id=actor and role in ('admin','member')) then raise exception 'For a dashboard insert, set created_by to an admin/member Auth user UUID.'; end if;
  else perform private.team_require(new.organization_id,array['admin','member']); end if;
  if new.assignee_id is not null and not exists(select 1 from public.team_members where organization_id=new.organization_id and user_id=new.assignee_id and role in ('admin','member')) then raise exception 'Assign work to an active team admin or member.'; end if;
  if new.reviewer_id is not null and not exists(select 1 from public.team_members where organization_id=new.organization_id and user_id=new.reviewer_id and role in ('admin','member')) then raise exception 'Assign review to an active team admin or member.'; end if;
  if cardinality(new.dependency_ids)>100 or cardinality(new.dependency_ids)<>(select count(distinct x) from unnest(new.dependency_ids) x) then raise exception 'Select at most 100 unique prerequisites.'; end if;
  if cardinality(new.required_files)>100 or exists(select 1 from unnest(new.required_files) f where f ~ '(^/|\\|(^|/)\.\.?(/|$)|:|//)' or f='') then raise exception 'Required files must be safe relative paths.'; end if;
  if new.id=any(new.dependency_ids) then raise exception 'A task cannot depend on itself.'; end if;
  perform 1 from public.team_projects where id=new.project_id for update;
  foreach d in array new.dependency_ids loop
    if not exists(select 1 from public.team_tasks where id=d and project_id=new.project_id) then raise exception 'Prerequisites must belong to this project.'; end if;
    if exists(with recursive deps as (
      select id,dependency_ids from public.team_tasks where id=d
      union select t.id,t.dependency_ids from public.team_tasks t join deps p on t.id=any(p.dependency_ids)
    ) select 1 from deps where new.id=any(dependency_ids)) then raise exception 'Task dependency cycle.'; end if;
  end loop;
  changed := tg_op='INSERT';
  if tg_op='UPDATE' then changed := (new.title,new.description,new.acceptance_criteria,new.dependency_ids,new.required_files) is distinct from (old.title,old.description,old.acceptance_criteria,old.dependency_ids,old.required_files); end if;
  sync_required:=changed;
  if tg_op='UPDATE' then changed:=changed or (new.assignee_id,new.reviewer_id) is distinct from (old.assignee_id,old.reviewer_id); end if;
  if changed then
    if tg_op='UPDATE' then new.revision:=old.revision+1; end if;
    new.updated_at:=now();
    if sync_required then insert into public.team_commands(id,organization_id,project_id,action,payload,requested_by)
      values(gen_random_uuid(),new.organization_id,new.project_id,'task.sync',jsonb_build_object('taskId',new.id),actor);
    end if;
    insert into public.team_events(organization_id,project_id,actor_id,action,detail)
      values(new.organization_id,new.project_id,actor,'task.edited',jsonb_build_object('taskId',new.id,'source',case when auth.uid() is null then 'dashboard' else 'app' end));
  end if;
  return new;
end $$;
create trigger task_inputs before insert or update on public.team_tasks for each row execute function private.team_task_input();

create function public.team_create_organization(team_name text) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  insert into public.team_organizations(name,owner_user_id) values(trim(team_name),auth.uid()) returning id into result;
  insert into public.team_members values(result,auth.uid(),auth.jwt()->>'email','admin');
  return result;
end $$;
create function public.team_invite(org uuid, member_email text, member_role text) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; begin
  perform private.team_require(org,array['admin']);
  if member_email !~ '^[^@ ]+@[^@ ]+\.[^@ ]+$' then raise exception 'Enter a valid email.'; end if;
  insert into public.team_invitations(organization_id,email,role) values(org,lower(trim(member_email)),member_role) returning id into result;
  return result;
end $$;
create function public.team_accept_invitation(invitation uuid) returns void language plpgsql security definer set search_path='' as $$
declare i public.team_invitations; begin
  select * into i from public.team_invitations where id=invitation for update;
  if auth.uid() is null or i.id is null or lower(i.email)<>lower(auth.jwt()->>'email') or i.expires_at<now() or i.accepted_at is not null then raise exception 'Invitation is invalid, expired, or intended for another account.'; end if;
  insert into public.team_members values(i.organization_id,auth.uid(),i.email,i.role) on conflict do nothing;
  update public.team_invitations set accepted_at=now() where id=i.id;
end $$;
create function public.team_set_member(org uuid, member uuid, member_role text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.team_require(org,array['admin']);
  if exists(select 1 from public.team_organizations where id=org and owner_user_id=member) then raise exception 'The owner must remain an administrator.'; end if;
  if member_role='remove' then delete from public.team_members where organization_id=org and user_id=member;
  else update public.team_members set role=member_role where organization_id=org and user_id=member; end if;
  insert into public.team_events(organization_id,actor_id,action,detail) values(org,auth.uid(),'member.changed',jsonb_build_object('userId',member,'role',member_role));
end $$;
create function public.team_register_runner(org uuid, runner uuid, runner_name text, secret text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.team_require(org,array['admin']);
  if length(secret)<32 then raise exception 'Invalid runner credential.'; end if;
  if exists(select 1 from public.team_runners where id=runner and (owner_user_id<>auth.uid() or organization_id<>org)) then raise exception 'Runner belongs to a different account or team.'; end if;
  insert into public.team_runners(id,organization_id,owner_user_id,name,secret_hash) values(runner,org,auth.uid(),runner_name,encode(extensions.digest(secret,'sha256'),'hex'))
    on conflict(id) do update set name=excluded.name,secret_hash=excluded.secret_hash,enabled=true,last_seen_at=now();
end $$;
create function public.team_create_project(org uuid, project uuid, project_name text, repository text, target text, runner uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.team_require(org,array['admin']);
  if not exists(select 1 from public.team_runners where id=runner and organization_id=org and owner_user_id=auth.uid() and enabled) then raise exception 'Authorize a runner you own first.'; end if;
  insert into public.team_projects(id,organization_id,name,repository_url,target_branch,runner_id) values(project,org,project_name,repository,target,runner);
end $$;
create function public.team_set_runner(project uuid, enabled boolean) returns void language plpgsql security definer set search_path='' as $$
declare p public.team_projects; begin
  select * into p from public.team_projects where id=project;
  perform private.team_require(p.organization_id,array['admin']);
  update public.team_runners r set enabled=team_set_runner.enabled where r.id=p.runner_id;
end $$;

create function public.team_command(project uuid, command uuid, operation text, input jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare p public.team_projects; previous public.team_commands; t public.team_tasks; node jsonb;
begin
  select * into p from public.team_projects where id=project for update;
  perform private.team_require(p.organization_id,array['admin','member']);
  if operation not in ('task.sync','task.archive','task.restore','graph.save','workflow.start','workflow.pause','node.start','node.stop','workflow.accept','workflow.review','workflow.integrate','assignment.finish') then raise exception 'Unknown team command.'; end if;
  if operation='workflow.integrate' then perform private.team_require(p.organization_id,array['admin']); end if;
  select * into previous from public.team_commands where id=command;
  if previous.id is not null then
    if previous.project_id<>project or previous.requested_by<>auth.uid() or previous.action<>operation or previous.payload<>input then raise exception 'Command ID already used for another request.'; end if;
    return command;
  end if;
  select * into t from public.team_tasks where id=(input->>'taskId')::uuid and project_id=project;
  if t.id is null then raise exception 'Task does not belong to this project.'; end if;
  if operation='workflow.start' and exists(select 1 from public.team_commands where project_id=project and payload->>'taskId'=input->>'taskId' and action=operation and status in ('queued','running')) then raise exception 'A start request is already pending.'; end if;
  if operation in ('workflow.accept','workflow.review') then
    if t.reviewer_id is not null and t.reviewer_id<>auth.uid() and private.team_role(p.organization_id)<>'admin' then raise exception 'This task is assigned to a different reviewer.' using errcode='42501'; end if;
    if (input->>'expectedRevision')::int is distinct from (t.workflow->>'revision')::int then raise exception 'Workflow changed. Refresh before reviewing.'; end if;
    node:=t.workflow->'nodes'->(input->>'nodeId');
    if operation='workflow.accept' and (node->>'status' is distinct from 'awaiting-acceptance' or node->>'runId' is distinct from input->>'runId') then raise exception 'This result is no longer awaiting acceptance.'; end if;
    if operation='workflow.review' and node->>'status' is distinct from 'waiting-review' then raise exception 'This review is not ready.'; end if;
  end if;
  insert into public.team_commands(id,organization_id,project_id,action,payload,requested_by) values(command,p.organization_id,project,operation,input,auth.uid());
  insert into public.team_events(organization_id,project_id,actor_id,action,detail) values(p.organization_id,project,auth.uid(),operation||'.requested',jsonb_build_object('commandId',command,'taskId',t.id));
  return command;
end $$;

create function public.team_claim(project uuid, runner uuid, secret text) returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.team_projects; c public.team_commands;
begin
  p:=private.team_runner(project,runner,secret);
  -- Expired in-flight operations require explicit reconciliation, never blind replay.
  if p.lease_expires_at<now() then
    update public.team_commands set status='failed',error='Runner lease expired during this operation. Inspect local state before submitting another command.',finished_at=now()
      where project_id=project and status='running';
  end if;
  if p.lease_expires_at is null or p.lease_expires_at<now() then
    update public.team_projects set lease_generation=lease_generation+1 where id=project returning * into p;
  end if;
  update public.team_projects set lease_expires_at=now()+interval '45 seconds' where id=project;
  update public.team_runners set last_seen_at=now() where id=runner;
  select * into c from public.team_commands where project_id=project and status='queued' order by created_at,id for update skip locked limit 1;
  if c.id is not null then
    -- A removed/demoted member's queued work must not execute later.
    if not exists(select 1 from public.team_members where organization_id=p.organization_id and user_id=c.requested_by and role in ('admin','member') and (c.action<>'workflow.integrate' or role='admin')) then
      update public.team_commands set status='failed',error='Requester no longer has permission.',finished_at=now() where id=c.id;
      c:=null;
    else
      update public.team_commands set status='running',lease_generation=p.lease_generation where id=c.id returning * into c;
    end if;
  end if;
  return jsonb_build_object('generation',p.lease_generation,'command',to_jsonb(c));
end $$;
create function public.team_finish_command(project uuid, runner uuid, secret text, generation bigint, command uuid, failure text, output jsonb default '{}') returns void language plpgsql security definer set search_path='' as $$
declare p public.team_projects; c public.team_commands;
begin
  p:=private.team_runner(project,runner,secret,generation);
  select * into c from public.team_commands where id=command and project_id=project for update;
  if c.status in ('succeeded','failed') then return; end if;
  if c.status<>'running' or c.lease_generation<>generation then raise exception 'Command is not owned by this lease.'; end if;
  update public.team_commands set status=case when failure is null then 'succeeded' else 'failed' end,error=left(failure,4000),result=output,finished_at=now() where id=command;
  if failure is null and c.action in ('workflow.accept','workflow.review') then
    insert into public.team_approvals(organization_id,project_id,command_id,reviewer_id,task_id,node_id,run_id,workflow_revision,decision,note,result_commit)
    values(p.organization_id,project,c.id,c.requested_by,(c.payload->>'taskId')::uuid,(c.payload->>'nodeId')::uuid,(c.payload->>'runId')::uuid,(c.payload->>'expectedRevision')::int,
      case when c.action='workflow.accept' then 'accept' else c.payload->>'decision' end,coalesce(c.payload->>'note',''),
      (select coalesce(node_results->(c.payload->>'nodeId')->>'commit',workflow->'lastSnapshot'->>'commit') from public.team_tasks where id=(c.payload->>'taskId')::uuid));
  end if;
  insert into public.team_events(organization_id,project_id,actor_id,action,detail) values(p.organization_id,project,c.requested_by,c.action||case when failure is null then '.applied' else '.failed' end,jsonb_build_object('commandId',c.id,'error',failure));
end $$;
create function public.team_heartbeat(project uuid, runner uuid, secret text, generation bigint) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.team_runner(project,runner,secret,generation);
  update public.team_projects set lease_expires_at=now()+interval '45 seconds' where id=project;
  update public.team_runners set last_seen_at=now() where id=runner;
end $$;
create function public.team_publish(project uuid, runner uuid, secret text, generation bigint, project_snapshot jsonb, task_snapshots jsonb) returns void language plpgsql security definer set search_path='' as $$
declare p public.team_projects; t jsonb; r jsonb; begin
  p:=private.team_runner(project,runner,secret,generation);
  perform set_config('constella.runner_update','1',true);
  update public.team_projects set snapshot=project_snapshot,last_synced_at=now() where id=project;
  for t in select value from jsonb_array_elements(task_snapshots) loop
    insert into public.team_tasks(id,organization_id,project_id,local_id,title,description,acceptance_criteria,dependency_ids,required_files,status,graph,workflow,result,node_results,created_by)
    values((t->>'id')::uuid,p.organization_id,project,(t->>'localId')::uuid,t->>'title',coalesce(t->>'description',''),coalesce(t->>'acceptanceCriteria',''),
      array(select jsonb_array_elements_text(t->'dependencyIds'))::uuid[],array(select jsonb_array_elements_text(t->'requiredFiles')),
      t->>'status',t->'graph',t->'workflow',t->'result',coalesce(t->'nodeResults','{}'),auth.uid())
    on conflict(id) do update set local_id=excluded.local_id,status=excluded.status,graph=excluded.graph,workflow=excluded.workflow,result=excluded.result,node_results=excluded.node_results,updated_at=now()
      where public.team_tasks.project_id=project;
    update public.team_tasks set archived_at=(t->>'archivedAt')::timestamptz where id=(t->>'id')::uuid and project_id=project;
    insert into public.team_workflow_versions(task_id,organization_id,project_id,revision,document)
      values((t->>'id')::uuid,p.organization_id,project,coalesce((t->'workflow'->>'graphRevision')::int,1),t->'graph') on conflict do nothing;
    for r in select value from jsonb_array_elements(coalesce(t->'runRecords','[]')) loop
      insert into public.team_run_records(id,organization_id,project_id,task_id,node_id,snapshot)
        values((r->>'id')::uuid,p.organization_id,project,(t->>'id')::uuid,(r->>'nodeId')::uuid,r)
        on conflict(id) do update set snapshot=excluded.snapshot where public.team_run_records.project_id=project and public.team_run_records.snapshot->>'finishedAt' is null;
    end loop;
    if not exists(select 1 from public.team_commands where project_id=project and action='task.sync' and payload->>'taskId'=t->>'id' and status in ('queued','running')) then
      update public.team_tasks set title=t->>'title',description=coalesce(t->>'description',''),acceptance_criteria=coalesce(t->>'acceptanceCriteria',''),
        dependency_ids=array(select jsonb_array_elements_text(t->'dependencyIds'))::uuid[],required_files=array(select jsonb_array_elements_text(t->'requiredFiles'))
        where id=(t->>'id')::uuid and project_id=project;
    end if;
  end loop;
end $$;

-- Realtime accelerates refresh; the app also polls to recover missed notifications.
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.team_events;
  end if;
end $$;

-- Explicit grants: only the documented RPCs are callable by signed-in users.
revoke all on all functions in schema private from public,anon,authenticated;
grant usage on schema private to authenticated;
grant execute on function private.team_role(uuid) to authenticated;
do $$ declare f record; begin
  for f in select oid,proname,pg_get_function_arguments(oid) as args,pg_get_function_identity_arguments(oid) as identity_args,
    pg_get_function_result(oid) as result_type,(select string_agg(quote_ident(n),',') from unnest(proargnames) n) as params
    from pg_proc where pronamespace='public'::regnamespace and proname like 'team_%' loop
    execute format('alter function public.%I(%s) set schema private',f.proname,f.identity_args);
    execute format('create function public.%I(%s) returns %s language sql security invoker set search_path='''' as %L',
      f.proname,f.args,f.result_type,format('select private.%I(%s)',f.proname,f.params));
    execute format('revoke all on function private.%I(%s) from public,anon',f.proname,f.identity_args);
    execute format('grant execute on function private.%I(%s) to authenticated',f.proname,f.identity_args);
    execute format('revoke all on function public.%I(%s) from public,anon',f.proname,f.identity_args);
    execute format('grant execute on function public.%I(%s) to authenticated',f.proname,f.identity_args);
  end loop;
end $$;

create index team_members_user on public.team_members(user_id,organization_id);
create index team_organizations_owner on public.team_organizations(owner_user_id);
create index team_invitations_org on public.team_invitations(organization_id);
create index team_invitations_creator on public.team_invitations(created_by);
create index team_invitations_email on public.team_invitations(lower(email));
create index team_runners_org on public.team_runners(organization_id);
create index team_runners_owner on public.team_runners(owner_user_id);
create index team_projects_org on public.team_projects(organization_id);
create index team_projects_runner on public.team_projects(runner_id,organization_id);
create index team_tasks_org on public.team_tasks(organization_id);
create index team_tasks_creator on public.team_tasks(created_by);
create index team_tasks_assignee on public.team_tasks(assignee_id);
create index team_tasks_reviewer on public.team_tasks(reviewer_id);
create index team_commands_org on public.team_commands(organization_id);
create index team_commands_project on public.team_commands(project_id,organization_id);
create index team_commands_requester on public.team_commands(requested_by);
create index team_approvals_project on public.team_approvals(project_id,organization_id);
create index team_approvals_org on public.team_approvals(organization_id);
create index team_approvals_reviewer on public.team_approvals(reviewer_id);
create index team_events_org on public.team_events(organization_id,created_at desc);
create index team_events_project on public.team_events(project_id);
create index team_events_actor on public.team_events(actor_id);
create index team_versions_org on public.team_workflow_versions(organization_id);
create index team_versions_project on public.team_workflow_versions(project_id);
create index team_records_org on public.team_run_records(organization_id);
create index team_records_project on public.team_run_records(project_id);
create index team_records_task on public.team_run_records(task_id);
