begin;
insert into auth.users(id) values ('00000000-0000-4000-8000-000000000001');
set local role service_role;
do $test$
declare
  uid uuid := '00000000-0000-4000-8000-000000000001';
  signature text := 'public.apply_queued_snapshot(uuid,bigint,jsonb)';
begin
  assert not has_function_privilege('anon',signature,'EXECUTE');
  assert not has_function_privilege('authenticated',signature,'EXECUTE');
  assert public.apply_queued_snapshot(uid,0,'{"codes":["001"]}') = 1;
  assert public.apply_queued_snapshot(uid,0,'{"codes":["001"]}') = 1;
  assert public.apply_queued_snapshot(uid,0,'{"codes":["002"]}') = 0;
  assert public.apply_queued_snapshot(uid,1,'{"codes":[]}') = 2;
  assert public.apply_queued_snapshot(uid,1,'{"codes":[]}') = 2;
  assert public.apply_queued_snapshot(uid,0,'{"codes":["001"]}') = 0;
end $test$;
rollback;
