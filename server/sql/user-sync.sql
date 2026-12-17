begin;
-- 冻结旧表的客户端访问，保留记录供人工核验。
do $$
begin
  if to_regclass('public.user_configs') is not null then
    revoke all on public.user_configs from public, anon, authenticated;
  end if;
end $$;
create table if not exists public.account_snapshots (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  version bigint not null check (version > 0),
  data jsonb not null check (jsonb_typeof(data) = 'object')
);
alter table public.account_snapshots enable row level security;
revoke all on public.account_snapshots from public, anon, authenticated;
grant select on public.account_snapshots to authenticated;
drop policy if exists read_own on public.account_snapshots;
create policy read_own on public.account_snapshots for select to authenticated using (owner_id = (select auth.uid()));
create or replace function public.save_snapshot(expected bigint, payload jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  new_version bigint;
  owner uuid := auth.uid();
begin
  if owner is null then raise exception 'Authentication required'; end if;
  if expected = 0 then
    insert into public.account_snapshots values(owner,1,payload)
      on conflict do nothing returning version into new_version;
  else
    update public.account_snapshots set version=version+1,data=payload
      where owner_id=owner and version=expected returning version into new_version;
  end if;
  return coalesce(new_version,0);
end $$;
revoke all on function public.save_snapshot(bigint,jsonb) from public, anon;
grant execute on function public.save_snapshot(bigint,jsonb) to authenticated;
commit;
