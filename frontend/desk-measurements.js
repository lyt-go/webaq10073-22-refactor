const storageKey = 'bundle-audit-desk:route-visits';

export const measurementsChangedEvent = 'route-measurements-changed';

function loadRecords() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function buildElement(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function readResources(startedAt) {
  return performance.getEntriesByType('resource')
    .filter(entry => entry.startTime >= startedAt)
    .map(entry => ({
      path: new URL(entry.name).pathname,
      kind: entry.initiatorType,
      startedAt: Math.round(entry.startTime - startedAt),
      elapsed: Math.round(entry.duration),
      bytes: entry.transferSize,
    }));
}

// 逐次查看的视口对照：只展示每一步的实际宽窄是否对齐，不改变访问复核只判顺序的结论。
function showViewportComparison(previous, views) {
  if (!previous?.views?.length) return null;
  const lines = previous.views.map((view, index) => {
    const current = views[index];
    if (!current) return buildElement('li', `第${index + 1}步 ${view.section} ${view.view}：复跑缺少该次查看`);
    const widthText = item => (item.viewportWidth ? `${item.viewportWidth}px` : '视口未知');
    const aligned = current.viewportWidth === view.viewportWidth;
    return buildElement(
      'li',
      `第${index + 1}步 ${view.section} ${view.view}：原测量 ${widthText(view)}，复跑 ${widthText(current)}`
        + `（${aligned ? '同视口，可作对应步骤比较' : '视口不同，仅可作同尺寸对照'}）`,
    );
  });
  const body = document.createElement('ol');
  body.replaceChildren(...lines);
  const wrap = document.createElement('div');
  wrap.append(buildElement('h4', '逐步骤视口对照'), body);
  return wrap;
}

export function createMeasurementPanel() {
  const start = document.querySelector('#capture-start');
  const stop = document.querySelector('#capture-stop');
  const status = document.querySelector('#capture-status');
  const measurements = document.querySelector('#measurements');
  const review = document.querySelector('#review-result');
  const layoutShifts = [];
  let capture = null;
  if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
    new PerformanceObserver(list => layoutShifts.push(...list.getEntries()))
      .observe({ type: 'layout-shift', buffered: true });
  }

  function showDetails(record) {
    const body = document.createElement('ol');
    for (const entry of record.resources) {
      body.append(buildElement('li', `${entry.path}：${entry.bytes} 字节，${entry.startedAt} ms 发出，耗时 ${entry.elapsed} ms`));
    }
    const order = record.views.map(view => `${view.section} ${view.view}`).join('、');
    const nodes = [
      buildElement('h3', '本次测量明细'),
      buildElement('p', `查看顺序：${order || '没有成功打开的内容'}`),
      buildElement('p', `保存视口：${record.viewport}`),
      buildElement('p', `布局位移：${record.shiftScore.toFixed(3)}`),
      body,
    ];
    if (record.previousId) {
      const previous = loadRecords().find(item => item.id === record.previousId);
      const comparison = showViewportComparison(previous, record.views);
      if (comparison) nodes.push(comparison);
    }
    review.replaceChildren(...nodes);
  }

  function showRecords() {
    const records = loadRecords();
    if (!records.length) {
      measurements.replaceChildren(buildElement('p', '还没有保存的测量'));
      return;
    }
    const rows = records.map(record => {
      const row = buildElement('div', `${record.viewport} · ${record.views.length} 次查看 · ${record.resources.length} 个资源 `);
      row.className = 'measurement-row';
      row.dataset.recordId = record.id;
      row.dataset.kind = record.previousId ? 'rerun' : 'original';
      const inspect = buildElement('button', '查看请求明细');
      inspect.type = 'button';
      inspect.addEventListener('click', () => showDetails(record));
      const repeat = buildElement('button', '按此记录复跑');
      repeat.type = 'button';
      repeat.addEventListener('click', () => begin(record));
      row.append(inspect, repeat);
      return row;
    });
    measurements.replaceChildren(...rows);
  }

  function begin(previous = null) {
    if (capture) return;
    capture = {
      startedAt: performance.now(),
      viewport: `${window.innerWidth} × ${window.innerHeight}`,
      views: [],
      previous,
    };
    start.disabled = true;
    stop.disabled = false;
    const order = previous?.views.map(view => `${view.section} ${view.view}`).join('、');
    status.textContent = previous ? `正在复跑。请按原次序查看：${order || '原测量没有成功查看'}` : '已开始记录，请操作路线';
  }

  start.addEventListener('click', () => begin());
  stop.addEventListener('click', () => {
    if (!capture) return;
    const { startedAt, viewport, views, previous } = capture;
    const record = {
      id: crypto.randomUUID(),
      previousId: previous?.id ?? null,
      viewport,
      views,
      resources: readResources(startedAt),
      shiftScore: layoutShifts.filter(entry => entry.startTime >= startedAt)
        .reduce((sum, entry) => sum + entry.value, 0),
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify([record, ...loadRecords()]));
    } catch {
      status.textContent = '测量未能保存，请释放本地存储空间后再试';
      return;
    }
    capture = null;
    start.disabled = false;
    stop.disabled = true;
    status.textContent = `已保存 ${record.resources.length} 个资源的测量`;
    if (previous) {
      // 访问复核仍只判查看顺序是否相同；视口差异在明细里逐步骤展示。
      const matches = JSON.stringify(previous.views.map(({ section, view }) => ({ section, view })))
        === JSON.stringify(views.map(({ section, view }) => ({ section, view })));
      review.textContent = matches ? '本次复跑查看顺序与原记录一致' : '本次复跑查看顺序与原记录不同';
    }
    showRecords();
    window.dispatchEvent(new CustomEvent(measurementsChangedEvent, { detail: { recordId: record.id } }));
  });

  showRecords();
  return {
    // 每次实际查看都记下当时的真实视口，作为复核工作台采用实见的依据。
    recordView: view => capture?.views.push({
      ...view,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      observedAt: new Date().toISOString(),
    }),
  };
}

export function readMeasurements() {
  return loadRecords();
}
