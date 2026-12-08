-- Whole-task assignment is an Admin/Senior action; node permissions are unchanged.
create or replace function private.team_assign_task(task uuid, assignee uuid, expected_revision integer, expected_graph_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare t public.team_tasks; project uuid; n jsonb; assignment_revision integer;
begin
  select project_id into project from public.team_tasks where id=task;
  perform 1 from public.team_projects where id=project and execution_mode='distributed' for update;
  if not found then raise exception 'Choose a shared task.'; end if;
  select * into t from public.team_tasks where id=task for update;
  perform private.team_require(t.organization_id,array['admin','member']);
  if private.dist_rank(t.organization_id,auth.uid())<2 or not private.dist_task_edit(task) then raise exception 'You do not have permission to assign or reassign this task. Please contact your team lead.' using errcode='42501'; end if;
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

-- Apply the same restriction to responsibility edits through the table API.
create function private.team_task_assignment_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and new.assignee_id is distinct from old.assignee_id
    and exists(select 1 from public.team_projects where id=old.project_id and execution_mode='distributed')
    and private.dist_rank(old.organization_id,auth.uid())<2 then
    raise exception 'You do not have permission to assign or reassign this task. Please contact your team lead.' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function private.team_task_assignment_guard() from public,anon,authenticated;
create trigger aa_task_assignment_guard before update of assignee_id on public.team_tasks
for each row execute function private.team_task_assignment_guard();
notify pgrst, 'reload schema';
