'use strict';
// The stepper explains the skipped AI provider once, on the step right after
// the decision. Repeating it on every later step duplicated the «Para después»
// chip of the AI card and the receipt row of the final summary.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(
  path.resolve(__dirname, '..', 'src', 'setup', 'SetupApp.tsx'),
  'utf8',
);

test('the skipped note only renders where the decision was taken', () => {
  assert.match(source, /noteSkipped && STEPS\.some\(\(entry\) => statuses\[entry\.key\] === 'skipped'\)/);
  assert.match(source, /noteSkipped=\{panel === 'storage'\}/);
});

test('there is exactly one skipped note in the wizard', () => {
  const rendered = source.match(/data-setup-progress-skipped/g) ?? [];
  assert.equal(rendered.length, 1);
});
