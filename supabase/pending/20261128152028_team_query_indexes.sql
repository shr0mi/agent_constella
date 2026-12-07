-- Follow-up from the hosted Supabase advisors. Existing grants and tenant access remain the same.
create index team_tasks_project_org on public.team_tasks(project_id,organization_id);
create index team_versions_project_org on public.team_workflow_versions(project_id,organization_id);
create index team_versions_task_project on public.team_workflow_versions(task_id,project_id);
create index team_records_project_org on public.team_run_records(project_id,organization_id);
create index team_records_task_project on public.team_run_records(task_id,project_id);
drop policy team_read on public.team_invitations;
alter policy own_invitation on public.team_invitations using (
  private.team_role(organization_id) is not null or lower(email)=lower((select auth.jwt())->>'email')
);
alter policy task_insert on public.team_tasks with check (
  private.team_role(organization_id) in ('admin','member') and created_by=(select auth.uid())
);
