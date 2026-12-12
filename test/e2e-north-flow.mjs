// 端到端核对：北坡详图两轮查看 + 完全按原顺序复跑 + 复核工作台手续流转。
// 运行：node /workspace/test/e2e-north-flow.mjs
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';

const baseURL = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const executablePath = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
const VISITS = 'bundle-audit-desk:route-visits';
const EVIDENCE = 'bundle-audit-desk:route-evidence-v1';
const CLAIMS = 'bundle-audit-desk:layout-claims-v1';

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.error(`  ✗ ${name} ${detail}`);
  }
}

const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

// 只统计北坡详图图片本体的实际下载（dev 的 ?import 是 Vite 模块封装，构建后为带哈希的 north-*.png）。
const northImageRequests = [];
page.on('request', request => {
  const url = new URL(request.url());
  const basename = url.pathname.split('/').pop();
  if (/^north.*\.png$/.test(basename) && url.search === '') {
    northImageRequests.push(request.url());
  }
});

await page.goto(`${baseURL}/desk.html`);
await page.evaluate(() => localStorage.clear());
await page.reload();

async function openNorthSection() {
  await page.getByRole('button', { name: '查看沿线剖面' }).click();
  await page.getByRole('button', { name: '查看北坡' }).click();
  await page.getByRole('button', { name: '打开高程详图' }).waitFor();
}
// 一次实际看图：打开详图并等图片真正显示，再收起。
async function viewChartOnce() {
  await page.getByRole('button', { name: '打开高程详图' }).click();
  await page.locator('.profile-detail img').waitFor();
  await page.getByRole('button', { name: '收起高程详图' }).click();
}
async function setWidth(width) {
  await page.setViewportSize({ width, height: width >= 900 ? 900 : 844 });
}
async function startCapture() {
  await page.getByRole('button', { name: '开始记录' }).click();
}
async function saveCapture() {
  await page.getByRole('button', { name: '保存本次测量' }).click();
  await page.getByText(/已保存/).waitFor();
}
async function readStorage(key) {
  return page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? '[]'), key);
}
async function records() { return readStorage(VISITS); }
async function evidenceRows() { return readStorage(EVIDENCE); }
async function claimRows() { return readStorage(CLAIMS); }
function chartViews(record) {
  return record.views
    .map((view, runIndex) => ({ ...view, runIndex }))
    .filter(view => view.view === '高程详图');
}

await openNorthSection();

// ---- 原测量：详图 390、1200、390，保存窗口在窄屏 ----
console.log('原测量（窄宽窄，保存于 390）');
await startCapture();
await viewChartOnce();
await setWidth(1200);
await viewChartOnce();
await setWidth(390);
await viewChartOnce();
await saveCapture();

let stored = await records();
check('保存了 1 笔原测量', stored.length === 1);
const original = stored[0];
check('原测量含三次详图查看', chartViews(original).length === 3);
check('原顺序视口为 390/1200/390',
  chartViews(original).map(v => v.viewportWidth).join(',') === '390,1200,390',
  chartViews(original).map(v => v.viewportWidth).join(','));
check('保存窗口在窄屏 390', original.viewport.startsWith('390 ×'));
check('每次查看都带实际视口与时间', original.views.every(v => v.viewportWidth && v.observedAt));
const originalChartIndices = chartViews(original).map(v => v.runIndex);

// ---- 复跑 B：详图 390、390、1200，保存窗口在窄屏 ----
console.log('复跑（窄窄宽，保存于 390）');
await page.getByRole('button', { name: '按此记录复跑' }).first().click();
await viewChartOnce();
await viewChartOnce();
await setWidth(1200);
await viewChartOnce();
await setWidth(390);
await saveCapture();

stored = await records();
check('共 2 笔测量，复跑挂在原测量下', stored.length === 2 && stored[0].previousId === original.id);
const rerunB = stored[0];
check('复跑顺序视口为 390/390/1200',
  chartViews(rerunB).map(v => v.viewportWidth).join(',') === '390,390,1200');
const verdict = await page.locator('#review-result').textContent();
check('访问复核仍只判顺序相同', verdict.includes('查看顺序与原记录一致'), verdict);

