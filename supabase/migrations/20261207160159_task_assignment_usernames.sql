alter table public.team_members add column username text
  check(username is null or username ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{1,31}$');
create unique index team_member_username on public.team_members(organization_id,lower(username)) where username is not null;

create function private.team_set_username(org uuid, username text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.team_require(org,array['admin','member','viewer']);
  if username is null or username !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{1,31}$' then
    raise exception 'Use 2–32 letters, numbers, dots, underscores or hyphens for your username.';
  end if;
  update public.team_members set username=team_set_username.username where organization_id=org and user_id=auth.uid();
exception when unique_violation then raise exception 'That username is already used in this team.';
end $$;
revoke all on function private.team_set_username(uuid,text) from public,anon,authenticated;
grant execute on function private.team_set_username(uuid,text) to authenticated;
create function public.team_set_username(org uuid, username text) returns void language sql security invoker set search_path='' as $$
  select private.team_set_username(org,username)
$$;
revoke all on function public.team_set_username(uuid,text) from public,anon;
grant execute on function public.team_set_username(uuid,text) to authenticated;

create function private.team_assign_task(task uuid, assignee uuid, expected_revision integer, expected_graph_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare t public.team_tasks; project uuid; n jsonb; assignment_revision integer;
begin
  select project_id into project from public.team_tasks where id=task;
  perform 1 from public.team_projects where id=project and execution_mode='distributed' for update;
  if not found then raise exception 'Choose a shared task.'; end if;
  select * into t from public.team_tasks where id=task for update;
  perform private.team_require(t.organization_id,array['admin','member']);
  if not private.dist_task_edit(task) then raise exception 'You cannot reassign this task.' using errcode='42501'; end if;
  if t.revision is distinct from expected_revision or t.graph_version is distinct from expected_graph_revision then raise exception 'Task changed. Refresh before assigning it.'; end if;
  if t.status='done' or t.archived_at is not null then raise exception 'Choose an active unfinished task.'; end if;
  if assignee is not null and (private.dist_rank(t.organization_id,assignee)=0 or not private.dist_manages(t.organization_id,assignee)) then raise exception 'Choose yourself or a lower-level active teammate.' using errcode='42501'; end if;
  if exists(select 1 from public.team_node_attempts where task_id=task and state='running') or exists(select 1 from public.team_merge_runs where task_id=task and state='running') then raise exception 'Stop active work before assigning the whole task.'; end if;
  for n in select value from jsonb_array_elements(t.graph->'nodes') where value->>'type' in ('agent','review') loop
    select coalesce((select revision from public.team_node_assignments where task_id=task and node_id=(n->>'id')::uuid),0) into assignment_revision;
    perform private.dist_assign(task,jsonb_build_object('nodeId',n->>'id','assigneeId',assignee,'expectedGraphRevision',t.graph_version,'expectedAssignmentRevision',assignment_revision));
  end loop;
  update public.team_tasks set assignee_id=assignee where id=task;
  insert into public.team_events(organization_id,project_id,actor_id,action,detail)
    values(t.organization_id,t.project_id,auth.uid(),'task.assigned',jsonb_build_object('taskId',task,'assigneeId',assignee));
end $$;
revoke all on function private.team_assign_task(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function private.team_assign_task(uuid,uuid,integer,integer) to authenticated;
create function public.team_assign_task(task uuid, assignee uuid, expected_revision integer, expected_graph_revision integer)
returns void language sql security invoker set search_path='' as $$
  select private.team_assign_task(task,assignee,expected_revision,expected_graph_revision)
$$;
revoke all on function public.team_assign_task(uuid,uuid,integer,integer) from public,anon;
grant execute on function public.team_assign_task(uuid,uuid,integer,integer) to authenticated;
notify pgrst, 'reload schema';
