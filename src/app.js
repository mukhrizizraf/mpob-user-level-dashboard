// MPOB Mandate Decision Studio · User level
// Reads the reviewed V3 snapshot embedded at build time and applies the V3 rules in model.js.
// Motion comes from motion.js: springs that start from the on-screen value and never block input.

const SNAP = JSON.parse(document.getElementById('mpob-snapshot').textContent);
const ING = JSON.parse(document.getElementById('mpob-ingredients').textContent);
const Q = SNAP.queries;

/* ── Snapshot check: refuse to run on an incomplete snapshot rather than show zeros ── */
const REQUIRED = {
  model_registry: ['modelStatus', 'dataThroughLabel'],
  decision_snapshot: ['period', 'mopsRmT', 'pmeRmT', 'fundRmMn', 'bslRateRmT', 'b30Authorised'],
  model_assumptions: ['fundSafetyMultiple', 'rolling12AvgB20DrawdownRmMn', 'b30GapThreshold', 'b15GapFloor', 'solvencyTarget', 'annualCpoProductionMt', 'savingsCaptureRate', 'seedCapitalRmMn', 'mcPaths'],
  rq1_monthly: ['period', 'mopsRmT', 'pmeRmT', 'cpoRmT'],
  rq1_coefficients: ['Variable', 'Coefficient'],
  rq1_breakeven: ['Brent (USD/bbl)', 'MOPS diesel (RM/t)', 'Break-even CPO (RM/t)'],
  rq1_apmbio_diagnostic: ['component', 'rmTonne'],
  rq2_scenarios_9m: ['Scenario', 'solvency_prob', 'p6_months'],
  rq2_scenarios_60m: ['Scenario', 'solvency_prob', 'p6_months'],
  rq2_capture: ['Scenario', 'Horizon (months)', 'Savings capture'],
  rq2_seed: ['Mandate', 'Scenario', 'Optimal F0 (RM mn)'],
  rq2_fund_grid: ['Case', 'Months', 'BSL', 'Capture', 'Seed', 'solvency_prob', 'p6_months'],
  rq3_financing: ['Instrument', 'Collection point'],
  rq3_bsl: ['BSL rate (RM/t)', 'Production scenario', 'Annual revenue (RM mn)'],
  rq4_summary: ['vol_b20', 'vol_b30', 'vol_dual', 'reduction_vs_b30', 'b30_months_share', 'switches_per_year'],
  rq4_map: ['CPO (RM/t)', 'Brent (USD/bbl)', 'Mandate', 'VG (RM/t)'],
  b30_impact: ['dimension', 'value'],
};
const NUMERIC = {
  decision_snapshot: ['mopsRmT', 'pmeRmT', 'fundRmMn', 'bslRateRmT'],
  model_assumptions: ['fundSafetyMultiple', 'rolling12AvgB20DrawdownRmMn', 'b30GapThreshold', 'b15GapFloor', 'solvencyTarget', 'annualCpoProductionMt', 'savingsCaptureRate', 'seedCapitalRmMn', 'mcPaths'],
};
function snapshotProblems(snap, extra = []) {
  const problems = [];
  const q = snap?.queries ?? {};
  for (const [id, fields] of Object.entries(REQUIRED)) {
    const rows = q[id]?.rows;
    if (!Array.isArray(rows) || !rows.length) { problems.push(`${id}: no rows`); continue; }
    const missing = fields.filter(f => rows.some(row => !(f in row)));
    if (missing.length) problems.push(`${id}: missing ${missing.join(', ')}`);
  }
  for (const [id, fields] of Object.entries(NUMERIC)) {
    const row = q[id]?.rows?.[0];
    if (row) fields.filter(f => !Number.isFinite(Number(row[f])) || row[f] === null || row[f] === '').forEach(f => problems.push(`${id}.${f}: not a number`));
  }
  const vars = (q.rq1_coefficients?.rows ?? []).map(r => r.Variable);
  ['const', 'cpo_lag1', 'meoh_rm', 'gly_rm'].filter(v => !vars.includes(v)).forEach(v => problems.push(`rq1_coefficients: no ${v}`));
  for (const h of ['9m', '60m']) for (const s of ['A', 'B', 'C', 'D', 'E'])
    if (!(q[`rq2_scenarios_${h}`]?.rows ?? []).some(r => String(r.Scenario).trim().startsWith(s))) problems.push(`rq2_scenarios_${h}: no case ${s}`);
  if (!(q.rq1_monthly?.rows?.length >= 2)) problems.push('rq1_monthly: fewer than two months');
  return problems.concat(extra);
}
const PROBLEMS = snapshotProblems(SNAP, [ING.methanol, ING.glycerol].every(Number.isFinite) ? [] : ['master inputs: methanol or glycerol missing']);
if (PROBLEMS.length) {
  document.getElementById('page').innerHTML = `<section class="failure" role="alert"><h1>Snapshot unavailable or incomplete</h1>
    <p>The page will not calculate results from an incomplete snapshot. Rebuild it from a reviewed snapshot.</p><ul>${PROBLEMS.map(p => `<li>${p}</li>`).join('')}</ul></section>`;
  throw new Error(`Snapshot incomplete: ${PROBLEMS.join('; ')}`);
}

