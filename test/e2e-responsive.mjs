import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';

const executablePath = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome';
const baseURL = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.goto(`${baseURL}/desk.html`);
await page.evaluate(() => localStorage.clear());
await page.reload();

await page.getByRole('button', { name: '查看沿线剖面' }).click();
await page.getByRole('button', { name: '查看北坡' }).click();
await page.getByRole('button', { name: '打开高程详图' }).click();
await page.locator('.profile-detail img').waitFor();

async function layout() {
  return page.evaluate(() => {
    const detail = document.querySelector('.profile-detail');
    const image = document.querySelector('.profile-detail img');
    const graphic = document.querySelector('.profile-detail div');
    const d = detail.getBoundingClientRect();
    const i = image.getBoundingClientRect();
    const g = graphic.getBoundingClientRect();
    return {
      display: getComputedStyle(detail).display,
      detailWidth: Math.round(d.width),
      imageTop: Math.round(i.top),
      imageWidth: Math.round(i.width),
      graphicTop: Math.round(g.top),
      stacked: g.top > d.top + 30,
    };
  });
}

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok ? '' : ' ' + detail}`);
  if (!ok) failures += 1;
};

const narrow = await layout();
console.log('390px 窄屏布局：', narrow);
check('窄屏为上下堆叠（flex column）', narrow.display === 'flex' && narrow.stacked);
check('窄屏详图占满看图区宽度', narrow.imageWidth <= narrow.detailWidth + 1 && narrow.imageWidth >= narrow.detailWidth - 2);

await page.setViewportSize({ width: 1200, height: 900 });
await page.locator('.profile-detail img').waitFor();
const wide = await layout();
console.log('1200px 宽屏布局：', wide);
check('宽屏切换为并排网格（grid）', wide.display === 'grid');
check('宽屏看图区与操作区并排（图形顶部与容器接近齐平）', !wide.stacked);
check('宽屏详图比窄屏更宽', wide.imageWidth > narrow.imageWidth, `${wide.imageWidth} vs ${narrow.imageWidth}`);

// 视口切回 390 后恢复堆叠，且没有新的图片请求。
let imageRequests = 0;
page.on('request', request => {
  const url = new URL(request.url());
  const basename = url.pathname.split('/').pop();
  if (/^north.*\.png$/.test(basename) && url.search === '') imageRequests += 1;
});
await page.setViewportSize({ width: 390, height: 844 });
const narrowAgain = await layout();
check('切回窄屏恢复堆叠', narrowAgain.display === 'flex' && narrowAgain.stacked);
check('视口切换不触发图片重新下载', imageRequests === 0, `got ${imageRequests}`);

// 其余页面仍可正常打开。
for (const path of ['/', '/audit-lab.html', '/chunk-trials.html']) {
  const response = await page.goto(`${baseURL}${path}`);
  check(`${path} 正常返回`, response.status() === 200);
}

await browser.close();
process.exit(failures ? 1 : 0);
