// 复核工作台的数据层：实见证据与布局复验领取（手续）。
// 实见一旦采用即只增不改，切换领取用途不会复写任何已采用的观察。

const evidenceKey = 'bundle-audit-desk:route-evidence-v1';
const claimKey = 'bundle-audit-desk:layout-claims-v1';

function readRows(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeRows(key, rows) {
  localStorage.setItem(key, JSON.stringify(rows));
}

function shortId(id) {
  return String(id).slice(0, 8);
}

export function recordKind(record) {
  return record?.previousId ? '复跑' : '原测量';
}

export function identityLabel(record, runIndex) {
  const view = record.views[runIndex];
  const width = view?.viewportWidth ? `${view.viewportWidth}px` : '视口未知';
  return `${recordKind(record)} ${shortId(record.id)} · 第${runIndex + 1}次查看 · ${width}`;
}

export function readEvidence() {
  return readRows(evidenceKey);
}

export function readClaims() {
  return readRows(claimKey);
}

// 采用某笔测量的某一次实际查看作为实见。同一 (recordId, runIndex) 只采用一次，
// 重复采用直接返回既有行，绝不覆盖。
export function adoptObservation(record, runIndex) {
  const view = record.views?.[runIndex];
  if (!view) throw new Error('该次查看不存在，无法采用');
  if (!view.viewportWidth) throw new Error('该次查看缺少实际视口记录，不能作为实见');
  const rows = readRows(evidenceKey);
  const existing = rows.find(row => row.recordId === record.id && row.runIndex === runIndex);
  if (existing) return existing;
  const observation = {
    id: crypto.randomUUID(),
    recordId: record.id,
    runIndex,
    kind: recordKind(record),
    section: view.section,
    view: view.view,
    viewportWidth: view.viewportWidth,
    viewportHeight: view.viewportHeight,
    identity: identityLabel(record, runIndex),
    adoptedAt: new Date().toISOString(),
    usages: [],
  };
  rows.push(observation);
  writeRows(evidenceKey, rows);
  return observation;
}

function nowText() {
  return new Date().toISOString();
}

// purpose: 'corresponding' 对应步骤布局复验；'same-size' 同尺寸（窄屏）布局对照
export function createClaim({ originRecordId, stepIndex, purpose, operator }) {
  if (!['corresponding', 'same-size'].includes(purpose)) {
    throw new Error('领取用途不明确');
  }
  const claims = readClaims(claimKey);
  if (purpose === 'corresponding') {
    const conflict = claims.find(claim =>
      claim.originRecordId === originRecordId
      && claim.stepIndex === stepIndex
      && claim.purpose === 'corresponding'
      && claim.status !== 'released'
      && claim.status !== 'done');
    if (conflict) throw new Error('该步骤已有进行中的对应步骤复验领取');
  }
  const claim = {
    id: crypto.randomUUID(),
    originRecordId,
    stepIndex,
    purpose,
    operator: operator?.trim() || '值班人',
    // open 办理中 / waiting 等待有效实见 / done 已办结 / released 已改办，原步骤需重新领取
    status: 'open',
    evidenceIds: [],
    history: [{
      at: nowText(),
      text: `${operator?.trim() || '值班人'} 领取：${purpose === 'corresponding' ? '对应步骤布局复验' : '同尺寸布局对照'}`,
    }],
    createdAt: nowText(),
  };
  claims.push(claim);
  writeRows(claimKey, claims);
  return claim;
}

function loadClaim(claimId) {
  const claims = readRows(claimKey);
  const claim = claims.find(item => item.id === claimId);
  if (!claim) throw new Error('领取记录不存在');
  return { claims, claim };
}

// 把已采用的实见挂到领取下。实见行本身只追加 usage，不被改写。
export function attachEvidence(claimId, observationId) {
  const { claims, claim } = loadClaim(claimId);
  if (claim.status === 'done') throw new Error('该领取已办结，不能再挂实见');
  const evidence = readRows(evidenceKey);
  const observation = evidence.find(item => item.id === observationId);
  if (!observation) throw new Error('实见不存在或尚未采用');
  if (!claim.evidenceIds.includes(observationId)) {
    claim.evidenceIds = [...claim.evidenceIds, observationId];
    claim.history = [...claim.history, { at: nowText(), text: `挂接实见：${observation.identity}` }];
  }
  if (!observation.usages.includes(claimId)) {
    observation.usages = [...observation.usages, claimId];
  }
  writeRows(claimKey, claims);
  writeRows(evidenceKey, evidence);
  return claim;
}

export function markWaiting(claimId, note) {
  const { claims, claim } = loadClaim(claimId);
  if (claim.status === 'done') throw new Error('该领取已办结');
  claim.status = 'waiting';
  claim.history = [...claim.history, {
    at: nowText(),
    text: `等待有效实见：${note?.trim() || '现有实见不满足同位置同视口要求'}`,
  }];
  writeRows(claimKey, claims);
  return claim;
}

// 把对应步骤复验改办为同尺寸对照：原步骤释放，需要有人重新领取。
// 已挂接的实见一行不动，只在历史里留痕。
export function releaseToSameSize(claimId) {
  const { claims, claim } = loadClaim(claimId);
  if (claim.purpose !== 'corresponding') throw new Error('只有对应步骤复验可以改办同尺寸对照');
  if (claim.status === 'done') throw new Error('该领取已办结');
  claim.purpose = 'same-size';
  claim.status = 'released';
  claim.history = [...claim.history, {
    at: nowText(),
    text: '改办同尺寸布局对照；原对应步骤释放，需重新领取。已采用实见保留不动',
  }];
  writeRows(claimKey, claims);
  return claim;
}

export function isDerivedFrom(record, originId, records) {
  let current = record;
  const guard = new Set();
  while (current && !guard.has(current.id)) {
    guard.add(current.id);
    if (current.previousId === originId) return true;
    current = records.find(item => item.id === current.previousId);
  }
  return false;
}

function usedObservations(claim, evidence) {
  return claim.evidenceIds
    .map(id => evidence.find(item => item.id === id))
    .filter(Boolean);
}

// 对应步骤的有效实见：必须来自另一次复跑、同一查看位置、同一实际视口。
export function correspondingMatches(claim, records, evidence) {
  const origin = records.find(record => record.id === claim.originRecordId);
  const originView = origin?.views?.[claim.stepIndex];
  if (!originView) return [];
  return usedObservations(claim, evidence).filter(observation => {
    const source = records.find(record => record.id === observation.recordId);
    return observation.recordId !== origin.id
      && source
      && isDerivedFrom(source, origin.id, records)
      && observation.runIndex === claim.stepIndex
      && observation.section === originView.section
      && observation.view === originView.view
      && observation.viewportWidth === originView.viewportWidth;
  });
}

// 逐条说明挂接实见为什么能/不能支持对应步骤。
export function correspondingChecks(claim, records, evidence) {
  const origin = records.find(record => record.id === claim.originRecordId);
  const originView = origin?.views?.[claim.stepIndex];
  if (!origin || !originView) {
    return usedObservations(claim, evidence).map(observation => ({
      observation,
      ok: false,
      problems: ['基准原测量或对应步骤已不存在，无法核对对应步骤关系'],
    }));
  }
  return usedObservations(claim, evidence).map(observation => {
    const source = records.find(record => record.id === observation.recordId);
    const problems = [];
    if (observation.recordId === origin?.id) problems.push('是原测量自身的观察，不是另一次复跑');
    else if (!source || !isDerivedFrom(source, origin.id, records)) problems.push('不是该原测量派生的复跑');
    if (originView && observation.runIndex !== claim.stepIndex) {
      problems.push(`查看位置不符：实见为第${observation.runIndex + 1}次，要求第${claim.stepIndex + 1}次`);
    }
    if (originView && observation.viewportWidth !== originView.viewportWidth) {
      problems.push(`视口不符：实见 ${observation.viewportWidth}px，原步骤为 ${originView.viewportWidth}px，只能做同尺寸对照`);
    }
    return { observation, ok: problems.length === 0, problems };
  });
}

// 同尺寸对照：按视口宽度分组，同组内有来自两笔不同测量的实见才成立。
export function sameSizeGroups(claim, evidence) {
  const groups = new Map();
  for (const observation of usedObservations(claim, evidence)) {
    const group = groups.get(observation.viewportWidth) ?? [];
    group.push(observation);
    groups.set(observation.viewportWidth, group);
  }
  return [...groups.entries()].map(([width, observations]) => ({
    width,
    observations,
    ok: new Set(observations.map(item => item.recordId)).size >= 2,
  }));
}

export function closeCorrespondingClaim(claimId, records) {
  const { claims, claim } = loadClaim(claimId);
  if (claim.purpose !== 'corresponding') throw new Error('该领取不是对应步骤复验');
  if (claim.status === 'done') return claim;
  const matches = correspondingMatches(claim, records, readRows(evidenceKey));
  if (!matches.length) {
    throw new Error('只有同位置同视口的另一次复跑实见才能办结对应步骤，窄屏对照不能替代');
  }
  claim.status = 'done';
  claim.history = [...claim.history, {
    at: nowText(),
    text: `对应步骤复验通过，依据复跑实见：${matches.map(item => item.identity).join('；')}`,
  }];
  writeRows(claimKey, claims);
  return claim;
}

export function closeSameSizeClaim(claimId) {
  const { claims, claim } = loadClaim(claimId);
  if (claim.purpose !== 'same-size') throw new Error('该领取不是同尺寸对照');
  if (claim.status === 'done') return claim;
  const groups = sameSizeGroups(claim, readRows(evidenceKey));
  const valid = groups.filter(group => group.ok);
  if (!valid.length) {
    throw new Error('需要两笔不同测量在同一视口宽度下的实见，才能完成同尺寸对照');
  }
  claim.status = 'done';
  claim.history = [...claim.history, {
    at: nowText(),
    text: `同尺寸对照完成：${valid.map(group => `${group.width}px 组 ${group.observations.length} 次实见`).join('；')}`,
  }];
  writeRows(claimKey, claims);
  return claim;
}

// 交接台账：每个原测量的每一步还需不需要复验、由哪笔手续负责。
export function buildStepLedger(records) {
  const claims = readRows(claimKey);
  const originals = records.filter(record => !record.previousId);
  return originals.flatMap(origin =>
    origin.views.map((view, stepIndex) => {
      const stepClaims = claims
        .filter(claim => claim.originRecordId === origin.id && claim.stepIndex === stepIndex)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const done = stepClaims.find(claim => claim.purpose === 'corresponding' && claim.status === 'done');
      const active = stepClaims.find(claim =>
        claim.purpose === 'corresponding' && claim.status !== 'done' && claim.status !== 'released');
      let status;
      if (done) status = '已复验';
      else if (active) status = active.status === 'waiting' ? '等待有效实见' : '复验办理中';
      else if (stepClaims.some(claim => claim.status === 'released')) status = '原领取已改办，需重新领取';
      else status = '待领取';
      return {
        originId: origin.id,
        stepIndex,
        view,
        needsVerification: !done,
        responsibleClaimId: active?.id ?? null,
        status,
        claims: stepClaims,
      };
    }));
}
