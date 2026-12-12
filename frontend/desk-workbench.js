// 复核工作台：实见采用、布局复验领取与交接台账的界面。
// 与既有“访问测量/访问复核”并列，不改变其查询与回放行为。
import {
  adoptObservation,
  attachEvidence,
  buildStepLedger,
  closeCorrespondingClaim,
  closeSameSizeClaim,
  correspondingChecks,
  createClaim,
  identityLabel,
  markWaiting,
  readClaims,
  readEvidence,
  recordKind,
  releaseToSameSize,
  sameSizeGroups,
} from './desk-evidence.js';
import { measurementsChangedEvent, readMeasurements as loadMeasurements } from './desk-measurements.js';

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function purposeText(purpose) {
  return purpose === 'corresponding' ? '对应步骤布局复验' : '同尺寸（窄屏）布局对照';
}

const statusText = {
  open: '办理中',
  waiting: '等待有效实见',
  done: '已办结',
  released: '已改办同尺寸对照，原步骤待重新领取',
};

// 重渲染时保留工作台当前选择，避免一次操作后面板跳回第一条。
const selected = { evidenceRecordId: null, originRecordId: null };

export function createReviewWorkbench() {
  const root = document.querySelector('#review-workbench');
  if (!root) return;
  const status = root.querySelector('[data-role="workbench-status"]');

  function setStatus(message) {
    status.textContent = message;
  }

  function run(action) {
    try {
      action();
      render();
    } catch (error) {
      setStatus(error.message);
    }
  }

  // ---- 实见采用：从每笔测量的每次实际查看中采用 ----
  function renderAdoption() {
    const box = root.querySelector('[data-role="adoption"]');
    const records = loadMeasurements();
    if (!records.length) {
      box.replaceChildren(el('p', '还没有保存的测量，先在上方完成访问测量或复跑'));
      return;
    }
    const select = document.createElement('select');
    select.dataset.role = 'evidence-record';
    select.replaceChildren(...records.map(record =>
      new Option(`${recordKind(record)} ${record.id.slice(0, 8)} · ${record.views.length} 次查看 · 保存于 ${record.viewport}`, record.id)));
    if (records.some(record => record.id === selected.evidenceRecordId)) {
      select.value = selected.evidenceRecordId;
    } else {
      selected.evidenceRecordId = select.value;
    }
    const list = el('div');

    function renderViews() {
      const record = records.find(item => item.id === select.value);
      if (!record) return;
      if (!record.views.length) {
        list.replaceChildren(el('p', '该笔测量没有成功查看的内容'));
        return;
      }
      const adopted = readEvidence();
      const rows = record.views.map((view, runIndex) => {
        const row = el('div');
        row.className = 'evidence-row';
        row.dataset.runIndex = String(runIndex);
        const width = view.viewportWidth ? `${view.viewportWidth}px × ${view.viewportHeight}px` : '视口未记录（旧测量）';
        row.append(el('span', `${identityLabel(record, runIndex)}（${view.section} ${view.view}，实际视口 ${width}）`));
        const already = adopted.find(item => item.recordId === record.id && item.runIndex === runIndex);
        const button = el('button', already ? '已采用' : '采用为实见');
        button.type = 'button';
        button.disabled = Boolean(already) || !view.viewportWidth;
        if (!view.viewportWidth) button.textContent = '缺少视口，不能采用';
        button.addEventListener('click', () => run(() => {
          adoptObservation(record, runIndex);
          setStatus('已采用该次实际查看为实见');
        }));
        row.append(button);
        return row;
      });
      list.replaceChildren(...rows);
    }

    select.addEventListener('change', () => {
      selected.evidenceRecordId = select.value;
      renderViews();
    });
    box.replaceChildren(el('h3', '采用实际查看证据'), select, list);
    renderViews();
  }

  // ---- 已采用实见：采用身份与已挂接的手续，永不被复写 ----
  function renderAdopted() {
    const box = root.querySelector('[data-role="adopted"]');
    const evidence = readEvidence();
    if (!evidence.length) {
      box.replaceChildren(el('p', '尚无已采用实见'));
      return;
    }
    const claims = readClaims();
    const rows = evidence.map(observation => {
      const row = el('div');
      row.className = 'evidence-row';
      row.dataset.observationId = observation.id;
      const usages = observation.usages
        .map(id => claims.find(claim => claim.id === id))
        .filter(Boolean)
        .map(claim => purposeText(claim.purpose) + (claim.status === 'released' ? '（已改办）' : ''));
      row.append(el('span', `${observation.identity} · ${observation.section} ${observation.view} · 用于：${usages.join('、') || '尚未挂接手续'}`));
      return row;
    });
    box.replaceChildren(el('h3', '已采用实见（只增不改）'), ...rows);
  }

  // ---- 领取布局复验手续 ----
  function renderClaimForm() {
    const form = root.querySelector('[data-role="claim-form"]');
    const records = loadMeasurements();
    const originSelect = form.querySelector('[name="origin"]');
    const stepSelect = form.querySelector('[name="step"]');

    originSelect.replaceChildren(...records.map(record =>
      new Option(`${recordKind(record)} ${record.id.slice(0, 8)} · ${record.views.length} 次查看`, record.id)));
    if (records.some(record => record.id === selected.originRecordId)) {
      originSelect.value = selected.originRecordId;
    } else {
      selected.originRecordId = originSelect.value;
    }

    function syncSteps() {
      const record = records.find(item => item.id === originSelect.value);
      const previousStep = stepSelect.value;
      stepSelect.replaceChildren(...(record?.views ?? []).map((view, index) =>
        new Option(`第${index + 1}次查看 · ${view.viewportWidth ?? '?'}px · ${view.section} ${view.view}`, String(index))));
      if ([...stepSelect.options].some(option => option.value === previousStep)) {
        stepSelect.value = previousStep;
      }
    }
    originSelect.addEventListener('change', () => {
      selected.originRecordId = originSelect.value;
      syncSteps();
    });
    syncSteps();

    form.onsubmit = event => {
      event.preventDefault();
      const fields = new FormData(form);
      run(() => {
        createClaim({
          originRecordId: fields.get('origin'),
          stepIndex: Number(fields.get('step')),
          purpose: fields.get('purpose'),
          operator: fields.get('operator'),
        });
        setStatus('已领取，可在下方挂接实见');
      });
    };
  }

  function evidenceOptions() {
    return readEvidence().map(observation => new Option(observation.identity, observation.id));
  }

  function renderChecks(claim, records) {
    const wrap = el('div');
    if (!claim.evidenceIds.length) {
      wrap.append(el('p', '尚未挂接实见'));
      return wrap;
    }
    if (claim.purpose === 'corresponding') {
      const checks = correspondingChecks(claim, records, readEvidence());
      const items = checks.map(({ observation, ok, problems }) => {
        const item = el('li', `${ok ? '支持对应步骤：' : '不能支持对应步骤：'}${observation.identity}`);
        if (!ok) {
          item.append(el('ul', undefined));
          item.lastChild.replaceChildren(...problems.map(problem => el('li', problem)));
        }
        return item;
      });
      wrap.append(el('p', '比较结论（看得出是对应步骤还是仅同尺寸对照）：'), el('ol', undefined));
      wrap.lastChild.replaceChildren(...items);
    } else {
      const groups = sameSizeGroups(claim, readEvidence());
      const items = groups.map(group => el(
        'li',
        `${group.width}px 视口组：${group.observations.length} 次实见，来自 ${new Set(group.observations.map(item => item.recordId)).size} 笔测量`
          + `（${group.ok ? '满足同尺寸对照' : '不足两笔测量，暂不能对照'}）`,
      ));
      wrap.append(el('p', '同尺寸对照分组：'), el('ul', undefined));
      wrap.lastChild.replaceChildren(...items);
    }
    return wrap;
  }

  function renderClaims() {
    const box = root.querySelector('[data-role="claims"]');
    const records = loadMeasurements();
    const claims = readClaims().slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!claims.length) {
      box.replaceChildren(el('p', '尚无领取记录'));
      return;
    }
    const cards = claims.map(claim => {
      const card = el('article');
      card.className = 'claim-card';
      card.dataset.claimId = claim.id;
      card.dataset.purpose = claim.purpose;
      card.dataset.status = claim.status;
      const origin = records.find(record => record.id === claim.originRecordId);
      const originWidth = origin?.views?.[claim.stepIndex]?.viewportWidth;
      card.append(el('h4', `${purposeText(claim.purpose)} · ${statusText[claim.status]}`));
      card.append(el('p', `基准：${origin ? recordKind(origin) + ' ' + origin.id.slice(0, 8) : '原记录已删除'} · 第${claim.stepIndex + 1}步`
        + (originWidth ? ` · 原视口 ${originWidth}px` : '')));
      card.append(renderChecks(claim, records));

      const editable = claim.status !== 'done' && claim.status !== 'released';
      if (editable) {
        const attachForm = document.createElement('form');
        const select = document.createElement('select');
        select.name = 'observation';
        select.replaceChildren(...evidenceOptions());
        const attach = el('button', '挂接所选实见');
        attach.type = 'submit';
        attach.disabled = !readEvidence().length;
        attachForm.append(select, attach);
        attachForm.addEventListener('submit', event => {
          event.preventDefault();
          run(() => {
            attachEvidence(claim.id, new FormData(attachForm).get('observation'));
            setStatus('实见已挂接，采用身份保持不变');
          });
        });
        card.append(attachForm);

        const actions = el('div');
        if (claim.purpose === 'corresponding') {
          const close = el('button', '办结对应步骤复验');
          close.type = 'button';
          close.addEventListener('click', () => run(() => {
            closeCorrespondingClaim(claim.id, records);
            setStatus('对应步骤复验已办结');
          }));
          const wait = el('button', '标记等待有效实见');
          wait.type = 'button';
          wait.addEventListener('click', () => run(() => {
            markWaiting(claim.id, '等待按原顺序、同位置同视口的复跑实见');
            setStatus('已标记等待；可另领同尺寸对照，不能以此办结本步骤');
          }));
          const switchUse = el('button', '改办同尺寸对照（释放本步骤）');
          switchUse.type = 'button';
          switchUse.addEventListener('click', () => run(() => {
            releaseToSameSize(claim.id);
            setStatus('当前领取已改办窄屏对照，原步骤需重新领取；已采用的实见保留');
          }));
          actions.append(close, wait, switchUse);
        } else {
          const close = el('button', '办结同尺寸对照');
          close.type = 'button';
          close.addEventListener('click', () => run(() => {
            closeSameSizeClaim(claim.id);
            setStatus('同尺寸对照已办结（不替代任何对应步骤复验）');
          }));
          actions.append(close);
        }
        card.append(actions);
      }

      const history = el('ul');
      history.className = 'claim-history';
      history.replaceChildren(...claim.history.map(item => el('li', `${item.at.replace('T', ' ').slice(0, 19)} · ${item.text}`)));
      card.append(el('details', undefined), card.lastChild);
      card.lastChild.append(el('summary', '手续留痕'), history);
      return card;
    });
    box.replaceChildren(el('h3', '已领取的布局复验手续'), ...cards);
  }

  // ---- 交接台账：哪些步骤仍需复验、由哪笔手续负责 ----
  function renderLedger() {
    const box = root.querySelector('[data-role="ledger"]');
    const records = loadMeasurements();
    const rows = buildStepLedger(records);
    if (!rows.length) {
      box.replaceChildren(el('p', '尚无原测量可建台账'));
      return;
    }
    const table = document.createElement('table');
    table.className = 'ledger-table';
    const head = el('tr');
    head.replaceChildren(...['原测量', '步骤', '实际视口', '是否仍需复验', '状态', '负责手续'].map(text => el('th', text)));
    const thead = el('thead');
    thead.append(head);
    const body = el('tbody');
    body.replaceChildren(...rows.map(row => {
      const tr = el('tr');
      tr.dataset.ledgerStep = `${row.originId}:${row.stepIndex}`;
      const origin = records.find(record => record.id === row.originId);
      const cells = [
        origin ? `${recordKind(origin)} ${origin.id.slice(0, 8)}` : row.originId.slice(0, 8),
        `第${row.stepIndex + 1}次 · ${row.view.section} ${row.view.view}`,
        row.view.viewportWidth ? `${row.view.viewportWidth}px` : '未记录',
        row.needsVerification ? '仍需复验' : '已完成',
        row.status,
        row.responsibleClaimId ? row.responsibleClaimId.slice(0, 8) : '—',
      ].map(text => el('td', text));
      tr.replaceChildren(...cells);
      return tr;
    }));
    table.replaceChildren(thead, body);
    box.replaceChildren(el('h3', '交接台账（步骤复验状态与负责手续）'), table);
  }

  function render() {
    renderAdoption();
    renderAdopted();
    renderClaimForm();
    renderClaims();
    renderLedger();
  }

  window.addEventListener(measurementsChangedEvent, render);
  render();
}
