-- Run after fund-nav.sql and nav-ingestion.sql. Only the service can use these objects.
begin;
create sequence if not exists public.nav_quality_seq;
create table if not exists public.nav_quality (
  code text not null check(code ~ '^[0-9]{6}$'), day date not null,
  state text not null check(state in ('verified','conflict','missing','invalid','waiting','failed')),
  due_at timestamptz not null, evidence jsonb not null, revision bigint not null,
  changed_at timestamptz not null default now(), corrected boolean not null default false,
  attempts integer not null default 0, primary key(code,day)
);
create table if not exists public.nav_health (
  code text primary key, sample jsonb not null, sampled_at timestamptz not null default now()
);
alter table public.nav_quality enable row level security;
alter table public.nav_health enable row level security;
revoke all on public.nav_quality,public.nav_health from public,anon,authenticated;
grant select on public.nav_quality,public.nav_health to service_role;
create or replace function public.record_quality(p_code text, items jsonb, sample jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  x jsonb;
  d date;
  status text;
  result text;
  oldrow public.nav_quality;
  proof jsonb;
  changed boolean;
begin
  perform pg_advisory_xact_lock(hashtext(p_code));
  insert into public.nav_health values(p_code,sample,now())
    on conflict(code) do update set sample=excluded.sample,sampled_at=now();
  for x in select value from jsonb_array_elements(items) order by value->>'day' loop
    d := (x->>'day')::date;
    status := x->>'state';
    proof := x->'evidence';
    select * into oldrow from public.nav_quality where code=p_code and day=d;
    result := null;
    if status='verified' then
      if (x->'nav'->>'code') is distinct from p_code or (x->'nav'->>'navDate')::date is distinct from d then
        raise exception 'Invalid quality row';
      end if;
      select outcome into result from public.import_nav(jsonb_build_array(x->'nav'));
      if result='older' then continue; end if;
      if result='conflict' then status := 'conflict'; end if;
    end if;
    changed := oldrow.state is distinct from status or oldrow.evidence is distinct from proof
      or result is not distinct from 'corrected' or oldrow.due_at is distinct from (x->>'due')::timestamptz;
    insert into public.nav_quality(code,day,state,due_at,evidence,revision,corrected,attempts,changed_at)
    values(p_code,d,status,(x->>'due')::timestamptz,proof,
      case when changed then nextval('public.nav_quality_seq') else oldrow.revision end,
      coalesce(oldrow.corrected,false) or coalesce(result='corrected',false),
      case when status in ('verified','waiting') then 0 when changed then 1 else oldrow.attempts+1 end,
      case when changed then now() else oldrow.changed_at end)
    on conflict(code,day) do update set state=excluded.state,due_at=excluded.due_at,
      evidence=excluded.evidence,revision=excluded.revision,corrected=excluded.corrected,
      attempts=excluded.attempts,changed_at=excluded.changed_at;
  end loop;
end $$;
create or replace function public.quality_window(p_code text, since_day date default null, until_day date default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with q as (
    select * from public.nav_quality where code=p_code
    and (since_day is null or day>=since_day) and (until_day is null or day<=until_day)
    order by day desc limit case when since_day is null then 8 else 400 end
  )
  select jsonb_build_object('version',(select max(revision) from public.nav_quality where code=p_code),
    'rows',coalesce(jsonb_agg(jsonb_build_object('day',q.day,'state',q.state,'corrected',q.corrected,
    'revision',q.revision,'nav',case when q.state='verified' then jsonb_build_object(
      'code',n.code,'name',n.name,'navDate',q.day,'unitNav',n.unit_nav::text,'dailyReturn',n.daily_return::text,
      'source',n.source,'publishedAt',n.published_at) end) order by q.day),'[]'))
  from q left join public.fund_nav_public n on n.code=q.code and n.nav_date=q.day
    and n.published_at<=now() and n.published_at=(q.evidence->>'publishedAt')::timestamptz;
$$;
revoke all on function public.record_quality(text,jsonb,jsonb),public.quality_window(text,date,date) from public,anon,authenticated;
grant execute on function public.record_quality(text,jsonb,jsonb),public.quality_window(text,date,date) to service_role;
create index if not exists nav_quality_versions on public.nav_quality(code,revision desc);
create table if not exists public.nav_alerts (
  id text primary key, sent_at timestamptz not null default now()
);
alter table public.nav_alerts enable row level security;
revoke all on public.nav_alerts from public,anon,authenticated;
grant select,insert,delete on public.nav_alerts to service_role;
create or replace function public.quality_stats(codes text[])
returns jsonb language sql stable security definer set search_path='' as $$
  with q as (
    select *, due_at<=now() and (due_at at time zone 'Asia/Shanghai')::date =
      (now() at time zone 'Asia/Shanghai')::date as today
    from public.nav_quality where code=any(codes)
  ), issues as (
    select code,day,state,changed_at,attempts,evidence,due_at<=now() as late
    from q where state<>'verified' and (state<>'waiting' or due_at<=now())
    order by changed_at desc
  )
  select jsonb_build_object(
    'expected', count(*) filter(where today),
    'updated', count(*) filter(where today and state='verified'),
    'conflicts', count(*) filter(where state='conflict'),
    'delayed', count(*) filter(where state<>'verified' and due_at<=now()),
    'issues',coalesce((select jsonb_agg(i) from (select * from issues limit 100) i),'[]'),
    'active',coalesce((select jsonb_agg(code||'/'||day||'/'||state) from issues),'[]'),
    'samples',coalesce((select jsonb_agg(h) from public.nav_health h where code=any(codes)),'[]')
  ) from q;
$$;
revoke all on function public.quality_stats(text[]) from public,anon,authenticated;
grant execute on function public.quality_stats(text[]) to service_role;
commit;

-- Private comparison only. Keep one rolling sample per code, isolated from import_nav.
begin;
create table if not exists public.nav_private_samples (
  code text primary key check (code ~ '^[0-9]{6}$'),
  sampled_at timestamptz not null,
  sample jsonb not null check(jsonb_typeof(sample)='object')
);
alter table public.nav_private_samples enable row level security;
revoke all on public.nav_private_samples from public,anon,authenticated;
grant select,insert,update on public.nav_private_samples to service_role;
commit;
