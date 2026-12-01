'use strict';
// Console polish for labels, QR codes and reports: the app already knows its
// own address, a preset sheet already fixes its geometry, and a row that cannot
// be selected must not offer a checkbox.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup } = require('./universal-harness.cjs');

const ROOT = path.join(__dirname, '..');

function textOf(node) {
  if (!node) return '';
  if (node.tag === '#text') return node.text || '';
  return (node.text || '') + (node.children || []).map(textOf).join('');
}

function collect(node, tag, out) {
  out = out || [];
  if (!node) return out;
  if (node.tag === tag) out.push(node);
  (node.children || []).forEach((child) => collect(child, tag, out));
  return out;
}

function withDetails(node, found) {
  if (!node) return false;
  if (node.tag === 'details') {
    if (collect(node, 'input', []).length) found.push(node);
  }
  (node.children || []).forEach((child) => withDetails(child, found));
  return found.length > 0;
}

test('the QR settings ask for nothing unless the advanced block is opened', async () => {
  const s = setup();
  s.app.phase9.settings.baseUrl = '';
  s.app.phase9.settings.loaded = true;
  s.app.phase9LoadSettings = async () => true;
  const view = s.mount('QrSettings', { app: s.app });
  await s.settle();
  const text = textOf(view.root);

  assert.match(text, /Códigos QR/, 'the screen names what it configures');
  assert.doesNotMatch(text, /nova\.|tail1adb43|:\d{2,5}\b/, 'no host or port is printed');
  assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, 'no UUID is printed');
  assert.doesNotMatch(text, /\{id-permanente\}/, 'no route token reaches the page');
  assert.ok(withDetails(view.root, []), 'the only address input lives inside a folded block');
  assert.deepEqual(s.errors, []);
  view.unmount();
});

test('a preset sheet does not ask for the geometry it already fixed', async () => {
  const s = setup();
  const view = s.mount('LabelSettings', { app: s.app });
  await s.settle();
  const preset = collect(view.root, 'input', []).filter((input) => input.props && input.props.type === 'number');
  assert.equal(preset.length, 1, 'only the offset is a real choice on a preset sheet');
  assert.match(textOf(view.root), /Etiquetas a omitir/, 'the offset keeps its own label');

  view.instance.label.formatId = 'custom';
  await s.settle();
  const custom = collect(view.root, 'input', []).filter((input) => input.props && input.props.type === 'number');
  assert.ok(custom.length > preset.length, 'custom geometry is editable once the custom format is chosen');
  assert.deepEqual(s.errors, []);
  view.unmount();
});

test('the labels center offers one element list and no empty summary', () => {
  const source = fs.readFileSync(path.join(ROOT, 'assets/js/label-views.js'), 'utf8');
  assert.ok(!source.includes("v-model=\"label.logo\""), 'the loose logo checkbox is gone');
  assert.ok(!source.includes("v-model=\"label.qr\""), 'the loose QR checkbox is gone');
  assert.ok(source.includes('ui.labels.center.elements_legend'), 'the single element list carries the legend');
  assert.ok(source.includes("v-if=\"selectedCount\""), 'the sheet summary only claims a sheet when there is a selection');
});

test('the picker never offers a checkbox the server cannot select', () => {
  const view = s_setup_component('ReportsCenter');
  const { pickerItems, rangeFrom, rangeTo } = view.computed;
  const items = [{ id: 'a' }, null, { code: 'sin-id' }, { id: 'b' }];
  // The template calls selectable(asset) per row, so it must be a method:
  // as a computed it rendered "selectable is not a function" in the browser.
  assert.equal(view.computed.selectable, undefined, 'selectable is not a computed');
  const selectable = view.methods.selectable;
  const ctx = { selection: { items, total: 4, offset: 0 } };
  assert.equal(pickerItems.call(ctx).length, 4, 'every returned row stays listed');
  assert.deepEqual(items.filter((asset) => selectable.call({}, asset)).map((asset) => asset.id), ['a', 'b'], 'only rows with an id can be checked');
  assert.equal(rangeFrom.call({ selection: { total: 0, offset: 0 } }), 0, 'an empty result set starts at zero');
  assert.equal(rangeFrom.call(ctx), 1);
  assert.equal(rangeTo.call(ctx), 4, 'the caption covers the rows the server returned');
  assert.equal(rangeTo.call({ selection: { total: 9, offset: 4, items: [1, 2, 3] } }), 7);
});

test('report documents show a format name instead of a mime string', () => {
  const { formatLabel } = s_setup_component('ReportsCenter').methods;
  assert.equal(formatLabel.call({}, { mime: 'application/pdf', name: 'a.pdf' }), 'PDF');
  assert.equal(formatLabel.call({}, { mime: 'text/csv', name: 'a.csv' }), 'CSV');
  assert.equal(formatLabel.call({}, { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: 'a' }), 'Excel');
  assert.equal(formatLabel.call({}, { mime: '', name: 'planilla.XLSX' }), 'Excel', 'the extension decides when the mime is empty');
  const source = fs.readFileSync(path.join(ROOT, 'assets/js/report-views.js'), 'utf8');
  assert.ok(!source.includes('{{ document.mime }}'), 'no mime string is rendered');
});

function s_setup_component(name) {
  const s = setup();
  const source = s.c.options.components[name];
  assert.ok(source, name + ' is registered');
  return source;
}
