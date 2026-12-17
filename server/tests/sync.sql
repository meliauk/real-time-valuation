begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
do $$
begin
  assert public.save_snapshot(0,'{"a":1}') = 1;
  assert public.save_snapshot(1,'{"a":2}') = 2;
  assert public.save_snapshot(1,'{"a":3}') = 0;
  assert public.save_snapshot(0,'{}') = 0;
  assert not has_table_privilege('public.account_snapshots','UPDATE');
  assert not has_table_privilege('public.account_snapshots','INSERT');
  assert not has_table_privilege('public.account_snapshots','DELETE');
end $$;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
do $$
begin
  assert (select count(*) from public.account_snapshots) = 0;
  assert public.save_snapshot(2,'{}') = 0;
  assert public.save_snapshot(0,'{"b":1}') = 1;
  assert (select count(*) from public.account_snapshots) = 1;
end $$;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
do $$
begin
  assert (select data from public.account_snapshots) = '{"a":2}'::jsonb;
  assert not has_function_privilege('anon','public.save_snapshot(bigint,jsonb)','EXECUTE');
  assert not has_table_privilege('anon','public.account_snapshots','SELECT');
end $$;
rollback;
