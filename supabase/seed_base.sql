-- =====================================================================
-- Supabase 基础配置种子（模板 / 公司抬头 / 管理员白名单）
-- 密码哈希、四个业务员演示账号与四笔业务由 `npm run seed` 的 Node 初始化脚本
-- （server/seed.js）或你部署的 Edge Function 使用 bcrypt 哈希后写入。
-- 本脚本不包含任何明文密码或密钥。
-- =====================================================================
insert into public.templates
(id, code, name, color, glyph, wording, collection_entity, is_reserved, reserved_note,
 seller_name_en, seller_name_cn, seller_address, contract_account, invoice_account, bank_name, bank_address, swift_code, cnaps, postcode,
 confirmation_recipient, commitment_recipient, config)
values
('tpl_zaoyi_company','zaoyi_company','造谊收款-公司模板','#B45309','造·公','company','zaoyi',false,'',
 'CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD.','长沙造谊进出口贸易有限公司',
 'Room 13012, Commercial Complex (Including Office Buildings), Zone B, Kaifu Wanda Plaza, No. 589 Zhongshan Road, Tongtai Street Sub-district, Kaifu District, Changsha City',
 '431302888143000011292','431302888143000011292','BANK OF COMMUNICATIONS HUNAN BRANCH','No.447, WUYI AVENUE ROAD, FURONG DISTRICT, CHANGSHA HUNAN, CHINA',
 'COMMCNSHCSA','301551000018','410005','交通银行湖南省分行','交通银行长沙科大支行','{"wording":"company","reserved":false}'),
('tpl_zaoyi_personal','zaoyi_personal','造谊收款-个人模板','#BE185D','造·个','personal','zaoyi',true,
 '预留模板：继承造谊公司版式，自动切换个人措辞与落款；后续上传新样例后可替换模板文件。',
 'CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD.','长沙造谊进出口贸易有限公司',
 'Room 13012, Commercial Complex (Including Office Buildings), Zone B, Kaifu Wanda Plaza, No. 589 Zhongshan Road, Tongtai Street Sub-district, Kaifu District, Changsha City',
 '431302888143000011292','431302888143000011292','BANK OF COMMUNICATIONS HUNAN BRANCH','No.447, WUYI AVENUE ROAD, FURONG DISTRICT, CHANGSHA HUNAN, CHINA',
 'COMMCNSHCSA','301551000018','410005','交通银行湖南省分行','交通银行长沙科大支行','{"wording":"personal","reserved":true}'),
('tpl_global_personal','global_personal','环球收款-个人模板','#7C3AED','环·个','personal','global',false,'',
 'Changsha Global Walker Supply Chain Management Co., Ltd','长沙市环球沃客供应链管理有限公司',
 'Room 13012, Commercial Complex (Including Office Buildings), Zone B, Kaifu Wanda Plaza, No. 589 Zhongshan Road, Tongtai Street Sub-district, Kaifu District, Changsha City',
 '431302888013002600913','431899991010004221226','BANK OF COMMUNICATIONS HUNAN BRANCH','No.447, WUYI AVENUE ROAD, FURONG DISTRICT, CHANGSHA HUNAN,CHINA',
 'COMMCNSHCSA','301551000018','410005','交通银行湖南省分行','交通银行长沙科大支行','{"wording":"personal","reserved":false}'),
('tpl_global_company','global_company','环球收款-公司模板','#0F766E','环·公','company','global',false,'',
 'Changsha Global Walker Supply Chain Management Co., Ltd','长沙市环球沃客供应链管理有限公司',
 'Room 13012, Commercial Complex (Including Office Buildings), Zone B, Kaifu Wanda Plaza, No. 589 Zhongshan Road, Tongtai Street Sub-district, Kaifu District, Changsha City',
 '431302888013002600913','431899991010004221226','BANK OF COMMUNICATIONS HUNAN BRANCH','No.447, WUYI AVENUE ROAD, FURONG DISTRICT, CHANGSHA HUNAN,CHINA',
 'COMMCNSHCSA','301551000018','410005','交通银行湖南省分行','交通银行长沙科大支行','{"wording":"company","reserved":false}')
on conflict (code) do nothing;

insert into public.company_profiles (id, entity, name, name_en, address, phone, default_salesperson, bank_name, bank_address, swift_code, cnaps, postcode, logo_path)
values
('cp_zaoyi','zaoyi','长沙造谊进出口贸易有限公司','CHANGSHA ZAOYI IMPORTING EXPORTING CO.LTD.',
 'Room 13012, Commercial Complex (Including Office Buildings), Zone B, Kaifu Wanda Plaza, No. 589 Zhongshan Road, Tongtai Street Sub-district, Kaifu District, Changsha City','','',
 'BANK OF COMMUNICATIONS HUNAN BRANCH','No.447, WUYI AVENUE ROAD, FURONG DISTRICT, CHANGSHA HUNAN, CHINA','COMMCNSHCSA','301551000018','410005','settlement-files/logos/logo.png'),
('cp_global','global','长沙市环球沃客供应链管理有限公司','Changsha Global Walker Supply Chain Management Co., Ltd',
 'Room 13012, Commercial Complex (Including Office Buildings), Zone B, Kaifu Wanda Plaza, No. 589 Zhongshan Road, Tongtai Street Sub-district, Kaifu District, Changsha City','','',
 'BANK OF COMMUNICATIONS HUNAN BRANCH','No.447, WUYI AVENUE ROAD, FURONG DISTRICT, CHANGSHA HUNAN,CHINA','COMMCNSHCSA','301551000018','410005','settlement-files/logos/logo.png')
on conflict (entity) do nothing;

-- 管理员 GitHub 用户名白名单：只有该行存在且 github_username 匹配的 GitHub 账号才会被授予 admin
insert into public.users (id, role, name, password_hash, github_username, is_active, must_change_password)
values ('usr_admin_globalvertical','admin','globalvertical',null,'globalvertical',true,false)
on conflict (id) do nothing;

-- 财务固定账号（password_hash 必须由部署脚本用 bcrypt 哈希后写入，切勿写明文）
insert into public.users (id, role, name, password_hash, finance_username, is_active, must_change_password)
values ('usr_finance','finance','Finance Department','<BCRYPT_HASH_OF_FINANCE_INITIAL_PASSWORD>','Finance Department',true,true)
on conflict (id) do nothing;

insert into public.finance_settings (id, finance_user_id, username, force_change_initial, force_change)
values (1,'usr_finance','Finance Department',true,true)
on conflict (id) do nothing;