const A = Q.model_assumptions.rows[0];
const BASE = Q.decision_snapshot.rows[0];
const META = Q.model_registry.rows[0];
const MONTHLY = Q.rq1_monthly.rows;
const COEF = Q.rq1_coefficients.rows;
const coef = key => num(COEF.find(row => row.Variable === key)?.Coefficient);
const diag = prefix => num(Q.rq1_apmbio_diagnostic.rows.find(row => String(row.component).startsWith(prefix))?.rmTonne);
const LATEST_CPO = num(MONTHLY.at(-1).cpoRmT);
const SAVINGS_ANNUAL = num(Q.rq3_financing.rows.find(row => row.Instrument === 'Subsidy savings')?.['Annual revenue (RM mn)']);
const BREAK_EVEN = Q.rq1_breakeven.rows.map(row => ({ brent: num(row['Brent (USD/bbl)']), mops: num(row['MOPS diesel (RM/t)']), cpo: num(row['Break-even CPO (RM/t)']) }));
const BASE_CAPTURE = num(A.savingsCaptureRate);
const SCENARIOS = ['A', 'B', 'C', 'D', 'E'];
const FIXED_EXPORT = num(Q.rq3_financing.rows.find(row => row.Instrument === 'Export-point levy')?.['Annual revenue (RM mn)']);
const FIXED_PROD = num(Q.rq3_financing.rows.find(row => row.Instrument === 'Production tax')?.['Annual revenue (RM mn)']);
const FIXED_RATE = num(Q.rq3_financing.rows.find(row => row.Instrument === 'Production tax')?.['Rate (RM/t)']);
const FUND_RATES = [...new Set(Q.rq2_fund_grid.rows.map(row => num(row.BSL)))].filter(v => v > 0).sort((a, b) => a - b);
const FUND_SEEDS = [...new Set(Q.rq2_fund_grid.rows.map(row => num(row.Seed)))].sort((a, b) => a - b);
const FUND_CAPTURES = Object.fromEntries(['9', '60'].map(h => [h, [...new Set(Q.rq2_fund_grid.rows.filter(row => String(row.Months) === h).map(row => num(row.Capture)))].sort((a, b) => a - b)]));
const SEED_ALL_AT_LIMIT = Q.rq2_seed.rows.every(row => num(row['Optimal F0 (RM mn)']) >= Math.max(...Q.rq2_seed.rows.map(r => num(r['Optimal F0 (RM mn)']))));
const CAPTURE_OPTIONS = [...new Set(['9', '60'].flatMap(h => FUND_CAPTURES[h]))].sort((a, b) => a - b);
const SEED_MAX = Math.max(...Q.rq2_seed.rows.map(row => num(row['Optimal F0 (RM mn)'])));
const RQ4 = Q.rq4_summary.rows[0];
const REDUCTION_VS_B20 = num(RQ4.vol_b20) === 0 ? 0 : (num(RQ4.vol_b20) - num(RQ4.vol_dual)) / num(RQ4.vol_b20);
const FUND_LIMIT = num(A.fundSafetyMultiple) * num(A.rolling12AvgB20DrawdownRmMn);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = period => { const [y, m] = String(period).split('-'); return MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${y}` : String(period); };
const SNAP_MONTH = monthLabel(BASE.period);
const DATA_THROUGH = monthLabel(META.dataThrough ?? META.dataThroughLabel);
const PROD_PERIOD = (() => { const [y, m] = String(BASE.period).split('-').map(Number); const k = y * 12 + m - 12; return `${MONTHS[k % 12]} ${Math.floor(k / 12)} to ${SNAP_MONTH}`; })();
const reduced = () => MOTION.reduce;

// Ingredient prices behind the fitted cost: CPO from the preceding month; methanol and glycerol are the
// reviewed master-workbook inputs for the snapshot month (not reverse-engineered from rounded terms).
const INGREDIENTS = { cpoLag: num(MONTHLY.at(-2).cpoRmT), methanol: num(ING.methanol), glycerol: num(ING.glycerol) };

const DEFAULTS = {
  mops: num(BASE.mopsRmT), pme: num(BASE.pmeRmT), fund: num(BASE.fundRmMn), bslRate: num(BASE.bslRateRmT),
  capture: BASE_CAPTURE, productionPct: 100, governmentSeed: num(A.seedCapitalRmMn), bslOn: true, b30Auth: String(BASE.b30Authorised) === 'true',
  pmeMode: 'latest', ...INGREDIENTS, brent: 100, scenario: 'A', horizon: '60',
};
const S = { ...DEFAULTS, dec: {}, tab: 'home', step: { home: 0, obj1: 0, obj3: 0, obj2: 0, obj4: 0, decision: 0 }, cause: 'commit' };

/* ── Scenario state: snapshot values, your edits, and Decision-page overrides ── */
// Inputs that change a result. Case, period and Brent choices only select saved results.
const SCENARIO_KEYS = ['mops', 'pmeMode', 'pme', 'cpoLag', 'methanol', 'glycerol', 'fund', 'bslRate', 'capture', 'productionPct', 'governmentSeed', 'bslOn', 'b30Auth'];
const FROM_SNAPSHOT = new Set(['mops', 'pme', 'fund', 'bslRate', 'bslOn', 'capture', 'governmentSeed', 'b30Auth', 'cpoLag', 'methanol', 'glycerol']);
const DEC_FROM = { mops: 'OBJ1', pme: 'OBJ1', fund: 'OBJ4', b30Auth: 'OBJ4', bslRate: 'OBJ2', capture: 'OBJ2' };
const LABEL = { mops: 'diesel price', pmeMode: 'cost method', pme: 'biodiesel cost', cpoLag: 'CPO price', methanol: 'methanol price', glycerol: 'glycerol price',
  fund: 'fund balance', bslRate: 'BSL rate', capture: 'savings share', productionPct: 'CPO production', governmentSeed: 'starting money', bslOn: 'BSL switch', b30Auth: 'B30 approval' };
const same = (a, b) => (typeof a === 'number' || typeof b === 'number') ? Math.abs(Number(a) - Number(b)) < 1e-9 : a === b;

const pmeNow = () => S.pmeMode === 'formula'
  ? fittedPme(COEF, { cpoLag: S.cpoLag, methanol: S.methanol, glycerol: S.glycerol })
  : S.pme;
const sharedControls = () => ({
  mops: S.mops, pme: pmeNow(), fund: S.fund, bslRate: S.bslOn ? S.bslRate : 0, capture: S.capture,
  productionPct: S.productionPct, governmentSeed: S.governmentSeed, b30Auth: S.b30Auth,
});
const decisionControls = () => ({ ...sharedControls(), ...S.dec });
const sharedEdits = () => SCENARIO_KEYS.filter(k => {
  if (['cpoLag', 'methanol', 'glycerol'].includes(k) && S.pmeMode !== 'formula') return false;
  if (k === 'pme' && S.pmeMode === 'formula') return false;
  return !same(S[k], DEFAULTS[k]);
});
const decEdits = () => Object.keys(S.dec);
const listWords = keys => { const w = keys.map(k => LABEL[k] ?? k); return w.length <= 3 ? w.join(', ') : `${w.slice(0, 3).join(', ')} and ${w.length - 3} more`; };

const bslNow = () => (S.bslOn ? S.bslRate : 0);
const fundIsDefault = () => same(bslNow(), DEFAULTS.bslRate) && same(S.capture, BASE_CAPTURE) && same(S.governmentSeed, DEFAULTS.governmentSeed);
// The default money mix reads the full saved run; any other mix reads the saved grid. Unsaved mixes come back with no row.
const fundPick = id => (fundIsDefault() ? selectRq2(Q, S.horizon, id, BASE_CAPTURE, BASE_CAPTURE) : selectFund(Q, S.horizon, id, bslNow(), S.capture, S.governmentSeed));
const gapWords = text => String(text).replace(/price gap/g, 'viability gap');
const fixedNow = c => FIXED_EXPORT + FIXED_PROD * num(c.productionPct) / 100;
const funding = c => fundingAmounts({ baseProductionMt: A.annualCpoProductionMt, productionPct: c.productionPct, bslRate: c.bslRate,
  savingsEstimate: SAVINGS_ANNUAL, savingsShare: c.capture, startingMoney: c.governmentSeed });

function compute() {
  const pme = pmeNow();
  const p = policyState({ mops: S.mops, pme, fund: S.fund, b30Auth: S.b30Auth }, A);
  const dc = decisionControls();
  return {
    pme, p, f: funding(sharedControls()), dc, dp: policyState(dc, A), df: funding(dc),
    be: BREAK_EVEN.find(row => row.brent === S.brent) ?? BREAK_EVEN[0],
    e: fundPick(S.scenario),
  };
}

/* ── Icons (24px line) ───────────────────────────────── */
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  pump: svg('M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M6.5 8h5M14 10h1.5a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3'),
  flask: svg('M9 3h6M10 3v6L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3M7.4 14h9.2'),
  scale: svg('M12 4v16M7 20h10M5 7h14M5 7l-3 6a3 3 0 0 0 6 0L5 7zM19 7l-3 6a3 3 0 0 0 6 0l-3-6z'),
  target: svg('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01M21 3l-9 9'),
  flag: svg('M5 21V4M5 4h12l-2.5 4L17 12H5'),
  cycle: svg('M4 12a8 8 0 0 1 14-5.3M20 3.5v4h-4M20 12a8 8 0 0 1-14 5.3M4 20.5v-4h4'),
  drop: svg('M12 3s6.5 6.6 6.5 11.2a6.5 6.5 0 0 1-13 0C5.5 9.6 12 3 12 3z'),
  calendar: svg('M4 6h16v15H4zM4 10.5h16M8.5 3v5M15.5 3v5'),
  percent: svg('M19 5 5 19M7 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'),
  shield: svg('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3zM8.5 12l2.5 2.5 4.5-5'),
  coins: svg('M12 10c3.9 0 7-1.3 7-3s-3.1-3-7-3-7 1.3-7 3 3.1 3 7 3zM5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5'),
  leaf: svg('M5 19C5 10.5 10.5 5 20 4c-.5 9.5-6 15-15 15zM5 19l8.5-8.5'),
  wallet: svg('M3 7.5h15a3 3 0 0 1 3 3V17a3 3 0 0 1-3 3H3V7.5zM3 7.5 14 4l1.6 3.5M16.5 14h.01'),
  bank: svg('M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18'),
  bars: svg('M5 20V11M11 20V5M17 20v-6M3 20h18'),
  stamp: svg('M9 3h6v5l3 3H6l3-3V3zM5 14h14v3H5zM7 21h10'),
  bolt: svg('M13 3 4 14h7l-1 7 9-11h-7l1-7z'),
  check: svg('M5 12.5l4.5 4.5L19 7.5'),
  chev: svg('M9 5l7 7-7 7'),
  chevL: svg('M15 5l-7 7 7 7'),
  palm: svg('M12 21v-9M12 12C9 8 5 8 3 10M12 12c3-4 7-4 9-2M12 12c-1-4-4-7-7-7M12 12c1-4 4-7 7-7M12 12c0-3 0-6 0-8'),
  replay: svg('M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4'),
  print: svg('M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z'),
};

/* ── Sliders and exact-value fields ──────────────────── */
const SL = {
  mops: { min: 1500, max: 6000, step: 0.01, fmt: v => rmT(v, 2) },
  pme: { min: 1500, max: 6000, step: 0.01, fmt: v => rmT(v, 2) },
  cpoLag: { min: 1000, max: 8000, step: 1, fmt: v => rmT(v) },
  methanol: { min: 500, max: 4000, step: 1, fmt: v => rmT(v) },
  glycerol: { min: 0, max: 6000, step: 1, fmt: v => rmT(v) },
  fund: { min: 0, max: 6000, step: 50, fmt: v => rmMn(v) },
  bslRate: { min: 0, max: 100, step: 1, fmt: v => rmT(v) },
  capture: { min: 0, max: 1, step: 0.01, fmt: v => pct(v, 0), raw: v => String(Math.round(v * 100)), parse: v => v / 100 },
  productionPct: { min: 90, max: 110, step: 1, fmt: v => `${Math.round(v)}%` },
  governmentSeed: { min: 0, max: 20000, step: 500, fmt: v => rmMn(v) },
};
const baseKey = key => key.startsWith('dec.') ? key.slice(4) : key;
const get = key => key.startsWith('dec.') ? decisionControls()[key.slice(4)] : S[key];
const isChanged = key => key.startsWith('dec.') ? Object.hasOwn(S.dec, key.slice(4)) : !same(S[key], DEFAULTS[key]);
const resetLabel = key => key.startsWith('dec.') ? `Use ${DEC_FROM[key.slice(4)]} value` : FROM_SNAPSHOT.has(key) ? 'Reset to snapshot' : 'Reset to start value';
// A Decision-page value equal to the inherited one is not an override: inheritance is kept.
function set(key, value, cause = 'commit') {
  S.cause = cause;
  if (key.startsWith('dec.')) {
    const k = key.slice(4);
    if (same(value, sharedControls()[k])) delete S.dec[k]; else S.dec[k] = value;
  } else S[key] = value;
  refresh();
}
function resetKey(key) {
  S.cause = 'commit';
  if (key.startsWith('dec.')) delete S.dec[key.slice(4)]; else S[key] = DEFAULTS[key];
  refresh();
}
function useObjectiveSettings() { S.cause = 'commit'; S.dec = {}; refresh(); }
function restoreSnapshot() { S.cause = 'commit'; for (const k of SCENARIO_KEYS) S[k] = DEFAULTS[k]; S.dec = {}; refresh(); }

let uid = 0;
function slider(key, label, note = '') {
  const c = SL[baseKey(key)];
  const id = `r${++uid}`;
  return `<div class="control">
    <div class="control-top"><label for="${id}">${label}</label><input class="control-value" id="${id}-v" data-num="${key}" inputmode="decimal" enterkeyhint="done" autocomplete="off" aria-label="${label}, exact value" aria-describedby="${id}-err"></div>
    <input type="range" id="${id}" data-range="${key}" min="${c.min}" max="${c.max}" step="${c.step}">
    <p class="field-error" id="${id}-err" role="alert" hidden></p>
    <div class="control-meta"><span>${c.fmt(c.min)}</span><button type="button" class="reset" data-reset="${key}">${resetLabel(key)}</button><span>${c.fmt(c.max)}</span></div>
    ${note ? `<p class="note">${note}</p>` : ''}
  </div>`;
}
const term = (abbr, text) => `<p class="term"><b>${abbr}</b> ${text}</p>`;

/* ── Output bindings ─────────────────────────────────── */
const T = (n, f) => ({ n, f });
const gapState = g => g > 0 ? 'good' : g < 0 ? 'bad' : 'hold';
const passState = ok => ok ? 'good' : 'bad';
const tested = (e, ok) => !e.row ? 'na' : passState(ok);
const mandateLabel = m => m === 'B15' ? 'B15' : m;
const mandateTag = m => m === 'B15' ? 'Proposed safeguard only' : m === 'B30' ? 'All three checks pass' : 'Default blend';
const surviveHeadline = e => !e.row ? 'Not tested' : num(e.solvency) >= num(A.solvencyTarget) && num(e.survival6m) >= 0.9 ? 'Passes both tests'
  : num(e.survival6m) >= 0.9 ? 'Passes 6 months, not the full period' : 'Does not pass';
const periodLabel = h => String(h) === '60' ? '5 years' : `${h} months`;
const fiveYearPasses = Q.rq2_scenarios_60m.rows.filter(row => num(row.solvency_prob) >= num(A.solvencyTarget)).length;
// A number's label names only the settings that can change that number.
const GAP_KEYS = ['mops', 'pmeMode', 'pme', 'cpoLag', 'methanol', 'glycerol'];
const RULE_KEYS = [...GAP_KEYS, 'fund', 'b30Auth'];
const basisText = keys => keys.length ? `Your scenario · changed: ${listWords(keys)}` : `Reviewed snapshot · data through ${DATA_THROUGH}`;

const B = {
  // OBJ1
  mops: () => T(S.mops, v => rmT(v, 2)),
  mopsSub: () => same(S.mops, DEFAULTS.mops) ? `per tonne · snapshot month ${SNAP_MONTH}` : `per tonne · your scenario (snapshot ${SNAP_MONTH}: ${rmT(DEFAULTS.mops, 2)})`,
  pme: c => T(c.pme, v => rmT(v, 2)),
  pmeSource: () => S.pmeMode === 'formula' ? 'Fitted cost estimate from the APM-Bio equation, not the master-series cost'
    : same(S.pme, DEFAULTS.pme) ? `Reviewed master-series cost · ${SNAP_MONTH}` : `Your scenario (snapshot ${SNAP_MONTH}: ${rmT(DEFAULTS.pme, 2)})`,
  pmeLatest: () => S.pmeMode === 'latest',
  pmeFormula: () => S.pmeMode === 'formula',
  gap: c => T(c.p.gap, signedRmT),
  gapState: c => gapState(c.p.gap),
  gapPos: c => Math.max(0, Math.min(100, (c.p.gap + 4500) / 9000 * 100)),
  gapWord: c => c.p.gap > 0 ? 'Savings' : c.p.gap < 0 ? 'Support needed' : 'Equal prices',
  gapSentence: c => c.p.gap > 0 ? `Biodiesel is ${rm(c.p.gap, 2)}/t cheaper than diesel. Blending saves money.`
    : c.p.gap < 0 ? `Biodiesel costs ${rm(-c.p.gap, 2)}/t more than diesel. Support may be needed.` : 'Biodiesel and diesel cost the same.',
  basis: () => basisText(sharedEdits().filter(k => GAP_KEYS.includes(k))),
  ruleBasis: () => basisText(sharedEdits().filter(k => RULE_KEYS.includes(k))),
  edited: () => sharedEdits().length > 0,
  beCpo: c => T(c.be.cpo, v => rmT(v, 1)),
  beSub: c => `Diesel at USD ${c.be.brent}/bbl: ${rmT(c.be.mops, 1)} · CPO in ${SNAP_MONTH}: ${rmT(LATEST_CPO, 1)}`,
  beState: c => LATEST_CPO <= c.be.cpo ? 'good' : 'bad',
  beWord: c => LATEST_CPO <= c.be.cpo ? `CPO is ${rm(c.be.cpo - LATEST_CPO, 1)} below break-even` : `CPO is ${rm(LATEST_CPO - c.be.cpo, 1)} above break-even`,
  priceState: c => passState(c.p.pricePass),
  priceWord: c => c.p.pricePass ? 'Pass' : 'Fail',
  // OBJ3
  s6: c => c.e.row ? T(num(c.e.survival6m), v => pct(v, 1)) : 'Not tested',
  s6w: c => c.e.row ? num(c.e.survival6m) * 100 : 0,
  s6state: c => tested(c.e, num(c.e.survival6m) >= 0.9),
  s6word: c => !c.e.row ? 'No saved run for this choice' : num(c.e.survival6m) >= 0.9 ? 'Meets the 90% target' : 'Below the 90% target',
  fullLabel: () => `Lasts the whole ${periodLabel(S.horizon)}`,
  sol: c => c.e.row ? T(num(c.e.solvency), v => pct(v, 1)) : 'Not tested',
  solw: c => c.e.row ? num(c.e.solvency) * 100 : 0,
  solstate: c => tested(c.e, num(c.e.solvency) >= num(A.solvencyTarget)),
  solword: c => !c.e.row ? 'No saved run for this choice' : num(c.e.solvency) >= num(A.solvencyTarget) ? `Meets the ${pct(A.solvencyTarget, 0)} target` : `Below the ${pct(A.solvencyTarget, 0)} target`,
  rq2Head: c => surviveHeadline(c.e),
  rq2State: c => !c.e.row ? 'na' : surviveHeadline(c.e) === 'Passes both tests' ? 'good' : num(c.e.survival6m) >= 0.9 ? 'hold' : 'bad',
  rq2Sub: () => `B20 · ${scenarioName(S.scenario)} · ${pct(S.capture, 0)} of savings paid in · ${periodLabel(S.horizon)}`,
  capUntested: c => !c.e.row,
  // OBJ2
  moneyYearT: c => `About ${rmMn(fixedNow(S) + c.f.fundingEstimate, 0)} a year`,
  runBadge: c => !c.e.row ? 'No saved run for this money mix' : `Saved run · B20 · starting money ${rmMn(S.governmentSeed)} · BSL ${S.bslOn ? rmT(S.bslRate) : 'off'} · ${num(A.mcPaths).toLocaleString('en-MY')} price paths`,
  bslIsOn: () => S.bslOn,
  prodYearT: () => `${rmMn(fixedNow(S) - FIXED_EXPORT, 0)} a year`,
  rq2Short: c => c.e.row ? `Whole period ${pct(c.e.solvency, 1)} · first 6 months ${pct(c.e.survival6m, 1)}` : 'Choose a saved mix',
  prodNote: () => !same(S.productionPct, 100),
  stackExp: () => FIXED_EXPORT,
  stackProd: c => fixedNow(S) - FIXED_EXPORT,
  stackExpT: () => rmMn(FIXED_EXPORT, 0),
  stackProdT: c => rmMn(fixedNow(S) - FIXED_EXPORT, 0),
  legExp: () => `Export-point levy · ${rmMn(FIXED_EXPORT, 1)} · counted as in place`,
  legProd: c => `Production tax · ${rmMn(fixedNow(S) - FIXED_EXPORT, 1)} · counted as in place`,
  bslRevenue: c => T(c.f.bslRevenue, v => rmMn(v, 1)),
  bslSub: c => S.bslOn ? `${rmT(S.bslRate)} × ${c.f.productionMt.toFixed(3)} mn t of CPO (${PROD_PERIOD})` : 'The BSL is switched off',
  production: c => T(c.f.productionMt, v => `${v.toFixed(3)} mn t`),
  paidSavings: c => T(c.f.paidSavings, v => rmMn(v, 1)),
  savingsSub: () => `${pct(S.capture, 0)} of ${rmMn(SAVINGS_ANNUAL, 2)} modelled yearly savings`,
  combined: c => T(fixedNow(S) + c.f.withStartingMoney, v => rmMn(v, 1)),
  moneyYear: c => T(fixedNow(S) + c.f.fundingEstimate, v => rmMn(v, 1)),
  legSeedShort: () => rmMn(S.governmentSeed),
  combinedSub: () => `One year of money coming in, plus ${rmMn(S.governmentSeed)} paid once. Not cash in hand.`,
  fundingEstimate: c => T(c.f.fundingEstimate, v => rmMn(v, 1)),
  stackBsl: c => c.f.bslRevenue,
  stackSav: c => c.f.paidSavings,
  stackSeed: () => S.governmentSeed,
  stackBslT: c => rmMn(c.f.bslRevenue, 0),
  stackSavT: c => rmMn(c.f.paidSavings, 0),
  stackSeedT: () => rmMn(S.governmentSeed, 0),
  legBsl: c => `BSL · ${rmMn(c.f.bslRevenue, 1)} · ${S.bslOn ? 'proposed' : 'switched off'}`,
  legSav: c => `Savings paid in · ${rmMn(c.f.paidSavings, 1)} · yearly estimate`,
  legSeed: () => `Starting money · ${rmMn(S.governmentSeed, 0)} · one-off assumption`,
  // OBJ4
  fundT: () => T(S.fund, v => rmMn(v)),
  fundState: c => passState(c.p.fundSafe),
  fundWord: c => c.p.fundSafe ? 'Pass' : 'Fail',
  fundBar: () => Math.min(100, S.fund / SL.fund.max * 100),
  approvalState: () => passState(S.b30Auth),
  approvalWord: () => S.b30Auth ? 'On' : 'Off',
  mandate: c => mandateLabel(c.p.mandate),
  mandateState: c => c.p.mandate,
  mandateTag: c => mandateTag(c.p.mandate),
  reason: c => gapWords(c.p.decisionReason),
  gapShort: c => signedRmT(c.p.gap),
  // Decision now
  dGap: c => T(c.dp.gap, signedRmT),
  dGapState: c => gapState(c.dp.gap),
  dPriceState: c => passState(c.dp.pricePass),
  dPriceWord: c => c.dp.pricePass ? 'Pass' : 'Fail',
  dGapShort: c => signedRmT(c.dp.gap),
  dFund: c => T(num(c.dc.fund), v => rmMn(v)),
  dFundState: c => passState(c.dp.fundSafe),
  dFundWord: c => c.dp.fundSafe ? 'Pass' : 'Fail',
  dFundShort: c => rmMn(c.dc.fund),
  dFundBar: c => Math.min(100, num(c.dc.fund) / SL.fund.max * 100),
  dFunding: c => T(fixedNow(c.dc) + c.df.fundingEstimate, v => rmMn(v, 1)),
  dApprovalState: c => passState(c.dc.b30Auth),
  dApprovalWord: c => c.dc.b30Auth ? 'On' : 'Off',
  dMandate: c => mandateLabel(c.dp.mandate),
  dMandateState: c => c.dp.mandate,
  dMandateTag: c => mandateTag(c.dp.mandate),
  dReason: c => gapWords(c.dp.decisionReason),
  dChecks: c => `${Number(c.dp.pricePass) + Number(c.dp.fundSafe) + Number(Boolean(c.dc.b30Auth))} of 3 checks pass`,
  dBasis: () => {
    const local = decEdits(), shared = sharedEdits();
    if (!local.length && !shared.length) return `Decision under the reviewed snapshot values · data through ${DATA_THROUGH}`;
    return ['Decision under these settings', shared.length ? `changed in the objectives: ${listWords(shared)}` : '', local.length ? `set on this page: ${listWords(local)}` : ''].filter(Boolean).join(' · ');
  },
  dChanged: () => decEdits().length > 0,
  anyChanged: () => decEdits().length > 0 || sharedEdits().length > 0,
};
for (const id of SCENARIOS) {
  const pick = () => fundPick(id);
  B[`mc_${id}`] = () => pick().row ? num(pick().solvency) * 100 : 0;
  B[`mcs_${id}`] = () => tested(pick(), num(pick().solvency) >= num(A.solvencyTarget));
  B[`mcv_${id}`] = () => pick().row ? pct(pick().solvency, 1) : 'Not tested';
}
for (const value of CAPTURE_OPTIONS) {
  B[`cap_${Math.round(value * 100)}`] = () => FUND_CAPTURES[String(S.horizon)].some(v => Math.abs(v - value) < 1e-8);
}

/* ── Shared fragments ────────────────────────────────── */
const outCard = (label, out, sub = '', state = '') => `<div class="out" ${state ? `data-state-of="${state}"` : ''}>
  <div class="out-label">${label}</div><div class="out-big" data-out="${out}"></div>${sub ? `<div class="out-sub" ${sub.startsWith('@') ? `data-out="${sub.slice(1)}">` : `>${sub}`}</div>` : ''}</div>`;
const light = (label, state, word, small) => `<div class="light" data-state-of="${state}"><span>${label}</span><strong data-out="${word}"></strong><small ${small.startsWith('@') ? `data-out="${small.slice(1)}">` : `>${small}`}</small></div>`;
const verdict = (blend, state, tag, reason) => `<div class="verdict" data-state-of="${state}" data-pop><div class="verdict-icon" data-lottie-of="${state}" aria-hidden="true"></div><div class="verdict-label">Blend for these settings</div>
  <div class="verdict-blend" data-out="${blend}"></div><div class="verdict-note" data-out="${reason}"></div><span class="verdict-tag" data-out="${tag}"></span></div>`;
const basisLine = out => `<p class="basis" data-out="${out}"></p>`;
const formula = () => `PME = ${coef('const').toFixed(4)} + ${coef('cpo_lag1').toFixed(4)} × CPO(last month) + ${coef('meoh_rm').toFixed(4)} × Methanol − ${Math.abs(coef('gly_rm')).toFixed(4)} × Glycerol`;
const fundBar = (bar, state) => `<div class="bar" style="margin-top:22px"><i data-w="${bar}" data-state-of="${state}"></i><em style="left:${FUND_LIMIT / SL.fund.max * 100}%"><b>Limit</b></em></div>`;
const fundLimit = `Must be above ${rmMn(FUND_LIMIT, 2)} (${num(A.fundSafetyMultiple)} × recent average drawdown of ${rmMn(A.rolling12AvgB20DrawdownRmMn, 2)}).`;
const blendTestNote = `<p class="note"><b>Tested on B20 only.</b> A pass means the fund lasts while the blend stays at B20. It is not a move to B30: Objective 4 decides that with the viability gap, the fund balance and government approval. <button type="button" class="btn-link" data-tab="obj4" data-step="3">See the rule</button></p>`;
const fixedNote = `Export-point levy and production tax are counted as already in place. This assumes the government pays them into the fund. ${rmT(FIXED_RATE)} is a placeholder rate, not the actual rate.`;
const seedOptions = () => FUND_SEEDS.map(v => `<option value="${v}">${v === 0 ? 'None' : rmMn(v)}</option>`).join('');
const seedChips = () => `<div class="control-label">Government starting money (paid once)</div><div class="chips" role="group" aria-label="Saved starting money">${FUND_SEEDS.map(v => `<button type="button" class="chip" data-set="governmentSeed" data-type="num" data-val="${v}">${v === 0 ? 'None' : rmMn(v)}</button>`).join('')}</div>`;
const bslSwitch = id => `<div class="switch-row"><div><strong id="${id}">Introduce the BSL</strong><span>A new levy proposed by this study. It is not in place today.</span></div><button type="button" class="switch" role="switch" data-switch="bslOn" aria-labelledby="${id}"></button></div>`;
const moneyPanel = () => `<div class="moneyin">
  <div class="moneyin-head"><strong>Money going into the fund</strong><span data-out="moneyYearT"></span></div>
  <p class="note">The values shown at the start are the defaults from Objective 2. A change here changes them there too.</p>
  <div class="moneyin-row"><span><b>Export-point levy</b><small>In place</small></span><em>${rmMn(FIXED_EXPORT, 0)} a year</em></div>
  <div class="moneyin-row"><span><b>Production tax</b><small>In place</small></span><em data-out="prodYearT"></em></div>
  <div class="moneyin-row"><span><b>Subsidy savings</b><small>In place · share paid in</small></span><select data-select="capture" aria-label="Share of savings paid in">${FUND_CAPTURES[String(S.horizon)].map(v => `<option value="${v}">${pct(v, 0)}</option>`).join('')}</select></div>
  <div class="moneyin-row"><span id="sw-bsl-test"><b>BSL</b><small>Proposed · switch on or off</small></span><span class="moneyin-ctl"><span class="chips" data-show="bslIsOn" role="group" aria-label="Saved BSL rates">${FUND_RATES.map(v => `<button type="button" class="chip" data-set="bslRate" data-type="num" data-val="${v}">${rmT(v)}</button>`).join('')}</span><button type="button" class="switch" role="switch" data-switch="bslOn" aria-labelledby="sw-bsl-test"></button></span></div>
  <div class="moneyin-row"><span><b>Starting money</b><small>Proposed · paid once</small></span><select data-select="governmentSeed" aria-label="Starting money">${seedOptions()}</select></div>
  <div class="out moneyin-result" data-state-of="rq2State"><div class="out-label">With this money</div><div class="out-big md" data-out="rq2Head"></div><div class="out-sub" data-out="rq2Short"></div></div>
  <p class="note" data-show="capUntested"><b>This mix has no saved run.</b> Choose a saved BSL rate and savings share.</p>
  <p class="note" data-show="prodNote">The fund test uses base production, not the CPO production set in Objective 2.</p>
  <p class="note">${fixedNote}</p>
</div>`;

function policyMap() {
  const rows = Q.rq4_map.rows.map(row => ({ cpo: num(row['CPO (RM/t)']), brent: num(row['Brent (USD/bbl)']), mandate: row.Mandate, vg: num(row['VG (RM/t)']) }));
  const brents = [...new Set(rows.map(r => r.brent))].sort((a, b) => a - b);
  const cpos = [...new Set(rows.map(r => r.cpo))].sort((a, b) => a - b);
  return `<div class="map-wrap"><table class="map"><caption>Viability gap check by CPO price (rows) and Brent crude (columns). Each cell shows the blend that passes the check, and the viability gap.</caption>
    <thead><tr><th scope="col">CPO \\ Brent</th>${brents.map(b => `<th scope="col">USD ${b}</th>`).join('')}</tr></thead>
    <tbody>${cpos.map(cpo => `<tr><th scope="row">${rm(cpo)}</th>${brents.map(b => { const cell = rows.find(r => r.cpo === cpo && r.brent === b);
      return cell ? `<td class="cell ${cell.mandate}">${cell.mandate}<small>${signedRmT(cell.vg)}</small></td>` : '<td class="cell none">No saved value</td>'; }).join('')}</tr>`).join('')}</tbody>
  </table></div><p class="note">B30 cells pass the viability gap check only. B30 still needs a safe fund and government approval.</p>`;
}

function financingCompare() {
  const rows = Q.rq3_financing.rows.filter(row => row.Instrument !== 'Seed capital (one-off)');
  const max = Math.max(...rows.map(row => num(row['Annual revenue (RM mn)'])));
  const taxBurden = num(rows.find(row => row.Instrument === 'Production tax')?.['Grower burden (RM/t)']);
  const H = ['Money raised', 'Income swings (CV, lower is steadier)', 'Cost to growers'];
  return `<div class="compare-wrap"><table class="compare"><caption class="sr-only">Funding options compared on money raised, income swings and cost to growers</caption>
    <thead><tr><th scope="col">Option</th>${H.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(row => {
      const isRef = String(row.Instrument).startsWith('WPL');
      const revenue = row['Annual revenue (RM mn)'];
      const cv = row['Revenue CV (↓=stable)'];
      const burden = row['Grower burden (RM/t)'];
      const rate = row['Rate (RM/t)'];
      return `<tr class="${isRef ? 'is-ref' : ''}">
        <th scope="row"><b>${isRef ? 'WPL' : row.Instrument}</b>${isRef ? '<span class="ref-tag">Baseline only</span>' : ''}<small>${row['Collection point']}${rate != null ? ` · ${rmT(rate)}` : ''}</small></th>
        <td data-label="${H[0]}"><strong>${revenue == null ? 'Not estimated' : rmMn(revenue, 1)}</strong>${revenue == null ? '' : `<span class="mini"><i style="width:${num(revenue) / max * 100}%"></i></span>`}</td>
        <td data-label="${H[1]}"><strong>${cv == null ? '—' : num(cv).toFixed(3)}</strong><small>${cv == null ? 'Not estimated' : 'CV of income'}</small></td>
        <td data-label="${H[2]}"><strong class="${burden != null && num(burden) < taxBurden ? 'best' : ''}">${burden == null ? '—' : rmT(burden, 2)}</strong><small>${burden == null ? 'Not estimated' : 'per tonne CPO'}</small></td>
      </tr>`;
    }).join('')}
  </tbody></table></div>`;
}

/* ── Tabs and steps ──────────────────────────────────── */
const TABS = [
  {
    id: 'home', label: 'Home', sub: '', kicker: 'Home', home: true, steps: [],
    title: 'To decide, each month, whether Malaysia’s biodiesel blend stays at B20 or moves to B30.',
  },
  {
    id: 'obj1', label: 'OBJ1', sub: 'Price', kicker: 'OBJ1 · RO1 / RQ1',
    title: 'To develop an Automatic Pricing Formula for biodiesel (APM-Bio).',
    steps: [
      { icon: 'pump', short: 'To set the diesel price', title: 'To set the diesel price', chip: () => rmT(S.mops),
        body: () => `<div>${slider('mops', 'Diesel price (MOPS)')}${term('MOPS', 'Mean of Platts Singapore: the regional diesel benchmark price.')}</div>${outCard('Diesel price', 'mops', '@mopsSub')}` },
      { icon: 'flask', short: 'To estimate the biodiesel cost', title: 'To estimate the biodiesel cost', chip: c => rmT(c.pme),
        body: () => `<div>
          <div class="seg" role="group" aria-label="How to set biodiesel cost"><button type="button" data-set="pmeMode" data-val="latest">Snapshot cost</button><button type="button" data-set="pmeMode" data-val="formula">Build from ingredients</button></div>
          <div data-show="pmeLatest">${slider('pme', 'Biodiesel cost (PME)')}</div>
          <div data-show="pmeFormula">${slider('cpoLag', 'CPO price, last month')}${slider('methanol', 'Methanol price')}${slider('glycerol', 'Glycerol price (by-product)')}<div class="formula">${formula()}</div>
            <p class="note">Start values are the reviewed master inputs for ${SNAP_MONTH}. Coefficients shown to 4 decimal places.</p></div>
          ${term('PME', 'Palm methyl ester: the biodiesel blended into diesel.')}
        </div>${outCard('Biodiesel cost', 'pme', '@pmeSource')}` },
      { icon: 'scale', short: 'To calculate the viability gap', title: 'To calculate the viability gap', chip: c => signedRmT(c.p.gap), single: true,
        body: () => `<div class="equation">
            <div class="eq-term"><span>Diesel price (MOPS)</span><strong data-out="mops"></strong></div><div class="eq-op">−</div>
            <div class="eq-term"><span>Biodiesel cost (PME)</span><strong data-out="pme"></strong></div><div class="eq-op">=</div>
            <div class="eq-term result"><span>Viability gap</span><strong data-out="gap"></strong></div></div>
          <div class="meter" role="img" aria-label="Viability gap position"><span class="zero"><b>VG = 0</b></span><span class="marker" data-l="gapPos"></span></div>
          <div class="meter-labels"><span>← Support needed</span><span>Savings →</span></div>
          <span class="badge" data-state-of="gapState" data-out="gapWord"></span>` },
      { icon: 'target', short: 'To find the break-even CPO price', title: 'To find the break-even CPO price', chip: c => `USD ${c.be.brent} → ${rm(c.be.cpo)}`,
        body: () => `<div><div class="control-top"><span class="label">Brent crude oil (USD per barrel)</span></div>
          <div class="chips" role="group" aria-label="Brent crude oil price">${BREAK_EVEN.map(b => `<button type="button" class="chip" data-set="brent" data-type="num" data-val="${b.brent}">USD ${b.brent}</button>`).join('')}</div>
          <p class="note">Biodiesel breaks even when CPO is at or below this price. Saved grid: methanol and glycerol stay at their ${SNAP_MONTH} values.</p></div>
          <div class="out" data-state-of="beState"><div class="out-label">Break-even CPO price</div><div class="out-big" data-out="beCpo"></div><div class="out-sub" data-out="beSub"></div><span class="badge" data-state-of="beState" data-out="beWord"></span></div>` },
      { icon: 'flag', short: 'To report the viability gap', title: 'To report the viability gap', chip: c => c.p.gap > 0 ? 'Savings' : c.p.gap < 0 ? 'Support needed' : 'Equal',
        body: () => `<div>${outCard('Viability gap from APM-Bio', 'gap', '@gapSentence', 'gapState')}${basisLine('basis')}</div>
          <div><div class="lights" style="grid-template-columns:1fr">${light('B30 viability gap check', 'priceState', 'priceWord', 'The viability gap must be above RM 0/t')}</div>
          <div class="handoff"><div class="handoff-arrow" data-lottie-flow aria-hidden="true"></div><span>This viability gap feeds the Objective 4 check and Decision now.</span></div>
          <div class="chips"><button type="button" class="btn btn-primary" data-tab="obj4">Use in Objective 4${ICON.chev}</button><button type="button" class="btn btn-ghost" data-tab="decision">Decision now</button></div></div>` },
    ],
  },
  {
    id: 'obj2', label: 'OBJ2', sub: 'Money sources', kicker: 'OBJ2 · RO3 / RQ3',
    title: 'To determine the best sources of funding for the BSF.',
    steps: [
      { icon: 'coins', short: 'To set the levy rate (BSL)', title: 'To set the Biodiesel Stability Levy (BSL) rate', chip: () => (S.bslOn ? rmT(S.bslRate) : 'Off'),
        body: () => `<div>${bslSwitch('sw-bsl')}${slider('bslRate', 'BSL rate per tonne of CPO')}<div class="chips" role="group" aria-label="Saved BSL rates">${[20, 25, 30].map(v => `<button type="button" class="chip" data-set="bslRate" data-type="num" data-val="${v}">${rmT(v)}</button>`).join('')}</div>
          ${term('BSL', 'Biodiesel Stability Levy: a proposed charge per tonne of CPO, paid into the fund.')}</div>
          ${outCard('BSL income · a year', 'bslRevenue', '@bslSub')}` },
      { icon: 'palm', short: 'To set CPO production', title: 'To set CPO production', chip: () => `${S.productionPct}%`,
        body: () => `<div>${slider('productionPct', 'CPO production (% of base)', `Base: ${num(A.annualCpoProductionMt).toFixed(3)} mn t (${PROD_PERIOD}).`)}</div>
          <div class="out"><div class="out-label">CPO production</div><div class="out-big" data-out="production"></div><div class="out-sub">BSL income: <b data-out="bslRevenue"></b></div></div>` },
      { icon: 'wallet', short: 'To choose the savings paid in', title: 'To choose the share of savings paid into the fund', chip: () => pct(S.capture, 0),
        body: () => `<div>${slider('capture', 'Savings paid into the fund')}<p class="note">The model estimates monthly savings when the viability gap (MOPS Diesel minus PME cost) is positive. It totals those savings for each calendar year, then averages all years in the data, including years with zero savings and any partial year. The selected share of that average is paid into the fund.</p></div>${outCard('Savings paid in · yearly estimate', 'paidSavings', '@savingsSub')}` },
      { icon: 'bars', short: 'To compare funding options', title: 'To compare funding options', chip: c => rmMn(fixedNow(S) + c.f.fundingEstimate, 0), single: true,
        body: () => `<div class="out"><div class="out-label">Money in each year</div><div class="out-big md" data-out="moneyYear"></div><div class="out-sub">Plus starting money, paid once: <b data-out="legSeedShort"></b></div>
            <div class="stack" role="img" aria-label="Funding mix: export-point levy, production tax, BSL, savings and one-off starting money"><i style="background:var(--s2);--on:var(--s2-on)" data-grow="stackExp" data-out="stackExpT"></i><i style="background:var(--s3);--on:var(--s3-on)" data-grow="stackProd" data-out="stackProdT"></i><i style="background:var(--s1);--on:var(--s1-on)" data-grow="stackBsl" data-out="stackBslT"></i><i style="background:var(--s6);--on:var(--s6-on)" data-grow="stackSav" data-out="stackSavT"></i><i style="background:var(--s4);--on:var(--s4-on)" data-grow="stackSeed" data-out="stackSeedT"></i></div>
            <div class="legend legend-values"><span style="--k:var(--s2)" data-out="legExp"></span><span style="--k:var(--s3)" data-out="legProd"></span><span style="--k:var(--s1)" data-out="legBsl"></span><span style="--k:var(--s6)" data-out="legSav"></span><span style="--k:var(--s4)" data-out="legSeed"></span></div></div>
          <div style="margin-top:22px">${financingCompare()}${term('CV', 'Coefficient of variation: how much yearly income swings. Lower is steadier.')}<details class="disclose"><summary>How is the cost to growers calculated?</summary><p class="note">This is an illustrative model estimate per tonne of CPO, not an observed payment by each grower. In the saved RM 25/t comparison, the model assumes supply elasticity of 0.25 and demand elasticity of -0.10. The assumed grower share is | -0.10 | / (0.25 + | -0.10 |) = 28.57% (unrounded: 0.285714...).</p><p class="note"><b>BSL:</b> RM 25/t x 0.285714... = <b>RM 7.14/t</b>. <b>Export-point levy:</b> RM 25/t x 0.285714... x (1 - 0.50) = <b>RM 3.57/t</b>; the model additionally assumes a 50% buyer pass-through. <b>Production tax:</b> RM 25/t x 100% = <b>RM 25.00/t</b>, assuming growers bear the full tax. <b>Subsidy savings:</b> <b>RM 0.00/t</b> direct grower charge in the model. WPL burden is not estimated.</p><p class="note">The elasticities, buyer pass-through and full-tax burden are assumptions, not observed incidence. Results use unrounded values. These examples refer to the saved comparison and do not change with the Step 1 BSL slider.</p></details></div>
          <div class="out" data-state="good" style="margin-top:18px"><div class="out-label">Result</div><div class="out-big md" style="font-size:28px">Export-point levy and BSL carry a lower grower burden than a production tax.</div>
            <div class="out-sub">Steadier income is not yet shown: their income swings are similar to a production tax. Subsidy savings has no direct grower burden, but its income depends on the viability gap. Starting money is paid once, not every year. WPL is a baseline reference only. The table uses the saved RM 25/t comparison.</div></div>
          <p class="note">${fixedNote}</p>` },
      { icon: 'bank', short: 'To add starting money', title: 'To add one-off starting money', chip: () => rmMn(S.governmentSeed),
        body: () => `<div>${seedChips()}</div>${outCard('One year of money plus starting money', 'combined', '@combinedSub')}
          <div class="chips" style="grid-column:1/-1"><button type="button" class="btn btn-primary" data-tab="obj3" data-step="4">Test this money in Objective 3${ICON.chev}</button></div>` },
    ],
  },
  {
    id: 'obj3', label: 'OBJ3', sub: 'Fund test', kicker: 'OBJ3 · RO2 / RQ2',
    title: 'To evaluate whether a Biodiesel Stabilisation Fund (BSF) can withstand oil price fluctuations.',
    steps: [
      { icon: 'cycle', short: 'To see how the fund moves', title: 'To see how the fund moves each month', chip: () => 'Monthly flow', single: true,
        body: () => `<div class="cycle" data-cycle>
          <div class="cyc on" style="--k:var(--s1-ink)"><b>F</b><strong>Opening balance</strong><span>Starts at ${rmMn(S.governmentSeed)}</span></div><div class="cyc-op">+</div>
          <div class="cyc on" style="--k:var(--s6-ink);animation-delay:.5s"><b>+</b><strong>Money in</strong><span>The sources from Objective 2</span></div><div class="cyc-op">−</div>
          <div class="cyc on" style="--k:var(--s2-ink);animation-delay:1s"><b>−</b><strong>Support paid</strong><span>When biodiesel costs more</span></div><div class="cyc-op">=</div>
          <div class="cyc on" style="--k:var(--s3-ink);animation-delay:1.5s"><b>F′</b><strong>Closing balance</strong><span>Next month’s start</span></div></div>
          <p class="loop-note">Objective 2 sets the money coming in. Repeated every month on B20 across ${num(A.mcPaths).toLocaleString('en-MY')} simulated oil-price paths. The balance cannot fall below RM 0.
            <button type="button" class="btn-link replay" data-replay>${ICON.replay}<span>Replay</span></button></p>
          ${term('BSF', 'Biodiesel Stabilisation Fund: money set aside to pay the gap when biodiesel costs more than diesel.')}` },
      { icon: 'drop', short: 'To choose an oil-price case', title: 'To choose an oil-price case', chip: () => scenarioName(S.scenario), single: true,
        body: () => `<div class="choice-grid" role="group" aria-label="Oil-price case">${SCENARIOS.map(id => { const s = rq2CaseSettings[id];
          return `<button type="button" class="choice" data-set="scenario" data-val="${id}"><span class="tag">Case ${id}</span><strong>${s.name}</strong><span>${s.dropTo ? `Brent USD ${s.dropTo}/bbl, climbing back toward USD ${s.brentTarget}` : s.jump ? `Brent USD ${s.brentTarget}/bbl after a ${s.jump}% jump` : `Brent USD ${s.brentTarget}/bbl`}</span></button>`; }).join('')}</div>
          <p class="note">Five saved oil-price cases, not forecasts.</p>` },
      { icon: 'calendar', short: 'To choose the test period', title: 'To choose the test period', chip: () => periodLabel(S.horizon), single: true,
        body: () => `<div class="choice-grid two" role="group" aria-label="Test period">
          <button type="button" class="choice" data-set="horizon" data-val="9"><span class="tag">Short test</span><strong>9 months</strong><span>Includes the 6-month check</span></button>
          <button type="button" class="choice" data-set="horizon" data-val="60"><span class="tag">Long test</span><strong>5 years</strong><span>60 months</span></button></div>
          <p class="note">The two periods are separate saved runs with their own price-path settings. Compare cases within one period.</p>` },
      { icon: 'percent', short: 'To choose the savings paid in', title: 'To choose the share of savings paid into the fund', chip: c => `${pct(S.capture, 0)}${c.e.row ? '' : ' · not tested'}`, single: true,
        body: () => `<div class="choice-grid" role="group" aria-label="Savings share">${CAPTURE_OPTIONS.map(v => `<button type="button" class="choice" data-set="capture" data-type="num" data-val="${v}" data-show="cap_${Math.round(v * 100)}"><span class="tag">Savings share</span><strong>${pct(v, 0)}</strong><span>of savings paid in</span></button>`).join('')}</div>
          <p class="note" data-show="capUntested"><b>This money mix has no saved run.</b> Choose a saved BSL rate, savings share and starting money.</p>
          <p class="note">Only the shares in the saved runs are shown.</p>` },
      { icon: 'shield', short: 'To read fund survival', title: 'To read whether the fund survives', chip: c => c.e.row ? pct(c.e.solvency, 1) : 'Not tested',
        body: () => `<div>
          <span class="run-badge" data-out="runBadge"></span>
          <div class="gauge"><div class="gauge-top"><span>Lasts the first 6 months</span><strong data-out="s6"></strong></div><div class="bar"><i data-w="s6w" data-state-of="s6state"></i><em style="left:90%"><b>90%</b></em></div><small data-out="s6word"></small></div>
          <div class="gauge" style="margin-top:28px"><div class="gauge-top"><span data-out="fullLabel"></span><strong data-out="sol"></strong></div><div class="bar"><i data-w="solw" data-state-of="solstate"></i><em style="left:${num(A.solvencyTarget) * 100}%"><b>${pct(A.solvencyTarget, 0)}</b></em></div><small data-out="solword"></small></div>
          <div class="mini-cases" role="group" aria-label="Oil-price case">${SCENARIOS.map(id => `<button type="button" class="mini-case" data-set="scenario" data-val="${id}"><div class="col"><i data-h="mc_${id}" data-state-of="mcs_${id}"></i></div><strong data-out="mcv_${id}"></strong><span>${scenarioName(id)}</span></button>`).join('')}</div>
          <p class="note">Chance the fund lasts the whole period, for each oil-price case.</p>
          ${moneyPanel()}</div>
          <div><div class="out" data-state-of="rq2State"><div class="out-label">Answer</div><div class="out-big md" data-out="rq2Head"></div><div class="out-sub" data-out="rq2Sub"></div>
            ${blendTestNote}
            <p class="note"><b>Starting money:</b> ${SEED_ALL_AT_LIMIT ? `the saved search for Low oil and Geopolitical shock reached its ${rmMn(SEED_MAX)} limit. Choose a larger amount above to test it.` : 'the saved search found an amount for some cases. See the Developer level.'}</p></div>
            <p class="limit"><b>Read with care.</b> These saved model runs depend on simulated prices and other assumptions. Treat the probabilities as indicative until independently validated.</p>
            <details class="disclose"><summary>What changes this result?</summary><p class="note">It changes with the oil-price case, the test period, the savings share, the BSL and the starting money, because each picks a different saved run. CPO production in Objective 2, and the fund balance in Objective 4, do <b>not</b> rerun this model.</p></details></div>` },
    ],
  },
  {
    id: 'obj4', label: 'OBJ4', sub: 'Mandate rule', kicker: 'OBJ4 · RO4 / RQ4',
    title: 'To develop a dynamic rule for moving between B20 and B30.',
    steps: [
      { icon: 'scale', short: 'To check the viability gap', title: 'To check the viability gap', chip: c => c.p.pricePass ? 'Pass' : 'Fail',
        body: () => `<div>${slider('mops', 'Diesel price (MOPS)')}<div data-show="pmeLatest">${slider('pme', 'Biodiesel cost (PME)')}</div>
          <p class="note" data-show="pmeFormula">Biodiesel cost comes from the ingredient formula in Objective 1.</p></div>
          <div>${outCard('Viability gap', 'gap', 'Must be above RM 0/t for B30', 'gapState')}<span class="badge" data-state-of="priceState" data-out="priceWord"></span></div>` },
      { icon: 'shield', short: 'To check the fund balance', title: 'To check the fund balance', chip: c => c.p.fundSafe ? 'Pass' : 'Fail',
        body: () => `<div>${slider('fund', 'Fund balance (BSF)')}<p class="note">Enter the current balance. It is not calculated from Objective 2.</p></div>
          <div class="out" data-state-of="fundState"><div class="out-label">Fund balance</div><div class="out-big" data-out="fundT"></div><div class="out-sub">${fundLimit}</div>${fundBar('fundBar', 'fundState')}<span class="badge" data-state-of="fundState" data-out="fundWord"></span></div>` },
      { icon: 'stamp', short: 'To confirm B30 approval', title: 'To confirm government approval for B30', chip: () => S.b30Auth ? 'On' : 'Off', single: true,
        body: () => `<div class="switch-row"><div><strong id="sw-obj4">Assume B30 is approved</strong><span>A government decision. This switch only tests the rule.</span></div><button type="button" class="switch" role="switch" data-switch="b30Auth" aria-labelledby="sw-obj4"></button></div>` },
      { icon: 'flag', short: 'To apply the rule', title: 'To apply the B20 / B30 rule', chip: c => mandateLabel(c.p.mandate),
        body: () => `<div class="lights" style="grid-template-columns:1fr">${light('1 · Viability gap', 'priceState', 'priceWord', '@gapShort')}${light('2 · Fund balance', 'fundState', 'fundWord', `Above ${rmMn(FUND_LIMIT)}`)}${light('3 · B30 approval', 'approvalState', 'approvalWord', 'Government decision')}</div>
          <div>${verdict('mandate', 'mandateState', 'mandateTag', 'reason')}${basisLine('ruleBasis')}<p class="note">The Objective 3 survival answer is not one of these checks.</p><details class="disclose"><summary>See the price map (CPO × Brent)</summary>${policyMap()}</details></div>` },
      { icon: 'bars', short: 'To compare with fixed blends', title: 'To compare cost swings with fixed blends', chip: () => `−${pct(RQ4.reduction_vs_b30, 1)} vs B30`,
        body: () => { const max = Math.max(num(RQ4.vol_b20), num(RQ4.vol_b30), num(RQ4.vol_dual));
          const bar = (label, v, k) => `<div class="vbar"><strong>${rmMn(v, 1)}</strong><div class="plot"><i style="height:${v / max * 100}%;--k:${k}"></i></div><span>${label}</span></div>`;
          return `<div><div class="out-label">Monthly cost swings (lower is better)</div><div class="vbars">${bar('Fixed B20', num(RQ4.vol_b20), 'var(--b20)')}${bar('Fixed B30', num(RQ4.vol_b30), 'var(--b30)')}${bar('The rule', num(RQ4.vol_dual), 'var(--s5)')}</div></div>
          <div><div class="lights" style="grid-template-columns:1fr">
            <div class="light" data-state="${num(RQ4.reduction_vs_b30) >= 0.25 ? 'good' : 'bad'}"><span>vs fixed B30</span><strong>${pct(RQ4.reduction_vs_b30, 1)} smaller</strong><small>${num(RQ4.reduction_vs_b30) >= 0.25 ? 'Meets' : 'Below'} the 25% target</small></div>
            <div class="light" data-state="${REDUCTION_VS_B20 >= 0.25 ? 'good' : 'bad'}"><span>vs fixed B20</span><strong>${pct(REDUCTION_VS_B20, 1)} smaller</strong><small>${REDUCTION_VS_B20 >= 0.25 ? 'Meets' : 'Below'} the 25% target</small></div></div>
            <p class="note">The rule chose B30 in ${pct(RQ4.b30_months_share, 1)} of past months and switched ${num(RQ4.switches_per_year).toFixed(2)} times a year (${MONTHLY[0].period} to ${MONTHLY.at(-1).period}).</p>
            <p class="limit"><b>Read with care.</b> These are monthly swings from the back-test. Fixed-blend costs are scaled from the rule’s cost series, not simulated separately.</p></div>`; } },
      { icon: 'bolt', short: 'To see what B30 would change', title: 'To see what moving to B30 would change', chip: () => '4 effects', single: true,
        body: () => { const row = p => Q.b30_impact.rows.find(r => String(r.dimension).startsWith(p));
          const fiscal = row('Fiscal'), industry = row('Industry'), green = row('Green'), ops = row('Operations');
          return `<div class="cards4">
            <div class="kcard" style="--k:var(--s2)"><span>Extra government support</span><strong>${rmMn(fiscal?.value)}</strong><small>per year, at the recent average gap</small></div>
            <div class="kcard" style="--k:var(--s4)"><span>Extra CPO used at home</span><strong>${num(industry?.value).toFixed(2)} mn t</strong><small>per year</small></div>
            <div class="kcard" style="--k:var(--s6)"><span>Fossil diesel replaced</span><strong>${num(green?.value).toFixed(2)} bn L</strong><small>per year</small></div>
            <div class="kcard" style="--k:var(--s1)"><span>PME needed vs recent output</span><strong>${num(ops?.value).toFixed(2)}×</strong><small>above 1× means supply is short</small></div></div>`; } },
    ],
  },
  {
    id: 'decision', label: 'Decision now', sub: '', kicker: 'Decision now',
    title: 'To decide the biodiesel blend for the chosen prices and fund.',
    steps: [
      { icon: 'scale', short: 'To check the viability gap', title: 'To check the viability gap', chip: c => signedRmT(c.dp.gap),
        body: () => `<div>${slider('dec.mops', 'Diesel price (MOPS)')}${slider('dec.pme', 'Biodiesel cost (PME)')}<p class="note">Values come from Objective 1 until you change them here.</p></div>
          <div>${outCard('Viability gap', 'dGap', 'Must be above RM 0/t for B30', 'dGapState')}<span class="badge" data-state-of="dPriceState" data-out="dPriceWord"></span></div>` },
      { icon: 'shield', short: 'To check the fund', title: 'To check the fund balance', chip: c => c.dp.fundSafe ? 'Pass' : 'Fail',
        body: () => `<div>${slider('dec.fund', 'Fund balance (BSF)')}
          <details class="disclose"><summary>Money coming in</summary>${slider('dec.bslRate', 'BSL rate')}${slider('dec.capture', 'Savings paid into the fund')}
          <div class="out" style="margin-top:8px"><div class="out-label">Money in each year</div><div class="out-big md" data-out="dFunding"></div><div class="out-sub">Export-point levy, production tax, BSL and savings. Does not change the blend.</div></div></details></div>
          <div class="out" data-state-of="dFundState"><div class="out-label">Fund balance</div><div class="out-big" data-out="dFund"></div><div class="out-sub">${fundLimit}</div>${fundBar('dFundBar', 'dFundState')}<span class="badge" data-state-of="dFundState" data-out="dFundWord"></span></div>` },
      { icon: 'stamp', short: 'To confirm B30 approval', title: 'To confirm government approval for B30', chip: c => c.dc.b30Auth ? 'On' : 'Off', single: true,
        body: () => `<div class="switch-row"><div><strong id="sw-dec">Assume B30 is approved</strong><span>A government decision. This switch only tests the rule.</span></div><button type="button" class="switch" role="switch" data-switch="dec.b30Auth" aria-labelledby="sw-dec"></button></div>
          <p class="note"><button type="button" class="reset" data-reset="dec.b30Auth">${resetLabel('dec.b30Auth')}</button></p>` },
      { icon: 'flag', short: 'To decide the blend', title: 'To decide the blend', chip: c => mandateLabel(c.dp.mandate), single: true,
        body: () => `<div class="stage-body" style="margin-top:0">
            <div class="lights" style="grid-template-columns:1fr">${light('1 · Viability gap', 'dPriceState', 'dPriceWord', '@dGapShort')}${light('2 · Fund balance', 'dFundState', 'dFundWord', '@dFundShort')}${light('3 · B30 approval', 'dApprovalState', 'dApprovalWord', 'Government decision')}</div>
            <div>${verdict('dMandate', 'dMandateState', 'dMandateTag', 'dReason')}${basisLine('dBasis')}</div></div>
          <div class="summary4">
            <button type="button" class="sum" data-tab="obj1" style="--k:var(--s1-ink)"><span>OBJ1 · Price</span><strong data-out="dGapShort"></strong><small>Viability gap</small></button>
            <button type="button" class="sum" data-tab="obj2" style="--k:var(--s2-ink)"><span>OBJ2 · Money sources</span><strong data-out="dFunding"></strong><small>Money in each year</small></button>
            <button type="button" class="sum" data-tab="obj3" style="--k:var(--s3-ink)"><span>OBJ3 · Fund test</span><strong>${fiveYearPasses} of ${Q.rq2_scenarios_60m.rows.length} cases</strong><small>last 5 years on B20 · saved default money</small></button>
            <button type="button" class="sum" data-tab="obj4" style="--k:var(--s4-ink)"><span>OBJ4 · Rule</span><strong data-out="dChecks"></strong><small>B30 needs all three</small></button></div>
          <div class="reset-row">
            <span data-show="dChanged"><button type="button" class="btn-link" data-use-objectives>Use the objective settings</button><small>Clears the values set on this page.</small></span>
            <span data-show="anyChanged"><button type="button" class="btn-link" data-restore>Restore the reviewed snapshot</button><small>Resets every value on every tab.</small></span>
            <span><button type="button" class="btn-link" data-print>${ICON.print}<span>Print decision summary</span></button></span></div>` },
    ],
  },
];
// Home: the journey only (shared home.js); its title is kept for screen readers. The objectives live in the tab bar.
function homeConfig() {
  return { title: TABS[0].title };
}
const tabById = id => TABS.find(t => t.id === id) ?? TABS[0];
const tabIndex = id => TABS.findIndex(t => t.id === id);

/* ── Rendering ───────────────────────────────────────── */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function renderTabs() {
  $('#tabs').innerHTML = `<div class="tabs-track" role="tablist" aria-label="Objectives"><span class="tab-pill" id="tab-pill" aria-hidden="true"></span>${TABS.map(t =>
    `<button type="button" role="tab" id="tab-${t.id}" aria-controls="page" class="tab ${t.id === 'decision' ? 'is-decision' : ''}" data-tab="${t.id}" aria-selected="${t.id === S.tab}" tabindex="${t.id === S.tab ? 0 : -1}">${t.label}${t.sub ? `<small>${t.sub}</small>` : ''}</button>`).join('')}</div>`;
  fitRo?.disconnect(); [$('.topbar-inner'), ...$$('.topbar-inner > *'), ...$$('.tab')].forEach(n => fitRo?.observe(n));
  fitTabs();
  requestAnimationFrame(() => movePill(false));
}
// Every tab must show whole. When they do not fit beside the brand and status (a narrower window, a wider look, the
// "Your scenario" badge), they take their own row under the brand instead of hiding off the end of the strip.
function fitTabs() {
  const bar = $('.topbar'), track = $('.tabs-track');
  if (!bar || !track) return;
  bar.classList.remove('is-stacked');
  bar.classList.toggle('is-stacked', track.scrollWidth > track.clientWidth + 1);
  movePill(false);
}
let fitRaf = 0;
const fitRo = 'ResizeObserver' in window ? new ResizeObserver(() => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(fitTabs); }) : null;
// The selection pill is two springs, one per edge. The leading edge is quicker than the trailing one,
// so the pill stretches toward the new tab and settles (motion hints where it is going).
const pill = { x: null, w: 0, anim: null };
function movePill(animate = true) {
  const active = $(`.tab[data-tab="${S.tab}"]`); const el = $('#tab-pill');
  if (!active || !el) return;
  $$('.tab').forEach(t => { const on = t.dataset.tab === S.tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
  $('#page').setAttribute('aria-labelledby', `tab-${S.tab}`);
  el.classList.toggle('is-decision', S.tab === 'decision');
  const L = active.offsetLeft, R = L + active.offsetWidth;
  // Two springs, one for each end, so the pill stretches as it travels. They are worked out in advance and played as a
  // transform on the compositor, so the pill answers the tap at once, even while the new page is being built.
  const shown = pill.x === null ? null : new DOMMatrix(getComputedStyle(el).transform);
  const fromL = shown ? pill.x + shown.e : L, fromR = shown ? fromL + pill.w * shown.a : R;
  pill.anim?.cancel(); pill.anim = null;
  pill.x = L; pill.w = Math.max(0, R - L); el.style.left = `${L}px`; el.style.width = `${pill.w}px`;
  if (!animate || reduced()) return;
  const right = L > fromL;
  const ls = MOTION.springPath(fromL, L, { response: right ? 0.42 : 0.28, damping: 0.86 });
  const rs = MOTION.springPath(fromR, R, { response: right ? 0.28 : 0.42, damping: 0.86 });
  const n = Math.max(ls.length, rs.length), at = (list, k) => list[Math.min(k, list.length - 1)];
  el.style.transformOrigin = '0 50%';
  if (pill.w && n > 1) pill.anim = el.animate(Array.from({ length: n }, (_, k) => ({ transform: `translateX(${(at(ls, k) - L).toFixed(2)}px) scaleX(${(Math.max(0, at(rs, k) - at(ls, k)) / pill.w).toFixed(4)})` })), { duration: (n - 1) / 60 * 1000, easing: 'linear' });
  // Keep the selected tab in view on a phone, where the strip scrolls.
  const track = $('.tabs-track');
  if (track && track.scrollWidth > track.clientWidth) track.scrollTo({ left: L - track.clientWidth / 2 + active.offsetWidth / 2, behavior: 'smooth' });
}

// Tab change: the old page folds away toward the side it leaves by, the new one unfolds from the other side
// (a foldable phone's hinge). Both are springs, so a second tap mid-fold retargets from where things are.
const SWIPE_HINT = window.matchMedia?.('(pointer: coarse)').matches ? ' Swipe sideways to change objective.' : ' Drag the card to change step.';
function pageHtml(tab) {
  if (tab.home) return HOME.html(homeConfig());
  const n = tab.steps.length;
  return `<section class="hero"><div class="hero-kicker">${tab.kicker}</div><h1>${tab.title}</h1><div class="hero-meta">${n} steps. ${tab.id === 'decision' ? 'Changes here stay on this page.' : `Follow them in order.${SWIPE_HINT}`}</div></section>
    <div class="flow-wrap"><nav class="flow" aria-label="Steps">${tab.steps.map((s, i) => `<button type="button" class="node c${i + 1}" data-go="${i}" style="--i:${i}">
      <span class="ring"><span class="disc">${ICON[s.icon]}<span class="n">${String(i + 1).padStart(2, '0')}</span></span><span class="check">${ICON.check}</span></span>
      <span class="node-label">Step ${i + 1}</span><span class="node-title">${s.short}</span><span class="node-value" data-chip="${i}"></span></button>`).join('')}</nav></div>
    <div class="hive-say" data-hive-anchor aria-hidden="true"></div>
    <div class="stage-shell" id="stage-shell"></div>`;
}
// A tab change has two parts. The tap is answered first: the old page starts to fold away and that first frame reaches the
// screen. Only then is the new page built, which is the slow part on a phone; the fold keeps moving meanwhile, because it
// runs on the compositor. pageBuild is the page waiting for that first frame.
let pageBuild = null, stageLater = 0;
function renderPage(dir = 0) {
  clearTimeout(stageLater); stageLater = 0;
  const host = $('#page');
  const old = $('.page', host);
  const leaving = [...(pageBuild?.leaving || []), ...(typeof MORPH === 'undefined' ? [] : MORPH.capture(old))]; // the old step cards, before they move
  if (pageBuild) { cancelAnimationFrame(pageBuild.raf); clearTimeout(pageBuild.timer); clearTimeout(pageBuild.late); pageBuild = null; }
  if (old) {
    if (dir && !reduced()) {
      // It leaves from wherever it is on screen, even if it is still arriving.
      const seen = getComputedStyle(old), fromX = { transform: seen.transform === 'none' ? 'translate3d(0, 0, 0)' : seen.transform, opacity: seen.opacity };
      old.getAnimations().forEach(a => a.cancel()); MOTION.fluid(old).clear();
      const rect = old.getBoundingClientRect();
      const layer = $('#fold-layer');
      Object.assign(old.style, { position: 'absolute', top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, margin: '0', transformOrigin: dir > 0 ? '0% 30%' : '100% 30%' });
      // A page much taller than the screen (Home's long story) folds only the part on screen, around its middle.
      const vh = innerHeight;
      if (rect.height > vh * 2) Object.assign(old.style, { clipPath: `inset(${Math.max(0, -rect.top)}px 0 ${Math.max(0, rect.bottom - vh)}px 0)`, transformOrigin: `${dir > 0 ? '0%' : '100%'} ${Math.max(0, -rect.top) + vh * 0.3}px` });
      old.classList.add('is-leaving'); old.inert = true; old.setAttribute('aria-hidden', 'true');
      layer.appendChild(old);
      MOTION.glide(old, fromX, { transform: `translate3d(${-dir * rect.width * 0.3}px, 0, 0) rotateY(${dir * 16}deg) scale(0.9)`, opacity: 0 }, { response: 0.32, fill: 'forwards' })
        .finished.then(() => { old.remove(); sweepAnims(); }, () => {});
    } else old.remove();
  }
  if (dir) SOUND.page(dir, TABS.indexOf(tabById(S.tab))); // a marimba note pitched by the tab's place (only once sound is on)
  if (dir && old && !reduced() && !document.hidden) {
    const job = pageBuild = { leaving };
    const start = () => { if (pageBuild === job) { pageBuild = null; buildPage(dir, leaving); } };
    job.raf = requestAnimationFrame(() => { job.timer = setTimeout(start, 0); }); // a timer set in a frame callback runs after that frame is painted
    job.late = setTimeout(start, 150);
  } else buildPage(dir, leaving);
}
function buildPage(dir, leaving) {
  const tab = tabById(S.tab);
  const host = $('#page');
  const el = document.createElement('div');
  el.className = 'page';
  el.innerHTML = pageHtml(tab);
  if (dir) window.scrollTo({ top: 0, behavior: 'auto' });
  host.appendChild(el);
  if (dir && reduced()) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease' });
  ART.mount(tab.home ? null : $('.flow-wrap', el), tab.id); // each step box shows a moving picture of its step
  // On a tab change the row comes first and the step just after, so that the cards can start at once. The step is the slow
  // part to build, and building it cannot disturb the cards, which run on the compositor. The pictures go in before the swarm
  // looks at the page, so that a phone lays it out once rather than twice.
  const stepLater = dir && !tab.home && !reduced();
  if (stepLater) { $('#page').style.setProperty('--accent', `var(--s${S.step[tab.id] + 1})`); markSteps(S.step[tab.id]); refresh(); }
  HOME.start(el); // the swarm carries on as this page's background
  if (tab.home) writeHash();
  else if (!stepLater) renderStage(0);
  sweepAnims();
  if (typeof MORPH !== 'undefined') MORPH.play(tab.home ? null : el, leaving, tab.id, { quiet: !dir }); // first click into a page: old cards turn to dust, new cards spin, fly and drop into place; later visits, and opening without a click: a slight pop
  // The new page folds in last, so that the step cards above measure it at rest. Both folds run on the compositor, so the
  // work of building a page cannot make them stutter. No blur: re-blurring a whole page was the costliest part of a tab change.
  if (dir && !reduced()) {
    el.style.transformOrigin = dir > 0 ? '100% 30%' : '0% 30%';
    MOTION.glide(el, { transform: `translate3d(${dir * Math.min(260, el.offsetWidth * 0.24)}px, 0, 0) rotateY(${-dir * 14}deg) scale(0.94)`, opacity: 0 }, { transform: 'translate3d(0, 0, 0) rotateY(0deg) scale(1)', opacity: 1 }, { response: 0.38 })
      .finished.then(() => { el.style.transformOrigin = ''; }, () => {});
    // Ambient layer: the glow drifts a little the other way, then settles (counter-motion). Hidden while the swarm is on.
    const glow = $('#aurora');
    if (getComputedStyle(glow).display !== 'none') { const f = MOTION.fluid(glow); f.to({ x: -dir * 60 }, { response: 0.5 }).then(() => f.to({ x: 0 }, { response: 1.4 })); }
  }
  if (stepLater) stageLater = setTimeout(() => {
    stageLater = 0;
    renderStage(0);
    const stage = $('.stage:not(.is-leaving)');
    if (stage) MOTION.glide(stage, { transform: 'translate3d(0, 14px, 0)', opacity: 0 }, { transform: 'translate3d(0, 0, 0)', opacity: 1 }, { response: 0.34 });
  }, MORPH.busy ? MORPH.stageAfter : 30);
}

// Step jump: the numbered buttons between Back and Next go straight to any step of this objective.
function jumpHtml(tab, i) {
  return `<nav class="step-jump" aria-label="Go to step">${tab.steps.map((s, k) => `<button type="button" class="jump c${k + 1}${k === i ? ' is-current' : k < i ? ' is-done' : ''}" data-go="${k}" title="Step ${k + 1}: ${s.short}" aria-label="Step ${k + 1}: ${s.short}"${k === i ? ' aria-current="step"' : ''}>${k + 1}</button>`).join('')}</nav>`;
}
function stageHtml(tab, i) {
  const step = tab.steps[i];
  const last = i === tab.steps.length - 1;
  const nextTab = TABS[TABS.indexOf(tab) + 1];
  const nextLabel = !last ? `<span>Next</span><small>${tab.steps[i + 1].short}</small>` : nextTab ? `<span>Next</span><small>${nextTab.kicker}</small>` : '<span>Start again</span>';
  return `<div class="stage-head"><span class="step-pill">Step ${i + 1} of ${tab.steps.length}</span><h2 tabindex="-1">${step.title}</h2></div>
    <div class="stage-body ${step.single ? 'single' : ''}">${step.body()}</div>
    <div class="stage-foot"><button type="button" class="btn btn-ghost" data-back ${i === 0 ? 'disabled' : ''}>${ICON.chevL}<span>Back</span></button>${jumpHtml(tab, i)}<button type="button" class="btn btn-primary" data-next>${nextLabel}${ICON.chev}</button></div>`;
}
// Step change: the card slides along the direction of travel. After a swipe the outgoing card keeps the
// finger's velocity and the incoming one arrives beside it, like a carousel; after a tap both move a short way.
function markSteps(i) {
  $$('#page .node').forEach((node, k) => {
    node.classList.toggle('is-active', k === i);
    node.classList.toggle('is-done', k < i);
    node.classList.toggle('is-future', k > i);
    if (k === i) node.setAttribute('aria-current', 'step'); else node.removeAttribute('aria-current');
  });
}
function renderStage(dir = 0, handoff = null) {
  if (pageBuild) return; // the new page is about to be built, and it will open on this step
  clearTimeout(stageLater); stageLater = 0;
  const tab = tabById(S.tab);
  const i = S.step[tab.id];
  const shell = $('#stage-shell');
  const old = $('.stage:not(.is-leaving)', shell);
  const hadFocus = Boolean(old?.contains(document.activeElement));
  const h0 = dir ? shell.offsetHeight : 0; // measured only if something will move: each forced layout costs a phone real time
  const el = document.createElement('section');
  el.className = `stage c${i + 1}`;
  el.setAttribute('aria-label', `Step ${i + 1} of ${tab.steps.length}`);
  el.innerHTML = stageHtml(tab, i);
  $('#page').style.setProperty('--accent', `var(--s${i + 1})`);
  HOME.say(tab.steps[i].short); // the swarm writes this step in the band under the objective
  const motion = dir && !reduced();
  const width = motion ? old?.offsetWidth || shell.offsetWidth : 0;
  if (old) {
    if (motion) {
      old.classList.add('is-leaving'); old.inert = true; old.setAttribute('aria-hidden', 'true');
      Object.assign(old.style, { position: 'absolute', top: '0', left: '0', width: `${width}px`, pointerEvents: 'none' });
      const target = handoff ? { x: -dir * width * 1.04, o: 0.35, s: 0.96 } : { x: -dir * 72, o: 0, s: 0.97 };
      MOTION.fluid(old).to(target, { response: handoff ? 0.36 : 0.3, damping: 1, velocity: handoff ? { x: handoff.velocity } : undefined, o: { response: 0.22 } })
        .then(() => { old.remove(); sweepAnims(); });
    } else if (dir) {
      old.remove();
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease' });
    } else old.remove();
  }
  shell.appendChild(el);
  refresh(true);
  playFlows(el);
  if (motion) {
    const f = MOTION.fluid(el).set(handoff ? { x: dir * width + handoff.offset, o: 1, s: 0.985 } : { x: dir * 96, o: 0, s: 0.985 });
    f.to({ x: 0, o: 1, s: 1 }, { response: handoff ? 0.38 : 0.36, damping: 1, velocity: handoff ? { x: handoff.velocity } : undefined, o: { response: 0.24 } })
      .then(done => { if (done) f.clear(); });
    // Secondary layer: the content settles a beat after the card (a micro cascade, under 150 ms).
    $$('.stage-body > *', el).slice(0, 3).forEach((child, k) => {
      const cf = MOTION.fluid(child).set({ y: 10, o: 0 });
      setTimeout(() => cf.to({ y: 0, o: 1 }, { response: 0.34, damping: 1 }).then(done => { if (done) cf.clear(); }), 40 + k * 45);
    });
    const h1 = el.offsetHeight;
    if (h0 && Math.abs(h1 - h0) > 2) {
      shell.style.height = `${h0}px`; shell._sp_height = null;
      MOTION.prop(shell, 'height', h1, 'px', { response: 0.36, precision: 0.5 }).then(() => { shell.style.height = ''; shell._sp_height = null; });
    }
  }
  if (hadFocus) $('h2', el).focus({ preventScroll: true });
  if (dir) { const top = el.getBoundingClientRect().top; if (top < 64) window.scrollTo({ top: window.scrollY + top - 96, behavior: reduced() ? 'auto' : 'smooth' }); }
  markSteps(i);
  const active = $('#page .node.is-active'); const wrap = $('#page .flow-wrap');
  if (active && wrap && wrap.scrollWidth > wrap.clientWidth) wrap.scrollTo({ left: active.offsetLeft - wrap.clientWidth / 2 + active.offsetWidth / 2, behavior: reduced() ? 'auto' : 'smooth' });
  writeHash();
}

// Keyboard navigation is never animated: it is repeated often and must feel instant.
function goStep(i, { handoff = null, instant = false } = {}) {
  const tab = tabById(S.tab);
  const current = S.step[tab.id];
  if (i === current || i < 0 || i >= tab.steps.length) return;
  S.step[tab.id] = i;
  renderStage(instant ? 0 : i > current ? 1 : -1, handoff);
}
function goTab(id, { instant = false, step } = {}) {
  if (step !== undefined) S.step[id] = step;
  if (id === S.tab) { if (step !== undefined) renderStage(0); return; }
  const dir = Math.sign(tabIndex(id) - tabIndex(S.tab));
  S.tab = id;
  movePill(!instant);
  renderPage(instant ? 0 : dir);
}
function writeHash() {
  const hash = S.tab === 'home' ? '#home' : `#${S.tab}-${S.step[S.tab] + 1}`;
  if (location.hash !== hash) try { history.replaceState(null, '', hash); } catch {}
}
function readHash() {
  const m = /^#(home|obj[1-4]|decision)(?:-(\d+))?$/.exec(location.hash);
  if (!m) return null;
  const tab = tabById(m[1]);
  return { tab: tab.id, step: Math.min(tab.steps.length, Math.max(1, Number(m[2] ?? 1))) - 1 };
}

