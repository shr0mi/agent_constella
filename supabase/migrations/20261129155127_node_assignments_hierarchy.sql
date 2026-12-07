-- Experience level is independent of the existing application administration role.
alter table public.team_members add column level text not null default 'junior' check(level in ('junior','senior'));

create table public.team_node_assignments (
  task_id uuid not null, node_id uuid not null, organization_id uuid not null, project_id uuid not null,
  assignee_id uuid, assigned_by uuid not null references auth.users(id),
  revision integer not null default 1 check(revision>0), updated_at timestamptz not null default now(),
  primary key(task_id,node_id),
  foreign key(task_id,project_id) references public.team_tasks(id,project_id) on delete cascade,
  foreign key(project_id,organization_id) references public.team_projects(id,organization_id) on delete cascade,
  foreign key(organization_id,assignee_id) references public.team_members(organization_id,user_id) on delete cascade
);
create index team_assignments_project_org on public.team_node_assignments(project_id,organization_id);
create index team_assignments_task_project on public.team_node_assignments(task_id,project_id);
create index team_assignments_assignee on public.team_node_assignments(organization_id,assignee_id);
create index team_assignments_author on public.team_node_assignments(assigned_by);
alter table public.team_node_assignments enable row level security;
revoke all on public.team_node_assignments from public,anon,authenticated;
grant select on public.team_node_assignments to authenticated;
create policy team_assignment_read on public.team_node_assignments for select to authenticated using(private.team_role(organization_id) is not null);

create function private.dist_rank(org uuid, person uuid) returns integer language sql stable security definer set search_path='' as $$
  select coalesce((select case when role='admin' then 3 when role='member' and level='senior' then 2 when role='member' then 1 else 0 end from public.team_members where organization_id=org and user_id=person),0)
$$;
create function private.dist_manages(org uuid, person uuid) returns boolean language sql stable security definer set search_path='' as $$
  select private.dist_rank(org,auth.uid())>0 and (private.dist_rank(org,auth.uid())=3 or (person=auth.uid()) or private.dist_rank(org,auth.uid())>private.dist_rank(org,person))
$$;
create function private.dist_node_edit(task uuid, node uuid) returns boolean language plpgsql stable security definer set search_path='' as $$
declare t public.team_tasks; assigned uuid; begin
  select * into t from public.team_tasks where id=task;
  if t.id is null or private.dist_rank(t.organization_id,auth.uid())=0 then return false;end if;
  select assignee_id into assigned from public.team_node_assignments where task_id=task and node_id=node;
  if assigned is null then return private.dist_rank(t.organization_id,auth.uid())>=2 or t.created_by=auth.uid();end if;
  return private.dist_manages(t.organization_id,assigned);
end $$;
create function private.dist_task_edit(task uuid) returns boolean language plpgsql stable security definer set search_path='' as $$
declare t public.team_tasks; begin
  select * into t from public.team_tasks where id=task;
  return t.id is not null and private.dist_manages(t.organization_id,coalesce(t.assignee_id,t.created_by)) and not exists(
    select 1 from public.team_node_assignments a where a.task_id=task and a.assignee_id is not null and not private.dist_node_edit(task,a.node_id));
end $$;

create function private.dist_graph_access(task uuid, proposed jsonb) returns void language plpgsql security definer set search_path='' as $$
declare t public.team_tasks; old_node jsonb; next_node jsonb; topology boolean; begin
  select * into t from public.team_tasks where id=task;
  perform private.team_require(t.organization_id,array['admin','member']);
  if private.dist_rank(t.organization_id,auth.uid())=3 then return;end if;
  topology:=coalesce(t.graph->'edges','[]') is distinct from coalesce(proposed->'edges','[]') or
    (select coalesce(array_agg(value->>'id' order by value->>'id'),'{}') from jsonb_array_elements(t.graph->'nodes')) is distinct from
    (select coalesce(array_agg(value->>'id' order by value->>'id'),'{}') from jsonb_array_elements(proposed->'nodes'));
  for old_node in select value from jsonb_array_elements(t.graph->'nodes') loop
    select value into next_node from jsonb_array_elements(proposed->'nodes') where value->>'id'=old_node->>'id';
    if next_node is distinct from old_node and not private.dist_node_edit(task,(old_node->>'id')::uuid) then
      raise exception 'You can edit your own nodes or nodes assigned to a lower-level teammate.' using errcode='42501';
    end if;
    if next_node->>'type' is distinct from old_node->>'type' then topology:=true;end if;
  end loop;
  if topology and (private.dist_rank(t.organization_id,auth.uid())<2 or exists(
    select 1 from jsonb_array_elements(t.graph->'nodes') n where n->>'type' not in ('start','end') and not private.dist_node_edit(task,(n->>'id')::uuid))) then
    raise exception 'Only an Admin, or a Senior who can edit all affected work, can change this tree structure.' using errcode='42501';
  end if;
  -- Prevent extra top-level payloads from becoming a path around per-node checks.
  if (proposed-'nodes'-'edges'-'viewport') is distinct from (t.graph-'nodes'-'edges'-'viewport') then raise exception 'Unexpected tree fields.';end if;