await page.getByRole('button', { name: '查看请求明细' }).first().click();
const detail = await page.locator('#review-result').textContent();
check('请求明细照常保留', detail.includes('本次测量明细') && detail.includes('查看顺序'));
check('明细含逐步骤视口对照', detail.includes('逐步骤视口对照') && detail.includes('视口不同，仅可作同尺寸对照'));
check('第二步被标为视口不同', detail.includes('第2步') && detail.includes('1200px') && detail.includes('390px'));

// ---- 完全按原顺序的复跑 C：详图 390、1200、390 ----
console.log('完全按原顺序的复跑（窄宽窄）');
await page.getByRole('button', { name: '按此记录复跑' }).first().click();
await viewChartOnce();
await setWidth(1200);
await viewChartOnce();
await setWidth(390);
await viewChartOnce();
await saveCapture();

stored = await records();
check('共 3 笔测量', stored.length === 3);
const rerunC = stored[0];
check('严格复跑视口为 390/1200/390',
  chartViews(rerunC).map(v => v.viewportWidth).join(',') === '390,1200,390');
check('两轮都从 390 开始',
  chartViews(original)[0].viewportWidth === 390
  && chartViews(rerunB)[0].viewportWidth === 390
  && chartViews(rerunC)[0].viewportWidth === 390);

check('同一张北坡详图全文只实际下载一次', northImageRequests.length === 1,
  `实际图片请求 ${northImageRequests.length} 次：${northImageRequests.join(' | ')}`);
// 重新打开验证走 blob 缓存而非网络。
await page.getByRole('button', { name: '打开高程详图' }).click();
await page.locator('.profile-detail img').waitFor();
const imgSrc = await page.locator('.profile-detail img').getAttribute('src');
check('重复打开走 blob 缓存而非网络', imgSrc.startsWith('blob:'), imgSrc);
await page.getByRole('button', { name: '收起高程详图' }).click();
check('缓存命中后图片下载仍只有一次', northImageRequests.length === 1);

// ---- 复核工作台：采用三笔测量各自的三次详图实见（共 9 次） ----
console.log('复核工作台采用实见');
for (const record of [original, rerunB, rerunC]) {
  await page.locator('[data-role="evidence-record"]').selectOption(record.id);
  const chartRows = page.locator('.evidence-row', { hasText: '高程详图' });
  const total = await chartRows.count();
  for (let i = 0; i < total; i += 1) {
    const button = chartRows.nth(i).getByRole('button', { name: '采用为实见' });
    if (await button.count()) await button.click();
  }
}
let evidence = await evidenceRows();
check('9 次详图实际查看全部采用为实见', evidence.length === 9, `got ${evidence.length}`);
check('每条实见带采用身份', evidence.every(row => row.identity.includes('第') && row.identity.includes('px')));
// 实见的采用身份只增不改：除 usages（挂接留痕）外，其余字段任何时候都不得变化。
const immutable = rows => rows.map(({ usages, ...rest }) => rest);
const identitySnapshot = JSON.stringify(immutable(evidence));
const findEvidence = (record, chartOrdinal) => {
  const runIndex = chartViews(record)[chartOrdinal].runIndex;
  return evidenceRows().then(rows => rows.find(r => r.recordId === record.id && r.runIndex === runIndex));
};

async function claimForm(originId, runIndex, purpose) {
  const form = page.locator('[data-role="claim-form"]');
  await form.locator('[name="origin"]').selectOption(originId);
  await form.locator('[name="step"]').selectOption(String(runIndex));
  await form.locator('[name="purpose"]').selectOption(purpose);
  await form.getByRole('button', { name: '领取' }).click();
}
// 卡片按领取先后渲染，最新领取在最后一张；.last() 随重渲染动态定位。
const latestCard = () => page.locator('.claim-card').last();
async function attach(observationId) {
  const card = latestCard();
  await card.locator('select').first().selectOption(observationId);
  await card.getByRole('button', { name: '挂接所选实见' }).click();
}

// ---- 值班人领取第二步详图（原 1200px）对应步骤复验，复跑 B 第二步是 390px ----
console.log('第二步对应步骤复验：复跑 B 窄屏不成立');
const step2RunIndex = originalChartIndices[1];
await claimForm(original.id, step2RunIndex, 'corresponding');
let card = latestCard();
check('新领取为办理中', (await card.getAttribute('data-status')) === 'open');
const bStep2 = await findEvidence(rerunB, 1);
await attach(bStep2.id);
card = latestCard();
const checkText = await card.textContent();
check('看得出只支持同尺寸对照而非对应步骤',
  checkText.includes('不能支持对应步骤') && checkText.includes('视口不符') && checkText.includes('只能做同尺寸对照'));
