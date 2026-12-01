'use strict';

// Vue templates resolve helpers on the component instance at render time, so
// a helper the template calls but the component never exposes (or exposes as a
// computed instead of a method) only fails in the browser, with
// "x is not a function". Node unit tests that call methods directly never see
// it. These guards read every view module and fail on both shapes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'assets', 'js');
const files = fs.readdirSync(DIR).filter((name) => name.endsWith('.js'));

function components(src) {
  // A component is an object literal that owns a `template:` string. Walk back
  // from each template to the opening brace of its object.
  const found = [];
  const re = /\n(\s+)template:\s*`/g;
  let m;
  while ((m = re.exec(src))) {
    const indent = m[1].length - 2;
    const head = new RegExp('\\n {' + indent + '}(?:(?:const|let|var)\\s+)?(?:[\\w.]+\\s*[=:]\\s*)?\\{\\s*\\n', 'g');
    let start = -1; let h;
    while ((h = head.exec(src)) && h.index < m.index) start = h.index;
    const end = src.indexOf('`', m.index + m[0].length);
    if (start < 0 || end < 0) continue;
    found.push({ body: src.slice(start, m.index), template: src.slice(m.index + m[0].length, end), line: src.slice(0, m.index).split('\n').length });
  }
  return found;
}

function section(body, name) {
  const at = body.search(new RegExp('\\n(\\s+)' + name + ':\\s*\\{'));
  if (at < 0) return '';
  const indent = body.slice(at + 1).match(/^\s+/)[0].length;
  // The section ends at its closing brace or at the next sibling key, which
  // also covers one-line sections such as `computed:{a(){...}},`.
  const rest = body.slice(at + 1);
  const close = rest.slice(1).search(new RegExp('\\n {' + indent + '}(\\}|[a-zA-Z_$][\\w$]*\\s*(\\(|:))'));
  return close < 0 ? body.slice(at) : body.slice(at, at + 2 + close);
}

test('no template calls a computed property as a function', () => {
  const offenders = [];
  for (const file of files) {
    for (const comp of components(fs.readFileSync(path.join(DIR, file), 'utf8'))) {
      const computed = section(comp.body, 'computed');
      const withArgs = [...computed.matchAll(/\n\s+([a-zA-Z_]\w*)\s*\(\s*[a-zA-Z_]/g)].map((x) => x[1]);
      for (const name of withArgs) {
        if (new RegExp('(?<![\\w.$])' + name + '\\(').test(comp.template)) offenders.push(file + ':' + comp.line + ' ' + name);
      }
    }
  }
  assert.deepEqual(offenders, [], 'move these helpers from computed to methods');
});

test('helpers the asset monitoring and notification views call are exposed', () => {
  // Pinned cases from a browser crawl: each was called by a template whose
  // component did not expose it.
  const src = fs.readFileSync(path.join(DIR, 'monitoring-views.js'), 'utf8');
  const panel = components(src).find((comp) => /AssetMonitoringPanel\s*=/.test(comp.body.slice(0, 120)));
  assert.ok(panel, 'AssetMonitoringPanel found');
  assert.match(section(panel.body, 'methods'), /\bcheckMeta\s*:/);
  const settings = fs.readFileSync(path.join(DIR, 'monitoring-settings.js'), 'utf8');
  const notifications = components(settings).filter((comp) => /\bwaitText\(/.test(comp.template));
  assert.ok(notifications.length >= 2, 'both settings views use waitText');
  for (const comp of notifications) assert.match(section(comp.body, 'methods'), /\bwaitText\s*\(/, 'line ' + comp.line);
});
