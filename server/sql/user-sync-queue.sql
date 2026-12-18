-- Apply after user-sync.sql. Only the authenticated API worker may supply the owner.
begin;
create or replace function public.apply_queued_snapshot(account uuid, expected bigint, payload jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  result bigint;
begin
  if expected = 0 then
    insert into public.account_snapshots(owner_id, version, data)
      values(account, 1, payload) on conflict do nothing returning version into result;
  else
    update public.account_snapshots set version = version + 1, data = payload
      where owner_id = account and version = expected returning version into result;
  end if;
  if result is null then
    select version into result from public.account_snapshots
      where owner_id = account and version = expected + 1 and data = payload;
  end if;
  return coalesce(result, 0);
end $$;
revoke all on function public.apply_queued_snapshot(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.apply_queued_snapshot(uuid,bigint,jsonb) to service_role;
commit;
