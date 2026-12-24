import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { parseWorkbook } from '../src/domain/parser.js';
import { buildZip } from '../src/domain/export.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WS = path.resolve(ROOT, '..');
const DEL = path.join(WS, 'deliverables');
const loader = async (rel) => new Uint8Array(fs.readFileSync(path.join(ROOT, 'public', rel)));

fs.mkdirSync(DEL, { recursive: true });

function parse(file) {
  const buf = fs.readFileSync(path.join(ROOT, file));
  return parseWorkbook(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), path.basename(file));
}

async function writeSampleZip(orders, name) {
  const z = await buildZip(orders, { loader, mode: 'batch' });
  fs.writeFileSync(path.join(DEL, name), z.data);
  console.log('sample', name, orders.length, 'orders', z.data.length);
}

const works = parse('public/example.xlsx');
const cny = parse('public/example-cny.xlsx');
const nine = parse('qa-input/batch-9.xlsx');
const li = nine.orders.filter((o) => o.sales_name === '李思');
await writeSampleZip(works.orders, '示例_四套参考单证_4单.zip');
await writeSampleZip(li, '示例_李思_2单_结汇资料.zip');
await writeSampleZip(cny.orders, '示例_人民币多笔_2单_结汇资料.zip');

for (const [src, dst] of [
  ['public/template.xlsx', '结汇资料业务信息表_模板.xlsx'],
  ['public/example.xlsx', '结汇资料业务信息表_填写示例.xlsx'],
  ['public/example-cny.xlsx', '结汇资料业务信息表_人民币多笔收款示例.xlsx'],
  ['README.md', '结汇资料批量工作台_使用说明.md'],
]) {
  try {
    fs.copyFileSync(path.join(ROOT, src), path.join(DEL, dst));
  } catch (err) {
    if (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES') {
      // A concurrently open WPS/Excel window can hold the old deliverable.
      // Keep a clearly versioned copy so the latest template is still usable.
      const versioned = dst.replace(/\.xlsx?$/i, '_v1.4.xlsx');
      fs.copyFileSync(path.join(ROOT, src), path.join(DEL, versioned));
      console.warn(`WARN: ${dst} is open/locked; wrote ${versioned} instead`);
    } else {
      throw err;
    }
  }
}

const shotDir = path.join(DEL, '结汇资料批量工作台_界面截图');
fs.rmSync(shotDir, { recursive: true, force: true });
fs.mkdirSync(shotDir, { recursive: true });
const shots = [
  ['01-landing.png', '01-工作台首页.png'],
  ['11-workspace-9.png', '02-批量工作台.png'],
  ['03-order-invoice.png', '03-单号预览与修改.png'],
  ['12-sales-modal.png', '04-按业务员批量导出.png'],
  ['20-cny-order.png', '05-人民币多笔收款.png'],
  ['22-cny-statement.png', '06-人民币收款说明.png'],
  ['23-fee-order.png', '07-手续费含不含.png'],
  ['16-multifile-order.png', '08-多文件合并.png'],
  ['24-air-waybill.png', '09-空运提单.png'],
];
for (const [src, dst] of shots) {
  const p = path.join(ROOT, 'qa-ui', src);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(shotDir, dst));
}

// Source + built dist (no node_modules, QA outputs, .tmp, QA inputs).
const zip = new JSZip();
const prefix = 'settlement-batch/';
const ignore = /(^|\/)(node_modules|__pycache__|qa-input|qa-output|qa-batch-out|qa-cny-out|qa-patch-out|qa-cny|qa-cny-pdf|qa-patch-pdf|qa-ui|\.tmp|deliverables)(\/|$)/;
function addTree(dir, relBase = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (ignore.test(rel)) continue;
    if (entry.isDirectory()) addTree(abs, rel);
    else zip.file(prefix + rel, fs.readFileSync(abs), { binary: true, date: new Date() });
  }
}
for (const file of ['README.md', 'package.json', 'package-lock.json', 'vite.config.js', 'index.html', '.gitignore']) {
  const p = path.join(ROOT, file);
  if (fs.existsSync(p)) zip.file(prefix + file, fs.readFileSync(p), { binary: true, date: new Date() });
}
for (const dir of ['shared', 'src', 'tools', 'public', 'deploy', 'dist']) {
  const p = path.join(ROOT, dir);
  if (fs.existsSync(p)) addTree(p, dir);
}
const srcZip = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
fs.writeFileSync(path.join(DEL, '结汇资料批量工作台_源码与构建.zip'), srcZip);
console.log('source+build zip bytes', srcZip.length, 'shots', fs.readdirSync(shotDir).length);
