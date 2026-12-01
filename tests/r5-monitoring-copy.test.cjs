'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const CATALOG_KEYS = [
  'ui.dashboard.kpi_attention', 'ui.dashboard.kpi_attention_none', 'ui.dashboard.kpi_down_note',
  'ui.dashboard.kpi_degraded_note', 'ui.dashboard.kpi_alert_note', 'ui.dashboard.kpi_alerts_high',
  'ui.dashboard.kpi_alerts_medium', 'ui.dashboard.kpi_alerts_low', 'ui.dashboard.kpi_alerts_none',
  'ui.dashboard.kpi_online_count', 'ui.dashboard.kpi_no_data_note', 'ui.monitoring.unmonitored.title_count',
  'ui.monitoring.action.view_unread', 'ui.dashboard.alert_seen', 'ui.dashboard.alert_unseen',
  'ui.monitoring.alert_state.active', 'ui.monitoring.center.summary_active', 'ui.monitoring.center.summary_critical',
  'ui.monitoring.center.summary_unseen', 'ui.monitoring.card.down', 'ui.monitoring.card.degraded',
  'ui.monitoring.check.icmp', 'ui.monitoring.check.node', 'ui.monitoring.check.snmp', 'ui.monitoring.check.http',
  'ui.monitoring.check.tcp', 'ui.monitoring.check.dns', 'ui.monitoring.check.windows',
  'ui.monitoring.category.notebooks', 'ui.monitoring.category.routers', 'ui.monitoring.category.switches',
  'ui.monitoring.settings.tag.availability_only', 'ui.monitoring.settings.threshold.equal',
  'ui.monitoring.settings.exporter_none', 'ui.alerts.window.empty', 'ui.notifications.settings.field.secret_ref',
  'ui.notifications.settings.hint.secret_ref', 'ui.notifications.settings.placeholder.secret_ref',
  'ui.monitoring.day.mon', 'ui.monitoring.day.tue', 'ui.monitoring.day.wed', 'ui.monitoring.day.thu',
  'ui.monitoring.day.fri', 'ui.monitoring.day.sat', 'ui.monitoring.day.sun', 'ui.monitoring.alert.no_incident',
  'ui.monitoring.alert_state.seen', 'ui.monitoring.alert_state.pending', 'ui.dashboard.alert_line',
  'ui.dashboard.maintenance_upcoming', 'ui.monitoring.card.unread', 'ui.monitoring.settings.threshold.empty_hint'
];

function context() {
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const c = vm.createContext({ console, Date, URL, setTimeout, clearTimeout, AbortController, localStorage: storage, sessionStorage: storage });
  c.window = c;
  // The panel must reuse the same humanizer as the alert list; the stub keeps
  // this test about delegation, not about copying the regex again.
  c.AssetMonitorApi = {
    humanAlertTitle(summary, description, alertName) {
      return String(description || summary || alertName || '').replace(/ ficticia/gi, '').replace(/ de demostración/gi, '');
    }
  };
  for (const file of ['workspace-engine', 'dashboard-preferences', 'phase10-api', 'dashboard-model']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'assets/js/' + file + '.js'), 'utf8'), c, { filename: file + '.js' });
  }
  return c;
}

function summary(overrides = {}) {
  const rows = [
    { assetId: 'a1', assetName: 'Hipervisor Norte', assetCode: 'DEMO-001', category: 'servers', siteId: 'north', status: 'up', monitored: true, reason: '', uptimePct: 100, latencyMs: 4, lastCheckAt: '2026-11-27T10:00:00Z', target: { kind: 'asset', id: 'a1' } },
    { assetId: 'a2', assetName: 'Switch Sur', assetCode: 'DEMO-004', category: 'switches', siteId: 'south', status: 'unknown', monitored: true, reason: 'no_data', uptimePct: null, latencyMs: null, lastCheckAt: '', target: { kind: 'asset', id: 'a2' } },
    { assetId: 'a3', assetName: 'Cámara recepción', assetCode: 'DEMO-006', category: 'cameras', siteId: 'north', status: 'unmonitored', monitored: false, reason: 'monitoring_off', uptimePct: null, latencyMs: null, lastCheckAt: '', target: { kind: 'asset', id: 'a3' } },
    { assetId: 'a4', assetName: 'Impresora', assetCode: 'DEMO-013', category: 'printers', siteId: 'south', status: 'unmonitored', monitored: false, reason: '', uptimePct: null, latencyMs: null, lastCheckAt: '', target: { kind: 'asset', id: 'a4' } }
  ];
  return {
    stats: { total: 4, monitored: 2, up: 1, degraded: 0, down: 0, unmonitored: 2, unknown: 0, criticalAlerts: 0, unacknowledged: 1, activeIncidents: 1 },
    availability: { current: 100, configured: true, samples: [{ label: '24h', value: 100 }, { label: '7d', value: 100 }, { label: '30d', value: 100 }] },
    latency: { current: null },
    distribution: [{ id: 'up', count: 1 }, { id: 'unknown', count: 1 }, { id: 'unmonitored', count: 2 }],
    severity: [{ id: 'warning', count: 1 }],
    activeAlerts: [{
      id: 'al1', title: 'DemoCameraOffline', description: 'La cámara ficticia dejó de responder',
      severity: 'warning', assetId: 'a3', assetName: 'Cámara recepción', assetCode: 'DEMO-006',
      state: 'firing', acknowledged: false, target: { kind: 'alert', id: 'al1' }
    }],
    rows,
    activity: [], maintenance: [], warranties: null,
    inventory: { total: 4, active: 0, unassigned: 0, attention: [] },
    incidents: [],
    ...overrides
  };
}