end $$;

create function private.dist_assign(task uuid, input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.team_tasks; n uuid:=(input->>'nodeId')::uuid; target uuid:=nullif(input->>'assigneeId','')::uuid; a public.team_node_assignments; actor uuid:=auth.uid(); begin
  select * into t from public.team_tasks where id=task for update;
  perform private.team_require(t.organization_id,array['admin','member']);
  if t.graph_version is distinct from (input->>'expectedGraphRevision')::integer then raise exception 'Tree changed. Refresh before assigning a node.';end if;
  if not exists(select 1 from jsonb_array_elements(t.graph->'nodes') x where x->>'id'=n::text and x->>'type' in ('agent','review')) then raise exception 'Choose an existing work or review node.';end if;
  if exists(select 1 from public.team_node_attempts where task_id=task and node_id=n and state='running') or exists(select 1 from public.team_merge_runs where task_id=task and state='running') then raise exception 'Stop active work before reassigning this node.';end if;
  select * into a from public.team_node_assignments where task_id=task and node_id=n for update;
  if coalesce(a.revision,0) is distinct from (input->>'expectedAssignmentRevision')::integer then raise exception 'Assignment changed. Refresh before saving.';end if;
  if a.assignee_id is not null and not private.dist_node_edit(task,n) then raise exception 'You cannot change this teammate’s node assignment.' using errcode='42501';end if;
  if target is not null and (private.dist_rank(t.organization_id,target)=0 or not private.dist_manages(t.organization_id,target)) then raise exception 'Assign this node to yourself or a lower-level active teammate.' using errcode='42501';end if;
  -- A Junior may claim an unassigned node for themselves, not clear somebody else’s work.
  if private.dist_rank(t.organization_id,actor)=1 and a.assignee_id is null and target is distinct from actor then raise exception 'Choose yourself to claim an unassigned node.' using errcode='42501';end if;
  insert into public.team_node_assignments(task_id,node_id,organization_id,project_id,assignee_id,assigned_by)
    values(task,n,t.organization_id,t.project_id,target,actor)
    on conflict(task_id,node_id) do update set assignee_id=excluded.assignee_id,assigned_by=actor,revision=public.team_node_assignments.revision+1,updated_at=now()
    returning * into a;
  insert into public.team_events(organization_id,project_id,actor_id,action,detail) values(t.organization_id,t.project_id,actor,'node.assigned',jsonb_build_object('taskId',task,'nodeId',n,'assigneeId',target,'revision',a.revision));
  return to_jsonb(a);
end $$;

create function public.team_set_level(org uuid, member uuid, member_level text) returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.team_require(org,array['admin']);
  if member_level not in ('junior','senior') then raise exception 'Choose Junior or Senior.';end if;
  if not exists(select 1 from public.team_members where organization_id=org and user_id=member and role='member') then raise exception 'Choose an active Member. Admin and Viewer are separate permission roles.';end if;
  update public.team_members set level=member_level where organization_id=org and user_id=member;
  insert into public.team_events(organization_id,actor_id,action,detail) values(org,auth.uid(),'member.level',jsonb_build_object('memberId',member,'level',member_level));
end $$;
revoke all on function public.team_set_level(uuid,uuid,text) from public,anon;
grant execute on function public.team_set_level(uuid,uuid,text) to authenticated;

create function private.dist_hierarchy_guard(task uuid, operation text, input jsonb) returns void language plpgsql security definer set search_path='' as $$
declare t public.team_tasks; node uuid; owner uuid; begin
  select * into t from public.team_tasks where id=task;
  if operation in ('task.archive','task.restore') and not private.dist_task_edit(task) then raise exception 'Only the task owner, a higher-level teammate, or an Admin can change this task.' using errcode='42501';end if;
  if operation in ('node.claim','node.accept','node.review') then
    node:=(input->>'nodeId')::uuid;
    select assignee_id into owner from public.team_node_assignments where task_id=task and node_id=node;
    if operation='node.claim' and input ? 'assignmentRevision' and coalesce((select revision from public.team_node_assignments where task_id=task and node_id=node),0) is distinct from (input->>'assignmentRevision')::integer then raise exception 'Assignment changed. Refresh before starting.';end if;
    if owner is not null and not private.dist_node_edit(task,node) then raise exception 'This node is assigned to another teammate. Only its assignee, a higher-level teammate, or an Admin can act on it.' using errcode='42501';end if;
    if operation='node.review' and input->>'decision'='changes' and not private.dist_node_edit(task,(input->>'targetNodeId')::uuid) then raise exception 'You cannot request edits to a higher-level teammate’s assigned node.' using errcode='42501';end if;
  end if;
end $$;

-- Reuse the deployed transition engine while preserving its function identity and checks.
do $$ declare definition text; anchor text; begin
  definition:=pg_get_functiondef('private.dist_dispatch(uuid,text,jsonb)'::regprocedure);
  anchor:=$a$  if t.id is null then raise exception 'Unknown shared task.'; end if;$a$;
  if position(anchor in definition)=0 then raise exception 'Unexpected distributed dispatch version.';end if;
  definition:=replace(definition,anchor,anchor||$a$
  if operation='node.assign' then return private.dist_assign(t.id,input);end if;
  perform private.dist_hierarchy_guard(t.id,operation,input);$a$);
  anchor:=$a$if operation='graph.save' then
    perform private.team_require(p.organization_id,array['admin']);$a$;
  if position(anchor in definition)=0 then raise exception 'Missing graph authorization anchor.';end if;
  definition:=replace(definition,anchor,$a$if operation='graph.save' then
    perform private.dist_graph_access(t.id,input->'document');$a$);
  -- Claiming open work creates a persistent assignment to the person who chose it.
  anchor:=$a$        args:=private.dist_inputs(t.id,node);$a$;
  if position(anchor in definition)=0 then raise exception 'Missing node claim anchor.';end if;
  definition:=replace(definition,anchor,$a$        insert into public.team_node_assignments(task_id,node_id,organization_id,project_id,assignee_id,assigned_by)
          values(t.id,node,p.organization_id,project,actor,actor)
          on conflict(task_id,node_id) do update set assignee_id=actor,assigned_by=actor,revision=public.team_node_assignments.revision+1,updated_at=now() where public.team_node_assignments.assignee_id is null;
$a$||anchor);
  anchor:=$a$    result:=jsonb_build_object('revision',t.graph_version+1,'ready',ready);$a$;
  definition:=replace(definition,anchor,$a$    delete from public.team_node_assignments assignment_row where assignment_row.task_id=t.id and not exists(select 1 from jsonb_array_elements(g->'nodes') x where x->>'id'=assignment_row.node_id::text);
$a$||anchor);
  definition:=replace(definition,$a$t.reviewer_id<>actor and private.team_role(p.organization_id)<>'admin'$a$,$a$t.reviewer_id<>actor and not private.dist_manages(p.organization_id,t.reviewer_id)$a$);
  execute definition;
end $$;

-- Protect direct task edits too, rather than relying on disabled desktop controls.
create function private.dist_task_hierarchy() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if current_setting('constella.runner_update',true)='1' or auth.uid() is null then return new;end if;
  if exists(select 1 from public.team_projects where id=old.project_id and execution_mode='distributed') and not private.dist_task_edit(old.id) then
    raise exception 'Only the task owner, a higher-level teammate, or an Admin can edit shared task inputs.' using errcode='42501';
  end if;
  return new;
end $$;
create trigger aa_task_hierarchy before update on public.team_tasks for each row execute function private.dist_task_hierarchy();

revoke all on function private.dist_rank(uuid,uuid),private.dist_manages(uuid,uuid),private.dist_node_edit(uuid,uuid),private.dist_task_edit(uuid),private.dist_graph_access(uuid,jsonb),private.dist_assign(uuid,jsonb),private.dist_hierarchy_guard(uuid,text,jsonb),private.dist_task_hierarchy() from public,anon,authenticated;
notify pgrst, 'reload schema';
