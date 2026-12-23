// 预热脚本：把数据库内所有业务的六份单证一次性渲染为 PDF 预览（不改变业务状态/版本号）。
// 用法: node server/scripts/prewarm.mjs   （建议 npm run seed 后执行，页面首次打开即可秒开预览）
import { all, get } from '../db.js';
import { ensureDocumentRendered, DOC_TYPES } from '../template-engine.js';

const order = Object.fromEntries(DOC_TYPES.map((d, i) => [d, i]));
const businesses = all("SELECT id, business_no, fields FROM businesses WHERE deleted_at IS NULL ORDER BY created_at");
let done = 0; let failed = 0;
for (const b of businesses) {
  const f = JSON.parse(b.fields || '{}');
  console.log(`\n[prewarm] ${b.business_no} ${f.contract_no || ''}`);
  const docs = all('SELECT * FROM documents WHERE business_id = ?', [b.id]).sort((x, y) => order[x.doc_type] - order[y.doc_type]);
  for (const d of docs) {
    const t = Date.now();
    try {
      const r = await ensureDocumentRendered(d.id, { force: false });
      console.log(`  ✓ ${d.doc_type} v${r.document.current_version} ${r.cached ? 'cached' : `${((Date.now() - t) / 1000).toFixed(1)}s`} pages=${r.meta.pages.length}`);
      done += 1;
    } catch (e) {
      console.log(`  ✗ ${d.doc_type} FAILED: ${e.message}`);
      failed += 1;
    }
  }
}
console.log(`\n[prewarm] done=${done} failed=${failed}`);
process.exit(failed ? 1 : 0);
