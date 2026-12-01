'use strict';
// The public demo gate answers 503 server_busy / demo_reset_unavailable before
// any route runs. The shared HTTP client retries that once so a person never
// sees a transient error; any other failure is reported untouched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'assets', 'js');

function response(status, body, retryAfter) {
  return {
    ok: status < 400, status,
    headers: { get: (name) => (name.toLowerCase() === 'retry-after' && retryAfter !== undefined ? String(retryAfter) : null) },
    json: async () => body
  };
}

function load(replies) {
  const calls = [];
  const win = {
    ItsmI18n: { t: (key) => key, clearSession() {}, applySession() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} },
    setTimeout: (fn) => { const t = setTimeout(fn, 1); t.unref(); return t; }, clearTimeout, AbortController,
    fetch: async (url, init) => { calls.push({ url, init }); return replies.shift(); }
  };
  const context = vm.createContext({ window: win, console, setTimeout, clearTimeout, AbortController, URL, URLSearchParams });
  vm.runInContext(fs.readFileSync(path.join(JS, 'access.js'), 'utf8'), context, { filename: 'access.js' });
  return { access: win.AssetAccess, calls };
}

const busy = (code, retryAfter) => response(503, { error: { code, message: 'x' } }, retryAfter);

for (const code of ['server_busy', 'demo_reset_unavailable']) {
  test(code + ' is retried once and the person gets the data', async () => {
    const { access, calls } = load([busy(code, 5), response(200, { items: [1] })]);
    const payload = await access.request({}, '/incidents');
    assert.deepEqual(payload, { items: [1] });
    assert.equal(calls.length, 2);
  });
}

test('a second 503 is reported, never a retry loop', async () => {
  const { access, calls } = load([busy('server_busy', 1), busy('server_busy', 1), response(200, {})]);
  await assert.rejects(access.request({}, '/incidents'), (error) => error.status === 503);
  assert.equal(calls.length, 2);
});

test('other 503s and other statuses are not retried', async () => {
  for (const reply of [response(503, { error: { code: 'unavailable' } }), response(500, { error: { code: 'x' } }), response(404, {})]) {
    const { access, calls } = load([reply, response(200, {})]);
    await assert.rejects(access.request({}, '/incidents'));
    assert.equal(calls.length, 1);
  }
});

test('the retry re-sends the same JSON body', async () => {
  const { access, calls } = load([busy('demo_reset_unavailable'), response(200, { ok: true })]);
  await access.request({ csrfToken: 't' }, '/incidents', { method: 'POST', body: { a: 1 } });
  assert.equal(calls[0].init.body, '{"a":1}');
  assert.equal(calls[1].init.body, '{"a":1}');
});
