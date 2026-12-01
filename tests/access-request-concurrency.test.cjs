'use strict';
// One screen fires its reads together (nine maintenance counters, four asset
// panels). The demo gate rejects with 503 server_busy once more than
// ITSM_DEMO_MAX_IN_FLIGHT requests are open, so the shared HTTP client keeps its
// own smaller budget and queues the rest instead of letting the page burst.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'assets', 'js');

function response(status, body) {
  return {
    ok: status < 400, status,
    headers: { get: () => null },
    json: async () => body
  };
}

function load() {
  const calls = [];
  const stats = { open: 0, max: 0 };
  const win = {
    ItsmI18n: { t: (key) => key, clearSession() {}, applySession() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} },
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return t; },
    clearTimeout, AbortController,
    fetch: (url, init) => {
      calls.push({ url, init });
      stats.open += 1;
      stats.max = Math.max(stats.max, stats.open);
      return new Promise((resolve) => {
        const timer = setTimeout(() => { stats.open -= 1; resolve(response(200, { url })); }, 5);
        timer.unref();
      });
    }
  };
  const context = vm.createContext({ window: win, console, setTimeout, clearTimeout, AbortController, URL, URLSearchParams });
  vm.runInContext(fs.readFileSync(path.join(JS, 'access.js'), 'utf8'), context, { filename: 'access.js' });
  return { access: win.AssetAccess, calls, stats };
}

test('a page burst never keeps more than four requests open', async () => {
  const { access, calls, stats } = load();
  const paths = ['/maintenance/plans', '/interventions', '/incidents', '/maintenance/templates', '/assets', '/dashboard'];
  const payloads = await Promise.all(paths.map((path) => access.request({}, path)));
  assert.equal(calls.length, paths.length);
  assert.equal(payloads.length, paths.length);
  assert.ok(stats.max <= 4, 'expected at most 4 concurrent requests, saw ' + stats.max);
});

test('every queued request still runs, in order, and reaches the server', async () => {
  const { access, calls } = load();
  const paths = ['/a', '/b', '/c', '/d', '/e', '/f', '/g'];
  await Promise.all(paths.map((path) => access.request({}, path)));
  assert.deepEqual(calls.map((call) => call.url), paths.map((path) => '/api/v1' + path));
});

test('a request cancelled while it waits releases its place instead of stalling', async () => {
  const { access, stats } = load();
  const controller = new AbortController();
  const first = ['/a', '/b', '/c', '/d'].map((path) => access.request({}, path));
  const queued = access.request({}, '/queued', { signal: controller.signal });
  controller.abort();
  await assert.rejects(queued, (error) => error.name === 'AbortError');
  await Promise.all(first);
  const after = await access.request({}, '/after');
  assert.deepEqual(after, { url: '/api/v1/after' });
  assert.ok(stats.max <= 4, 'expected at most 4 concurrent requests, saw ' + stats.max);
});
