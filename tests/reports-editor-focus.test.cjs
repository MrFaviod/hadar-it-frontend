'use strict';
// Opening the composition editor must scroll to it and focus the name field, so
// "Nueva plantilla" lands the person in the form instead of silently toggling.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'assets', 'js');

function load(files) {
  const win = {
    ItsmI18n: { t: (key) => key },
    AssetMaintEngine: new Proxy({}, { get: () => () => ({}) }),
    ASSET_MAINT: {},
    AssetReportEngine: new Proxy({}, { get: () => () => ({}) }),
    AssetLabelEngine: new Proxy({}, { get: () => () => ({}) })
  };
  const context = vm.createContext({ window: win, console, Date, Math, Intl, JSON, Set, Map, Array, Object, String, Number });
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), context, { filename: file });
  }
  return win;
}

function surface() {
  const win = load(['report-views.js']);
  const methods = win.AssetReportViews.ReportsCenter.methods;
  const seen = { focused: 0, scrolled: [] };
  const self = Object.assign({}, methods, {
    family: 'asset',
    editor: false,
    draft: null,
    templateId: 't1',
    previewStale: false,
    $refs: {
      editorPanel: { scrollIntoView: (options) => seen.scrolled.push(options) },
      editorName: { focus: () => { seen.focused += 1; } }
    },
    $nextTick: (callback) => Promise.resolve().then(callback)
  });
  return { self, seen };
}

test('new template opens the editor, scrolls to it and focuses the name field', async () => {
  const { self, seen } = surface();
  self.newTemplate();
  await Promise.resolve();
  assert.equal(self.editor, true);
  assert.equal(self.templateId, '');
  assert.equal(seen.scrolled.length, 1);
  assert.equal(seen.scrolled[0].block, 'start');
  assert.equal(seen.focused, 1);
});

test('toggling the editor open focuses the name field and closing does not', async () => {
  const { self, seen } = surface();
  self.toggleEditor();
  await Promise.resolve();
  assert.equal(self.editor, true);
  assert.equal(seen.focused, 1);
  self.toggleEditor();
  await Promise.resolve();
  assert.equal(self.editor, false);
  assert.equal(seen.focused, 1);
});