/* ── Refresh: values are written at once; containers follow on springs ── */
const SLOT = '.out-big, .verdict-blend, .light strong, .sum strong, .gauge-top strong';
function writeText(el, text, n) {
  if (el.textContent === text) return;
  const prev = el._n;
  el.textContent = text; el._n = n;
  // A discrete change (a tap, not a drag) gets a short vertical "slot" swap. Only real values are shown.
  if (S.cause === 'drag' || reduced() || !el.matches(SLOT) || prev === undefined) return;
  const up = n === undefined || prev === undefined ? true : n >= prev;
  el.animate([{ transform: `translateY(${up ? 0.32 : -0.32}em)`, opacity: 0.25, filter: 'blur(2px)' }, { transform: 'none', opacity: 1, filter: 'blur(0)' }],
    { duration: 240, easing: 'cubic-bezier(.23, 1, .32, 1)' });
}
// What the step pictures show: the balance tips by the viability gap; the shield, stamp, ladder and drop follow the checks.
const artState = (c, tab) => tab.id === 'decision'
  ? { gap: c.dp.gap, fundSafe: c.dp.fundSafe, auth: c.dc.b30Auth, mandate: c.dp.mandate, capture: S.capture }
  : { gap: c.p.gap, fundSafe: c.p.fundSafe, auth: S.b30Auth, mandate: c.p.mandate, capture: S.capture };
