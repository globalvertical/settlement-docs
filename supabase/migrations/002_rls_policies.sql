-- =====================================================================
-- 结汇单证自动生成与财务审核系统 · Supabase RLS 策略脚本
-- 对应 supabase/migrations/002_rls_policies.sql
-- 原则：所有业务表开启 RLS 且默认拒绝（deny by default），再按角色最小授权：
--   · 业务员：只能读取/写入 owner_id = 当前登录用户 owner_id 的记录，
--             且仅可修改/删除草稿业务（pending_review 仅可撤回为草稿）；
--   · 财务：  跨业务员全量可见；可修改业务/单证/版本/到账信息并写审计；
--             不可删除业务员原始业务记录（没有 DELETE 策略）；模板管理只读；
--   · 管理员：全量可见（通过 GitHub OAuth 白名单获得 admin 角色）；
--             可维护模板/公司抬头/账号；不可删除业务员原始业务记录。
--   · 审计日志 append-only：无 UPDATE/DELETE 策略，撤销相应表权限。
-- 说明：本地 SQLite 运行时由 server/auth.js 的 loadBusinessForUser / canAccessBusiness
--       与各路由的 owner_id 过滤执行同等行级守卫；本脚本用于 Supabase 托管部署。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 身份辅助函数（SECURITY DEFINER 绕过 RLS 查询 public.users 自身，避免策略递归）
-- ---------------------------------------------------------------------
create or replace function public.app_role()
returns text language sql stable security definer set search_path = public as $$
  select u.role from public.users u where u.auth_user_id = auth.uid() and u.is_active = true limit 1;
$$;

create or replace function public.app_owner_id()
returns text language sql stable security definer set search_path = public as $$
  select u.owner_id from public.users u where u.auth_user_id = auth.uid() and u.is_active = true limit 1;
$$;

create or replace function public.app_user_id()
returns text language sql stable security definer set search_path = public as $$
  select u.id from public.users u where u.auth_user_id = auth.uid() and u.is_active = true limit 1;
$$;

create or replace function public.is_privileged()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('finance','admin'), false);
$$;

create or replace function public.can_access_business(p_business_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.businesses b
     where b.id = p_business_id
       and (public.is_privileged() or b.owner_id = public.app_owner_id())
  );
$$;

create or replace function public.is_draft_business(p_business_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.businesses b
     where b.id = p_business_id and b.status = 'draft'
       and (public.is_privileged() or b.owner_id = public.app_owner_id())
  );
$$;

create or replace function public.owns_business(p_business_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.businesses b where b.id = p_business_id and b.owner_id = public.app_owner_id());
$$;

-- 防止业务员/财务通过直接 UPDATE public.users 提权或篡改受保护字段
create or replace function public.guard_user_protected_columns()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    return new; -- 服务端/迁移/服务角色
  end if;
  v_role := coalesce(public.app_role(), '');
  if v_role = 'sales' then
    if new.role is distinct from old.role
       or new.owner_id is distinct from old.owner_id
       or new.auth_user_id is distinct from old.auth_user_id
       or new.is_active is distinct from old.is_active
       or new.finance_username is distinct from old.finance_username
       or new.github_username is distinct from old.github_username
       or new.github_id is distinct from old.github_id
       or new.must_change_password is distinct from old.must_change_password
       or new.owner_id is null then
      raise exception 'sales user may not change protected user fields';
    end if;
  elsif v_role = 'finance' then
    if new.role is distinct from old.role or new.auth_user_id is distinct from old.auth_user_id then
      raise exception 'finance user may not change role or auth binding';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_user_protected on public.users;
create trigger trg_guard_user_protected before update on public.users
for each row execute function public.guard_user_protected_columns();

-- ---------------------------------------------------------------------
-- 开启 RLS（所有表；未写策略即默认拒绝）
-- ---------------------------------------------------------------------
alter table public.users enable row level security;
alter table public.templates enable row level security;
alter table public.template_files enable row level security;
alter table public.template_bindings enable row level security;
alter table public.template_versions enable row level security;
alter table public.company_profiles enable row level security;
alter table public.finance_settings enable row level security;
alter table public.businesses enable row level security;
alter table public.business_items enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.payments enable row level security;
alter table public.attachments enable row level security;
alter table public.audit_logs enable row level security;

-- 收回匿名访问与宽泛权限，只授予下列最小表权限（RLS 仍会再过滤行）
revoke all on all tables in schema public from anon, authenticated;
grant select, update on public.users to authenticated;
grant select, insert, update, delete on public.templates to authenticated;
grant select, insert, update, delete on public.template_files to authenticated;
grant select, insert, update, delete on public.template_bindings to authenticated;
grant select, insert on public.template_versions to authenticated;
grant select, insert, update on public.company_profiles to authenticated;
grant select, update on public.finance_settings to authenticated;
grant select, insert, update, delete on public.businesses to authenticated;
grant select, insert, update, delete on public.business_items to authenticated;
grant select, insert, update, delete on public.documents to authenticated;
grant select, insert on public.document_versions to authenticated;
grant select, insert, update, delete on public.payments to authenticated;
grant select, insert, update, delete on public.attachments to authenticated;
grant select, insert on public.audit_logs to authenticated;

