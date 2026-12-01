'use strict';
// r5-organizacion: contract of the small helpers that keep history lines and
// the category catalog free of raw identifiers and untranslated seed names.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup } = require('./universal-harness.cjs');

test('a history entry without a timestamp has no dangling separator', () => {
  const { app } = setup();
  const label = app.historyMeta('admin', '');
  assert.equal(label, app.personHistoryActor('admin'));
  assert.ok(!label.includes('·'), 'no middle dot without a moment to show');
});

test('a history entry with a timestamp shows actor and moment once', () => {
  const { app } = setup();
  const label = app.historyMeta('admin', '2026-11-27T10:00:00Z');
  assert.equal(label.indexOf('·'), label.lastIndexOf('·'), 'one separator');
  assert.ok(label.startsWith(app.personHistoryActor('admin')), 'actor first');
});

test('an IP only breaks after a dot, never mid-octet', () => {
  const { app } = setup();
  const shown = app.ipBreakable('192.0.2.20');
  assert.equal(shown.replace(/\u200b/g, ''), '192.0.2.20', 'the address is complete');
  assert.equal(shown.split('\u200b').length - 1, 3, 'one break opportunity per dot');
  assert.equal(app.ipBreakable(''), '', 'missing IP stays empty for the dash fallback');
});

test('a long category name falls back to the short asset type', () => {
  const { app } = setup();
  app.categoryLabel = () => 'Servidores';
  assert.equal(app.assetTypeLabel({ category: 'servidores', type: 'Servidor' }), 'Servidor');
  app.categoryLabel = () => 'Monitores';
  assert.equal(app.assetTypeLabel({ category: 'monitores', type: 'Monitor' }), 'Monitores', 'short names stay');
});

test('roles the account cannot assign still offer a read-only view', () => {
  const file = path.resolve(__dirname, '../assets/js/access-views.js');
  const source = fs.readFileSync(file, 'utf8');
  assert.match(source, /openRoleView\(role\)/, 'rows without assign rights open the read-only role view');
  assert.match(source, /view_role/, 'the row says the role can be viewed');
  assert.match(source, /role_locked_note/, 'the dialog explains why it cannot be edited');
});

test('seeded English category names go through the UI catalog', () => {
  const { app } = setup();
  assert.notEqual(app.catalogCategoryName('Notebooks'), 'Notebooks', 'Notebooks is translated');
  assert.notEqual(app.catalogCategoryName('Routers'), 'Routers', 'Routers is translated');
  assert.equal(app.catalogCategoryName('Impresoras'), 'Impresoras', 'unknown labels pass through untouched');
});

const CATALOG_KEYS = [
  'ui.shell.config_section_seguridad', 'ui.shell.config_section_seguridad_hint', 'ui.access.security_title',
  'ui.access.security_lead', 'ui.access.roles_title', 'ui.access.role_builtin', 'ui.access.session_title',
  'ui.access.session_lead', 'ui.access.save_prefs', 'ui.access.readonly_account_note', 'ui.people.stat_with_assets',
  'ui.people.asset_unknown', 'ui.people.no_type', 'ui.search.health_never', 'ui.search.sync_now',
  'ui.dashboard.temporary_only', 'ui.catalog.categories.no_tech_short', 'ui.relations.types.col_containment',
  'ui.warranty.metric_expiring', 'ui.warranty.coverage.expiring', 'ui.catalog.categories.label_notebooks',
  'ui.catalog.categories.label_switches', 'ui.catalog.categories.label_routers', 'ui.catalog.categories.label_ups',
  'ui.catalog.categories.label_docker', 'ui.catalog.categories.label_lxc', 'ui.catalog.fields.label_host',
  'ui.catalog.fields.label_container_host', 'ui.catalog.fields.label_vcpu', 'ui.catalog.fields.label_firmware',
  'ui.warranty.metric_all_note_unknown', 'ui.warranty.asset_loading', 'ui.warranty.asset_unknown',
  'ui.access.role_locked_note', 'ui.access.session_field', 'ui.access.view_role'
];

test('the lane i18n keys are merged into the catalogs and well formed', () => {
  const catalogs = {};
  for (const name of ['es', 'en', 'context']) {
    catalogs[name] = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../assets/i18n/' + name + '.json'), 'utf8'));
  }
  assert.ok(CATALOG_KEYS.length >= 20, 'the lane contributes its catalog keys');
  CATALOG_KEYS.forEach((key) => {
    assert.ok(key.startsWith('ui.'), key + ' uses the ui namespace');
    assert.equal(typeof catalogs.es[key], 'string', key + ' has Spanish');
    assert.equal(typeof catalogs.en[key], 'string', key + ' has English');
    assert.ok(catalogs.context[key] && catalogs.context[key].trim().length >= 20, key + ' documents its context');
    if (key !== 'ui.access.session_lead') {
      assert.ok(catalogs.es[key].trim() && catalogs.en[key].trim(), key + ' has Spanish and English');
    }
  });
});
