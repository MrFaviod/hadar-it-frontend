'use strict';
// The wizard's display language: English unless the person saved a choice.
// `strings.ts` imports nothing, so the native TypeScript loader can require it
// directly, exactly like setup-client.test.cjs does. The module keeps its
// translator promise in module state, so every case clears the cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const SOURCE = require.resolve(path.join(__dirname, '..', 'src', 'setup', 'strings.ts'));

const CATALOGS = {
  es: { 'ui.i18n.language': 'Idioma', 'ui.i18n.text_unavailable': 'Texto no disponible' },
  en: { 'ui.i18n.language': 'Language', 'ui.i18n.text_unavailable': 'Text unavailable' },
};

function install({ stored = null, lang = 'es', navigatorLanguage = 'es-ES' } = {}) {
  const entries = new Map();
  if (stored !== null) entries.set('itsm.locale', stored);
  const store = {
    getItem: (key) => (entries.has(key) ? entries.get(key) : null),
    setItem: (key, value) => { entries.set(key, String(value)); },
  };
  const document = { baseURI: 'http://localhost/', documentElement: { lang } };
  const requested = [];
  const fetch = async (url) => {
    const match = /assets\/i18n\/([a-z]{2})\.json$/.exec(String(url));
    if (!match || !CATALOGS[match[1]]) return { ok: false, status: 404, json: async () => ({}) };
    requested.push(match[1]);
    return { ok: true, status: 200, json: async () => CATALOGS[match[1]] };
  };
  const previous = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    fetch: Object.getOwnPropertyDescriptor(globalThis, 'fetch'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  };
  globalThis.window = { localStorage: store };
  globalThis.document = document;
  globalThis.fetch = fetch;
  Object.defineProperty(globalThis, 'navigator', {
    value: { language: navigatorLanguage }, configurable: true, writable: true,
  });
  delete require.cache[SOURCE];
  return {
    entries,
    document,
    requested,
    strings: require(SOURCE),
    restore() {
      delete require.cache[SOURCE];
      for (const [name, descriptor] of Object.entries(previous)) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    },
  };
}

test('without a saved preference the wizard follows the browser language', async () => {
  const env = install();
  try {
    assert.equal(env.strings.displayLocale(), 'es');
    const t = await env.strings.loadTranslator();
    assert.equal(t('ui.i18n.language'), 'Idioma');
  } finally {
    env.restore();
  }
});

test('a browser language the wizard does not ship falls to English', async () => {
  const env = install({ navigatorLanguage: 'ja-JP' });
  try {
    const t = await env.strings.loadTranslator();
    assert.equal(t('ui.i18n.language'), 'Language');
    assert.equal(t('ui.i18n.text_unavailable'), 'Text unavailable');
    assert.deepEqual(env.requested.sort(), ['en', 'es'], 'English is the primary catalog and Spanish stays the fallback');
  } finally {
    env.restore();
  }
});

test('an explicit Spanish preference wins over the display default', async () => {
  const env = install({ stored: 'es' });
  try {
    const t = await env.strings.loadTranslator();
    assert.equal(t('ui.i18n.language'), 'Idioma');
    assert.deepEqual(env.requested, ['es']);
    assert.equal(env.strings.displayLocale(), 'es');
  } finally {
    env.restore();
  }
});

test('a stored tag that is not a supported locale falls to the browser, then English', async () => {
  const env = install({ stored: 'fr', navigatorLanguage: 'ja-JP' });
  try {
    assert.equal(env.strings.displayLocale(), 'en');
    const t = await env.strings.loadTranslator();
    assert.equal(t('ui.i18n.language'), 'Language');
  } finally {
    env.restore();
  }
});

test('setLocale saves the choice and the next load translates in that language', async () => {
  const env = install({ navigatorLanguage: 'en-US' });
  try {
    const first = await env.strings.loadTranslator();
    assert.equal(first('ui.i18n.language'), 'Language');

    const spanish = await env.strings.setLocale('es');
    assert.equal(env.entries.get('itsm.locale'), 'es', 'the login and the app read this same key');
    assert.equal(env.document.documentElement.lang, 'es');
    assert.equal(spanish('ui.i18n.language'), 'Idioma');

    const english = await env.strings.setLocale('en');
    assert.equal(env.entries.get('itsm.locale'), 'en');
    assert.equal(env.document.documentElement.lang, 'en');
    assert.equal(english('ui.i18n.language'), 'Language');
    assert.equal((await env.strings.loadTranslator())('ui.i18n.language'), 'Language');
  } finally {
    env.restore();
  }
});