-- ---------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------
drop policy if exists users_select_own_or_privileged on public.users;
create policy users_select_own_or_privileged on public.users for select to authenticated
  using (auth_user_id = auth.uid() or public.is_privileged());

drop policy if exists users_update_self on public.users;
create policy users_update_self on public.users for update to authenticated
  using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid());

drop policy if exists users_update_admin on public.users;
create policy users_update_admin on public.users for update to authenticated
  using (public.app_role() = 'admin') with check (public.app_role() = 'admin');

-- users INSERT：仅服务角色/后台函数（业务员注册由 Edge Function 使用 service_role 执行校验与 bcrypt 哈希）

-- ---------------------------------------------------------------------
-- templates / template_files / template_bindings / template_versions
-- 所有登录用户可读；只有 admin 可以写。
-- ---------------------------------------------------------------------
drop policy if exists templates_select_authenticated on public.templates;
create policy templates_select_authenticated on public.templates for select to authenticated using (true);
drop policy if exists templates_admin_insert on public.templates;
create policy templates_admin_insert on public.templates for insert to authenticated with check (public.app_role() = 'admin');
drop policy if exists templates_admin_update on public.templates;
create policy templates_admin_update on public.templates for update to authenticated using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
drop policy if exists templates_admin_delete on public.templates;
create policy templates_admin_delete on public.templates for delete to authenticated using (public.app_role() = 'admin');

drop policy if exists tfiles_select_authenticated on public.template_files;
create policy tfiles_select_authenticated on public.template_files for select to authenticated using (true);
drop policy if exists tfiles_admin_insert on public.template_files;
create policy tfiles_admin_insert on public.template_files for insert to authenticated with check (public.app_role() = 'admin');
drop policy if exists tfiles_admin_update on public.template_files;
create policy tfiles_admin_update on public.template_files for update to authenticated using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
drop policy if exists tfiles_admin_delete on public.template_files;
create policy tfiles_admin_delete on public.template_files for delete to authenticated using (public.app_role() = 'admin');

drop policy if exists tbind_select_authenticated on public.template_bindings;
create policy tbind_select_authenticated on public.template_bindings for select to authenticated using (true);
drop policy if exists tbind_admin_insert on public.template_bindings;
create policy tbind_admin_insert on public.template_bindings for insert to authenticated with check (public.app_role() = 'admin');
drop policy if exists tbind_admin_update on public.template_bindings;
create policy tbind_admin_update on public.template_bindings for update to authenticated using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
drop policy if exists tbind_admin_delete on public.template_bindings;
create policy tbind_admin_delete on public.template_bindings for delete to authenticated using (public.app_role() = 'admin');

drop policy if exists tver_select_authenticated on public.template_versions;
create policy tver_select_authenticated on public.template_versions for select to authenticated using (true);
drop policy if exists tver_admin_insert on public.template_versions;
create policy tver_admin_insert on public.template_versions for insert to authenticated with check (public.app_role() = 'admin');

-- ---------------------------------------------------------------------
-- company_profiles / finance_settings
-- ---------------------------------------------------------------------
drop policy if exists profiles_select_authenticated on public.company_profiles;
create policy profiles_select_authenticated on public.company_profiles for select to authenticated using (true);
drop policy if exists profiles_admin_insert on public.company_profiles;
create policy profiles_admin_insert on public.company_profiles for insert to authenticated with check (public.app_role() = 'admin');
drop policy if exists profiles_admin_update on public.company_profiles;
create policy profiles_admin_update on public.company_profiles for update to authenticated using (public.app_role() = 'admin') with check (public.app_role() = 'admin');

drop policy if exists finance_settings_select_privileged on public.finance_settings;
create policy finance_settings_select_privileged on public.finance_settings for select to authenticated using (public.is_privileged());
drop policy if exists finance_settings_admin_update on public.finance_settings;
create policy finance_settings_admin_update on public.finance_settings for update to authenticated using (public.app_role() = 'admin') with check (public.app_role() = 'admin');

-- ---------------------------------------------------------------------
-- businesses：业务员仅自己 owner_id；财务/管理员全量；财务不可删除（无 DELETE 策略）
-- ---------------------------------------------------------------------
drop policy if exists businesses_select on public.businesses;
create policy businesses_select on public.businesses for select to authenticated
  using (public.is_privileged() or owner_id = public.app_owner_id());

