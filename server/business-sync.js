// 业务级资料同步：财务手动修改业务资料、或业务员修改“财务打回”的业务时，
// 让六份单证都以新资料生成新的不可变版本（保留历史版本，不清回 v1）。
import { get, all, run, tx, parseJson, nowIso } from './db.js';
import { getBusinessBundle, contextForDoc, getActiveBinding, uid } from './template-engine.js';
import { labelFor } from './context.js';

function replaceItemsInTx(businessId, items, now) {
  run('DELETE FROM business_items WHERE business_id = ?', [businessId]);
  for (const it of items || []) {
    run(`INSERT INTO business_items (business_id, line_no, marks, description, package_qty, gross_weight, net_weight, volume, quantity, unit, unit_price, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [
      businessId, it.line_no, it.marks, it.description, it.package_qty, it.gross_weight, it.net_weight, it.volume,
      it.quantity, it.unit, it.unit_price, now,
    ]);
  }
}

/**
 * @param {object} p
 * @param {string} p.businessId
 * @param {object|null} p.newFields  新的业务资料（已通过 cleanFields 校验）；null 表示保持不变
 * @param {Array|null} p.newItems    新的货物明细（已通过 cleanItems 校验）；null 表示保持不变
 * @param {object} p.actor           操作者 req.user
 * @param {string} [p.comment]
 * @param {string} [p.changeType]    document_versions.change_type（finance_manual_edit / sales_correction）
 * @param {string[]} [p.clearOverrideKeys] 财务手动修改资料时，清除对应 token 在各单证上的旧覆盖值
 * @param {boolean} [p.resetApproved] 已审核业务被修改后是否退回待审核
 * @returns {{ changedDocs: Array, business: object, clearOverrideKeys: string[] }}
 */
export function syncBusinessAfterEdit({
  businessId, newFields = null, newItems = null, actor = null, comment = '', changeType = 'finance_manual_edit',
  clearOverrideKeys = [], resetApproved = true,
}) {
  const bundle = getBusinessBundle(businessId);
  if (!bundle) throw new Error('业务不存在');
  const oldBusiness = bundle.business;
  if (oldBusiness.status === 'voided') throw new Error('业务已作废，不可修改');
  const fields = newFields || bundle.fields;
  const items = newItems || bundle.items;
  const overrides = JSON.parse(JSON.stringify(bundle.docOverrides || {}));
  if (clearOverrideKeys.length) {
    for (const docType of Object.keys(overrides)) {
      const ov = overrides[docType];
      if (!ov || typeof ov !== 'object') continue;
      for (const k of clearOverrideKeys) delete ov[k];
    }
  }
  const newBundle = { ...bundle, fields, items, docOverrides: overrides };
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [businessId]);
  const now = nowIso();
  const planned = [];
  for (const doc of docs) {
    const oldCtx = parseJson(doc.field_values, {});
    const newCtx = contextForDoc(newBundle, doc.doc_type);
    const keys = new Set([...Object.keys(oldCtx), ...Object.keys(newCtx)]);
    const changed = [];
    for (const key of keys) {
      if (String(oldCtx[key] ?? '') !== String(newCtx[key] ?? '')) {
        changed.push({ token: key, label: labelFor(key), before: oldCtx[key] ?? '', after: newCtx[key] ?? '' });
      }
    }
    if (!changed.length) continue;
    const version = doc.current_version + 1;
    const binding = getActiveBinding(oldBusiness.finance_template_id, doc.doc_type);
    const snapshot = {
      fields, items, doc_overrides: overrides, template_code: bundle.template?.code,
      doc_type: doc.doc_type, context: newCtx,
    };
    planned.push({ doc, version, newCtx, changed, snapshot, binding, now });
  }
  if (!planned.length) {
    // 没有任何单证内容变化时，仍需要保存业务级资料本身（如果调用方传入）。
    tx(() => {
      if (resetApproved && oldBusiness.status === 'approved' && (newFields || newItems)) {
        run(`UPDATE businesses SET fields = ?, doc_overrides = ?, status = 'pending_review', reviewed_at = NULL, reviewer_id = NULL,
               review_checklist = '{}', updated_at = ? WHERE id = ?`, [JSON.stringify(fields), JSON.stringify(overrides), now, businessId]);
      } else if (newFields) {
        run("UPDATE businesses SET fields = ?, doc_overrides = ?, review_checklist = '{}', updated_at = ? WHERE id = ?", [JSON.stringify(fields), JSON.stringify(overrides), now, businessId]);
      } else if (clearOverrideKeys.length) {
        run("UPDATE businesses SET doc_overrides = ?, review_checklist = '{}', updated_at = ? WHERE id = ?", [JSON.stringify(overrides), now, businessId]);
      }
      if (newItems) replaceItemsInTx(businessId, items, now);
    });
    return { changedDocs: [], business: get('SELECT * FROM businesses WHERE id = ?', [businessId]), clearOverrideKeys };
  }
  tx(() => {
    run('UPDATE businesses SET fields = ?, doc_overrides = ?, updated_at = ? WHERE id = ?', [JSON.stringify(fields), JSON.stringify(overrides), now, businessId]);
    if (newItems) replaceItemsInTx(businessId, items, now);
    if (resetApproved && oldBusiness.status === 'approved') {
      run("UPDATE businesses SET status = 'pending_review', reviewed_at = NULL, reviewer_id = NULL, review_checklist = '{}' WHERE id = ?", [businessId]);
    } else {
      run("UPDATE businesses SET review_checklist = '{}' WHERE id = ?", [businessId]);
    }
    for (const p of planned) {
      run(`UPDATE documents SET current_version = ?, template_file_id = ?, field_values = ?, snapshot_json = ?,
             rendered_pdf_path = NULL, rendered_meta = NULL, rendered_dir = NULL, rendered_template_file_id = NULL, rendered_at = NULL,
             updated_at = ? WHERE id = ?`, [
        p.version, p.binding?.binding?.template_file_id || p.doc.template_file_id, JSON.stringify(p.newCtx), JSON.stringify(p.snapshot), p.now, p.doc.id,
      ]);
      run(`INSERT INTO document_versions (id, document_id, business_id, owner_id, doc_type, version_no, field_values, snapshot_json, changed_fields, change_type, created_by, created_by_name, created_by_role, comment, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
        uid('ver'), p.doc.id, businessId, oldBusiness.owner_id, p.doc.doc_type, p.version, JSON.stringify(p.newCtx), JSON.stringify(p.snapshot),
        JSON.stringify(p.changed), changeType, actor?.id || null, actor?.name || null, actor?.role || null, comment || '', p.now,
      ]);
    }
  });
  return {
    changedDocs: planned.map((p) => ({
      doc_type: p.doc.doc_type, document_id: p.doc.id, version: p.version,
      changedFields: p.changed,
    })),
    business: get('SELECT * FROM businesses WHERE id = ?', [businessId]),
    clearOverrideKeys,
  };
}
