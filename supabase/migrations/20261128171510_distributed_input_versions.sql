-- Keep execution input versions separate from optimistic metadata row revisions.
alter table public.team_tasks add column input_version integer not null default 1;
do $$ declare old_flag text:=coalesce(current_setting('constella.runner_update',true),'0'); begin
  perform set_config('constella.runner_update','1',true);
  update public.team_tasks set input_version=revision;
  perform set_config('constella.runner_update',old_flag,true);
end $$;

-- Preserve existing function identities, grants and all their authorization checks.
-- Every comparison of execution inputs now uses input_version rather than metadata revision.
do $$ declare signature text; definition text; begin
  foreach signature in array array['private.dist_inputs(uuid,uuid)','private.dist_rebuild(uuid)','private.dist_dispatch(uuid,text,jsonb)'] loop
    definition:=pg_get_functiondef(signature::regprocedure);
    if position('t.revision' in definition)=0 then raise exception 'Unexpected distributed function version: %',signature; end if;
    definition:=replace(definition,'t.revision','t.input_version');
    definition:=replace(definition,'base_commit=null where id=t.id','base_commit=null,result=null where id=t.id');
    execute definition;
  end loop;
end $$;

create or replace function private.dist_task_change() returns trigger language plpgsql security definer set search_path='' as $$
declare ids uuid[]; g jsonb; mode text;
begin
  if current_setting('constella.runner_update',true)='1' then return new; end if;
  select execution_mode into mode from public.team_projects where id=new.project_id;
  if mode<>'distributed' then return new; end if;
  if tg_op='UPDATE' and (new.title,new.description,new.acceptance_criteria,new.dependency_ids,new.required_files)
    is not distinct from (old.title,old.description,old.acceptance_criteria,old.dependency_ids,old.required_files) then
    return new; -- Responsibility/reviewer metadata is not a new code input.
  end if;
  if exists(select 1 from public.team_node_attempts where task_id=new.id and state='running') or exists(select 1 from public.team_merge_runs where task_id=new.id and state='running') then raise exception 'Stop active node work before editing task inputs.'; end if;
  perform set_config('constella.runner_update','1',true);
  if tg_op='UPDATE' then
    update public.team_tasks set input_version=old.input_version+1,status='todo',base_commit=null,result=null where id=new.id;
    update public.team_node_attempts set state='stale' where task_id=new.id and state in ('submitted','accepted');
    update public.team_node_decisions set valid=false where task_id=new.id;
  end if;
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

notify pgrst, 'reload schema';
