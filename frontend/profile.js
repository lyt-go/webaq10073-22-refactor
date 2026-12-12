const sections = [
  { name: '北坡', start: 116, finish: 238, load: () => import('./desk-segments/north.js') },
  { name: '山脊', start: 238, finish: 351, load: () => import('./desk-segments/ridge.js') },
  { name: '东谷', start: 351, finish: 127, load: () => import('./desk-segments/valley.js') },
];

// 同一文档内每张详图最多产生一次实际下载：取回的图转成 blob URL 缓存复用，
// 随后重复打开、在 390/1200 视口间切换都直接命中缓存，不再发起网络请求。
const chartBlobCache = new Map();

async function cachedChartUrl(url) {
  if (chartBlobCache.has(url)) return chartBlobCache.get(url);
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`详图读取失败：${response.status}`);
  const blobUrl = URL.createObjectURL(await response.blob());
  chartBlobCache.set(url, blobUrl);
  return blobUrl;
}

function textElement(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function action(text, run) {
  const button = textElement('button', text);
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
}

export function renderProfile(container, recordView) {
  const list = document.createElement('ol');
  const detail = document.createElement('div');
  detail.className = 'profile-detail';
  detail.setAttribute('aria-live', 'polite');

  for (const section of sections) {
    const row = textElement('li', `${section.name}：${section.start} 至 ${section.finish} 米 `);
    row.append(action(`查看${section.name}`, async () => {
      detail.replaceChildren(textElement('p', `正在读取${section.name}`));
      try {
        const { description, chart } = await section.load();
        const heading = textElement('h3', section.name);
        const summary = textElement('p', description);
        const graphic = document.createElement('div');
        const showChart = action('打开高程详图', () => {
          graphic.replaceChildren(textElement('p', `正在读取${section.name}高程详图`));
          // 同一详图在本文档内只下载一次，之后的打开都走 blob 缓存。
          cachedChartUrl(chart)
            .then(url => {
              const image = new Image();
              image.src = url;
              image.alt = `${section.name}高程详图`;
              image.dataset.chart = chart;
              image.addEventListener('load', () => recordView({ section: section.name, view: '高程详图' }));
              image.addEventListener('error', () => {
                graphic.replaceChildren(textElement('p', '高程详图暂时无法读取'));
              });
              graphic.replaceChildren(image);
            })
            .catch(() => {
              graphic.replaceChildren(textElement('p', '高程详图暂时无法读取'));
            });
        });
        const closeChart = action('收起高程详图', () => graphic.replaceChildren());
        detail.replaceChildren(heading, summary, showChart, closeChart, graphic);
        recordView({ section: section.name, view: '路段概要' });
      } catch {
        detail.replaceChildren(textElement('p', `${section.name}暂时无法读取`));
      }
    }));
    list.append(row);
  }
  container.replaceChildren(list, detail);
}