function refresh(initial = false) {
  const c = compute();
  const tab = tabById(S.tab);
  $$('#page [data-chip]').forEach(el => { const v = tab.steps[Number(el.dataset.chip)].chip(c); if (el.textContent !== v) el.textContent = v; });
  const art = artState(c, tab); ART.update(art);
  if (tab.id === 'obj4' || tab.id === 'decision') SOUND.verdict(tab.id, art.mandate); // a short chord when the blend changes
  updateScenario();
  const root = $('#stage-shell');
  if (!root) return;
  const live = $('.stage:not(.is-leaving)', root);
  if (!live) return;
  $$('[data-range]', live).forEach(el => {
    const key = el.dataset.range; const cfg = SL[baseKey(key)]; const v = num(get(key));
    if (document.activeElement !== el) el.value = String(v);
    el.style.setProperty('--p', `${(v - cfg.min) / (cfg.max - cfg.min) * 100}%`);
  });
  $$('[data-num]', live).forEach(el => {
    if (document.activeElement === el) return;
    const cfg = SL[baseKey(el.dataset.num)];
    el.value = cfg.fmt(num(get(el.dataset.num)));
  });
  $$('[data-reset]', live).forEach(el => { el.hidden = !isChanged(el.dataset.reset); });
  $$('[data-set]', live).forEach(el => {
    const v = get(el.dataset.set);
    const on = el.dataset.type === 'num' ? Math.abs(num(v) - Number(el.dataset.val)) < 1e-8 : String(v) === el.dataset.val;
    el.setAttribute('aria-pressed', String(on));
  });
  $$('[data-switch]', live).forEach(el => el.setAttribute('aria-checked', String(Boolean(get(el.dataset.switch)))));
  $$('[data-select]', live).forEach(el => { el.value = String(num(get(el.dataset.select))); });
  $$('[data-out]', live).forEach(el => {
    const v = B[el.dataset.out](c);
    if (initial) el._n = undefined;
    if (v && typeof v === 'object') writeText(el, v.f(v.n), v.n); else writeText(el, String(v));
  });
  $$('[data-state-of]', live).forEach(el => {
    const v = B[el.dataset.stateOf](c);
    if (el.dataset.state !== v) {
      const had = el.dataset.state !== undefined;
      el.dataset.state = v;
      if (el.hasAttribute('data-pop') && had && !initial && !reduced()) {
        // The verdict is the moment of completion: a small, quick settle with a hint of bounce.
        const f = MOTION.fluid(el); f.set({ s: 0.94 }); f.to({ s: 1 }, { response: 0.42, damping: 0.72, precision: 0.0005 });
        MOTION.haptic(10);
      }
    }
  });
  $$('[data-show]', live).forEach(el => { el.hidden = !B[el.dataset.show](c); });
  $$('[data-w]', live).forEach(el => MOTION.prop(el, 'width', B[el.dataset.w](c), '%', { immediate: initial }));
  $$('[data-h]', live).forEach(el => MOTION.prop(el, 'height', B[el.dataset.h](c), '%', { immediate: initial }));
  $$('[data-l]', live).forEach(el => MOTION.prop(el, 'left', B[el.dataset.l](c), '%', { immediate: initial }));
  $$('.stack', live).forEach(stack => {
    const parts = $$('[data-grow]', stack).map(el => ({ el, v: Math.max(0, num(B[el.dataset.grow](c))) }));
    const total = parts.reduce((s, p) => s + p.v, 0) || 1; const width = stack.clientWidth;
    parts.forEach(({ el, v }) => {
      el.hidden = v <= 0; el.style.flexBasis = '0';
      MOTION.prop(el, 'flexGrow', v, '', { immediate: initial, precision: 0.05 });
      el.classList.toggle('tight', v / total * width < 96);
    });
  });
  $$('[data-lottie-of]', live).forEach(el => playMark(el, B[el.dataset.lottieOf](c)));
  if (!initial) announce(c);
}