test('panel counts close without help: monitoreados + sin supervisión = inventario, sin datos aparte', () => {
  const M = context().AssetDashboardModel;
  const model = M.fromSummary(summary(), { period: '24h' });
  assert.equal(model.stats.notMonitored, 2, '10 sin supervisión en la demo, aquí 2');
  assert.equal(model.stats.monitoredNoData, 1, 'un activo supervisado sin lectura');
  assert.equal(model.stats.monitored + model.stats.notMonitored, model.stats.total);
});

test('un activo con alerta abierta cuenta como problema aunque no esté caído', () => {
  const M = context().AssetDashboardModel;
  const model = M.fromSummary(summary(), { period: '24h' });
  assert.equal(model.stats.down, 0);
  assert.equal(model.stats.degraded, 0);
  assert.equal(model.stats.attentionCount, 1, 'la cámara con alerta es el único activo con problema');
  assert.equal(model.stats.alertOnlyCount, 1);
});

test('el título del panel usa el mismo humanizador que la lista de alertas', () => {
  const M = context().AssetDashboardModel;
  const model = M.fromSummary(summary(), { period: '24h' });
  const alert = model.activeAlerts[0];
  assert.equal(alert.title, 'La cámara dejó de responder');
  assert.ok(!/ficticia/i.test(alert.title));
});

test('las tres medias idénticas no se dibujan como comparación', () => {
  const M = context().AssetDashboardModel;
  const model = M.fromSummary(summary(), { period: '24h' });
  const values = new Set(model.availability.map((point) => point.value));
  assert.equal(values.size, 1, 'el modelo entrega los puntos reales; la vista decide no dibujarlos');
  const varied = M.fromSummary(summary({ availability: { current: 99.4, configured: true, samples: [{ label: '24h', value: 99.4 }, { label: '7d', value: 98.2 }, { label: '30d', value: 100 }] } }), { period: '24h' });
  assert.equal(new Set(varied.availability.map((point) => point.value)).size, 3);
});

test('catálogo i18n: los textos de esta lane traen es, en y contexto', () => {
  const catalogs = {};
  for (const name of ['es', 'en', 'context']) {
    catalogs[name] = JSON.parse(fs.readFileSync(path.join(root, 'assets/i18n/' + name + '.json'), 'utf8'));
  }
  assert.ok(CATALOG_KEYS.length >= 20, 'la lane cubre panel, supervisión y configuración');
  for (const key of CATALOG_KEYS) {
    for (const name of ['es', 'en', 'context']) {
      assert.equal(typeof catalogs[name][key], 'string', key + '.' + name);
      assert.ok(catalogs[name][key].trim().length > 0, key + '.' + name + ' no puede quedar vacío');
    }
    assert.notEqual(catalogs.es[key], catalogs.en[key], key + ' no debe dejar el inglés igual que el español');
  }
  for (const plural of ['ui.monitoring.center.summary_critical', 'ui.monitoring.center.summary_active', 'ui.monitoring.center.summary_unseen', 'ui.dashboard.kpi_alert_note']) {
    assert.ok(catalogs.es[plural].includes('|'), plural + ' necesita singular y plural');
  }
});

test('las vistas usan el estado derivado y no imprimen el estado crudo', () => {
  const views = fs.readFileSync(path.join(root, 'assets/js/monitoring-views.js'), 'utf8');
  assert.ok(views.includes('displayStatus(row)'));
  assert.ok(views.includes(':status="row.displayStatus"'));
  assert.ok(!views.includes(':status="row.status"'), 'ninguna píldora puede leer row.status directamente');
  assert.ok(views.includes('alertedAssets'));
  assert.ok(views.includes('activeAlertFor'));
  assert.ok(views.includes('summary_acknowledged'));
  assert.ok(views.includes('availabilityVariation'));
});

test('configuración: la credencial solo se pregunta a canales externos y el estado solo existe al editar', () => {
  const settings = fs.readFileSync(path.join(root, 'assets/js/monitoring-settings.js'), 'utf8');
  assert.ok(settings.includes('channelNeedsCredential'));
  assert.ok(settings.includes('v-if="channelNeedsCredential"'));
  assert.ok(settings.includes('credentialOptions'));
  assert.ok(settings.includes('v-if="channel.id"'), 'un canal nuevo no muestra Estado');
  assert.ok(settings.includes('profileTag(profile)'));
  assert.ok(settings.includes('threshold.equal'));
  assert.ok(settings.includes('white-space:nowrap'), 'el código corto no puede romper en DEMO- / 101');
});
