begin;
do $$
declare
  n jsonb := '{"code":"987654","name":"fixture","navDate":"2025-01-02","unitNav":"1.25","dailyReturn":"0","source":"fixture","publishedAt":"2025-01-02T14:00:00Z"}';
  x jsonb;
  v jsonb;
begin
  if has_function_privilege('authenticated','public.record_quality(text,jsonb,jsonb)','execute')
    or has_table_privilege('anon','public.nav_quality','select') then raise exception 'permissions'; end if;
  x := jsonb_build_object('day','2025-01-02','due','2025-01-02T15:00:00Z','state','verified',
    'nav',n,'evidence',jsonb_build_object('publishedAt',n->>'publishedAt'));
  perform public.record_quality('987654',jsonb_build_array(x),'{}');
  v := public.quality_window('987654');
  perform public.record_quality('987654',jsonb_build_array(x),'{}');
  if v is distinct from public.quality_window('987654') or (v#>>'{rows,0,nav,unitNav}')::numeric is distinct from 1.25 then
    raise exception 'idempotency';
  end if;
  perform public.record_quality('987654',jsonb_build_array(x||'{"state":"conflict"}'::jsonb),'{}');
  if public.quality_window('987654')#>>'{rows,0,nav}' is not null
    or public.quality_stats(array['987654'])->>'conflicts'<>'1' then raise exception 'conflict'; end if;
  n := n||'{"unitNav":"1.26","publishedAt":"2025-01-02T14:01:00Z"}'::jsonb;
  x := x||jsonb_build_object('nav',n,'evidence',jsonb_build_object('publishedAt',n->>'publishedAt'));
  perform public.record_quality('987654',jsonb_build_array(x),'{}');
  if public.quality_window('987654')#>>'{rows,0,corrected}' is distinct from 'true'
    or not exists(select from public.nav_revisions where previous_row->>'code'='987654') then raise exception 'revision'; end if;
end $$;
rollback;