/* ── Scenario status (top bar) and screen-reader announcement ── */
function updateScenario() {
  const box = $('#scenario');
  const shared = sharedEdits(), local = decEdits();
  const n = shared.length + local.length;
  box.hidden = n === 0;
  if (n) $('#scenario-text').textContent = `Your scenario · ${n} change${n === 1 ? '' : 's'}`;
}
let announceTimer = 0, lastAnnounce = '';
function announce(c) {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    const t = S.tab;
    const text = t === 'obj1' ? `Viability gap ${signedRmT(c.p.gap)}. B30 viability gap check ${c.p.pricePass ? 'passes' : 'fails'}.`
      : t === 'obj3' ? (c.e.row ? `${scenarioName(S.scenario)}, ${periodLabel(S.horizon)}: lasts the whole period in ${pct(c.e.solvency, 1)} of saved paths, the first 6 months in ${pct(c.e.survival6m, 1)}.` : 'No saved run for this choice.')
      : t === 'obj2' ? `Money in each year ${rmMn(fixedNow(S) + c.f.fundingEstimate, 1)}. BSL ${rmMn(c.f.bslRevenue, 1)}.`
      : t === 'obj4' ? `Blend ${c.p.mandate}. ${gapWords(c.p.decisionReason)}` : `Blend ${c.dp.mandate}. ${gapWords(c.dp.decisionReason)}`;
    if (text !== lastAnnounce) { lastAnnounce = text; $('#announce').textContent = text; }
  }, 600);
}