drop policy if exists businesses_insert on public.businesses;
create policy businesses_insert on public.businesses for insert to authenticated
  with check (public.is_privileged() or (owner_id = public.app_owner_id() and status = 'draft'));

drop policy if exists businesses_update on public.businesses;
create policy businesses_update on public.businesses for update to authenticated
  using (public.is_privileged() or (owner_id = public.app_owner_id() and status in ('draft','pending_review','returned')))
  with check (public.is_privileged() or (owner_id = public.app_owner_id() and status in ('draft','pending_review','returned')));

drop policy if exists businesses_delete on public.businesses;
create policy businesses_delete on public.businesses for delete to authenticated
  using (owner_id = public.app_owner_id() and status = 'draft');

-- ---------------------------------------------------------------------
-- business_items
-- ---------------------------------------------------------------------
drop policy if exists items_select on public.business_items;
create policy items_select on public.business_items for select to authenticated using (public.can_access_business(business_id));
drop policy if exists items_insert on public.business_items;
create policy items_insert on public.business_items for insert to authenticated
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id)));
drop policy if exists items_update on public.business_items;
create policy items_update on public.business_items for update to authenticated
  using (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id)))
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id)));
drop policy if exists items_delete on public.business_items;
create policy items_delete on public.business_items for delete to authenticated
  using (public.is_draft_business(business_id) and public.owns_business(business_id));

-- ---------------------------------------------------------------------
-- documents / document_versions
-- ---------------------------------------------------------------------
drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated using (public.can_access_business(business_id));
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));
drop policy if exists documents_update on public.documents;
create policy documents_update on public.documents for update to authenticated
  using (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id)))
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));
drop policy if exists documents_delete on public.documents;
create policy documents_delete on public.documents for delete to authenticated
  using (public.is_draft_business(business_id) and public.owns_business(business_id));

drop policy if exists versions_select on public.document_versions;
create policy versions_select on public.document_versions for select to authenticated using (public.can_access_business(business_id));
drop policy if exists versions_insert on public.document_versions;
create policy versions_insert on public.document_versions for insert to authenticated
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));

-- ---------------------------------------------------------------------
-- payments / attachments
-- ---------------------------------------------------------------------
drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated using (public.can_access_business(business_id));
drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments for insert to authenticated
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));
drop policy if exists payments_update on public.payments;
create policy payments_update on public.payments for update to authenticated
  using (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id)))
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));
drop policy if exists payments_delete on public.payments;
create policy payments_delete on public.payments for delete to authenticated
  using (public.is_draft_business(business_id) and public.owns_business(business_id));

drop policy if exists attachments_select on public.attachments;
create policy attachments_select on public.attachments for select to authenticated using (public.can_access_business(business_id));
drop policy if exists attachments_insert on public.attachments;
create policy attachments_insert on public.attachments for insert to authenticated
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));
drop policy if exists attachments_update on public.attachments;
create policy attachments_update on public.attachments for update to authenticated
  using (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id)))
  with check (public.is_privileged() or (public.is_draft_business(business_id) and public.owns_business(business_id) and owner_id = public.app_owner_id()));
drop policy if exists attachments_delete on public.attachments;
create policy attachments_delete on public.attachments for delete to authenticated
  using (public.is_draft_business(business_id) and public.owns_business(business_id));

-- ---------------------------------------------------------------------
-- audit_logs：业务员只能看自己的日志；财务/管理员可看全部；
-- 仅允许 INSERT（由登录用户记录与自己/可访问业务相关的审计）；没有 UPDATE/DELETE 策略。
-- ---------------------------------------------------------------------
drop policy if exists audit_select on public.audit_logs;
create policy audit_select on public.audit_logs for select to authenticated
  using (owner_id = public.app_owner_id() or public.is_privileged());

drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert to authenticated
  with check (
    auth.uid() is not null
    and (public.is_privileged() or (actor_id = public.app_user_id() and (owner_id is null or owner_id = public.app_owner_id())))
  );

-- ---------------------------------------------------------------------
-- Storage 建议（若使用 Supabase Storage 存储水单/LOGO）：
--   insert into storage.buckets (id,name,public) values ('settlement-files','settlement-files',false) on conflict do nothing;
--   create policy "settlement_files_read_owner_or_privileged" on storage.objects for select to authenticated
--     using (bucket_id = 'settlement-files' and (public.is_privileged() or (storage.foldername(name))[1] = public.app_owner_id()));
--   create policy "settlement_files_write_own" on storage.objects for insert to authenticated
--     with check (bucket_id = 'settlement-files' and (storage.foldername(name))[1] = public.app_owner_id());
--   create policy "settlement_files_admin_all" on storage.objects for all to authenticated
--     using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
-- 本地运行时对应实现：data/uploads/** + /api/attachments/:id/file 的行级访问校验。
-- ---------------------------------------------------------------------
