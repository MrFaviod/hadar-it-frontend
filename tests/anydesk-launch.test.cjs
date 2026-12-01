'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./inventory-harness.cjs');

test('desktop AnyDesk identifier builds the anydesk launch URI', () => {
  const { app } = setup();
  assert.equal(app.anydeskUri({ category: 'computadoras', anydeskId: '1523884017' }), 'anydesk:1523884017');
  assert.equal(app.anydeskUri({ category: 'notebooks', anydeskId: '1523884017' }), '');
  assert.equal(app.anydeskUri({ category: 'servidores', anydeskId: '1523884017' }), '');
  assert.equal(app.anydeskUri({ category: 'computadoras' }), '');
  assert.equal(app.anydeskUri({ category: 'computadoras', anydeskId: '' }), '');
});

test('openAnyDesk assigns the launch URI to the location and ignores other categories', () => {
  const { c, app } = setup();
  c.location.href = '';
  app.openAnyDesk({ category: 'computadoras', anydeskId: '1523884017' });
  assert.equal(c.location.href, 'anydesk:1523884017');
  c.location.href = '';
  app.openAnyDesk({ category: 'notebooks', anydeskId: '1523884017' });
  assert.equal(c.location.href, '');
  app.openAnyDesk({ category: 'computadoras' });
  assert.equal(c.location.href, '');
});