/* ── Lottie (offline lottie-web light player), with an owner for every instance ── */
const LOTTIE_ICONS = JSON.parse(document.getElementById('lottie-icons').textContent);
const LOTTIE_FLOW = JSON.parse(document.getElementById('lottie-flow').textContent);
const fresh = data => JSON.parse(JSON.stringify(data)); // the player mutates animation data
const LIVE = new Set();
const track = anim => { LIVE.add(anim); return anim; };
function sweepAnims() { for (const a of LIVE) if (!a.wrapper?.isConnected || a.wrapper.closest('.is-leaving')) { a.destroy(); LIVE.delete(a); } }
function playMark(el, state) {
  if (el._state === state || !window.lottie) return;
  el._state = state;
  if (el._anim) { el._anim.destroy(); LIVE.delete(el._anim); }
  const data = LOTTIE_ICONS[state] ?? LOTTIE_ICONS.B20;
  el._anim = track(window.lottie.loadAnimation({ container: el, renderer: 'svg', loop: false, autoplay: !reduced(), animationData: fresh(data) }));
  if (reduced()) el._anim.goToAndStop(data.op - 1, true);
}
function playFlows(root) {
  if (!window.lottie) return;
  $$('[data-lottie-flow]', root).forEach(el => {
    const anim = track(window.lottie.loadAnimation({ container: el, renderer: 'svg', loop: reduced() ? false : 2, autoplay: !reduced(), animationData: fresh(LOTTIE_FLOW) }));
    if (reduced()) anim.goToAndStop(20, true);
  });
}
// Reduced motion switched on mid-session: settle everything at its final state now.
MOTION.watch(reduce => {
  if (!reduce) return;
  for (const a of LIVE) { try { a.goToAndStop(a.totalFrames - 1, true); } catch {} }
  document.getAnimations?.().forEach(a => { try { a.finish(); } catch { a.cancel(); } });
});

