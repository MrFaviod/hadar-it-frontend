'use strict';
// Round 6, lane monitoring-a: one lifecycle word per alert, one clock per row,
// a chart that names its population and an alert header that agrees with its
// own history. Source-level checks: they fail the moment a template re-adds a
// second state tag or a page falls back to a paged list for a total.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const VIEWS = fs.readFileSync(path.join(ROOT, 'assets/js/monitoring-views.js'), 'utf8');
const API = fs.readFileSync(path.join(ROOT, 'assets/js/monitoring-api.js'), 'utf8');
const DASH = fs.readFileSync(path.join(ROOT, 'assets/js/dashboard-views.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'assets/css/monitoring.css'), 'utf8');

test('an acknowledged alert prints one lifecycle word, never active and seen together', () => {
  assert.match(VIEWS, /if \(alert\.state === 'firing'\) return alert\.acknowledged \? tr\('ui\.monitoring\.alert_state\.seen'\) : tr\('ui\.monitoring\.alert_state\.active'\)/);
  assert.doesNotMatch(VIEWS, /alert\.acknowledged" class="mon-tag"/, 'the extra seen tag must not come back beside the state tag');
  const stateTags = VIEWS.match(/\{\{ stateDisplay\(alert\) \}\}/g) || [];
  assert.ok(stateTags.length >= 3, 'every alert list prints the shared state copy');
});

test('the alert header takes its state from the same helper as the lists', () => {
  assert.match(VIEWS, /stateLabel\(\) \{\s*return alertStateDisplay\(this\.alert\);/);
});

test('a row degraded by an alert shows that alert\'s clock, not the device probe clock', () => {
  assert.match(VIEWS, /attentionClock\(row\) \{[\s\S]*?const alert = this\.activeAlertFor\(row\.assetId\);[\s\S]*?alert \? alert\.startsAt : row\.lastCheckAt/);
  assert.match(VIEWS, /\{\{ attentionClock\(row\) \}\}/);
  assert.doesNotMatch(VIEWS, /\{\{ rel\(row\.lastCheckAt\) \}\}/, 'the attention list must not keep a second clock');
});

test('the alerts tab dates an alert the way the supervision page does', () => {
  assert.match(VIEWS, /<time style="white-space:nowrap" :datetime="alert\.startsAt" :title="fmtDateTime\(alert\.startsAt\)">\{\{ alertClock\(alert\.startsAt\) \}\}<\/time>/, 'the time is its own item so it never starts a line with a dangling separator');
  assert.match(VIEWS, /· \{\{ alertClock\(alert\.startsAt\) \}\}<\/p>/, 'the active-alert panel uses the same instant');
});

test('the availability chart states that it only holds devices with readings', () => {
  assert.match(VIEWS, /chartScope\(\) \{[\s\S]*?this\.availabilityPoints\.length[\s\S]*?tr\('ui\.monitoring\.center\.chart_scope_devices', \{ shown, count: total \}\)/);
  assert.match(VIEWS, /chartMissing\(\) \{[\s\S]*?this\.chartMissingRows[\s\S]*?tr\('ui\.monitoring\.center\.chart_missing_named', \{ count: rows\.length, names \}\)/);
  assert.match(VIEWS, /chartLabel\(\) \{[\s\S]*?base \+ ' · ' \+ scope/, 'the scope rides in the chart title, not in a caption under an empty slot');
  assert.match(VIEWS, /class="mon-chart mon-device-bars" role="img" :aria-label="chartAria"/, 'per-device values are bars, not a line between unrelated devices');
  assert.match(VIEWS, /v-for="point in availabilityPoints"/);
  assert.doesNotMatch(VIEWS, /mon-chart-scope/, 'no orphan caption is left behind when the chart is not drawn');
});

test('the alert header starts where its history says it opened', () => {
  assert.match(VIEWS, /startedAt\(\) \{[\s\S]*?event\.action === 'opened'[\s\S]*?return alert\.startsAt \|\| opened \|\| ''/);
  assert.match(VIEWS, /label: tr\('ui\.monitoring\.alert\.start'\), value: fmtDateTime\(this\.startedAt\)/);
  assert.doesNotMatch(VIEWS, /label: tr\('ui\.monitoring\.alert\.incident_field'\)/, 'the incident is a header tag and an action, not a third metric');
  assert.match(VIEWS, /sameSignal\(\) \{[\s\S]*?Math\.abs\([\s\S]*?60000/, 'a last signal equal to the opening is not printed twice');
});

test('the unread badge counts the server total instead of the page it happens to hold', () => {
  assert.match(API, /monitoringUnreadCount\(\) \{[\s\S]*?if \(!api \|\| api\.inboxUnreadTotal === null\) return 0;[\s\S]*?return api\.inboxUnreadTotal;/);
  assert.doesNotMatch(API, /api\.inbox\.items\.filter\(\(item\) => item\.unread\)\.length/, 'a paged list cannot stand in for the unread total');
});

test('the panel availability note names the base of the percentage', () => {
  assert.match(DASH, /availabilityBase\(\) \{[\s\S]*?row\.uptimePct !== null/);
  assert.match(DASH, /tr\('ui\.dashboard\.kpi_reading_base', \{ count: base, total: stats\.total \}\)/);
  assert.doesNotMatch(DASH, /parts = \[tr\('ui\.dashboard\.kpi_online_count'/, 'the note no longer opens with a count that has no denominator');
});

test('the gauge does not repeat the period its widget header already prints', () => {
  assert.doesNotMatch(DASH, /<strong>\{\{ format\(model\.stats\.availability\) \}\}<small>%<\/small><\/strong><span>/);
});
