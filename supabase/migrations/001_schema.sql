-- =====================================================================
-- 结汇单证自动生成与财务审核系统 · Supabase (PostgreSQL) 建表脚本
-- 对应 supabase/migrations/001_schema.sql
-- 说明：本项目本地运行使用 Node.js + SQLite（server/db.js 同构表结构 +
-- 后端 RLS 等价守卫）；本脚本用于 Supabase 托管部署/迁移，表结构与业务
-- 表一一对应，并增加 auth_user_id 以对接 Supabase Auth（GitHub OAuth）。
-- =====================================================================
create extension if not exists citext;
create extension if not exists pgcrypto;

-- 通用 updated_at 触发器
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end; $$;

-- ---------------------------------------------------------------------
-- users：业务员 / 财务固定账号 / GitHub 白名单管理员
-- ---------------------------------------------------------------------
create table if not exists public.users (
  id text primary key,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  role text not null check (role in ('sales','finance','admin')),
  name citext not null unique,
  phone text unique,
  email citext unique,
  password_hash text,
  owner_id text unique,
  finance_username text unique,
  github_username citext unique,
  github_id text,
  avatar_url text,
  github_nickname text,
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  failed_login_count integer not null default 0 check (failed_login_count >= 0),
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ck_sales_required check (
    role <> 'sales' or (
      password_hash is not null and password_hash ~ '^\$(2[aby]|argon2)' and
      owner_id is not null and owner_id ~ '^own_[a-zA-Z0-9_-]{8,}$' and
      phone is not null and email is not null
    )
  ),
  constraint ck_finance_fixed_name check (role <> 'finance' or finance_username = 'Finance Department'),
  constraint ck_finance_username check (finance_username is null or finance_username = 'Finance Department'),
  constraint ck_admin_github check (role <> 'admin' or github_username is not null),
  constraint ck_password_hash_format check (password_hash is null or password_hash ~ '^\$(2[aby]|argon2)')
);
create index if not exists idx_users_role on public.users(role);
create index if not exists idx_users_owner on public.users(owner_id);
create index if not exists idx_users_github on public.users(lower(github_username));
create trigger trg_users_updated before update on public.users for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- templates：四套财务抬头与结汇模板配置
-- ---------------------------------------------------------------------
create table if not exists public.templates (
  id text primary key,
  code text not null unique,
  name text not null,
  color text not null default '#B45309',
  glyph text,
  wording text not null check (wording in ('company','personal')),
  collection_entity text not null,
  is_reserved boolean not null default false,
  reserved_note text,
  seller_name_en text not null,
  seller_name_cn text not null,
  seller_address text not null,
  contract_account text not null,
  invoice_account text not null,
  bank_name text,
  bank_address text,
  swift_code text,
  cnaps text,
  postcode text,
  confirmation_recipient text,
  commitment_recipient text,
  config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_templates_updated before update on public.templates for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- template_files / template_bindings / template_versions：多抬头多版式模板引擎
-- ---------------------------------------------------------------------
create table if not exists public.template_files (
  id text primary key,
  finance_template_id text not null references public.templates(id) on delete cascade,
  doc_type text not null check (doc_type in ('invoice','contract','commitment','confirmation','bill_of_lading','packing_list')),
  source_file_name text not null,
  source_file_path text,
  file_path text not null,
  format text not null check (format in ('xlsx','docx','pdf','html')),
  layout_version text not null,
  placeholder_map jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  is_reserved boolean not null default false,
  is_inherited boolean not null default false,
  sha256 text,
  uploaded_by text,
  created_at timestamptz not null default now(),
  unique (finance_template_id, doc_type, layout_version)
);
create index if not exists idx_tfiles_tpl_doc on public.template_files(finance_template_id, doc_type);

create table if not exists public.template_bindings (
  id bigserial primary key,
  finance_template_id text not null references public.templates(id) on delete cascade,
  doc_type text not null check (doc_type in ('invoice','contract','commitment','confirmation','bill_of_lading','packing_list')),
  template_file_id text not null references public.template_files(id) on delete cascade,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (finance_template_id, doc_type)
);

create table if not exists public.template_versions (
  id text primary key,
  template_file_id text references public.template_files(id) on delete set null,
  finance_template_id text not null references public.templates(id) on delete cascade,
  doc_type text not null,
  layout_version text,
  file_path text,
  source_file_name text,
  placeholder_map jsonb,
  snapshot_meta jsonb,
  change_type text not null,
  created_by text,
  created_by_name text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- company_profiles：公司抬头资料、银行信息与 LOGO 对象路径
-- ---------------------------------------------------------------------
create table if not exists public.company_profiles (
  id text primary key,
  entity text not null unique,
  name text not null,
  name_en text not null,
  address text not null,
  phone text,
  default_salesperson text,
  bank_name text,
  bank_address text,
  swift_code text,
  cnaps text,
  postcode text,
  logo_path text,
  logo_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger trg_company_profiles_updated before update on public.company_profiles for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- finance_settings：财务固定账号与强制修改标记
-- ---------------------------------------------------------------------
create table if not exists public.finance_settings (
  id integer primary key check (id = 1),
  finance_user_id text references public.users(id),
  username text not null default 'Finance Department' check (username = 'Finance Department'),
  force_change_initial boolean not null default true,
  force_change boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- businesses：业务主表（owner_id 行级归属）
-- ---------------------------------------------------------------------
create table if not exists public.businesses (
  id text primary key,
  business_no text not null unique,
  owner_id text not null references public.users(owner_id),
  status text not null default 'draft' check (status in ('draft','pending_review','returned','approved','voided')),
  finance_template_id text not null references public.templates(id),
  fields jsonb not null default '{}'::jsonb,
  doc_overrides jsonb not null default '{}'::jsonb,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewer_id text references public.users(id) on delete set null,
  review_checklist jsonb not null default '{}'::jsonb,
  return_reason text,
  returned_at timestamptz,
  returned_by text references public.users(id) on delete set null,
  return_docs jsonb not null default '[]'::jsonb,
  return_count integer not null default 0,
  void_reason text,
  voided_at timestamptz,
  voided_by text references public.users(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_biz_owner on public.businesses(owner_id, status);
create index if not exists idx_biz_status on public.businesses(status, submitted_at);
create trigger trg_businesses_updated before update on public.businesses for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- business_items：货物明细（箱单）行
-- ---------------------------------------------------------------------
create table if not exists public.business_items (
  id bigserial primary key,
  business_id text not null references public.businesses(id) on delete cascade,
  line_no integer not null default 1,
  marks text,
  description text,
  package_qty text,
  gross_weight text,
  net_weight text,
  volume text,
  quantity numeric(14,3),
  unit text,
  unit_price numeric(14,4),
  created_at timestamptz not null default now()
);
create index if not exists idx_items_biz on public.business_items(business_id);

-- ---------------------------------------------------------------------
-- documents / document_versions：单证与不可变版本快照
-- ---------------------------------------------------------------------
create table if not exists public.documents (
  id text primary key,
  business_id text not null references public.businesses(id) on delete cascade,
  owner_id text not null references public.users(owner_id),
  doc_type text not null check (doc_type in ('invoice','contract','commitment','confirmation','bill_of_lading','packing_list')),
  current_version integer not null default 1 check (current_version >= 1),
  template_file_id text references public.template_files(id) on delete set null,
  field_values jsonb not null default '{}'::jsonb,
  snapshot_json jsonb not null default '{}'::jsonb,
  rendered_pdf_path text,
  rendered_meta jsonb,
  rendered_dir text,
  rendered_template_file_id text,
  rendered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, doc_type)
);
create index if not exists idx_docs_biz on public.documents(business_id);
create index if not exists idx_docs_owner on public.documents(owner_id);
create trigger trg_documents_updated before update on public.documents for each row execute function public.set_updated_at();

create table if not exists public.document_versions (
  id text primary key,
  document_id text not null references public.documents(id) on delete cascade,
  business_id text not null references public.businesses(id) on delete cascade,
  owner_id text not null references public.users(owner_id),
  doc_type text not null,
  version_no integer not null check (version_no >= 1),
  field_values jsonb not null default '{}'::jsonb,
  snapshot_json jsonb not null default '{}'::jsonb,
  changed_fields jsonb not null default '[]'::jsonb,
  change_type text not null default 'finance_edit',
  created_by text references public.users(id) on delete set null,
  created_by_name text,
  created_by_role text,
  comment text,
  created_at timestamptz not null default now(),
  unique (document_id, version_no)
);
create index if not exists idx_versions_doc on public.document_versions(document_id, version_no desc);
create index if not exists idx_versions_biz on public.document_versions(business_id);
create index if not exists idx_versions_owner on public.document_versions(owner_id);

-- ---------------------------------------------------------------------
-- payments：实际到账/收付款
-- ---------------------------------------------------------------------
create table if not exists public.payments (
  id text primary key,
  business_id text not null references public.businesses(id) on delete cascade,
  owner_id text not null references public.users(owner_id),
  amount numeric(14,2),
  currency text,
  payment_date date,
  payer_name text,
  method text,
  reference text,
  note text,
  created_by text references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_payments_biz on public.payments(business_id);

-- ---------------------------------------------------------------------
-- attachments：水单等附件元数据（文件存 Storage）
-- ---------------------------------------------------------------------
create table if not exists public.attachments (
  id text primary key,
  business_id text not null references public.businesses(id) on delete cascade,
  owner_id text not null references public.users(owner_id),
  kind text not null default 'payment_slip',
  file_name text not null,
  storage_path text not null,
  mime_type text,
  size_bytes bigint,
  meta jsonb not null default '{}'::jsonb,
  uploaded_by text references public.users(id) on delete set null,
  uploaded_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists idx_attach_biz on public.attachments(business_id);
create index if not exists idx_attach_owner on public.attachments(owner_id);

-- ---------------------------------------------------------------------
-- audit_logs：全量审计日志（append-only）
-- ---------------------------------------------------------------------
create table if not exists public.audit_logs (
  id text primary key,
  owner_id text references public.users(owner_id),
  business_id text references public.businesses(id) on delete set null,
  actor_id text references public.users(id) on delete set null,
  actor_name text,
  actor_role text,
  action text not null,
  target_type text,
  target_id text,
  detail jsonb not null default '{}'::jsonb,
  before_json jsonb,
  after_json jsonb,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_owner on public.audit_logs(owner_id, created_at desc);
create index if not exists idx_audit_biz on public.audit_logs(business_id, created_at desc);
create index if not exists idx_audit_action on public.audit_logs(action, created_at desc);

-- ---------------------------------------------------------------------
-- 管理员 GitHub 白名单对接：auth.users 中 GitHub 登录成功后，仅当
-- public.users 已存在 role='admin' 且 github_username 匹配的行时才绑定。
-- 未在白名单内的 GitHub 账号即使通过 Supabase Auth 登录，也查不到任何业务数据。
-- ---------------------------------------------------------------------
create or replace function public.link_admin_auth_user()
returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  v_login text;
begin
  v_login := lower(coalesce(new.raw_user_meta_data->>'user_name', new.raw_user_meta_data->>'preferred_username', ''));
  if v_login <> '' then
    update public.users
       set auth_user_id = new.id,
           github_id = coalesce(new.raw_user_meta_data->>'provider_id', github_id),
           avatar_url = coalesce(new.raw_user_meta_data->>'avatar_url', avatar_url),
           github_nickname = coalesce(new.raw_user_meta_data->>'name', github_nickname)
     where role = 'admin' and lower(github_username) = v_login
       and (auth_user_id is null or auth_user_id = new.id);
  end if;
  return new;
end; $$;
drop trigger if exists on_auth_user_link_admin on auth.users;
create trigger on_auth_user_link_admin after insert or update of raw_user_meta_data on auth.users
for each row execute function public.link_admin_auth_user();
