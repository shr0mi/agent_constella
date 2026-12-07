-- Keep the public RPC unprivileged; the private implementation retains its Admin check.
alter function public.team_set_level(uuid,uuid,text) set schema private;
revoke all on function private.team_set_level(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.team_set_level(uuid,uuid,text) to authenticated;
create function public.team_set_level(org uuid, member uuid, member_level text) returns void language sql security invoker set search_path='' as $$select private.team_set_level(org,member,member_level)$$;
revoke all on function public.team_set_level(uuid,uuid,text) from public,anon;
grant execute on function public.team_set_level(uuid,uuid,text) to authenticated;
notify pgrst, 'reload schema';
