begin;
create table if not exists public.nav_revisions (
  recorded_at timestamptz not null default now(),
  previous_row jsonb not null,
  replacement jsonb not null
);
alter table public.nav_revisions enable row level security;
revoke all on public.nav_revisions from public, anon, authenticated;
create or replace function public.import_nav(items jsonb)
returns table (day date, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  incoming public.fund_nav_public;
  prior public.fund_nav_public;
begin
  for item in select value from jsonb_array_elements(items) order by value->>'code', value->>'navDate' loop
    incoming := row(item->>'code',item->>'name',(item->>'navDate')::date,
      (item->>'unitNav')::numeric,(item->>'dailyReturn')::numeric,item->>'source',(item->>'publishedAt')::timestamptz);
    day := incoming.nav_date;
    if incoming.published_at > now() or day > (incoming.published_at at time zone 'Asia/Shanghai')::date then
      raise exception 'Unpublished NAV';
    end if;
    insert into public.fund_nav_public select incoming.* on conflict do nothing;
    if found then
      outcome := 'inserted';
    else
      select * into strict prior from public.fund_nav_public
        where code = incoming.code and nav_date = day for update;
      if prior is not distinct from incoming then
        outcome := 'unchanged';
      elsif prior.published_at > incoming.published_at then
        outcome := 'older';
      elsif prior.published_at = incoming.published_at then
        outcome := 'conflict';
      else
        insert into public.nav_revisions(previous_row,replacement) values(to_jsonb(prior),to_jsonb(incoming));
        update public.fund_nav_public set name=incoming.name,unit_nav=incoming.unit_nav,
          daily_return=incoming.daily_return,source=incoming.source,published_at=incoming.published_at
          where code=incoming.code and nav_date=day;
        outcome := 'corrected';
      end if;
    end if;
    return next;
  end loop;
end $$;
revoke all on function public.import_nav(jsonb) from public, anon, authenticated;
grant execute on function public.import_nav(jsonb) to service_role;
commit;
