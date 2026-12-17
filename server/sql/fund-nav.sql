-- 仅存放已获公开展示授权的净值。不要把用户持仓或私有数据写入此表。
begin;
create table if not exists public.fund_nav_public (
  code text not null check (code ~ '^[0-9]{6}$'),
  name text not null,
  nav_date date not null,
  unit_nav numeric(24,12) not null check (unit_nav > 0),
  daily_return numeric(20,10) check (daily_return >= -100),
  source text not null,
  published_at timestamptz not null,
  primary key (code, nav_date)
);
alter table public.fund_nav_public enable row level security;
revoke all on public.fund_nav_public from public, anon, authenticated;
-- 只允许服务端读取。service_role 绕过 RLS，时间条件由视图显式执行。
grant select on public.fund_nav_public to service_role;
create or replace view public.fund_nav_latest with (security_invoker = true) as
  select distinct on (code) code, name, nav_date, unit_nav, daily_return, source, published_at
  from public.fund_nav_public
  where published_at <= now() and nav_date <= (published_at at time zone 'Asia/Shanghai')::date
  order by code, nav_date desc;
revoke all on public.fund_nav_latest from public, anon, authenticated;
grant select on public.fund_nav_latest to service_role;
commit;
