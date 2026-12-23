-- =====================================================================
-- 结汇单证自动生成与财务审核系统 · 财务打回业务（returned）
-- 适用于已按旧版 001_schema.sql 初始化的 Supabase 项目。新装项目直接使用
-- 更新后的 001_schema.sql / 002_rls_policies.sql，无需再执行本文件。
-- =====================================================================
alter table public.businesses add column if not exists return_reason text;
alter table public.businesses add column if not exists returned_at timestamptz;
alter table public.businesses add column if not exists returned_by text references public.users(id) on delete set null;
alter table public.businesses add column if not exists return_docs jsonb not null default '[]'::jsonb;
alter table public.businesses add column if not exists return_count integer not null default 0;

alter table public.businesses drop constraint if exists businesses_status_check;
alter table public.businesses add constraint businesses_status_check
  check (status in ('draft','pending_review','returned','approved','voided'));

-- 业务员编辑“财务已打回”的业务由后端鉴权接口完成；如需直接经 Supabase 客户端更新，
-- 请将 002_rls_policies.sql 中 businesses_update 策略的 owner_id 条件改为包含 'returned'。