/* ── Print: an explicit decision record, not just the current step ── */
function printSummary() {
  const c = compute();
  const rows = [
    ['Diesel price (MOPS)', rmT(c.dc.mops, 2), Object.hasOwn(S.dec, 'mops') ? 'Set on Decision now' : same(S.mops, DEFAULTS.mops) ? `Snapshot ${SNAP_MONTH}` : 'Your scenario (OBJ1)'],
    ['Biodiesel cost (PME)', rmT(c.dc.pme, 2), Object.hasOwn(S.dec, 'pme') ? 'Set on Decision now' : S.pmeMode === 'formula' ? 'Fitted estimate (OBJ1)' : same(S.pme, DEFAULTS.pme) ? `Snapshot ${SNAP_MONTH}` : 'Your scenario (OBJ1)'],
    ['Fund balance', rmMn(c.dc.fund), Object.hasOwn(S.dec, 'fund') ? 'Set on Decision now' : same(S.fund, DEFAULTS.fund) ? 'Snapshot' : 'Your scenario (OBJ4)'],
    ['B30 approval', c.dc.b30Auth ? 'Assumed' : 'Not assumed', Object.hasOwn(S.dec, 'b30Auth') ? 'Set on Decision now' : 'OBJ4'],
  ];
  const checks = [['Price gap above RM 0/t', signedRmT(c.dp.gap), c.dp.pricePass], [`Fund above ${rmMn(FUND_LIMIT, 2)}`, rmMn(c.dc.fund), c.dp.fundSafe], ['B30 approval', c.dc.b30Auth ? 'Assumed' : 'Not assumed', Boolean(c.dc.b30Auth)]];
  $('#print-summary').innerHTML = `<h1>Mandate Decision Studio · decision summary</h1>
    <p>${String(META.modelStatus)} · data through ${DATA_THROUGH} · model ${META.modelVersion ?? ''} estimated ${META.estimatedAtLabel ?? ''} · printed ${new Date().toLocaleDateString('en-MY')}</p>
    <table><thead><tr><th>Input</th><th>Value</th><th>Source</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</tbody></table>
    <table><thead><tr><th>Rule check</th><th>Value</th><th>Result</th></tr></thead><tbody>${checks.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2] ? 'Pass' : 'Fail'}</td></tr>`).join('')}</tbody></table>
    <p class="ps-result">Blend under these settings: <b>${c.dp.mandate}</b>. ${gapWords(c.dp.decisionReason)}</p>
    <p>Money in each year (${PROD_PERIOD}): export-point levy ${rmMn(FIXED_EXPORT, 1)} and production tax ${rmMn(fixedNow(c.dc) - FIXED_EXPORT, 1)}, counted as in place at a placeholder rate; BSL ${rmMn(c.df.bslRevenue, 1)}; savings ${rmMn(c.df.paidSavings, 1)}, a yearly estimate. Starting money ${rmMn(c.dc.governmentSeed)}, paid once. Not cash in hand.</p>
    <ul><li>Values are simulated placeholders from the reviewed snapshot, not official MPOB figures.</li><li>Controls do not rerun the research models.</li><li>B15 is a proposed safeguard only. WPL is a baseline reference only.</li><li>This is a result under stated assumptions, not a forecast, budget or B30 approval.</li></ul>`;
}
window.addEventListener('beforeprint', printSummary);

/* ── Events ──────────────────────────────────────────── */
document.addEventListener('input', event => {
  const el = event.target.closest('[data-range]');
  if (el) set(el.dataset.range, Number(el.value), 'drag');
});
document.addEventListener('change', event => {
  if (event.target.closest('[data-range]')) S.cause = 'commit';
  const pickEl = event.target.closest('[data-select]');
  if (pickEl) set(pickEl.dataset.select, Number(pickEl.value));
});

// Exact-value fields: a draft until committed. Invalid text and Escape never change the model.
const NUM_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?$/;
function parseTyped(text) {
  const t = String(text).trim().replace(/^RM\s*/i, '').replace(/\s*(?:\/\s*t|mn|%)$/i, '').trim();
  if (!t || !/\d/.test(t) || !NUM_RE.test(t)) return null;
  return Number(t.replace(/,/g, ''));
}
const errorBox = el => document.getElementById(el.getAttribute('aria-describedby'));
function showError(el, message) { el.setAttribute('aria-invalid', 'true'); const box = errorBox(el); if (box) { box.textContent = message; box.hidden = false; } }
function clearError(el) { el.removeAttribute('aria-invalid'); const box = errorBox(el); if (box) { box.hidden = true; box.textContent = ''; } }
function commitNumber(el) {
  if (el.value.trim() === el._start) return true; // focused and left unchanged: nothing to commit
  const cfg = SL[baseKey(el.dataset.num)];
  const typed = parseTyped(el.value);
  if (typed === null) { showError(el, `“${el.value.trim()}” is not a number. The value was not changed.`); return false; }
  const value = cfg.parse ? cfg.parse(typed) : typed;
  if (value < cfg.min || value > cfg.max) { showError(el, `Enter a value from ${cfg.fmt(cfg.min)} to ${cfg.fmt(cfg.max)}. The value was not changed.`); return false; }
  clearError(el);
  if (!same(value, num(get(el.dataset.num)))) set(el.dataset.num, value);
  return true;
}
document.addEventListener('focusin', event => {
  const el = event.target.closest('[data-num]');
  if (!el) return;
  const cfg = SL[baseKey(el.dataset.num)]; const v = num(get(el.dataset.num));
  el.value = cfg.raw ? cfg.raw(v) : String(Math.round(v * 100) / 100);
  el._start = el.value; el._handled = false;
  el.select();
});
document.addEventListener('focusout', event => {
  const el = event.target.closest('[data-num]');
  if (!el) return;
  if (!el._handled) commitNumber(el);
  el._handled = false;
  refresh();
});

const TAB_KEYS = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity };
document.addEventListener('keydown', event => {
  const field = event.target.closest?.('[data-num]');
  if (field && event.key === 'Enter') {
    event.preventDefault();
    if (commitNumber(field)) { field._handled = true; field.blur(); } else field.select();
    return;
  }
  if (field && event.key === 'Escape') { event.preventDefault(); clearError(field); field.value = field._start ?? field.value; field._handled = true; field.blur(); return; }
  const tabEl = event.target.closest?.('[role="tab"]');
  if (tabEl && event.key in TAB_KEYS) {
    event.preventDefault();
    const k = tabIndex(tabEl.dataset.tab), d = TAB_KEYS[event.key];
    const next = TABS[d === Infinity ? TABS.length - 1 : d === -Infinity ? 0 : (k + d + TABS.length) % TABS.length];
    goTab(next.id, { instant: true });
    $(`#tab-${next.id}`).focus();
    return;
  }
  if (event.target.closest('input, textarea, select, [role="tab"], details, summary')) return;
  if (event.key === 'ArrowRight') goStep(S.step[S.tab] + 1, { instant: true });
  if (event.key === 'ArrowLeft') goStep(S.step[S.tab] - 1, { instant: true });
});
document.addEventListener('click', event => {
  const t = event.target.closest('button, summary');
  if (!t) return;
  if (t.dataset.tab) return goTab(t.dataset.tab, t.dataset.step !== undefined ? { step: Number(t.dataset.step) } : {}); // Home links can open a given step
  if (t.dataset.go !== undefined) { SOUND.tap(); return goStep(Number(t.dataset.go)); } // a step box clicks like a phone key
  if (t.hasAttribute('data-back')) { SOUND.tap('back'); return goStep(S.step[S.tab] - 1); }
  if (t.hasAttribute('data-next')) {
    SOUND.tap('next');
    const tab = tabById(S.tab); const i = S.step[tab.id];
    if (i < tab.steps.length - 1) return goStep(i + 1);
    const nextTab = TABS[TABS.indexOf(tab) + 1];
    if (nextTab) return goTab(nextTab.id, { step: 0 });
    return goStep(0);
  }
  if (t.dataset.set !== undefined) return set(t.dataset.set, t.dataset.type === 'num' ? Number(t.dataset.val) : t.dataset.val);
  if (t.dataset.switch) return set(t.dataset.switch, !get(t.dataset.switch));
  if (t.dataset.reset) return resetKey(t.dataset.reset);
  if (t.hasAttribute('data-use-objectives')) return useObjectiveSettings();
  if (t.hasAttribute('data-restore')) return restoreSnapshot();
  if (t.hasAttribute('data-print')) { printSummary(); return window.print(); }
  if (t.hasAttribute('data-replay')) t.closest('.stage').querySelector('[data-cycle]').classList.toggle('again');
});
window.addEventListener('resize', () => movePill(false));
window.addEventListener('hashchange', () => { const h = readHash(); if (h && (h.tab !== S.tab || h.step !== S.step[h.tab])) goTab(h.tab, { step: h.step, instant: true }); });

