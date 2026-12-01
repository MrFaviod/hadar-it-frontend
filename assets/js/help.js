(function () {
  'use strict';
  // Help is a short index of the sections, never a second manual: one line says
  // what the section solves and the title is the way in. Warnings live where
  // the action happens, not repeated here as prose.
  const topics = [
    { id: 'inventory', titleKey: 'ui.help.topics.inventory.title', summaryKey: 'ui.help.topics.inventory.summary', href: '#/inventario', permission: 'assets.view' },
    { id: 'operations', titleKey: 'ui.help.topics.operations.title', summaryKey: 'ui.help.topics.operations.summary', href: '#/inventario', permission: 'assets.view' },
    { id: 'incidents', titleKey: 'ui.help.topics.incidents.title', summaryKey: 'ui.help.topics.incidents.summary', href: '#/mantenimiento', permission: 'assets.view' },
    { id: 'monitoring', titleKey: 'ui.help.topics.monitoring.title', summaryKey: 'ui.help.topics.monitoring.summary', href: '#/panel', permission: 'assets.view' },
    { id: 'warranties', titleKey: 'ui.help.topics.warranties.title', summaryKey: 'ui.help.topics.warranties.summary', href: '#/garantias', permission: 'assets.view' },
    { id: 'reports', titleKey: 'ui.help.topics.reports.title', summaryKey: 'ui.help.topics.reports.summary', href: '#/reportes', permission: 'assets.view' },
    { id: 'settings', titleKey: 'ui.help.topics.settings.title', summaryKey: 'ui.help.topics.settings.summary', href: '#/configuracion/general', permission: 'config.general' },
    { id: 'agents', titleKey: 'ui.help.topics.agents.title', summaryKey: 'ui.help.topics.agents.summary', href: '#/conversacion', permission: 'assets.view' },
    { id: 'extensions', titleKey: 'ui.help.topics.extensions.title', summaryKey: 'ui.help.topics.extensions.summary', href: '#/configuracion/extensiones', permission: 'system.modules' }
  ];
  function tr(key, params) {
    return window.ItsmI18n ? window.ItsmI18n.t(key, params) : key;
  }
  // The one-line summary is new copy; until the catalog carries it, fall back to
  // the previous step text so the topic still says what it solves.
  function summaryOf(key) {
    const i18n = window.ItsmI18n;
    if (!i18n) return '';
    if (typeof i18n.te === 'function' && !i18n.te(key)) {
      const base = key.replace(/\.summary$/, '');
      return [i18n.t(base + '.step_1'), i18n.t(base + '.step_2')].join(' ');
    }
    return i18n.t(key);
  }
  // Search normalization is an identifier path, not display copy: it keeps the
  // source-locale case folding and accent stripping regardless of the UI locale.
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
  function view(topic) {
    return { id: topic.id, href: topic.href, permission: topic.permission, title: tr(topic.titleKey), summary: summaryOf(topic.summaryKey) };
  }
  function search(query) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    return topics.map(view).filter(topic => {
      if (!words.length) return true;
      const text = normalize([topic.title, topic.summary].join(' '));
      return words.every(word => text.includes(word));
    });
  }
  const HelpPage = {
    props: ['app'],
    data() { return { query: '' }; },
    computed: { topics() { return search(this.query); } },
    template: `<section class="page help-page" aria-labelledby="help-title">
      <header class="page-head"><div><h1 id="help-title">{{ $t('ui.help.title') }}</h1></div></header>
      <div class="help-search"><label for="help-search">{{ $t('ui.help.search_label') }}</label><input id="help-search" type="search" v-model="query" :placeholder="$t('ui.help.search_placeholder')" autocomplete="off"></div>
      <p v-if="!topics.length">{{ $t('ui.help.empty') }}</p>
      <div class="help-topics"><article v-for="topic in topics" :key="topic.id" class="help-topic">
        <h2><a v-if="app.can(topic.permission)" :href="topic.href">{{ topic.title }}</a><template v-else>{{ topic.title }}</template></h2>
        <p>{{ topic.summary }}</p>
        <p v-if="!app.can(topic.permission)" class="muted">{{ $t('ui.help.permission_note') }}</p>
      </article></div>
    </section>`
  };
  window.AssetHelp = { search, HelpPage, topics };
}());
