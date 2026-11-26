// node --test test.mjs
// Confirms the User-level rules give exactly the V3 results on the same reviewed snapshot.
// Inside the project it compares against V3's own files; in the standalone repo, against reference/v3/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as user from './src/model.js';

const inProject = existsSync(new URL('../V3_DASHBOARD_APP', import.meta.url));
const v3Dir = inProject ? '../V3_DASHBOARD_APP/src/content/dashboard/' : './reference/v3/';
const v3 = await import(`${v3Dir}evidence-model.mjs`);
const { fundingAmounts: v3Funding } = await import(`${v3Dir}funding-arithmetic.mjs`);
const page = inProject ? '../MPOB_Mandate_Decision_Studio_user_level.html' : './index.html';
const snapshot = JSON.parse(readFileSync(new URL(inProject ? '../../data/V3_DASHBOARD_SNAPSHOT.json' : './data/V3_DASHBOARD_SNAPSHOT.json', import.meta.url)));
const ingredients = JSON.parse(readFileSync(new URL('./data/ingredients.json', import.meta.url), 'utf8'));
const q = snapshot.queries;
const a = q.model_assumptions.rows[0];
const base = q.decision_snapshot.rows[0];
const src = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('policy rule matches V3 across a price × fund × approval grid', () => {
  for (let mops = 1500; mops <= 6000; mops += 250) for (let pme = 1500; pme <= 6000; pme += 250)
    for (const fund of [0, 300, 693.47, 693.4767, 693.48, 1000, 6000]) for (const b30Auth of [false, true]) {
      assert.deepEqual(user.policyState({ mops, pme, fund, b30Auth }, a), v3.policyState({ mops, pme, fund, b30Auth }, a));
    }
});
test('equality is not a pass: gap 0 and fund at the limit both fail B30', () => {
  const r = user.policyState({ mops: 4000, pme: 4000, fund: Number(a.fundSafetyMultiple) * Number(a.rolling12AvgB20DrawdownRmMn), b30Auth: true }, a);
  assert.equal(r.pricePass, false); assert.equal(r.fundSafe, false); assert.equal(r.mandate, 'B20');
});
test('latest snapshot gives B20 with gap −646.01 and fund limit 693.48', () => {
  const r = user.policyState({ mops: base.mopsRmT, pme: base.pmeRmT, fund: base.fundRmMn, b30Auth: false }, a);
  assert.equal(r.mandate, 'B20');
  assert.ok(Math.abs(r.gap - -646.01) < 1e-9);
  assert.ok(Math.abs(r.fundThreshold - 693.4767) < 1e-3);
  assert.equal(r.decisionReason, 'Keep B20: the price gap is not above the B30 limit.');
});
test('B15 appears only as the V3 deep-stress case', () => {
  assert.equal(user.policyState({ mops: 1500, pme: 2100, fund: 0, b30Auth: false }, a).mandate, 'B15');
  assert.equal(user.policyState({ mops: 1500, pme: 2000, fund: 0, b30Auth: false }, a).mandate, 'B20');
});
test('funding arithmetic matches V3 and the nine saved BSL points', () => {
  for (const productionPct of [90, 100, 110]) for (const bslRate of [0, 20, 25, 30, 100]) for (const share of [0, 0.25, 1]) {
    const args = { baseProductionMt: a.annualCpoProductionMt, productionPct, bslRate, savingsEstimate: 80.72, savingsShare: share, startingMoney: 100 };
    assert.deepEqual(user.fundingAmounts(args), v3Funding(args));
  }
  for (const row of q.rq3_bsl.rows) {
    const pct = row['Production scenario'].startsWith('Low') ? 90 : row['Production scenario'].startsWith('High') ? 110 : 100;
    const r = user.fundingAmounts({ baseProductionMt: a.annualCpoProductionMt, productionPct: pct, bslRate: row['BSL rate (RM/t)'], savingsEstimate: 0, savingsShare: 0, startingMoney: 0 });
    assert.ok(Math.abs(r.bslRevenue - row['Annual revenue (RM mn)']) <= 0.011);
  }
});
test('fund-survival selection matches V3 for every whole-percent share', () => {
  for (const h of ['9', '60']) for (const s of ['A', 'B', 'C', 'D']) for (let p = 0; p <= 100; p++) {
    assert.deepEqual(user.selectRq2(q, h, s, p / 100), v3.selectRq2(q, h, s, p / 100));
  }
  assert.deepEqual(user.rq2CaptureChoices(q, '9'), [1]);
  assert.deepEqual(user.rq2CaptureChoices(q, '60'), [0.25, 0.5, 0.75, 1]);
});
test('the saved fund grid covers every case and agrees with the full saved runs at the default money', () => {
  for (const h of ['9', '60']) for (const s of ['A', 'B', 'C', 'D', 'E']) {
    const full = user.selectRq2(q, h, s, 1);
    const grid = user.selectFund(q, h, s, base.bslRateRmT, 1, a.seedCapitalRmMn);
    assert.ok(full.row, `no saved run for ${s} ${h}`);
    assert.equal(grid.solvency, full.solvency, `${s} ${h}`);
    assert.equal(grid.survival6m, full.survival6m, `${s} ${h}`);
  }
  assert.equal(user.selectFund(q, '60', 'A', 33, 1, 1000).row, undefined);
  const more = user.selectFund(q, '60', 'B', 25, 1, 10000), less = user.selectFund(q, '60', 'B', 0, 1, 1000);
  assert.ok(more.solvency > less.solvency, 'more money must not lower survival');
});
test('fitted cost from the reviewed master inputs reproduces the saved diagnostic within coefficient rounding', () => {
  assert.equal(ingredients.period, base.period);
  const fitted = user.fittedPme(q.rq1_coefficients.rows, { cpoLag: q.rq1_monthly.rows.at(-2).cpoRmT, methanol: ingredients.methanol, glycerol: ingredients.glycerol });
  const saved = q.rq1_apmbio_diagnostic.rows.find(r => r.component.startsWith('Fitted PME')).rmTonne;
  assert.ok(Math.abs(fitted - saved) < 0.5, `fitted ${fitted} vs saved ${saved}`);
});
test('built page embeds the same snapshot queries and its release identity', () => {
  const html = readFileSync(new URL(page, import.meta.url), 'utf8');
  const json = JSON.parse(html.match(/<script type="application\/json" id="mpob-snapshot">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(json.queries, q);
  assert.match(json.snapshotSha256, /^[0-9a-f]{64}$/);
  assert.equal(json.releaseFingerprint, snapshot.releaseFingerprint);
  assert.ok(!/<script[^>]+src=|<link[^>]+rel="stylesheet"/.test(html), 'page must load nothing from the network');
});
test('the snapshot check accepts the reviewed snapshot and rejects a broken one', () => {
  const app = src('./src/app.js');
  const block = app.slice(app.indexOf('const REQUIRED = {'), app.indexOf('const PROBLEMS'));
  const snapshotProblems = new Function(`${block}; return snapshotProblems;`)();
  assert.deepEqual(snapshotProblems(snapshot), []);
  const broken = structuredClone(snapshot);
  delete broken.queries.rq2_seed; broken.queries.model_assumptions.rows[0].fundSafetyMultiple = null;
  assert.ok(snapshotProblems(broken).length >= 2);
});
// Skipped in a User-only copy, which has no Developer level beside it to compare with.
const hasDeveloperLevel = existsSync(new URL('../STUDIO_DEVELOPER_LEVEL/src/model.js', import.meta.url));
test('shared files are identical in the User and Developer levels (one source, two presentations)', { skip: !inProject || !hasDeveloperLevel }, () => {
  for (const file of ['motion.js', 'theme.js', 'home.js', 'hall.js', 'morph.js', 'art.js', 'sound.js', 'guide.js', 'shared.css']) {
    assert.equal(src(`./src/${file}`), src(`../STUDIO_DEVELOPER_LEVEL/src/${file}`), `${file} has drifted`);
  }
  const strip = text => text.replace(/^\/\/.*\n/gm, '');
  const dev = strip(src('../STUDIO_DEVELOPER_LEVEL/src/model.js'));
  assert.ok(dev.includes(strip(src('./src/model.js')).trim().split('\n').slice(0, 40).join('\n')), 'model.js rules have drifted');
});

test('every script in the built page compiles', async () => {
  const { Script } = await import('node:vm');
  const html = readFileSync(new URL(page, import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script(?![^>]*json)[^>]*>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length > 0);
  for (const [, code] of scripts) new Script(code);
});