// Swipe the step card: 1:1 tracking, rubber-band at the first and last step, momentum decides.
// Sideways swipes. On a touch screen a swipe anywhere on the page changes tab, the same in both directions: Home to Decision
// now. It used to change step first on the step card, so from Step 1 a swipe right changed tab but a swipe left did not.
// The row of step boxes keeps its own sideways scroll. With a mouse, dragging the step card still changes step.
const tabBeside = dir => TABS[tabIndex(S.tab) + dir];
MOTION.swipe(document, {
  surface: '.stage:not(.is-leaving)',
  ignore: 'input, textarea, select, summary, .map-wrap, .compare-wrap, [data-no-swipe]',
  mouseOnly: true,
  can: dir => { const i = S.step[S.tab] + dir; return (i >= 0 && i < tabById(S.tab).steps.length) || Boolean(tabBeside(dir)); },
  onMove: (el, offset, width) => MOTION.fluid(el).set({ x: offset, s: 1 - Math.min(0.02, Math.abs(offset) / width * 0.04) }),
  onEnd: (el, { commit, dir, offset, velocity }) => {
    if (commit) {
      MOTION.haptic(8);
      const i = S.step[S.tab] + dir;
      if (i >= 0 && i < tabById(S.tab).steps.length) return goStep(i, { handoff: { offset, velocity } });
      return goTab(tabBeside(dir).id);
    }
    MOTION.fluid(el).to({ x: 0, s: 1 }, { response: 0.38, damping: 0.8, velocity: { x: velocity } });
  },
});
MOTION.swipe(document, {
  // The whole screen, margins too: a thumb swiping left usually starts close to the right edge, outside the page's own box.
  surface: event => (event.target.closest?.('.topbar, dialog, .theme-pop, .sound-fab, .fold-layer') ? null : $('#page > .page:not(.is-leaving)')),
  ignore: '.flow-wrap, .guide-knob, input, textarea, select, summary, .map-wrap, .compare-wrap, [data-no-swipe]',
  touchOnly: true,
  edge: 24, // the left edge is the phone's back gesture
  edgeRight: 6,
  can: dir => Boolean(tabBeside(dir)),
  onMove: (el, offset) => MOTION.fluid(el).set({ x: offset }),
  onEnd: (el, { commit, dir, velocity }) => {
    if (commit) { MOTION.haptic(8); return goTab(tabBeside(dir).id); }
    const f = MOTION.fluid(el);
    f.to({ x: 0 }, { response: 0.38, damping: 0.8, velocity: { x: velocity } }).then(done => { if (done) f.clear(); });
  },
});

/* ── Start ───────────────────────────────────────────── */
const statusWord = String(META.modelStatus).toLowerCase().replace(/^\w/, ch => ch.toUpperCase());
$('#status').innerHTML = `<i></i><span class="status-long">${statusWord} · data through ${DATA_THROUGH}</span><span class="status-short">Snapshot · ${DATA_THROUGH}</span>`;
$('#scenario').innerHTML = `<span id="scenario-text"></span><button type="button" class="btn-link" data-restore>Restore snapshot</button>`;
const fromHash = readHash();
if (fromHash) { S.tab = fromHash.tab; S.step[fromHash.tab] = fromHash.step; }
renderTabs();
renderPage(0);
if (!reduced()) { const first = $('.page'); const f = MOTION.fluid(first).set({ y: 16, o: 0 }); f.to({ y: 0, o: 1 }, { response: 0.5 }).then(done => { if (done) f.clear(); }); }
document.fonts?.ready?.then(() => movePill(false));
