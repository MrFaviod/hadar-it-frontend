'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dashboard = fs.readFileSync(path.join(root, 'assets/js/dashboard-views.js'), 'utf8');
const settings = fs.readFileSync(path.join(root, 'assets/js/monitoring-settings.js'), 'utf8');

test('the availability note closes the inventory subtraction', () => {
  assert.match(dashboard, /if \(Number\(stats\.notMonitored\) > 0\) parts\.push\(tr\('ui\.dashboard\.kpi_unmonitored_note'/,
    'readings + no data + not monitored must add up to the total');
});

test('the gauge writes the percent sign with the same spacing as the KPI', () => {
  assert.match(dashboard, /<strong>\{\{ format\(model\.stats\.availability\) \}\}<small> %<\/small><\/strong>/);
});

test('a dashboard alert carries its opening instant', () => {
  assert.match(dashboard, /const at = alert\.createdAt;/);
  assert.match(dashboard, /return \[level && level\.label, name, state, since\]\.filter\(Boolean\)\.join\(' · '\);/);
});

test('an asset option keeps the full name and its own code', () => {
  assert.match(settings, /const name = String\(\(asset && \(asset\.name \|\| asset\.id\)\) \|\| ''\);/,
    'the name is the asset name as the directory writes it, site token included');
  assert.match(settings, /if \(code && name && code !== name && !name\.endsWith\(' · ' \+ code\)\) return name \+ ' · ' \+ code;/,
    'the row reads name plus its own code, never a code from another site');
  assert.doesNotMatch(settings, /if \(site\) \{/, 'no prefix heuristic splits the name');
  const optionBody = settings.slice(settings.indexOf('function assetOption'), settings.indexOf('return name || code;'));
  assert.doesNotMatch(optionBody, /split\(' · '\)/, 'assetOption never cuts the name at the separator');
});

test('a profile that measures without thresholds says so next to its state', () => {
  assert.match(settings, /alertsByValue \? tr\('ui\.monitoring\.settings\.tag\.active'\) : tr\('ui\.monitoring\.settings\.tag\.checks_only'\)/);
  assert.doesNotMatch(settings, /caution: alertsByValue/, 'one fact, one tag: no second chip repeating that there are no thresholds');
});

test('zone labels use the Spanish city name', () => {
  assert.match(settings, /Asuncion: 'Asunción'/);
  assert.match(settings, /const city = CITY_LABELS\[rawCity\] \|\| rawCity;/);
});

test('the dashboard and the supervision page count the same supervised population', () => {
  const vm = require('node:vm');
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const c = vm.createContext({ console, Date, URL, setTimeout, clearTimeout, localStorage: storage, sessionStorage: storage });
  c.window = c;
  for (const file of ['workspace-engine', 'dashboard-preferences', 'phase10-api', 'dashboard-model']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'assets/js/' + file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  const row = (id, status, monitored, uptimePct) => ({ assetId: id, assetName: id, assetCode: id, status, monitored, uptimePct, latencyMs: null, lastCheckAt: '' });
  const snapshot = {
    generatedAt: '2026-11-27T13:00:00Z',
    stats: { total: 16, monitored: 6, up: 3, degraded: 0, down: 0, unmonitored: 8, unknown: 5 },
    rows: [
      row('A', 'up', true, 100), row('B', 'up', true, 100), row('C', 'up', true, 100),
      row('D', 'unknown', true, null), row('E', 'unknown', true, null), row('F', 'unknown', true, null),
      row('G', 'unknown', false, null), row('H', 'unknown', false, null)
    ]
  };
  const model = c.AssetDashboardModel.fromSummary(snapshot, { period: '24h' });
  assert.equal(model.stats.monitored, 8, 'total minus unmonitored');
  assert.equal(model.stats.notMonitored, 8);
  assert.equal(model.stats.monitoredNoData, 5, 'unknown rows are supervised without a reading');
  assert.equal(model.stats.monitoredNoData + model.rows.filter(r => r.uptimePct !== null).length + model.stats.notMonitored, 16);
});

test('the alert window asset list uses the same de-duplicated label as the pickers', () => {
  assert.match(settings, /\{\{ assetLabelName\(asset\) \}\}/);
  assert.match(settings, /white-space:nowrap/);
  assert.doesNotMatch(settings, /asset\.name \}\}<template v-if="asset\.code">/);
});

test('the latency chart compares devices with bars, not a line across categories', () => {
  const views = fs.readFileSync(path.join(root, 'assets/js/monitoring-views.js'), 'utf8');
  assert.match(views, /mon-device-bars--latency/);
  assert.doesNotMatch(views, /mon-chart v-if="latencyPoints/);
});
