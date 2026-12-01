(function () {
  'use strict';

  const Mapping = window.AssetMonitoringApiMapping;
  const Views = window.Views = window.Views || {};
  // Catalog access for copy assembled in JavaScript; templates use $t.
  // Category labels are owned by the server inventory catalog; this helper is
  // only the bounded fallback for an id the catalog does not translate, so no
  // name is guessed for a category the server does know.
  // Untouched seeded category names that ship in English; a renamed category
  // keeps the team's own words.
  const CATEGORY_NAME_KEYS = {
    notebooks: 'ui.monitoring.category.notebooks',
    routers: 'ui.monitoring.category.routers',
    switches: 'ui.monitoring.category.switches'
  };

  function categoryLabel(id) {
    const parts = String(id || '').split(/[-_\s]+/).filter(Boolean);
    if (!parts.length) return '';
    return parts
      .map((part) => (part.length > 3 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
      .join(' ');
  }

  // Canonical labels, matched by id only. The inventory owner returns its own
  // bounded fallback (prototype categories without a server, [] when a
  // server-driven catalog is not loaded), so `app.categories` is never consulted
  // and a stale local entry cannot overwrite a canonical label.
  function canonicalCategories(app) {
    if (!app || typeof app.inventoryConfigCategories !== 'function') return [];
    const list = app.inventoryConfigCategories();
    return (Array.isArray(list) ? list : [])
      .map((category) => ({
        id: String((category && category.id) || ''),
        label: String((category && (category.label || category.name)) || '').trim()
      }))
      .filter((category) => category.id);
  }

  function ensureCategoryCatalog(app) {
    if (!app || app.inventoryCatalogReady) return null;
    if (typeof app.inventoryAvailable !== 'function' || !app.inventoryAvailable()) return null;
    if (typeof app.loadInventoryCatalog !== 'function') return null;
    return app.loadInventoryCatalog();
  }

  // A picker over the loaded directory: the operator narrows by name or code
  // instead of pasting an identifier.
  function matchAssets(list, query) {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return list;
    return list.filter((asset) => String(asset.label || '').toLowerCase().includes(needle));
  }

  // The directory names an asset "VM documentos · DEMO" and its code is
  // "OFI-VM-17": both are the asset's own data and both are shown. Cutting the
  // site token or replacing it with a code from another site made this list the
  // only place where the same asset had a different name.
  function assetOption(asset) {
    const name = String((asset && (asset.name || asset.id)) || '');
    const code = String((asset && (asset.quickCode || asset.id)) || '');
    if (code && name && code !== name && !name.endsWith(' · ' + code)) return name + ' · ' + code;
    return name || code;
  }

  function tr(key, params) {
    const runtime = typeof window !== 'undefined' ? window.ItsmI18n : null;
    return runtime ? runtime.t(key, params) : '';
  }

  const DAYS = [
    { id: 0, key: 'ui.monitoring.day.mon' }, { id: 1, key: 'ui.monitoring.day.tue' },
    { id: 2, key: 'ui.monitoring.day.wed' }, { id: 3, key: 'ui.monitoring.day.thu' },
    { id: 4, key: 'ui.monitoring.day.fri' }, { id: 5, key: 'ui.monitoring.day.sat' },
    { id: 6, key: 'ui.monitoring.day.sun' }
  ];
  const METRIC_KEYS = {
    latency: 'ui.monitoring.metric.latency',
    cpu: 'ui.monitoring.metric.cpu',
    memory: 'ui.monitoring.metric.memory',
    disk: 'ui.monitoring.metric.disk',
    temperature: 'ui.monitoring.metric.temperature'
  };
  // A threshold without its unit is a number nobody can check. The unit lives
  // next to the metric it belongs to, never as a separate legend.
  const METRIC_UNITS = { latency: 'ms', cpu: '%', memory: '%', disk: '%', temperature: '°C' };
  const PROFILE_KEYS = ['enabled', 'checkType', 'intervalSeconds', 'metrics', 'thresholds', 'minimumDurationSeconds', 'exporterId', 'snmpModule', 'snmpAuthRef'];

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function numOrNull(value) {
    if (value === '' || value === null || value === undefined) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Intervals and waits read as human durations; the stored number stays in
  // seconds, but the operator never types or reads a bare "300".
  function durationText(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value <= 0) return tr('ui.monitoring.duration.no_wait');
    if (value % 3600 === 0) return tr('ui.monitoring.duration.hours', { count: value / 3600 });
    if (value % 60 === 0) return tr('ui.monitoring.duration.minutes', { count: value / 60 });
    return tr('ui.monitoring.duration.seconds', { count: value });
  }

  function browserTimezone() {
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return zone || 'Europe/Madrid';
    } catch (error) {
      return 'Europe/Madrid';
    }
  }

  function timezoneChoices(current) {
    let zones = [];
    try {
      zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    } catch (error) {
      zones = [];
    }
    if (!zones.length) zones = [browserTimezone()];
    if (current && zones.indexOf(current) === -1) zones = [current].concat(zones);
    return zones;
  }

  // The zone keeps its IANA id as the value; the label reads as a city and a UTC
  // offset. IANA ids are ASCII ("Asuncion"), so the Spanish names that carry an
  // accent are written here instead of shipping "Asuncion" to the reader.
  const CITY_LABELS = {
    Asuncion: 'Asunción',
    Bogota: 'Bogotá',
    Panama: 'Panamá',
    'Mexico City': 'Ciudad de México'
  };
  function zoneOption(zone) {
    const rawCity = String(zone).split('/').pop().replace(/_/g, ' ');
    const city = CITY_LABELS[rawCity] || rawCity;
    let offset = '';
    try {
      const part = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'shortOffset' })
        .formatToParts(new Date()).find((item) => item.type === 'timeZoneName');
      offset = part ? part.value.replace(/^GMT/, '') : '';
    } catch (error) {
      offset = '';
    }
    if (!offset) return { id: zone, label: city };
    return { id: zone, label: city + ' (UTC' + offset.replace('-', '−') + ')' };
  }

  // A native time input follows the browser locale and prints "10:00 PM" in an
  // English browser; the shift list keeps every label in 24-hour form.
  function timeChoices(current) {
    const slots = [];
    for (let hour = 0; hour < 24; hour += 1) {
      slots.push(String(hour).padStart(2, '0') + ':00');
      slots.push(String(hour).padStart(2, '0') + ':30');
    }
    const value = text(current);
    return value && slots.indexOf(value) === -1 ? [value].concat(slots) : slots;
  }

  function idsFromText(value) {
    return text(value).split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  }

  function hasRawSecret(input) {
    if (!input || typeof input !== 'object') return false;
    return ['token', 'password', 'secret', 'webhook', 'webhookUrl', 'url'].some((key) => Object.prototype.hasOwnProperty.call(input, key));
  }

  function profileForm(profile) {
    return {
      category: profile ? profile.category : '',
      enabled: profile ? !!profile.enabled : false,
      checkType: profile ? profile.checkType || '' : '',
      intervalSeconds: profile ? profile.intervalSeconds : 60,
      metrics: profile ? profile.metrics.slice() : ['latency'],
      thresholds: profile && profile.thresholds ? JSON.parse(JSON.stringify(profile.thresholds)) : {},
      minimumDurationSeconds: profile ? profile.minimumDurationSeconds : 300,
      exporterId: profile ? profile.exporterId || '' : '',
      snmpModule: profile ? profile.snmpModule || '' : '',
      snmpAuthRef: profile ? profile.snmpAuthRef || '' : ''
    };
  }

  function assetForm() {
    return {
      assetId: '', enabled: '', checkType: '', target: '', intervalSeconds: '', metrics: [],
      thresholds: {}, minimumDurationSeconds: '', exporterId: '', snmpModule: '', snmpAuthRef: ''
    };
  }

  function windowForm(window) {
    return {
      id: window ? window.id : '',
      name: window ? window.name || '' : '',
      assetIds: window ? (window.assetIds || []).slice() : [],
      assetIdsText: '',
      daysOfWeek: window && window.daysOfWeek && window.daysOfWeek.length ? window.daysOfWeek.slice() : [0, 1, 2, 3, 4],
      startTime: window ? window.startTime || '22:00' : '22:00',
      endTime: window ? window.endTime || '23:00' : '23:00',
      timezone: window ? window.timezone || browserTimezone() : browserTimezone(),
      enabled: window ? window.enabled !== false : true
    };
  }

  function ruleForm(rule) {
    return {
      id: rule ? rule.id : '',
      name: rule ? rule.name || '' : '',
      enabled: rule ? rule.enabled !== false : true,
      minimumSeverity: rule ? rule.minimumSeverity || 'info' : 'info',
      recipientIds: rule ? (rule.recipientIds || []).join(', ') : '',
      channelIds: rule ? (rule.channelIds || []).slice() : [],
      escalationRecipientIds: rule ? (rule.escalationRecipientIds || []).join(', ') : '',
      scheduleEnabled: !!(rule && rule.schedule),
      timezone: rule && rule.schedule ? rule.schedule.timezone || browserTimezone() : browserTimezone(),
      start: rule && rule.schedule ? rule.schedule.start || '22:00' : '22:00',
      end: rule && rule.schedule ? rule.schedule.end || '06:00' : '06:00',
      acknowledgeAfterSeconds: rule ? rule.acknowledgeAfterSeconds : 900,
      retryIntervalSeconds: rule ? rule.retryIntervalSeconds : 60,
      escalateAfterSeconds: rule ? rule.escalateAfterSeconds : 0,
      maxAttempts: rule ? rule.maxAttempts : 3
    };
  }

  function channelForm(channel) {
    return {
      id: channel ? channel.id : '',
      kind: channel ? channel.kind : '',
      name: channel ? channel.name || '' : '',
      enabled: channel ? channel.enabled !== false : true,
      secretRef: channel ? channel.secretRef || '' : '',
      subjectPrefix: channel && channel.config ? channel.config.subjectPrefix || '' : '',
      chatId: channel && channel.config ? channel.config.chatId || '' : ''
    };
  }

  function metricOptions(presets) {
    return (presets && presets.metrics && presets.metrics.length)
      ? presets.metrics.map((metric) => ({
        ...metric,
        label: METRIC_KEYS[metric.id] ? tr(METRIC_KEYS[metric.id]) : metric.label
      }))
      : Object.keys(METRIC_KEYS).map((id) => ({ id, label: tr(METRIC_KEYS[id]), unit: '' }));
  }

  // ---------------------------------------------------------------- monitoring
  Views.MonitoringSettings = {
    components: { AppIcon: window.AppIcon },
    props: { app: { type: Object, required: true } },
    data() {
      return {
        tab: 'categories',
        profile: profileForm(null),
        selectedCategory: '',
        override: assetForm(),
        overrideQuery: '',
        exporter: { name: '', kind: 'blackbox', module: 'icmp', address: '', enabled: true },
        busy: false,
        error: '',
        notice: ''
      };
    },
    computed: {
      canProfiles() { return this.app.monitoringConfigurable; },
      canExporters() { return this.app.monitoringIntegrations; },
      canAssets() { return this.app.monitoringEditable; },
      config() { return this.app.monitoringConfig; },
      loading() { return this.app.monitoringConfigLoading; },
      profiles() { return this.app.monitoringProfiles; },
      exporters() { return this.app.monitoringExporters; },
      presets() { return this.app.monitoringPresets; },
      metrics() { return metricOptions(this.presets); },
      checkTypes() {
        const presets = this.presets.checkTypes;
        // A preset's own label can be the driver's English name; the Spanish
        // catalog names what is checked, so it wins and the preset is fallback.
        return presets && presets.length
          ? presets.map((check) => ({ ...check, label: Mapping.checkMeta(check.id).label || check.label }))
          : ['icmp', 'http', 'tcp', 'dns', 'snmp', 'node', 'windows'].map((id) => ({ id, label: Mapping.checkMeta(id).label }));
      },
      intervals() {
        return this.presets.intervals && this.presets.intervals.length ? this.presets.intervals : [30, 60, 300];
      },
      durations() {
        return this.presets.minimumDurations && this.presets.minimumDurations.length ? this.presets.minimumDurations : [0, 60, 300, 900];
      },
      categories() {
        // Canonical labels first, matched by id. Profiles can reference a
        // category the catalog does not list; those keep the bounded fallback so
        // the picker and the profile titles stay usable without inventing names.
        const names = new Map(canonicalCategories(this.app).map((category) => [category.id, category.label]));
        (this.profiles || []).forEach((profile) => {
          const id = String(profile.category || '');
          if (id && !names.has(id)) names.set(id, categoryLabel(id));
        });
        return Array.from(names, ([id, name]) => ({ id, name: name || categoryLabel(id) }));
      },
      assets() {
        return this.app.monitoringAssets.map((asset) => ({
          id: asset.id,
          label: assetOption(asset)
        }));
      },
      filteredAssets() { return matchAssets(this.assets, this.overrideQuery); },
      intervalChoices() {
        const values = (this.intervals || []).slice();
        const current = Number(this.profile.intervalSeconds);
        if (Number.isFinite(current) && current > 0 && values.indexOf(current) === -1) values.push(current);
        return values.sort((left, right) => left - right);
      },
      thresholdRows() {
        return this.metrics.filter((metric) => this.profile.metrics.indexOf(metric.id) !== -1);
      },
      // Aviso y crítica con el mismo número son dos columnas que no comparan
      // nada: se dice en una frase en vez de dejar creer que hay dos niveles.
      equalThresholds() {
        return this.thresholdRows.filter((metric) => {
          const row = this.profile.thresholds[metric.id] || {};
          return row.warning !== undefined && row.critical !== undefined && Number(row.warning) === Number(row.critical);
        }).map((metric) => this.metricName(metric.id));
      },
      // With the check off, the type, interval, metrics and thresholds below
      // describe nothing: they stay visible as saved values but cannot be
      // edited until the check is turned on.
      profileFieldsLocked() {
        return !this.canProfiles || !this.profile.enabled;
      },
      needsExporter() {
        return (this.profile.metrics || []).some((id) => id !== 'latency');
      },
      // A profile without its own exporter uses the installation's metrics
      // source. Saying "Sin origen" hid that Prometheus was already feeding
      // values, so the field looked like a gap that did not exist.
      hasGlobalOrigin() {
        return !!(this.config && this.config.prometheus && this.config.prometheus.configured);
      },
      exporterChoices() {
        return (this.exporters || []).map((exporter) => ({ id: exporter.id, label: exporter.name || exporter.id }));
      },
      tabs() {
        return [
          { id: 'categories', label: tr('ui.monitoring.settings.tab.categories') },
          { id: 'assets', label: tr('ui.monitoring.settings.tab.overrides') },
          { id: 'exporters', label: tr('ui.monitoring.settings.tab.exporters') }
        ];
      }
    },
    watch: {
      profiles: {
        handler() {
          // Se abre en un perfil que comprueba algo: uno inactivo deja casi todo
          // el formulario bloqueado y parece roto.
          if (!this.selectedCategory && this.profiles.length) {
            this.selectProfile(this.initialProfile().category);
          }
        }
      }
    },
    async mounted() {
      if (this.app.monitoringAvailable) {
        const tasks = [this.app.loadMonitoringConfig(), this.app.loadMonitoringAssetDirectory()];
        const catalog = ensureCategoryCatalog(this.app);
        if (catalog) tasks.push(catalog);
        await Promise.all(tasks);
      }
      if (this.profiles.length && !this.selectedCategory) {
        this.selectProfile(this.initialProfile().category);
      }
    },
    methods: {
      categoryName(id) {
        const found = this.categories.find((category) => category.id === id);
        const name = found ? found.name : (id || '—');
        // Seeded categories carry English default names ("Notebooks"). Only an
        // untouched default is translated; a name the team edited is their data.
        const key = CATEGORY_NAME_KEYS[String(name || '').trim().toLowerCase()];
        return key ? tr(key) : name;
      },
      // "Activo" over a profile with no metrics reads as a full check; name what
      // it actually does. A profile can also measure values without a single
      // threshold: then the check runs, but no value-based alert can fire.
      profileTag(profile) {
        if (!profile || !profile.enabled) return { label: tr('ui.monitoring.settings.tag.inactive'), tone: 'neutral' };
        const metrics = profile.metrics || [];
        if (!metrics.length) return { label: tr('ui.monitoring.settings.tag.availability_only'), tone: 'neutral' };
        const thresholds = profile.thresholds || {};
        const alertsByValue = metrics.some((id) => {
          const row = thresholds[id] || {};
          return row.warning !== undefined && row.warning !== null && row.warning !== ''
            || row.critical !== undefined && row.critical !== null && row.critical !== '';
        });
        return {
          label: alertsByValue ? tr('ui.monitoring.settings.tag.active') : tr('ui.monitoring.settings.tag.checks_only'),
          tone: alertsByValue ? 'ok' : 'neutral'
        };
      },
      fmtValue(value, unit) {
        if (value === null || value === undefined || value === '') return '—';
        return String(value) + (unit ? ' ' + unit : '');
      },
      profileFor(category) {
        return this.profiles.find((profile) => profile.category === category) || null;
      },
      // El perfil que se abre primero debe mostrar la vista en uso: uno activo
      // con métricas antes que uno inactivo o de solo disponibilidad.
      initialProfile() {
        return this.profiles.find((item) => item.enabled && (item.metrics || []).length)
          || this.profiles.find((item) => item.enabled)
          || this.profiles[0];
      },
      selectProfile(category) {
        const profile = this.profileFor(category);
        this.selectedCategory = category;
        this.profile = profileForm(profile);
        this.error = '';
        this.notice = '';
      },
      metricLabel(id) { return METRIC_KEYS[id] ? tr(METRIC_KEYS[id]) : id; },
      metricUnit(id) { return METRIC_UNITS[id] || ''; },
      metricName(id) {
        const unit = this.metricUnit(id);
        return unit ? this.metricLabel(id) + ' (' + unit + ')' : this.metricLabel(id);
      },
      intervalText(seconds) {
        const value = Number(seconds);
        if (!Number.isFinite(value) || value <= 0) return tr('ui.monitoring.interval.none');
        return tr('ui.monitoring.interval.every', { duration: durationText(value) });
      },
      waitText(seconds) { return durationText(seconds); },
      exporterKindLabel(id) {
        const labels = {
          blackbox: 'ui.monitoring.exporter.kind.blackbox',
          snmp: 'ui.monitoring.exporter.kind.snmp',
          node: 'ui.monitoring.exporter.kind.node',
          windows: 'ui.monitoring.exporter.kind.windows',
          other: 'ui.monitoring.exporter.kind.other'
        };
        return tr(labels[id] || labels.other);
      },
      checkLabel(id) {
        // The catalog owns the Spanish name; a server label is only the fallback.
        const found = this.checkTypes.find((check) => check.id === id);
        return Mapping.checkMeta(id).label || (found && found.label) || id;
      },
      toggleProfileMetric(id) {
        const index = this.profile.metrics.indexOf(id);
        if (index === -1) this.profile.metrics.push(id);
        else this.profile.metrics.splice(index, 1);
      },
      setThreshold(metric, level, value) {
        const parsed = numOrNull(value);
        const current = this.profile.thresholds[metric] || {};
        if (parsed === null) delete current[level];
        else current[level] = parsed;
        if (Object.keys(current).length) this.profile.thresholds[metric] = current;
        else delete this.profile.thresholds[metric];
      },
      async saveProfile() {
        if (!this.canProfiles || this.busy) return;
        if (this.profile.enabled && !this.profile.checkType) {
          this.error = tr('ui.monitoring.settings.error.check_type');
          return;
        }
        this.busy = true;
        const body = {
          enabled: !!this.profile.enabled,
          checkType: this.profile.checkType || null,
          intervalSeconds: numOrNull(this.profile.intervalSeconds),
          metrics: this.profile.metrics.slice(),
          thresholds: JSON.parse(JSON.stringify(this.profile.thresholds)),
          minimumDurationSeconds: numOrNull(this.profile.minimumDurationSeconds),
          exporterId: this.profile.exporterId || null,
          snmpModule: this.profile.snmpModule || null,
          snmpAuthRef: this.profile.snmpAuthRef || null
        };
        let result;
        try {
          result = await this.app.updateMonitoringProfile(this.profile.category, body);
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.monitoring.settings.error.profile_save');
        else {
          this.app.showToast(tr('ui.monitoring.settings.toast.profile_saved'));
          this.selectProfile(this.profile.category);
          this.notice = tr('ui.monitoring.settings.notice.profile_saved', { category: this.categoryName(this.profile.category) });
        }
      },
      async saveOverride() {
        if (!this.canAssets || this.busy) return;
        const assetId = text(this.override.assetId);
        if (!assetId) {
          this.error = tr('ui.monitoring.settings.error.asset_required');
          return;
        }
        if (this.override.target && /(token|password|secret)=/i.test(this.override.target)) {
          this.error = tr('ui.monitoring.settings.error.target_credentials');
          return;
        }
        this.busy = true;
        const body = {};
        if (this.override.enabled === 'inherit') body.enabled = null;
        else if (this.override.enabled !== '') body.enabled = this.override.enabled === 'true';
        if (text(this.override.checkType)) body.checkType = text(this.override.checkType);
        if (text(this.override.target)) body.target = text(this.override.target);
        if (this.override.intervalSeconds !== '') body.intervalSeconds = numOrNull(this.override.intervalSeconds);
        if (this.override.metrics.length) body.metrics = this.override.metrics.slice();
        if (Object.keys(this.override.thresholds).length) body.thresholds = JSON.parse(JSON.stringify(this.override.thresholds));
        if (this.override.minimumDurationSeconds !== '') body.minimumDurationSeconds = numOrNull(this.override.minimumDurationSeconds);
        if (text(this.override.exporterId)) body.exporterId = text(this.override.exporterId);
        if (text(this.override.snmpModule)) body.snmpModule = text(this.override.snmpModule);
        if (text(this.override.snmpAuthRef)) body.snmpAuthRef = text(this.override.snmpAuthRef);
        if (!Object.keys(body).length) {
          this.busy = false;
          this.error = tr('ui.monitoring.settings.error.nothing_to_save');
          return;
        }
        let result;
        try {
          result = await this.app.updateMonitoringAsset(assetId, body);
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.monitoring.settings.error.override_save');
        else {
          this.notice = tr('ui.monitoring.settings.notice.override_saved', { asset: assetId });
          this.app.showToast(tr('ui.monitoring.settings.toast.override_saved'));
        }
      },
      toggleDraftMetric(id) {
        const index = this.override.metrics.indexOf(id);
        if (index === -1) this.override.metrics.push(id);
        else this.override.metrics.splice(index, 1);
      },
      async saveExporter() {
        if (!this.canExporters || this.busy) return;
        if (!text(this.exporter.name) || !text(this.exporter.module)) {
          this.error = tr('ui.monitoring.settings.error.exporter_fields');
          return;
        }
        this.busy = true;
        let result;
        try {
          result = await this.app.saveMonitoringExporter({
          name: this.exporter.name,
          kind: this.exporter.kind,
          module: this.exporter.module,
          address: this.exporter.address,
          enabled: !!this.exporter.enabled
        });
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.monitoring.settings.error.exporter_save');
        else {
          this.notice = tr('ui.monitoring.settings.notice.exporter_saved');
          this.exporter = { name: '', kind: 'blackbox', module: 'icmp', address: '', enabled: true };
        }
      }
    },
    template: `
      <section class="page mon-page mon-settings" aria-labelledby="mon-settings-title">
        <header class="mon-head">
          <div class="mon-head__copy">
            <h1 id="mon-settings-title">{{ $t('ui.monitoring.nav.monitoring') }}</h1>
          </div>
          <div class="mon-head__actions">
            <button type="button" class="btn btn--secondary" :disabled="loading" @click="app.loadMonitoringConfig()">
              <app-icon name="refresh"></app-icon> {{ loading ? $t('ui.monitoring.action.refreshing') : $t('ui.monitoring.action.refresh') }}
            </button>
          </div>
        </header>

        <div class="mon-tabs" role="tablist" :aria-label="$t('ui.monitoring.settings.tabs_aria')">
          <button v-for="item in tabs" :key="item.id" type="button" class="mon-tab" role="tab"
                  :aria-selected="tab === item.id" :class="{ 'is-active': tab === item.id }" @click="tab = item.id">{{ item.label }}</button>
        </div>

        <p v-if="!canProfiles && !canExporters && !canAssets" class="mon-lock">{{ $t('ui.monitoring.settings.lock') }}</p>
        <p v-if="loading" class="mon-progress__text" role="status">{{ $t('ui.monitoring.settings.loading') }}</p>
        <div v-else-if="app.monitoringConfigError" class="mon-notice" role="alert"><span class="mon-notice__text">{{ app.monitoringConfigError }}</span></div>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="mon-panel__sub" role="status">{{ notice }}</p>

        <div v-if="tab === 'categories'" class="mon-grid mon-grid--split">
          <div class="mon-panel">
            <header class="mon-panel__head">
              <h2 class="mon-panel__title">{{ $t('ui.monitoring.settings.profiles') }}</h2>
            </header>
            <ul class="mon-settings__list">
              <li v-for="profile in profiles" :key="profile.category">
                <div>
                  <button type="button" class="mon-settings-table__name" :class="{ 'is-active': profile.category === selectedCategory }"
                          @click="selectProfile(profile.category)">
                    {{ categoryName(profile.category) }}
                    <span class="mon-tag" :class="profileTag(profile).tone === 'ok' ? 'mon-tag--ok' : 'mon-tag--neutral'">{{ profileTag(profile).label }}</span>
                  </button>
                  <span class="mon-settings-table__hint mono">{{ $t('ui.monitoring.settings.profile_meta', { check: profile.checkType ? checkLabel(profile.checkType) : $t('ui.monitoring.settings.no_type'), interval: intervalText(profile.intervalSeconds), metrics: (profile.metrics || []).map(id => metricLabel(id)).join(', ') || $t('ui.monitoring.settings.no_metrics') }) }}</span>
                </div>
              </li>
            </ul>
            <p v-if="!profiles.length && !app.monitoringConfigError" class="empty-state">{{ $t('ui.monitoring.settings.profiles_empty') }}</p>
          </div>

          <form class="mon-panel mon-settings__block" @submit.prevent="saveProfile">
            <header class="mon-panel__head">
              <h2 class="mon-panel__title">{{ profile.category ? $t('ui.monitoring.settings.profile_title', { category: categoryName(profile.category) }) : $t('ui.monitoring.settings.profile_uncategorized') }}</h2>
            </header>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.category') }}</span>
              <span class="select-field">
                <select v-model="profile.category" :disabled="!canProfiles" @change="selectProfile(profile.category)">
                  <option v-for="category in categories" :key="category.id" :value="category.id">{{ categoryName(category.id) || category.name }}</option>
                </select>
              </span>
            </label>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.settings.field.enable_check') }}</span>
              <span class="select-field">
                <select v-model="profile.enabled" :disabled="!canProfiles">
                  <option :value="true">{{ $t('ui.monitoring.common.yes') }}</option>
                  <option :value="false">{{ $t('ui.monitoring.common.no') }}</option>
                </select>
              </span>
            </label>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.settings.field.check_type') }}</span>
              <span class="select-field">
                <select v-model="profile.checkType" :disabled="profileFieldsLocked">
                  <option value="">{{ $t('ui.monitoring.settings.no_type') }}</option>
                  <option v-for="type in checkTypes" :key="type.id" :value="type.id">{{ type.label }}</option>
                </select>
              </span>
            </label>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.settings.field.interval_seconds') }}</span>
              <span class="select-field">
                <select v-model.number="profile.intervalSeconds" :disabled="profileFieldsLocked">
                  <option v-for="value in intervalChoices" :key="value" :value="value">{{ intervalText(value) }}</option>
                </select>
              </span>
            </label>
            <fieldset class="field">
              <legend class="field__label">{{ $t('ui.monitoring.settings.field.metrics') }}</legend>
              <div class="mon-toggle-group">
                <label v-for="metric in metrics" :key="metric.id" class="mon-toggle">
                  <input type="checkbox" :value="metric.id" :checked="profile.metrics.indexOf(metric.id) !== -1"
                         :disabled="profileFieldsLocked" @change="toggleProfileMetric(metric.id)">
                  <span>{{ metric.label }}</span>
                </label>
              </div>
            </fieldset>
            <div v-if="thresholdRows.length" class="mon-thresholds">
              <div class="mon-settings-table__head">{{ $t('ui.monitoring.device.metric_aria') }}</div>
              <div class="mon-settings-table__head">{{ $t('ui.monitoring.settings.threshold.warning') }}</div>
              <div class="mon-settings-table__head">{{ $t('ui.monitoring.severity.critical') }}</div>
              <template v-for="metric in thresholdRows" :key="'th-' + metric.id">
                <div class="mon-settings-table__name">{{ metricName(metric.id) }}</div>
                <input class="mon-input" type="number" step="0.01" :disabled="profileFieldsLocked"
                       :placeholder="$t('ui.monitoring.settings.threshold.empty_cell')"
                       :aria-label="$t('ui.monitoring.settings.threshold.warning_aria', { metric: metricName(metric.id) })"
                       :value="profile.thresholds[metric.id] ? profile.thresholds[metric.id].warning : ''"
                       @input="setThreshold(metric.id, 'warning', $event.target.value)">
                <input class="mon-input" type="number" step="0.01" :disabled="profileFieldsLocked"
                       :placeholder="$t('ui.monitoring.settings.threshold.empty_cell')"
                       :aria-label="$t('ui.monitoring.settings.threshold.critical_aria', { metric: metricName(metric.id) })"
                       :value="profile.thresholds[metric.id] ? profile.thresholds[metric.id].critical : ''"
                       @input="setThreshold(metric.id, 'critical', $event.target.value)">
              </template>
            </div>
            <p v-else class="field__hint">{{ $t('ui.monitoring.settings.threshold.none') }}</p>
            <p v-if="thresholdRows.length && !Object.keys(profile.thresholds || {}).length" class="field__hint">{{ $t('ui.monitoring.settings.threshold.empty_hint') }}</p>
            <p v-if="equalThresholds.length" class="field__hint">{{ $t('ui.monitoring.settings.threshold.equal', { list: equalThresholds.join(', ') }) }}</p>
            <label v-if="Object.keys(profile.thresholds || {}).length" class="field">
              <span class="field__label">{{ $t('ui.monitoring.settings.field.min_duration_alert') }}</span>
              <span class="select-field">
                <select v-model.number="profile.minimumDurationSeconds" :disabled="profileFieldsLocked">
                  <option v-for="duration in durations" :key="duration" :value="duration">{{ waitText(duration) }}</option>
                </select>
              </span>
            </label>
            <label v-if="needsExporter" class="field">
              <span class="field__label">{{ $t('ui.monitoring.config.exporter') }}</span>
              <span class="select-field">
                <select v-model="profile.exporterId" :disabled="profileFieldsLocked">
                  <option value="">{{ $t(hasGlobalOrigin ? 'ui.monitoring.settings.exporter_global' : 'ui.monitoring.settings.exporter_inherit') }}</option>
                  <option v-for="choice in exporterChoices" :key="choice.id" :value="choice.id">{{ choice.label }}</option>
                </select>
              </span>
              <span v-if="!exporterChoices.length" class="field__hint">{{ $t(hasGlobalOrigin ? 'ui.monitoring.settings.exporter_global_hint' : 'ui.monitoring.settings.exporter_none') }}</span>
            </label>
            <div v-if="profile.checkType === 'snmp'" class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.config.snmp_module') }}</span>
                <input v-model="profile.snmpModule" type="text" maxlength="80" :disabled="profileFieldsLocked">
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.config.snmp_credential') }}</span>
                <input v-model="profile.snmpAuthRef" type="text" maxlength="80" :disabled="profileFieldsLocked">
              </label>
            </div>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canProfiles || busy || !profile.category">{{ busy ? $t('ui.common.saving') : $t('ui.monitoring.settings.action.save_profile') }}</button>
            </div>
          </form>
        </div>

        <div v-if="tab === 'assets'" class="mon-stack">
          <form class="mon-panel mon-exception-form" @submit.prevent="saveOverride">
            <header class="mon-panel__head">
              <h2 class="mon-panel__title">{{ $t('ui.monitoring.settings.override_title') }}</h2>
              <span class="mon-panel__sub">{{ $t('ui.monitoring.settings.override_sub') }}</span>
            </header>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.search') }}</span>
              <input v-model="overrideQuery" type="search" :disabled="!canAssets" :placeholder="$t('ui.monitoring.settings.placeholder.search_asset')">
            </label>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.asset') }}</span>
              <span class="select-field">
                <select id="mon-override-asset" v-model="override.assetId" :disabled="!canAssets">
                  <option value="">{{ $t('ui.monitoring.settings.placeholder.select_asset') }}</option>
                  <option v-for="asset in filteredAssets" :key="asset.id" :value="asset.id">{{ asset.label }}</option>
                </select>
              </span>
              <span v-if="!overrideQuery && filteredAssets.length < app.monitoringAssetsTotal" class="field__hint">{{ $t('ui.monitoring.settings.override_assets_hint', { shown: filteredAssets.length, total: app.monitoringAssetsTotal }) }}</span>
            </label>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.settings.field.monitoring') }}</span>
                <span class="select-field">
                  <select v-model="override.enabled" :disabled="!canAssets">
                    <option value="">{{ $t('ui.monitoring.settings.option.no_change') }}</option>
                    <option value="inherit">{{ $t('ui.monitoring.settings.option.inherit_clear') }}</option>
                    <option value="true">{{ $t('ui.monitoring.settings.option.active_f') }}</option>
                    <option value="false">{{ $t('ui.monitoring.settings.option.inactive_f') }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.settings.field.check_type') }}</span>
                <span class="select-field">
                  <select v-model="override.checkType" :disabled="!canAssets">
                    <option value="">{{ $t('ui.monitoring.settings.option.inherit') }}</option>
                    <option v-for="type in checkTypes" :key="type.id" :value="type.id">{{ type.label }}</option>
                  </select>
                </span>
              </label>
            </div>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.config.target') }}</span>
              <input v-model="override.target" type="text" maxlength="255" :disabled="!canAssets" :placeholder="$t('ui.monitoring.settings.placeholder.target')">
              <span class="field__hint">{{ $t('ui.monitoring.settings.hint.target') }}</span>
            </label>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.settings.field.interval_seconds') }}</span>
                <span class="select-field">
                  <select v-model="override.intervalSeconds" :disabled="!canAssets">
                    <option value="">{{ $t('ui.monitoring.settings.option.inherit') }}</option>
                    <option v-for="value in intervals" :key="value" :value="value">{{ intervalText(value) }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.config.min_duration') }}</span>
                <span class="select-field">
                  <select v-model="override.minimumDurationSeconds" :disabled="!canAssets">
                    <option value="">{{ $t('ui.monitoring.settings.option.inherit') }}</option>
                    <option v-for="duration in durations" :key="duration" :value="duration">{{ waitText(duration) }}</option>
                  </select>
                </span>
              </label>
            </div>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.config.exporter') }}</span>
                <span class="select-field">
                  <select v-model="override.exporterId" :disabled="!canAssets">
                    <option value="">{{ $t('ui.monitoring.settings.option.inherit') }}</option>
                    <option v-for="choice in exporterChoices" :key="choice.id" :value="choice.id">{{ choice.label }}</option>
                  </select>
                </span>
              </label>
              <label v-if="override.checkType === 'snmp'" class="field">
                <span class="field__label">{{ $t('ui.monitoring.config.snmp_module') }}</span>
                <input v-model="override.snmpModule" type="text" maxlength="80" :disabled="!canAssets" :placeholder="$t('ui.monitoring.settings.placeholder.inherit')">
              </label>
            </div>
            <label v-if="override.checkType === 'snmp'" class="field">
              <span class="field__label">{{ $t('ui.monitoring.config.snmp_credential') }}</span>
              <input v-model="override.snmpAuthRef" type="text" maxlength="80" :disabled="!canAssets" :placeholder="$t('ui.monitoring.settings.placeholder.inherit_ref')">
            </label>
            <fieldset class="field">
              <legend class="field__label">{{ $t('ui.monitoring.settings.field.metrics') }}</legend>
              <div class="mon-toggle-group">
                <label v-for="metric in metrics" :key="'asset-' + metric.id" class="mon-toggle">
                  <input type="checkbox" :value="metric.id" :checked="override.metrics.indexOf(metric.id) !== -1"
                         :disabled="!canAssets" @change="toggleDraftMetric(metric.id)">
                  <span>{{ metric.label }}</span>
                </label>
              </div>
            </fieldset>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canAssets || busy">{{ busy ? $t('ui.common.saving') : $t('ui.monitoring.settings.action.save_override') }}</button>
            </div>
          </form>
        </div>

        <div v-if="tab === 'exporters'" class="mon-grid mon-grid--split">
          <div class="mon-panel">
            <header class="mon-panel__head"><h2 class="mon-panel__title">{{ $t('ui.monitoring.settings.tab.exporters') }}</h2></header>
            <ul class="mon-settings__list">
              <li v-for="exporter in exporters" :key="exporter.id">
                <span class="mon-settings-table__name">{{ exporter.name }}</span>
                <span class="mon-settings-table__hint mono">{{ exporterKindLabel(exporter.kind) }} · {{ exporter.enabled ? $t('ui.monitoring.settings.status.active_m') : $t('ui.monitoring.settings.status.inactive_m') }}</span>
              </li>
            </ul>
            <p v-if="!exporters.length" class="empty-state">{{ $t('ui.monitoring.settings.exporters_empty') }}</p>
          </div>
          <form class="mon-panel mon-channel__form" @submit.prevent="saveExporter">
            <header class="mon-panel__head"><h2 class="mon-panel__title">{{ $t('ui.monitoring.settings.exporter_title') }}</h2></header>
            <label class="field">
              <span class="field__label">{{ $t('ui.common.name') }}</span>
              <input v-model="exporter.name" type="text" maxlength="80" :disabled="!canExporters" required>
            </label>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.settings.field.kind') }}</span>
                <span class="select-field">
                  <select v-model="exporter.kind" :disabled="!canExporters">
                    <option value="blackbox">{{ $t('ui.monitoring.exporter.kind.blackbox') }}</option>
                    <option value="snmp">{{ $t('ui.monitoring.exporter.kind.snmp') }}</option>
                    <option value="node">{{ $t('ui.monitoring.exporter.kind.node') }}</option>
                    <option value="windows">{{ $t('ui.monitoring.exporter.kind.windows') }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.settings.field.module') }}</span>
                <input v-model="exporter.module" type="text" maxlength="80" :disabled="!canExporters" required>
              </label>
            </div>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.settings.field.address') }}</span>
              <input v-model="exporter.address" type="text" maxlength="255" :disabled="!canExporters" :placeholder="$t('ui.monitoring.settings.placeholder.address')">
            </label>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.state') }}</span>
              <span class="select-field">
                <select v-model="exporter.enabled" :disabled="!canExporters">
                  <option :value="true">{{ $t('ui.monitoring.settings.tag.active') }}</option>
                  <option :value="false">{{ $t('ui.monitoring.settings.tag.inactive') }}</option>
                </select>
              </span>
            </label>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canExporters || busy">{{ busy ? $t('ui.common.saving') : $t('ui.monitoring.settings.action.save_exporter') }}</button>
            </div>
          </form>
        </div>
      </section>
    `
  };

  // ---------------------------------------------------------------- alerts
  Views.AlertSettings = {
    components: { AppIcon: window.AppIcon },
    props: { app: { type: Object, required: true } },
    data() {
      return {
        tab: 'windows',
        window: windowForm(null),
        silence: { assetId: '', choice: '4', customHours: 4, comment: '' },
        assetQuery: '',
        editingWindowId: '',
        busy: false,
        error: '',
        notice: ''
      };
    },
    computed: {
      canEdit() { return this.app.monitoringEditable; },
      windows() { return this.app.monitoringWindows; },
      loading() { return this.app.monitoringWindowsLoading; },
      assets() {
        const rows = this.app.monitoringAssets.map((asset) => ({
          id: asset.id,
          name: asset.name || asset.id,
          code: asset.quickCode || '',
          label: assetOption(asset)
        }));
        const seen = {};
        rows.forEach((row) => { seen[row.id] = true; });
        (this.window.assetIds || []).forEach((id) => {
          if (id && !seen[id]) {
            seen[id] = true;
            rows.push({ id, name: String(id).slice(0, 8), code: '', label: String(id).slice(0, 8) });
          }
        });
        return rows;
      },
      filteredAssets() { return matchAssets(this.assets, this.assetQuery); },
      timezones() { return timezoneChoices(this.window.timezone).map(zoneOption); },
      days() { return DAYS.map((day) => ({ id: day.id, label: tr(day.key) })); },
      tabs() {
        return [
          { id: 'windows', label: tr('ui.alerts.tab.windows') },
          { id: 'silences', label: tr('ui.alerts.tab.silences') }
        ];
      }
    },
    async mounted() {
      if (this.app.monitoringAvailable) {
        await Promise.all([
          this.app.loadMonitoringConfig(),
          this.app.loadMonitoringWindows(),
          this.app.loadMonitoringAssetDirectory()
        ]);
      }
      this.prefillPreparedWindow();
    },
    methods: {
      // The picker label already removed the repeated site token; splitting the
      // short code into its own nowrap span keeps it from breaking at the hyphen
      // without freezing the whole asset name.
      assetLabelName(asset) {
        const parts = String((asset && asset.label) || '').split(' · ');
        return parts.length > 1 ? parts.slice(0, -1).join(' · ') : parts[0];
      },
      assetLabelCode(asset) {
        const parts = String((asset && asset.label) || '').split(' · ');
        return parts.length > 1 ? parts[parts.length - 1] : '';
      },
      fmtDateTime(iso) {
        return iso ? window.ItsmI18n.formatDate(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
      },
      shiftChoices(value) { return timeChoices(value); },
      prefillPreparedWindow() {
        const prepared = this.app.monitoringApi && this.app.monitoringApi.prepared;
        if (!prepared) return;
        this.window = windowForm(prepared);
        this.editingWindowId = '';
        this.tab = 'windows';
        this.error = '';
        this.notice = tr('ui.alerts.window.prepared_notice', { name: prepared.name ? ' «' + prepared.name + '»' : '' });
      },
      toggleDay(id) {
        const index = this.window.daysOfWeek.indexOf(id);
        if (index === -1) this.window.daysOfWeek.push(id);
        else this.window.daysOfWeek.splice(index, 1);
      },
      toggleAsset(id) {
        const index = this.window.assetIds.indexOf(id);
        if (index === -1) this.window.assetIds.push(id);
        else this.window.assetIds.splice(index, 1);
      },
      editWindow(item) {
        this.window = windowForm(item);
        this.editingWindowId = item.id;
        this.tab = 'windows';
        this.error = '';
        this.notice = '';
        this.app.clearMonitoringPrepared();
      },
      resetWindow() {
        this.window = windowForm(null);
        this.editingWindowId = '';
        this.error = '';
        this.notice = '';
        this.app.clearMonitoringPrepared();
      },
      async saveWindow() {
        if (!this.canEdit || this.busy) return;
        if (!text(this.window.name) || !this.window.assetIds.length || !this.window.daysOfWeek.length) {
          this.error = tr('ui.alerts.error.window_required');
          return;
        }
        this.busy = true;
        const body = {
          name: text(this.window.name),
          assetIds: this.window.assetIds.slice(),
          daysOfWeek: this.window.daysOfWeek.slice().sort((a, b) => a - b),
          startTime: this.window.startTime,
          endTime: this.window.endTime,
          timezone: text(this.window.timezone),
          enabled: this.window.enabled !== false
        };
        if (this.editingWindowId) body.id = this.editingWindowId;
        let result;
        try {
          result = await this.app.saveMonitoringWindow(body);
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.alerts.error.window_save');
        else {
          const updated = !!this.editingWindowId;
          this.resetWindow();
          this.notice = updated ? tr('ui.alerts.notice.window_updated') : tr('ui.alerts.notice.window_created');
        }
      },
      async createSilence() {
        if (!this.canEdit || this.busy) return;
        const assetId = text(this.silence.assetId);
        if (!assetId) {
          this.error = tr('ui.alerts.error.silence_asset');
          return;
        }
        if (!text(this.silence.comment)) {
          this.error = tr('ui.alerts.error.silence_reason');
          return;
        }
        const hours = this.silence.choice === 'custom' ? Number(this.silence.customHours) : Number(this.silence.choice);
        if (!hours || hours < 1) {
          this.error = tr('ui.monitoring.silence.error_hours');
          return;
        }
        const assetLabel = this.assetLabel(assetId);
        this.busy = true;
        let result;
        try {
          result = await this.app.silenceMonitoringAsset(assetId, { hours, comment: this.silence.comment });
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.monitoring.silence.failed');
        else {
          this.notice = tr('ui.alerts.notice.silence_applied', { asset: assetLabel });
          this.silence = { assetId: '', choice: '4', customHours: 4, comment: '' };
          this.app.showToast(tr('ui.alerts.toast.silence_applied'));
        }
      },
      assetLabel(id) {
        const key = text(id);
        const found = this.assets.find((asset) => asset.id === key);
        return found ? found.label : '';
      }
    },
    template: `
      <section class="page mon-page mon-settings" aria-labelledby="alert-settings-title">
        <header class="mon-head">
          <div class="mon-head__copy">
            <h1 id="alert-settings-title">{{ $t('ui.alerts.title') }}</h1>
          </div>
        </header>

        <div class="mon-tabs" role="tablist" :aria-label="$t('ui.alerts.tabs_aria')">
          <button v-for="item in tabs" :key="item.id" type="button" class="mon-tab" role="tab"
                  :aria-selected="tab === item.id" :class="{ 'is-active': tab === item.id }" @click="tab = item.id">{{ item.label }}</button>
        </div>
        <p v-if="!canEdit" class="mon-lock">{{ $t('ui.alerts.lock') }}</p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="mon-panel__sub" role="status">{{ notice }}</p>

        <div v-if="tab === 'windows'" class="mon-stack">
          <form class="mon-panel mon-window-form" @submit.prevent="saveWindow">
            <header class="mon-panel__head">
              <h2 class="mon-panel__title">{{ editingWindowId ? $t('ui.alerts.window.edit') : $t('ui.alerts.window.new') }}</h2>
            </header>
            <label class="field">
              <span class="field__label">{{ $t('ui.common.name') }}</span>
              <input v-model="window.name" type="text" maxlength="80" :disabled="!canEdit" required>
            </label>
            <fieldset class="field mon-window-form__assets">
              <legend class="field__label">{{ $t('ui.alerts.window.assets') }}</legend>
              <input v-model="assetQuery" type="search" class="mon-input mon-input--wide" :placeholder="$t('ui.monitoring.settings.placeholder.search_asset')" :disabled="!canEdit">
              <div v-if="filteredAssets.length" class="mon-toggle-group">
                <label v-for="asset in filteredAssets" :key="asset.id" class="mon-toggle">
                  <input type="checkbox" :value="asset.id" :checked="window.assetIds.indexOf(asset.id) !== -1" :disabled="!canEdit" @change="toggleAsset(asset.id)">
                  <span>{{ assetLabelName(asset) }}<template v-if="assetLabelCode(asset)"><span class="mono" style="white-space:nowrap">&nbsp;·&nbsp;{{ assetLabelCode(asset) }}</span></template></span>
                </label>
              </div>
              <p v-else class="field__hint">{{ $t('ui.monitoring.settings.asset_search_empty') }}</p>
            </fieldset>
            <fieldset class="field mon-window-form__days">
              <legend class="field__label">{{ $t('ui.alerts.window.days') }}</legend>
              <div class="mon-toggle-group">
                <label v-for="day in days" :key="day.id" class="mon-toggle mon-toggle--day">
                  <input type="checkbox" :value="day.id" :checked="window.daysOfWeek.indexOf(day.id) !== -1" :disabled="!canEdit" @change="toggleDay(day.id)">
                  <span>{{ day.label }}</span>
                </label>
              </div>
            </fieldset>
            <div class="mon-window-form__times">
              <label class="field">
                <span class="field__label">{{ $t('ui.alerts.field.start') }}</span>
                <span class="select-field">
                  <select v-model="window.startTime" :disabled="!canEdit" required>
                    <option v-for="slot in shiftChoices(window.startTime)" :key="'start-' + slot" :value="slot">{{ slot }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.alerts.field.end') }}</span>
                <span class="select-field">
                  <select v-model="window.endTime" :disabled="!canEdit" required>
                    <option v-for="slot in shiftChoices(window.endTime)" :key="'end-' + slot" :value="slot">{{ slot }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.alerts.field.timezone') }}</span>
                <span class="select-field">
                  <select v-model="window.timezone" :disabled="!canEdit" required>
                    <option v-for="zone in timezones" :key="zone.id" :value="zone.id">{{ zone.label }}</option>
                  </select>
                </span>
              </label>
            </div>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.state') }}</span>
              <span class="select-field">
                <select v-model="window.enabled" :disabled="!canEdit">
                  <option :value="true">{{ $t('ui.monitoring.settings.option.active_f') }}</option>
                  <option :value="false">{{ $t('ui.monitoring.settings.option.inactive_f') }}</option>
                </select>
              </span>
            </label>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canEdit || busy">{{ busy ? $t('ui.common.saving') : $t('ui.alerts.action.save_window') }}</button>
              <button v-if="editingWindowId" type="button" class="btn btn--ghost" @click="resetWindow">{{ $t('ui.alerts.action.cancel_edit') }}</button>
            </div>
          </form>

          <div class="mon-panel">
            <header class="mon-panel__head"><h2 class="mon-panel__title">{{ $t('ui.alerts.window.list') }}</h2></header>
            <p v-if="loading" class="mon-panel__sub" role="status">{{ $t('ui.alerts.window.loading') }}</p>
            <ul v-else class="mon-settings__list">
              <li v-for="item in windows" :key="item.id">
                <div>
                  <span class="mon-settings-table__name">{{ item.name }}</span>
                  <span class="mon-settings-table__hint mono">{{ item.startTime }}–{{ item.endTime }} · {{ item.timezone }} · {{ item.enabled ? $t('ui.monitoring.settings.status.active_f') : $t('ui.monitoring.settings.status.inactive_f') }}</span>
                </div>
                <button type="button" class="text-button" :disabled="!canEdit" @click="editWindow(item)">{{ $t('ui.alerts.action.edit') }}</button>
              </li>
            </ul>
            <p v-if="!windows.length && !loading" class="empty-state">{{ $t('ui.alerts.window.empty') }}</p>
          </div>
        </div>

        <div v-if="tab === 'silences'" class="mon-stack">
          <form class="mon-panel mon-exception-form mon-exception-form--silence" @submit.prevent="createSilence">
            <header class="mon-panel__head"><h2 class="mon-panel__title">{{ $t('ui.alerts.silence.title') }}</h2></header>
            <p class="mon-panel__sub">{{ $t('ui.alerts.silence.sub') }}</p>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.search') }}</span>
              <input v-model="assetQuery" type="search" :disabled="!canEdit" :placeholder="$t('ui.monitoring.settings.placeholder.search_asset')">
            </label>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.asset') }}</span>
              <span class="select-field">
                <select v-model="silence.assetId" :disabled="!canEdit">
                  <option value="">{{ $t('ui.monitoring.settings.placeholder.select_asset') }}</option>
                  <option v-for="asset in filteredAssets" :key="asset.id" :value="asset.id">{{ asset.label }}</option>
                </select>
              </span>
            </label>
            <div class="mon-hours">
              <label class="field mon-hours__field">
                <span class="field__label">{{ $t('ui.monitoring.silence.duration') }}</span>
                <span class="select-field">
                  <select v-model="silence.choice" :disabled="!canEdit">
                    <option value="1">{{ $t('ui.monitoring.silence.hours_1') }}</option>
                    <option value="4">{{ $t('ui.monitoring.silence.hours_4') }}</option>
                    <option value="8">{{ $t('ui.monitoring.silence.hours_8') }}</option>
                    <option value="24">{{ $t('ui.monitoring.silence.hours_24') }}</option>
                    <option value="168">{{ $t('ui.monitoring.silence.hours_168') }}</option>
                    <option value="custom">{{ $t('ui.monitoring.silence.custom') }}</option>
                  </select>
                </span>
              </label>
              <label v-if="silence.choice === 'custom'" class="field mon-hours__field">
                <span class="field__label">{{ $t('ui.monitoring.silence.custom_hours') }}</span>
                <input v-model.number="silence.customHours" type="number" min="1" max="720" inputmode="numeric" :disabled="!canEdit">
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.silence.reason') }}</span>
                <input v-model="silence.comment" type="text" maxlength="200" :disabled="!canEdit" required>
              </label>
            </div>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canEdit || busy">{{ busy ? $t('ui.alerts.silence.applying') : $t('ui.alerts.silence.submit') }}</button>
            </div>
          </form>
        </div>
      </section>
    `
  };

  // ---------------------------------------------------------------- notifications
  Views.NotificationSettings = {
    components: { AppIcon: window.AppIcon },
    props: { app: { type: Object, required: true } },
    data() {
      return {
        tab: 'channels',
        channel: channelForm(null),
        rule: ruleForm(null),
        editingRuleId: '',
        busy: false,
        error: '',
        notice: ''
      };
    },
    computed: {
      canEdit() { return this.app.monitoringIntegrations; },
      loading() { return this.app.notificationConfigLoading; },
      errorFromApi() { return this.app.notificationConfigError; },
      channels() { return this.app.notificationChannels; },
      rules() { return this.app.notificationRules; },
      defaults() { return this.app.notificationDefaults; },
      recipients() { return this.app.notificationRecipients; },
      timezones() { return timezoneChoices(this.rule.timezone).map(zoneOption); },
      testStates() { return this.app.notificationTestStates; },
      severities() {
        return [
          { id: 'info', label: tr('ui.monitoring.severity.info') },
          { id: 'warning', label: tr('ui.monitoring.severity.warning') },
          { id: 'critical', label: tr('ui.monitoring.severity.critical') }
        ];
      },
      tabs() {
        return [
          { id: 'channels', label: tr('ui.notifications.settings.tab.channels') },
          { id: 'rules', label: tr('ui.notifications.settings.tab.rules') }
        ];
      },
      channelKinds() {
        return [
          { id: 'internal', label: tr('ui.notifications.settings.kind.internal') },
          { id: 'smtp', label: 'SMTP' },
          { id: 'telegram', label: 'Telegram' }
        ];
      },
      // Solo un canal externo usa credencial; preguntarla en un canal interno
      // es pedir un dato que ese canal no consume.
      channelNeedsCredential() { return !!this.channel.kind && this.channel.kind !== 'internal'; },
      // Referencias ya usadas por otros canales: el campo las ofrece en vez de
      // exigir que alguien recuerde el nombre exacto.
      credentialOptions() {
        const refs = new Set();
        (this.channels || []).forEach((channel) => { if (channel.secretRef) refs.add(channel.secretRef); });
        if (this.channel.secretRef) refs.add(this.channel.secretRef);
        return Array.from(refs);
      }
    },
    async mounted() {
      if (this.app.monitoringAvailable) await this.app.loadNotificationConfig();
    },
    methods: {
      shiftChoices(value) { return timeChoices(value); },
      waitText(seconds) { return durationText(seconds); },
      recipientSelected(value, id) { return idsFromText(value).indexOf(id) !== -1; },
      toggleRecipient(field, id) {
        const ids = idsFromText(this.rule[field]);
        const index = ids.indexOf(id);
        if (index === -1) ids.push(id); else ids.splice(index, 1);
        this.rule[field] = ids.join(', ');
      },
      channelKindLabel(kind) { return (this.channelKinds.find((item) => item.id === kind) || {}).label || kind; },
      onChannelKind(kind) {
        if (this.channel.id) return;
        const suggestions = {
          internal: 'ui.notifications.settings.name_suggestion.internal',
          smtp: 'ui.notifications.settings.name_suggestion.smtp',
          telegram: 'ui.notifications.settings.name_suggestion.telegram'
        };
        const suggestion = tr(suggestions[kind] || suggestions.internal);
        if (suggestion && !text(this.channel.name)) this.channel.name = suggestion;
      },
      recipientLabel(id) { return this.app.notificationRecipientLabel ? this.app.notificationRecipientLabel(id) : String(id || '').slice(0, 8); },
      severityLabel(id) { return (this.severities.find((item) => item.id === id) || {}).label || id; },
      channelState(channel) {
        if (!channel.enabled) return tr('ui.notifications.settings.state.inactive');
        return channel.configured ? tr('ui.monitoring.settings.tag.active') : tr('ui.notifications.settings.state.missing_credential');
      },
      testState(channel) {
        const state = this.testStates[channel.id];
        if (!state) return '';
        const key = { pending: 'queued', sent: 'sent', failed: 'failed' }[state.state];
        if (!key) return '';
        const labels = {
          queued: tr('ui.notifications.settings.test_state.queued'),
          sent: tr('ui.notifications.settings.test_state.sent'),
          failed: tr('ui.notifications.settings.test_state.failed')
        };
        return labels[key];
      },
      editChannel(item) {
        this.channel = channelForm(item);
        this.tab = 'channels';
        this.error = '';
      },
      resetChannel() { this.channel = channelForm(null); this.error = ''; },
      async saveChannel() {
        if (!this.canEdit || this.busy) return;
        if (hasRawSecret(this.channel)) {
          this.error = tr('ui.notifications.settings.error.raw_secret');
          return;
        }
        if (!this.channel.kind) {
          this.error = tr('ui.notifications.settings.error.channel_kind');
          return;
        }
        if (!text(this.channel.name)) {
          this.error = tr('ui.notifications.settings.error.channel_name');
          return;
        }
        if (this.channel.kind !== 'internal' && !text(this.channel.secretRef)) {
          this.error = tr('ui.notifications.settings.error.channel_secret');
          return;
        }
        this.busy = true;
        const config = {};
        if (this.channel.kind === 'smtp' && text(this.channel.subjectPrefix)) config.subjectPrefix = text(this.channel.subjectPrefix);
        if (this.channel.kind === 'telegram' && text(this.channel.chatId)) config.chatId = text(this.channel.chatId);
        const body = {
          kind: this.channel.kind,
          name: text(this.channel.name),
          enabled: !!this.channel.enabled,
          secretRef: this.channel.kind === 'internal' ? null : text(this.channel.secretRef),
          config
        };
        if (this.channel.id) body.id = this.channel.id;
        let result;
        try {
          result = await this.app.saveNotificationChannel(body);
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.notifications.settings.error.channel_save');
        else {
          this.notice = tr('ui.notifications.settings.notice.channel_saved');
          this.resetChannel();
        }
      },
      async testChannel(item) {
        if (!this.canEdit || this.busy) return;
        this.busy = true;
        this.error = '';
        this.notice = '';
        let result;
        try {
          result = await this.app.testNotificationChannel(item.id);
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.notifications.settings.error.channel_test');
        else this.notice = tr('ui.notifications.settings.notice.channel_test');
      },
      editRule(item) {
        this.rule = ruleForm(item);
        this.editingRuleId = item.id;
        this.tab = 'rules';
        this.error = '';
      },
      resetRule() { this.rule = ruleForm(null); this.editingRuleId = ''; this.error = ''; },
      toggleChannel(id) {
        const index = this.rule.channelIds.indexOf(id);
        if (index === -1) this.rule.channelIds.push(id);
        else this.rule.channelIds.splice(index, 1);
      },
      async saveRule() {
        if (!this.canEdit || this.busy) return;
        if (!text(this.rule.name)) {
          this.error = tr('ui.notifications.settings.error.rule_name');
          return;
        }
        if (!this.rule.channelIds.length) {
          this.error = tr('ui.notifications.settings.error.rule_channel');
          return;
        }
        if (!this.editingRuleId && !idsFromText(this.rule.recipientIds).length) {
          this.error = tr('ui.notifications.settings.error.rule_recipient');
          return;
        }
        this.busy = true;
        const body = {
          name: text(this.rule.name),
          enabled: !!this.rule.enabled,
          minimumSeverity: this.rule.minimumSeverity,
          recipientIds: idsFromText(this.rule.recipientIds),
          channelIds: this.rule.channelIds.slice(),
          escalationRecipientIds: idsFromText(this.rule.escalationRecipientIds),
          schedule: this.rule.scheduleEnabled ? {
            timezone: text(this.rule.timezone),
            start: text(this.rule.start),
            end: text(this.rule.end)
          } : null,
          acknowledgeAfterSeconds: Number(this.rule.acknowledgeAfterSeconds) || 0,
          retryIntervalSeconds: Number(this.rule.retryIntervalSeconds) || 0,
          escalateAfterSeconds: Number(this.rule.escalateAfterSeconds) || 0,
          maxAttempts: Number(this.rule.maxAttempts) || 1
        };
        if (this.editingRuleId) body.id = this.editingRuleId;
        let result;
        try {
          result = await this.app.saveNotificationRule(body);
        } finally {
          this.busy = false;
        }
        if (!result.ok) this.error = result.error || tr('ui.notifications.settings.error.rule_save');
        else {
          this.notice = tr('ui.notifications.settings.notice.rule_saved');
          this.resetRule();
        }
      }
    },
    template: `
      <section class="page mon-page mon-settings" aria-labelledby="notif-settings-title">
        <header class="mon-head">
          <div class="mon-head__copy">
            <h1 id="notif-settings-title">{{ $t('ui.notifications.title') }}</h1>
          </div>
        </header>

        <div class="mon-tabs" role="tablist" :aria-label="$t('ui.notifications.settings.tabs_aria')">
          <button v-for="item in tabs" :key="item.id" type="button" class="mon-tab" role="tab"
                  :aria-selected="tab === item.id" :class="{ 'is-active': tab === item.id }" @click="tab = item.id">{{ item.label }}</button>
        </div>

        <p v-if="!canEdit" class="mon-lock">{{ $t('ui.notifications.settings.lock') }}</p>
        <p v-if="loading" class="mon-progress__text" role="status">{{ $t('ui.notifications.settings.loading') }}</p>
        <div v-else-if="errorFromApi" class="mon-notice" role="alert"><span class="mon-notice__text">{{ errorFromApi }}</span></div>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <p v-if="notice" class="mon-panel__sub" role="status">{{ notice }}</p>

        <div v-if="tab === 'channels'" class="mon-stack">
          <div class="mon-panel">
            <header class="mon-panel__head">
              <h2 class="mon-panel__title">{{ $t('ui.notifications.settings.channels') }}</h2>
            </header>
            <ul class="mon-settings__list">
              <li v-for="item in channels" :key="item.id" class="mon-channel">
                <div>
                  <span class="mon-settings-table__name">{{ item.name }}</span>
                  <span class="mon-settings-table__hint mono"><template v-if="item.kind !== 'internal'">{{ channelKindLabel(item.kind) }} · </template>{{ channelState(item) }}<template v-if="item.secretRef">{{ $t('ui.notifications.settings.channel_ref', { ref: item.secretRef }) }}</template></span>
                  <span v-if="testState(item)" class="mon-panel__sub">{{ $t('ui.notifications.settings.test_line', { state: testState(item) }) }}</span>
                </div>
                <div class="mon-channel__actions">
                  <button type="button" class="btn btn--secondary" :disabled="!canEdit" @click="editChannel(item)">{{ $t('ui.alerts.action.edit') }}</button>
                  <button type="button" class="btn btn--secondary" :disabled="!canEdit" @click="testChannel(item)">{{ $t('ui.notifications.action.send_test') }}</button>
                </div>
              </li>
            </ul>
            <p v-if="!channels.length && !errorFromApi" class="empty-state">{{ $t('ui.notifications.settings.channels_empty') }}</p>
          </div>

          <form class="mon-panel mon-channel__form" @submit.prevent="saveChannel">
            <header class="mon-panel__head"><h2 class="mon-panel__title">{{ channel.id ? $t('ui.notifications.settings.channel_edit') : $t('ui.notifications.settings.channel_new') }}</h2></header>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.monitoring.settings.field.kind') }}</span>
                <span class="select-field">
                  <select v-model="channel.kind" :disabled="!canEdit" @change="onChannelKind(channel.kind)">
                    <option v-if="!channel.id" value="" disabled>{{ $t('ui.notifications.settings.kind.choose') }}</option>
                    <option v-for="kind in channelKinds" :key="kind.id" :value="kind.id">{{ kind.label }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.common.name') }}</span>
                <input v-model="channel.name" type="text" maxlength="80" :disabled="!canEdit" required>
              </label>
            </div>
            <label v-if="channelNeedsCredential" class="field">
              <span class="field__label">{{ $t('ui.notifications.settings.field.secret_ref') }}</span>
              <input v-model="channel.secretRef" type="text" maxlength="80" :disabled="!canEdit" list="mon-channel-credentials"
                     :placeholder="$t('ui.notifications.settings.placeholder.secret_ref')">
              <datalist id="mon-channel-credentials">
                <option v-for="ref in credentialOptions" :key="ref" :value="ref"></option>
              </datalist>
              <span class="field__hint">{{ $t('ui.notifications.settings.hint.secret_ref') }}</span>
            </label>
            <label v-if="channel.kind === 'smtp'" class="field">
              <span class="field__label">{{ $t('ui.notifications.settings.field.subject_prefix') }}</span>
              <input v-model="channel.subjectPrefix" type="text" maxlength="60" :disabled="!canEdit" :placeholder="$t('ui.notifications.settings.placeholder.subject_prefix')">
            </label>
            <label v-if="channel.kind === 'telegram'" class="field">
              <span class="field__label">{{ $t('ui.notifications.settings.field.chat') }}</span>
              <input v-model="channel.chatId" type="text" maxlength="80" :disabled="!canEdit" :placeholder="$t('ui.notifications.settings.placeholder.chat')">
              <span class="field__hint">{{ $t('ui.notifications.settings.hint.chat') }}</span>
            </label>
            <label v-if="channel.id" class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.state') }}</span>
              <span class="select-field">
                <select v-model="channel.enabled" :disabled="!canEdit">
                  <option :value="true">{{ $t('ui.monitoring.settings.tag.active') }}</option>
                  <option :value="false">{{ $t('ui.monitoring.settings.tag.inactive') }}</option>
                </select>
              </span>
            </label>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canEdit || busy">{{ busy ? $t('ui.common.saving') : $t('ui.notifications.settings.action.save_channel') }}</button>
              <button v-if="channel.id" type="button" class="btn btn--ghost" @click="resetChannel">{{ $t('ui.alerts.action.cancel_edit') }}</button>
            </div>
          </form>
        </div>

        <div v-if="tab === 'rules'" class="mon-stack">
          <div class="mon-panel">
            <header class="mon-panel__head">
              <h2 class="mon-panel__title">{{ $t('ui.notifications.settings.rules') }}</h2>
            </header>
            <ul class="mon-settings__list">
              <li v-for="item in rules" :key="item.id">
                <div>
                  <span class="mon-settings-table__name">{{ item.name }} <span v-if="item.builtIn" class="mon-tag">{{ $t('ui.notifications.settings.builtin') }}</span></span>
                  <span class="mon-settings-table__hint">
                    {{ $t('ui.notifications.settings.rule_meta', { severity: severityLabel(item.minimumSeverity), channels: item.channelIds.length, ack: waitText(item.acknowledgeAfterSeconds), retry: waitText(item.retryIntervalSeconds) }) }}
                  </span>
                  <span class="mon-settings-table__hint mono">
                    {{ $t('ui.notifications.settings.rule_recipients', { recipients: item.recipientIds.length ? item.recipientIds.map(recipientLabel).join(', ') : $t('ui.notifications.settings.all_identities') }) }}
                  </span>
                </div>
                <button type="button" class="text-button" :disabled="!canEdit" @click="editRule(item)">{{ $t('ui.alerts.action.edit') }}</button>
              </li>
            </ul>
            <p v-if="!rules.length && !errorFromApi" class="empty-state">{{ $t('ui.notifications.settings.rules_empty') }}</p>
          </div>

          <form class="mon-panel mon-rule-form" @submit.prevent="saveRule">
            <header class="mon-panel__head"><h2 class="mon-panel__title">{{ editingRuleId ? $t('ui.notifications.settings.rule_edit') : $t('ui.notifications.settings.rule_new') }}</h2></header>
            <div class="mon-rule-form__title">
              <label class="field">
                <span class="field__label">{{ $t('ui.common.name') }}</span>
                <input v-model="rule.name" type="text" maxlength="80" :disabled="!canEdit" required>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.notifications.settings.field.min_severity') }}</span>
                <span class="select-field">
                  <select v-model="rule.minimumSeverity" :disabled="!canEdit">
                    <option v-for="severity in severities" :key="severity.id" :value="severity.id">{{ severity.label }}</option>
                  </select>
                </span>
              </label>
            </div>
            <fieldset class="field">
              <legend class="field__label">{{ $t('ui.notifications.settings.field.recipients') }}</legend>
              <div class="mon-toggle-group">
                <label v-for="recipient in recipients" :key="'rule-recipient-' + recipient.id" class="mon-toggle">
                  <input type="checkbox" :checked="recipientSelected(rule.recipientIds, recipient.id)" :disabled="!canEdit" @change="toggleRecipient('recipientIds', recipient.id)">
                  <span>{{ recipient.label }}</span>
                </label>
              </div>
              <span class="field__hint">{{ $t('ui.notifications.settings.hint.recipients') }}</span>
            </fieldset>
            <fieldset class="field">
              <legend class="field__label">{{ $t('ui.notifications.settings.channels_legend') }}</legend>
              <div class="mon-toggle-group">
                <label v-for="item in channels" :key="'rule-channel-' + item.id" class="mon-toggle">
                  <input type="checkbox" :value="item.id" :checked="rule.channelIds.indexOf(item.id) !== -1" :disabled="!canEdit" @change="toggleChannel(item.id)">
                  <span>{{ item.name }}</span>
                </label>
              </div>
            </fieldset>
            <fieldset class="field">
              <legend class="field__label">{{ $t('ui.notifications.settings.field.escalation') }}</legend>
              <div class="mon-toggle-group">
                <label v-for="recipient in recipients" :key="'rule-escalation-' + recipient.id" class="mon-toggle">
                  <input type="checkbox" :checked="recipientSelected(rule.escalationRecipientIds, recipient.id)" :disabled="!canEdit || !rule.escalateAfterSeconds" @change="toggleRecipient('escalationRecipientIds', recipient.id)">
                  <span>{{ recipient.label }}</span>
                </label>
              </div>
            </fieldset>
            <label class="field">
              <span class="field__label">
                <input v-model="rule.scheduleEnabled" type="checkbox" :disabled="!canEdit"> {{ $t('ui.notifications.settings.field.schedule') }}
              </span>
            </label>
            <div v-if="rule.scheduleEnabled" class="mon-window-form__times">
              <label class="field">
                <span class="field__label">{{ $t('ui.alerts.field.timezone') }}</span>
                <span class="select-field">
                  <select v-model="rule.timezone" :disabled="!canEdit">
                    <option v-for="zone in timezones" :key="zone.id" :value="zone.id">{{ zone.label }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.alerts.field.start') }}</span>
                <span class="select-field">
                  <select v-model="rule.start" :disabled="!canEdit">
                    <option v-for="slot in shiftChoices(rule.start)" :key="'rule-start-' + slot" :value="slot">{{ slot }}</option>
                  </select>
                </span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.alerts.field.end') }}</span>
                <span class="select-field">
                  <select v-model="rule.end" :disabled="!canEdit">
                    <option v-for="slot in shiftChoices(rule.end)" :key="'rule-end-' + slot" :value="slot">{{ slot }}</option>
                  </select>
                </span>
              </label>
            </div>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.notifications.settings.field.ack_wait') }}</span>
                <input v-model.number="rule.acknowledgeAfterSeconds" type="number" min="0" step="30" :disabled="!canEdit">
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.notifications.settings.field.retry') }}</span>
                <input v-model.number="rule.retryIntervalSeconds" type="number" min="0" step="10" :disabled="!canEdit">
              </label>
            </div>
            <div class="form-grid--two">
              <label class="field">
                <span class="field__label">{{ $t('ui.notifications.settings.field.escalate_after') }}</span>
                <input v-model.number="rule.escalateAfterSeconds" type="number" min="0" step="60" :disabled="!canEdit">
                <span class="field__hint">{{ $t('ui.notifications.settings.hint.escalate_zero') }}</span>
              </label>
              <label class="field">
                <span class="field__label">{{ $t('ui.notifications.settings.field.max_attempts') }}</span>
                <input v-model.number="rule.maxAttempts" type="number" min="1" max="20" step="1" :disabled="!canEdit">
              </label>
            </div>
            <label class="field">
              <span class="field__label">{{ $t('ui.monitoring.field.state') }}</span>
              <span class="select-field">
                <select v-model="rule.enabled" :disabled="!canEdit">
                  <option :value="true">{{ $t('ui.monitoring.settings.option.active_f') }}</option>
                  <option :value="false">{{ $t('ui.monitoring.settings.option.inactive_f') }}</option>
                </select>
              </span>
            </label>
            <div class="mon-settings__actions">
              <button type="submit" class="btn btn--primary" :disabled="!canEdit || busy">{{ busy ? $t('ui.common.saving') : $t('ui.notifications.settings.action.save_rule') }}</button>
              <button v-if="editingRuleId" type="button" class="btn btn--ghost" @click="resetRule">{{ $t('ui.alerts.action.cancel_edit') }}</button>
            </div>
          </form>
        </div>
      </section>
    `
  };
})();
