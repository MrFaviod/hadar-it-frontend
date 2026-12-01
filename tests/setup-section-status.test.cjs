'use strict';
// Where a configured section stands, and whether verification may move on.
// The wizard must never paint a postponement or an accepted risk green, and a
// deferred AI step keeps its section pending even if a later read-back claims
// otherwise. The evidence is the service's own checklist: blocking is read
// from the item, never re-derived from a status this file invented.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SOURCE = require.resolve(path.join(__dirname, '..', 'src', 'setup', 'section-status.ts'));

function load() {
  delete require.cache[SOURCE];
  return require(SOURCE);
}

function section(overrides = {}) {
  return {
    section: 'appearance',
    status: 'pending',
    required: true,
    postponable: false,
    actions: ['apply'],
    current: null,
    ...overrides,
  };
}

function item(id, overrides = {}) {
  return {
    id,
    section: 'appearance',
    required: true,
    postponable: false,
    status: 'pending',
    evidence: 'observed',
    blocking: false,
    acceptedRisk: false,
    ...overrides,
  };
}

test('postponed and risk are never shown as a pass', () => {
  const { chipFor } = load();
  const options = { aiDeferred: false };
  assert.equal(chipFor(section({ status: 'postponed', postponable: true }), options), 'postponed');
  assert.equal(chipFor(section({ section: 'notifications', status: 'postponed', postponable: true }), options), 'postponed');
  assert.equal(chipFor(section({ section: 'operational', status: 'risk' }), options), 'risk');
  assert.notEqual(chipFor(section({ section: 'operational', status: 'risk' }), options), 'passed');
});

test('a deferred AI step marks the agent section postponed', () => {
  const { chipFor } = load();
  const agent = section({ section: 'agent', status: 'passed' });
  assert.equal(chipFor(agent, { aiDeferred: true }), 'postponed');
  assert.equal(chipFor(agent, { aiDeferred: false }), 'passed');
});

test('passed and pending keep the service words', () => {
  const { chipFor } = load();
  const options = { aiDeferred: false };
  assert.equal(chipFor(section({ status: 'passed' }), options), 'passed');
  assert.equal(chipFor(section({ status: 'pending' }), options), 'pending');
});

test('every section links to the settings route that owns it', () => {
  const { SECTION_ROUTES } = load();
  assert.deepEqual(SECTION_ROUTES, {
    agent: '#/configuracion/ia',
    appearance: '#/configuracion/apariencia',
    notifications: '#/configuracion/notificaciones',
    monitoring: '#/configuracion/supervision',
    operational: '#/configuracion/sistema',
  });
});

test('only the appearance section publishes closed choices', () => {
  const { choicesFor } = load();
  assert.deepEqual(
    choicesFor(section({ section: 'appearance', current: { preset: 'blue', builtinIds: ['generic', 'forest'] } })),
    ['generic', 'forest'],
  );
  assert.deepEqual(choicesFor(section({ section: 'notifications', current: { kind: 'smtp' } })), []);
  assert.deepEqual(choicesFor(section({ section: 'appearance', current: null })), []);
});

test('verification blocks on the service verdict and keeps postponements out of it', () => {
  const { verifyOutcome } = load();
  const outcome = verifyOutcome({
    mode: 'dev',
    items: [
      item('database_ready', { status: 'passed' }),
      item('worker_ready', { status: 'failed', blocking: true }),
      item('appearance_decided', { status: 'pending', blocking: true }),
      item('smtp', { section: 'notifications', required: false, postponable: true, status: 'postponed' }),
      item('monitoring', { section: 'monitoring', required: false, postponable: true, status: 'postponed' }),
      item('external_search', { section: 'operational', required: false, status: 'unavailable' }),
    ],
    blocking: ['worker_ready', 'appearance_decided'],
    acceptedRisk: [],
  });
  assert.equal(outcome.passed, 1);
  assert.deepEqual(outcome.blocked.map((entry) => entry.id), ['worker_ready', 'appearance_decided']);
  assert.deepEqual(outcome.postponed.map((entry) => entry.id), ['smtp', 'monitoring']);
  assert.deepEqual(outcome.failed.map((entry) => entry.id), ['worker_ready']);
});

test('an accepted risk is recorded, reported as a risk and does not block', () => {
  const { verifyOutcome } = load();
  const outcome = verifyOutcome({
    mode: 'prod',
    items: [
      item('backup_policy_declared', {
        section: 'operational',
        required: true,
        status: 'risk',
        evidence: 'accepted risk: single host demo',
        blocking: false,
        acceptedRisk: true,
      }),
    ],
    blocking: [],
    acceptedRisk: ['backup_policy_declared'],
  });
  assert.deepEqual(outcome.risk.map((entry) => entry.id), ['backup_policy_declared']);
  assert.deepEqual(outcome.blocked, []);
  assert.deepEqual(outcome.missing, []);
});

test('the verification list leaves out items that ask for nothing', () => {
  const { listedItems } = load();
  const items = [
    item('a', { status: 'passed' }),
    item('b', { status: 'not_required' }),
    item('c', { status: 'unavailable' }),
    item('d', { status: 'postponed' }),
  ];
  assert.deepEqual(listedItems(items).map((entry) => entry.id), ['a', 'd']);
});