await card.getByRole('button', { name: '办结对应步骤复验' }).click();
check('窄屏对照不能办结对应步骤',
  (await page.locator('[data-role="workbench-status"]').textContent()).includes('窄屏对照不能替代'));
await card.getByRole('button', { name: '标记等待有效实见' }).click();
check('可标记等待原顺序有效实见', (await latestCard().getAttribute('data-status')) === 'waiting');

// ---- 改办窄屏对照：原第二步释放，需重新领取 ----
console.log('改办同尺寸对照，释放第二步');
card = latestCard();
await card.getByRole('button', { name: '改办同尺寸对照（释放本步骤）' }).click();
card = latestCard();
check('领取变为 released 且用途改为 same-size',
  (await card.getAttribute('data-status')) === 'released'
  && (await card.getAttribute('data-purpose')) === 'same-size');
const switched = (await claimRows())[0];
check('切换用途没有复写已采用观察的采用身份',
  JSON.stringify(immutable(await evidenceRows())) === identitySnapshot);
check('改办后原挂接实见的采用身份仍在',
  (await evidenceRows()).some(r => r.usages.includes(switched.id)));

// ---- 另领一笔窄屏对照：原第三次窄屏 + 复跑 B 第二次窄屏 ----
console.log('单独领取窄屏布局对照');
const step3RunIndex = originalChartIndices[2];
await claimForm(original.id, step3RunIndex, 'same-size');
const origStep3 = await findEvidence(original, 2);
const bStep2Again = await findEvidence(rerunB, 1);
await attach(origStep3.id);
await attach(bStep2Again.id);
const narrowText = await latestCard().textContent();
check('窄屏对照识别出 390px 组两笔测量',
  narrowText.includes('390px 视口组') && narrowText.includes('满足同尺寸对照'));
await latestCard().getByRole('button', { name: '办结同尺寸对照' }).click();
check('窄屏对照可独立办结', (await latestCard().getAttribute('data-status')) === 'done');

// ---- 交接台账：第二步详图仍需复验，原领取已改办 ----
let ledger = await page.locator('[data-ledger-step]').allInnerTexts();
const chartLedgerRows = ledger.filter(row => row.includes('高程详图'));
const step2Row = chartLedgerRows[1];
check('交接台账显示第二步仍需复验、原领取已改办',
  step2Row.includes('仍需复验') && step2Row.includes('原领取已改办，需重新领取'), step2Row);
check('台账第二步显示原视口 1200px', step2Row.includes('1200px'), step2Row);

// ---- 严格复跑 C 的第二步宽屏：同位置同视口，才能办结对应步骤 ----
console.log('严格复跑 C 支持第二步对应步骤复验');
await claimForm(original.id, step2RunIndex, 'corresponding');
const cStep2 = await findEvidence(rerunC, 1);
await attach(cStep2.id);
const okText = await latestCard().textContent();
check('同位置同视口复跑被认定支持对应步骤', okText.includes('支持对应步骤'));
await latestCard().getByRole('button', { name: '办结对应步骤复验' }).click();
check('对应步骤复验成功办结', (await latestCard().getAttribute('data-status')) === 'done');

ledger = await page.locator('[data-ledger-step]').allInnerTexts();
const step2Final = ledger.filter(row => row.includes('高程详图'))[1];
check('台账更新为第二步已复验', step2Final.includes('已完成'), step2Final);
check('窄屏对照没有替对应步骤销账：其余详图步骤仍需复验',
  ledger.filter(row => row.includes('高程详图')).filter(row => row.includes('仍需复验')).length === 2);

// 最终再确认实见的采用身份全程只增不改（usages 允许追加挂接留痕）
check('全部实见最终仍为 9 条且身份未变',
  (await evidenceRows()).length === 9
  && JSON.stringify(immutable(await evidenceRows())) === identitySnapshot);

await browser.close();
if (failures) {
  console.error(`\n${failures} 项核对失败`);
  process.exit(1);
}
console.log('\n全部核对通过');
