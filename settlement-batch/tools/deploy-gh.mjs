import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Publish the built static app to globalvertical/settlement-docs under docs/batch.
 * - docs/index.html becomes a two-entry landing page (new batch desk + old audit system).
 * - README.md gets a short "new simplified entry" block (only once).
 * - Existing docs screenshots and all other repository files are preserved.
 *
 * Usage: node tools/deploy-gh.mjs [--dry-run]
 * The PAT is read from outside the project: ../work/.token (or ../.secrets/gh_token.txt).
 * It is never printed or written into the repository.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WS = path.resolve(ROOT, '..');
const OWNER = 'globalvertical';
const REPO = 'settlement-docs';
const BRANCH = 'main';
const DIST = path.join(ROOT, 'dist');
const DRY = process.argv.includes('--dry-run');

function readToken() {
  for (const rel of ['work/.token', '.secrets/gh_token.txt']) {
    const f = path.join(WS, rel);
    if (fs.existsSync(f)) {
      const t = fs.readFileSync(f, 'utf8').trim();
      if (t) return t;
    }
  }
  throw new Error('GitHub token not found (work/.token or .secrets/gh_token.txt)');
}
const TOKEN = readToken();

async function api(method, p, body) {
  const res = await fetch(`https://api.github.com${p}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'settlement-batch-deploy',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

function collectFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(abs, base));
    else out.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function landing() {
  return fs.readFileSync(path.join(ROOT, 'deploy/index.html'));
}

const README_BLOCK = (repoPath) => `<!-- settlement-batch:start -->
## 新增：简化版「Excel → 批量结汇工作台」

按“业务只填一张 Excel，财务只用一个网页”的新要求，本仓库新增了独立的静态工作台（**原审核系统保持不变**）：

- 在线工作台：<https://globalvertical.github.io/settlement-docs/batch/>
- 空白 Excel 模板：[docs/batch/template.xlsx](docs/batch/template.xlsx)
- 填写示例：[docs/batch/example.xlsx](docs/batch/example.xlsx)
- 人民币 / 多笔示例：[docs/batch/example-cny.xlsx](docs/batch/example-cny.xlsx)
- 新工作台说明：[settlement-batch/README.md](https://github.com/globalvertical/settlement-docs/tree/main/settlement-batch)

流程：业务按收款台账填写 A:T（已删除“渠道发生运费（预估）”；U 列起为单证补充项；同一合同多笔款填《收款明细》；第 1 笔在 H/J + 手续费；运输方式必选）→ 财务上传一个或多个 Excel → 按每行“收款抬头”匹配四套卖方/账户 → 生成形式发票、销售合同、承诺书、款项性质确认书、装箱单和提单；**海运生成海运提单 B/L，空运生成 Air Waybill 空运提单**；人民币收款另加《跨境业务人民币结算收款说明》→ 预览/修改 → 按业务员批量导出 ZIP。合同/承诺书用含手续费金额，发票/确认书用不含手续费金额；支持多笔收款；**只生成 Word / Excel 原件，不生成 PDF；单证不带 Logo / 页眉**。网页完全在浏览器本地处理，无需登录或后端。
<!-- settlement-batch:end -->`;

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('dist not built; run npm run build first');
  const ref = await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`);
  const parent = ref.object.sha;
  console.log('head', parent);

  // all files currently tracked under docs/batch (for deleting stale files on redeploy)
  const treeRec = await api('GET', `/repos/${OWNER}/${REPO}/git/trees/${parent}?recursive=1`);
  const oldBatch = new Set(treeRec.tree.filter((x) => x.type === 'blob' && x.path.startsWith('docs/batch/')).map((x) => x.path));

  const files = collectFiles(DIST).map((f) => ({ ...f, remote: `docs/batch/${f.rel}` }));
  console.log('dist files', files.length);

  // Source mirror (for maintenance); build outputs / node_modules / QA artifacts are excluded.
  const srcFiles = [];
  for (const rel of ['README.md', 'package.json', 'package-lock.json', 'vite.config.js', 'index.html', '.gitignore']) {
    srcFiles.push({ abs: path.join(ROOT, rel), rel });
  }
  for (const dir of ['shared', 'src', 'tools', 'public', 'deploy']) {
    srcFiles.push(...collectFiles(path.join(ROOT, dir), ROOT).filter((f) => !/__pycache__|\.pyc$/.test(f.rel)));
  }
  const oldSource = new Set(treeRec.tree.filter((x) => x.type === 'blob' && x.path.startsWith('settlement-batch/')).map((x) => x.path));
  const entries = [];
  for (const f of [...files, ...srcFiles]) {
    const remote = f.remote || `settlement-batch/${f.rel}`;
    const content = fs.readFileSync(f.abs).toString('base64');
    if (DRY) {
      entries.push({ path: remote, mode: '100644', type: 'blob', sha: 'dryrun' });
      continue;
    }
    const blob = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, { content, encoding: 'base64' });
    entries.push({ path: remote, mode: '100644', type: 'blob', sha: blob.sha });
  }
  console.log('source files', srcFiles.length);
  const newPaths = new Set(entries.map((e) => e.path));
  const stale = [...oldBatch, ...oldSource].filter((p) => (p.startsWith('docs/batch/') || p.startsWith('settlement-batch/')) && !newPaths.has(p));
  if (stale.length) {
    console.log('deleting stale files', stale.length);
    for (const p of stale) entries.push({ path: p, mode: '100644', type: 'blob', sha: null });
  }

  // docs/index.html
  const idxBuf = landing().toString('base64');
  const idxBlob = DRY ? { sha: 'dryrun' } : await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, { content: idxBuf, encoding: 'base64' });
  entries.push({ path: 'docs/index.html', mode: '100644', type: 'blob', sha: idxBlob.sha });
  // .nojekyll for stable static hosting of the docs tree
  const njBlob = DRY ? { sha: 'dryrun' } : await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, { content: '', encoding: 'base64' });
  if (!treeRec.tree.some((x) => x.path === 'docs/.nojekyll')) entries.push({ path: 'docs/.nojekyll', mode: '100644', type: 'blob', sha: njBlob.sha });

  // README note
  const readmeMeta = await api('GET', `/repos/${OWNER}/${REPO}/contents/README.md`);
  const readmeText = Buffer.from(readmeMeta.content, 'base64').toString('utf8');
  const blockRe = /<!-- settlement-batch:start -->[\s\S]*?<!-- settlement-batch:end -->/;
  let nextReadme = null;
  if (blockRe.test(readmeText)) {
    const updated = readmeText.replace(blockRe, README_BLOCK());
    if (updated !== readmeText) nextReadme = updated;
  } else {
    const lines = readmeText.split('\n');
    const idx = lines.findIndex((l) => l.startsWith('# '));
    const at = idx >= 0 ? idx + 1 : 0;
    lines.splice(at, 0, '', README_BLOCK(), '');
    nextReadme = lines.join('\n');
  }
  if (nextReadme !== null) {
    const buf = Buffer.from(nextReadme, 'utf8').toString('base64');
    const blob = DRY ? { sha: 'dryrun' } : await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, { content: buf, encoding: 'base64' });
    entries.push({ path: 'README.md', mode: '100644', type: 'blob', sha: blob.sha });
  } else {
    console.log('README settlement-batch block already up to date');
  }

  if (DRY) {
    console.log('DRY RUN entries:', entries.length, 'batch files:', files.length, 'source files:', srcFiles.length, 'stale:', stale.length);
    return;
  }

  const tree = await api('POST', `/repos/${OWNER}/${REPO}/git/trees`, { base_tree: treeRec.sha, tree: entries });
  const commit = await api('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    message: 'feat(batch): remove optional channel freight field, derive air waybill rate from invoice amount',
    tree: tree.sha,
    parents: [parent],
  });
  await api('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
  console.log('commit', commit.sha);
  console.log('pages', `https://${OWNER}.github.io/${REPO}/batch/`);
  console.log('landing', `https://${OWNER}.github.io/${REPO}/`);
}

main().catch((e) => { console.error('DEPLOY FAILED:', e.message); process.exit(1); });
