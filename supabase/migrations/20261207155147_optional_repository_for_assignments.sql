-- Planning and node assignment can precede Git setup. Bind the repository once,
-- without replacing tasks, tree versions, assignments, or their permissions.
create function private.team_connect_repository(project uuid, repository text)
returns void language plpgsql security definer set search_path='' as $$
declare p public.team_projects;
begin
  select * into p from public.team_projects where id=project for update;
  if p.id is null then raise exception 'Unknown shared project.'; end if;
  perform private.team_require(p.organization_id,array['admin']);
  if p.execution_mode<>'distributed' then raise exception 'Use the existing runner for this project.'; end if;
  if repository is null or length(btrim(repository)) not between 1 and 4096 then raise exception 'Provide the code repository address.'; end if;
  if p.repository_url=repository then return; end if;
  if p.repository_url<>'' then raise exception 'This project is already connected to a code repository.'; end if;
  if exists(select 1 from public.team_node_attempts where project_id=project)
    or exists(select 1 from public.team_tasks where project_id=project and base_commit is not null)
    or exists(select 1 from public.team_merge_runs where project_id=project) then
    raise exception 'Code work already exists. Its repository cannot be replaced.';
  end if;
  update public.team_projects set repository_url=repository,revision=revision+1 where id=project;
  insert into public.team_events(organization_id,project_id,actor_id,action)
    values(p.organization_id,project,auth.uid(),'distributed.project.repository');
end $$;
revoke all on function private.team_connect_repository(uuid,text) from public,anon,authenticated;
grant execute on function private.team_connect_repository(uuid,text) to authenticated;

create function public.team_connect_repository(project uuid, repository text)
returns void language sql security invoker set search_path='' as $$
  select private.team_connect_repository(project,repository)
$$;
revoke all on function public.team_connect_repository(uuid,text) from public,anon;
grant execute on function public.team_connect_repository(uuid,text) to authenticated;
notify pgrst, 'reload schema';
