(function () {
  'use strict';

  const Engine = window.AssetMaintEngine;
  const Data = window.ASSET_MAINT;
  const Views = window.AssetMaintViews = window.AssetMaintViews || {};

  function T(key, params) {
    return window.ItsmI18n ? window.ItsmI18n.t(key, params) : '';
  }

  function fmtDay(value) {
    const day = Engine.toDay(value);
    if (!day || !Engine.validDay(day)) return T('ui.maintenance.no_date');
    const date = new Date(day + 'T12:00:00Z');
    return window.ItsmI18n
      ? window.ItsmI18n.formatDate(date, { day: 'numeric', month: 'short', year: 'numeric' })
      : day;
  }

  function fmtDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return fmtDay(value);
    return T('ui.maintenance.date_time', { date: fmtDay(value), time: window.ItsmI18n ? window.ItsmI18n.time(date) : '' });
  }

  function relLabel(days) {
    if (days === null || days === undefined) return T('ui.maintenance.no_schedule');
    if (days === 0) return T('ui.maintenance.rel.today');
    if (days === 1) return T('ui.maintenance.rel.tomorrow');
    if (days === -1) return T('ui.maintenance.rel.yesterday');
    if (days < 0) return T('ui.maintenance.rel.past', { count: Math.abs(days) });
    return T('ui.maintenance.rel.future', { count: days });
  }

  // Costs are whole units of the installation currency: the runtime already
  // formats with the installation's decimals (none by default), so asking for
  // two here would print "35,5 PYG" for a currency that has no subunits.
  function money(value) {
    if (value === null || value === undefined || value === '') return '—';
    return window.ItsmI18n ? window.ItsmI18n.amount(value) : String(Number(value) || 0);
  }

  function plural(options) {
    return T(options.key, { count: options.count });
  }

  function findMeta(list, id, fallback) {
    return (list || []).find((item) => item.id === id) || fallback;
  }

  // An asset is named by its code and its name; the inventory identifier only
  // appears when the record carries no human label at all, and then only short.
  function assetRef(quickCode, name) {
    const code = String(quickCode || '').trim();
    const label = String(name || '').trim();
    if (code && label) return code + ' · ' + label;
    return code || label;
  }

  function priorityMeta(id) {
    return findMeta(Data.PRIORITIES, id, Data.PRIORITIES[2]);
  }

  function incidentStateMeta(id) {
    return findMeta(Data.INCIDENT_STATES, id, Data.INCIDENT_STATES[0]);
  }

  function interventionStateMeta(id) {
    return findMeta(Data.INTERVENTION_STATES, id, Data.INTERVENTION_STATES[0]);
  }

  function alertStateMeta(id) {
    return findMeta(Data.ALERT_STATES, id, Data.ALERT_STATES[0]);
  }

  function alertKindMeta(id) {
    return findMeta(Data.ALERT_KINDS, id, Data.ALERT_KINDS[0]);
  }

  // Shared by the asset panel and dialogs after this module loads.
  Views.helpers = {
    fmtDay,
    fmtDateTime,
    relLabel,
    money,
    plural,
    priorityMeta,
    incidentStateMeta,
    interventionStateMeta,
    alertStateMeta,
    alertKindMeta,
    assetRef
  };

  const GROUPS = [
    { id: 'overdue', get label() { return T('ui.maintenance.group.overdue'); } },
    { id: 'today', get label() { return T('ui.maintenance.group.today'); } },
    { id: 'soon', get label() { return T('ui.maintenance.group.soon'); } },
    { id: 'scheduled', get label() { return T('ui.maintenance.group.scheduled'); } }
  ];

  function today() {
    return Engine.today();
  }

  Views.MaintenanceCenter = {
    name: 'MaintenanceCenter',
    components: {
      AppIcon: window.AppIcon,
      InterventionDialog: window.AssetMaintDialogs.InterventionDialog,
      IncidentDialog: window.AssetMaintDialogs.IncidentDialog,
      PostponeDialog: window.AssetMaintDialogs.PostponeDialog,
      PlanCompleteDialog: window.AssetMaintDialogs.PlanCompleteDialog
    },
    props: { app: { type: Object, required: true } },
    data() {
      const prefs = (this.app.maintenance && this.app.maintenance.prefs) || {};
      return {
        view: prefs.defaultView || 'agenda',
        pendingCancelPlanId: '',
        filters: {
          query: '', state: '', planStatus: '', category: '', siteId: '', type: '',
          priority: '', technicianId: '', from: '', to: ''
        },
        dialogs: { intervention: false, complete: false, incident: false, postpone: false },
        active: { assetId: '', interventionId: '', planId: '', planLabel: '', incidentAsset: '' },
        pendingState: '',
        reloadTimer: null
      };
    },
    computed: {
      maintenance() {
        return this.app.maintenance;
      },
      planning() {
        return this.app.maintenancePlanning;
      },
      assets() {
        return this.app.assets || [];
      },
      people() {
        return (this.app.people || []).filter((person) => person.active);
      },
      sites() {
        return this.app.sites || [];
      },
      categories() {
        return this.app.categories || [];
      },
      types() {
        return this.maintenance.types || [];
      },
      plansPage() {
        return this.app.maintenanceApi ? this.app.maintenanceApi.plans : null;
      },
      interventionsPage() {
        return this.app.maintenanceApi ? this.app.maintenanceApi.interventions : null;
      },
      incidentsPage() {
        return this.app.maintenanceApi ? this.app.maintenanceApi.incidents : null;
      },
      overview() {
        return this.app.maintenanceApi ? this.app.maintenanceApi.overview : {};
      },
      costs() {
        return this.app.maintenanceCosts;
      },
      priorities() {
        return Data.PRIORITIES;
      },
      stats() {
        return Engine.stats(this.maintenance, this.assets, today());
      },
      // Estate counts come from the overview counts (the same source as the nav
      // badge) so a view filter cannot rewrite what the whole installation holds;
      // the client stats stay as the fallback until the first overview read lands.
      kpis() {
        const overview = this.overview || {};
        // The cards describe the whole estate, so an estate count that never
        // arrived is unknown. Substituting the counts of the filtered list this
        // view happens to hold would invent a number the server never sent.
        const estate = (key) => (Number.isFinite(overview[key]) ? overview[key] : null);
        const show = (value) => (value === null ? '—' : String(value));
        // A dash on its own reads as a broken figure; the card says whether the
        // read failed or is still running, so the agenda below never looks like
        // it contradicts a count that simply has not arrived.
        const unknownHint = () => T(overview.errorKey ? 'ui.maintenance.kpi.unavailable' : 'ui.common.loading');
        const tone = (value, active) => (value === null ? 'neutral' : (value ? active : 'ok'));
        const overdue = estate('overdue');
        const soon = estate('upcoming');
        const openIncidents = estate('openIncidents');
        const totalIncidents = estate('incidents');
        // A card and the tab that opens it must show the same count. The card
        // counts the whole set; the hint names the part inside it. The server
        // overview has no intervention total, so it comes from the paged list
        // totals: 2 interventions are one in progress and one completed.
        const interventionRows = this.planning.interventions || [];
        const listTotals = this.planning.totals && Number.isFinite(this.planning.totals.interventions)
          ? this.planning.totals.interventions
          : null;
        // The list totals only stand in for the estate count when the overview
        // actually answered; a failed overview still paints an unknown card.
        const totalInterventions = Number.isFinite(overview.openInterventions) ? listTotals : null;
        const runningInterventions = interventionRows.filter((item) => item.status === 'in_progress').length;
        const started = interventionRows.filter((item) => item.status === 'open').length;
        const finished = Math.max((totalInterventions || 0) - runningInterventions - started, 0);
        const incidentRows = this.planning.incidents || [];
        const activeIncidents = incidentRows.filter((item) => item.status === 'open' || item.status === 'in_progress').length;
        const runningIncidents = incidentRows.filter((item) => item.status === 'in_progress').length;
        const closedIncidents = incidentRows.filter((item) => item.status !== 'open' && item.status !== 'in_progress').length;
        const openIncidentRows = incidentRows.filter((item) => item.status === 'open').length;
        const progressParts = [];
        if (runningInterventions) progressParts.push(plural({ key: 'ui.maintenance.kpi.running', count: runningInterventions }));
        if (started) progressParts.push(plural({ key: 'ui.maintenance.kpi.waiting', count: started }));
        if (finished) progressParts.push(plural({ key: 'ui.maintenance.kpi.finished', count: finished }));
        const progressHint = totalInterventions === null ? unknownHint() : progressParts.join(' · ');
        const incidentParts = [];
        if (incidentRows.length) {
          if (openIncidentRows) incidentParts.push(plural({ key: 'ui.maintenance.kpi.open_count', count: openIncidentRows }));
          if (runningIncidents) incidentParts.push(plural({ key: 'ui.maintenance.kpi.in_progress_count', count: runningIncidents }));
          if (closedIncidents) incidentParts.push(plural({ key: 'ui.maintenance.kpi.closed_count', count: closedIncidents }));
        } else if (openIncidents) {
          incidentParts.push(plural({ key: 'ui.maintenance.kpi.open_count', count: openIncidents }));
        }
        const incidentsHint = totalIncidents === null
          ? unknownHint()
          : (incidentParts.join(' · ') || T('ui.maintenance.kpi.incidents_none'));
        // The single upcoming plan has no technician, so "una ventana por
        // reservar" named a booking that nobody had made. Say the fact the row
        // shows: the preventive is scheduled and still unassigned.
        const soonRows = this.agendaRows.filter((row) => row.status === 'soon');
        const soonUnassigned = soonRows.filter((row) => !row.technicianId && !row.plan.responsibleLabel).length;
        const soonHint = soon === null
          ? unknownHint()
          : (soonUnassigned === soon
            ? plural({ key: 'ui.maintenance.kpi.soon_unassigned', count: soon })
            : plural({ key: 'ui.maintenance.kpi.soon_scheduled', count: soon }));
        // A zero card says nothing else: "0 abiertos sin iniciar" under "0
        // trabajos abiertos" is the same zero twice.
        const hintFor = (key, count) => (count === null || count === 0 ? '' : plural({ key: key, count: count }));
        return [
          { id: 'overdue', label: T('ui.maintenance.kpi.overdue'), value: overdue, display: show(overdue), hint: overdue === null ? unknownHint() : hintFor('ui.maintenance.kpi.overdue_hint', overdue), tone: tone(overdue, 'down') },
          { id: 'soon', label: T('ui.maintenance.kpi.soon'), value: soon, display: show(soon), hint: soonHint, tone: tone(soon, 'warn') },
          { id: 'progress', label: T('ui.maintenance.tab.interventions'), value: totalInterventions, display: show(totalInterventions), hint: progressHint, tone: tone(totalInterventions, 'neutral') },
          { id: 'incidents', label: T('ui.maintenance.kpi.incidents'), value: totalIncidents, display: show(totalIncidents), hint: incidentsHint, tone: tone(activeIncidents, 'down') }
        ];
      },
      // The native picker prints the browser's own date order; the chosen range
      // is repeated here in the same "17 nov 2026" form the rows use.
      rangeLabel() {
        const from = this.filters.from ? fmtDay(this.filters.from) : '';
        const to = this.filters.to ? fmtDay(this.filters.to) : '';
        if (from && to) return from + ' – ' + to;
        return from || to;
      },
      // One labelled period replaces the two bare date fields: the native
      // placeholder follows the browser locale (mm/dd/yyyy in an English one)
      // and two empty boxes did not say what they filtered.
      rangePreset() {
        const from = this.filters.from;
        const to = this.filters.to;
        if (!from && !to) return '';
        if (!from && to) return 'overdue';
        if (!to) return '';
        const days = Math.round((new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000);
        return days >= 0 ? String(days) : '';
      },
      agendaRows() {
        return Engine.agenda(this.maintenance, this.assets, {
          query: this.filters.query,
          category: this.filters.category,
          siteId: this.filters.siteId,
          technicianId: this.filters.technicianId,
          from: this.filters.from,
          to: this.filters.to,
          planStatus: this.filters.planStatus || 'all'
        }, today());
      },
      groups() {
        return GROUPS.map((group) => ({
          id: group.id,
          label: group.label,
          rows: this.agendaRows.filter((row) => row.status === group.id)
        })).filter((group) => group.rows.length);
      },
      interventions() {
        return (this.planning.interventions || [])
          .filter((item) => Engine.interventionMatches(item, this.maintenance, this.assets, this.people, {
            query: this.filters.query,
            category: this.filters.category,
            siteId: this.filters.siteId,
            type: this.filters.type,
            technicianId: this.filters.technicianId,
            from: this.filters.from,
            to: this.filters.to
          }))
          .slice()
          .sort((a, b) => String(b.occurredOn).localeCompare(String(a.occurredOn)));
      },
      incidents() {
        return (this.planning.incidents || [])
          .filter((item) => Engine.incidentMatches(item, this.assets, this.people, {
            query: this.filters.query,
            priority: this.filters.priority,
            siteId: this.filters.siteId,
            responsiblePersonId: this.filters.technicianId
          }))
          .slice()
          .sort((a, b) => {
            const openA = a.status === 'open' || a.status === 'in_progress' ? 0 : 1;
            const openB = b.status === 'open' || b.status === 'in_progress' ? 0 : 1;
            if (openA !== openB) return openA - openB;
            const weight = priorityMeta(b.priority).weight - priorityMeta(a.priority).weight;
            if (weight) return weight;
            return String(b.openedOn).localeCompare(String(a.openedOn));
          });
      },
      alerts() {
        return (this.maintenance.alerts || [])
          .filter((item) => Engine.alertMatches(item, this.assets, { query: this.filters.query, status: this.filters.state }))
          .slice()
          .sort((a, b) => String(b.detectedAt).localeCompare(String(a.detectedAt)));
      },
      totals() {
        return this.planning.totals || { templates: 0, plans: 0, interventions: 0, incidents: 0 };
      },
      loading() {
        return !!((this.plansPage && this.plansPage.loading) || (this.interventionsPage && this.interventionsPage.loading) || (this.incidentsPage && this.incidentsPage.loading));
      },
      listError() {
        // A failed list read is why a panel has nothing to show; a failed estate
        // count only leaves the KPI cards unknown, so it must not hide the list.
        const incidents = [
          (this.planning.errorKeys || {}).plans,
          (this.planning.errorKeys || {}).interventions,
          (this.planning.errorKeys || {}).incidents
        ].find((key) => !!key);
        if (incidents) return T(incidents);
        const errors = this.planning.errors || {};
        return errors.plans || errors.interventions || errors.incidents || '';
      },
      error() {
        // The estate alert keeps its catalogue key, so it is resolved on render:
        // a language switch repaints it instead of leaving the failed read's locale.
        const overview = this.overview || {};
        const estate = overview.errorKey ? T(overview.errorKey) : (overview.error || '');
        return this.listError || estate || '';
      },
      filterCount() {
        return ['query', 'from', 'to'].filter((key) => this.filters[key]).length +
          ['state', 'planStatus', 'category', 'siteId', 'type', 'priority', 'technicianId'].filter((key) => this.filters[key] && this.filters[key] !== 'all').length;
      },
      emptyMessage() {
        const filtered = this.filterCount > 0;
        if (this.view === 'incidents') return filtered ? T('ui.maintenance.empty.incidents_filtered') : T('ui.maintenance.empty.incidents_none');
        if (this.view === 'interventions') return filtered ? T('ui.maintenance.empty.interventions_filtered') : T('ui.maintenance.empty.interventions_none');
        if (this.view === 'alerts') return T('ui.maintenance.empty.alerts_filtered');
        return filtered ? T('ui.maintenance.empty.plans_filtered') : T('ui.maintenance.empty.plans_none');
      },
      openPlan() {
        const detail = this.app.maintenanceApi && this.app.maintenanceApi.planDetail;
        return detail && detail.record ? detail.record : null;
      },
      activeKpi() {
        const state = this.filters.state;
        if (this.view === 'agenda' && state === 'overdue') return 'overdue';
        if (this.view === 'agenda' && state === 'upcoming') return 'soon';
        // The open jobs and incidents cards count the whole tab, so that tab
        // keeps the card active while it shows the full set.
        if (this.view === 'interventions' && !state) return 'progress';
        if (this.view === 'incidents' && !state) return 'incidents';
        return '';
      },
      pagerVisible() {
        if (this.view === 'alerts' || this.loading || this.listError) return false;
        if (this.view === 'agenda') return this.groups.length > 0;
        if (this.view === 'interventions') return this.interventions.length > 0;
        return this.incidents.length > 0;
      }
    },
    watch: {
      view(value) {
        // A KPI click switches the view and applies its own due/status filter.
        // The reset belongs to the user switching tabs, not to that filter.
        const pending = this.pendingState;
        this.pendingState = '';
        this.filters.state = pending;
        this.filters.type = '';
        this.filters.priority = '';
        // Browsing tabs must not rewrite the saved default ("Al abrir
        // Mantenimiento, mostrar"); only Configuración changes it.
        this.scheduleReload();
      },
      filters: {
        deep: true,
        handler() {
          this.scheduleReload();
        }
      }
    },
    created() {
      const planId = this.app.workspaceMaintenanceId;
      if (planId) {
        if (typeof this.loadPlanDetail === 'function') {
          this.loadPlanDetail(planId);
        } else {
          const record = (this.app.universalRecords || []).find((item) => item.target && item.target.kind === 'plan' && item.target.id === planId);
          if (record) this.filters.query = record.target.assetId;
          this.active.planId = planId;
        }
        this.app.workspaceMaintenanceId = '';
        this.view = 'agenda';
      } else if (typeof this.loadView === 'function') {
        this.loadView();
      }
      if (typeof this.loadOverview === 'function') this.loadOverview();
    },
    beforeUnmount() {
      if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
    },
    methods: {
      fmtDay,
      fmtDateTime,
      relLabel,
      money,
      plural,
      priorityMeta,
      incidentStateMeta,
      interventionStateMeta,
      alertStateMeta,
      alertKindMeta,
      assetRef,
      assetName(id) {
        const asset = Engine.assetOf(this.assets, id);
        return asset ? assetRef(asset.quickCode, asset.name) : '';
      },
      assetOf(id) {
        return Engine.assetOf(this.assets, id);
      },
      technicianLabel(id) {
        return Engine.personName(this.people, id) || T('ui.maintenance.unassigned');
      },
      personLabel(id, fallback) {
        return Engine.personName(this.people, id) || fallback || T('ui.maintenance.unassigned');
      },
      planFilterParams() {
        const params = {};
        if (this.filters.state) params.state = this.filters.state;
        if (this.filters.planStatus) params.status = this.filters.planStatus;
        if (this.filters.category) params.category = this.filters.category;
        if (this.filters.siteId) params.siteId = this.filters.siteId;
        if (this.filters.type) params.maintenanceType = this.filters.type;
        if (this.filters.technicianId) params.responsiblePersonId = this.filters.technicianId;
        if (this.filters.from) params.dueFrom = this.filters.from;
        if (this.filters.to) params.dueTo = this.filters.to;
        return params;
      },
      interventionFilterParams() {
        const params = {};
        if (this.filters.state) params.status = this.filters.state;
        if (this.filters.type) params.type = this.filters.type;
        if (this.filters.category) params.category = this.filters.category;
        if (this.filters.siteId) params.siteId = this.filters.siteId;
        if (this.filters.from) params.occurredFrom = this.filters.from;
        if (this.filters.to) params.occurredTo = this.filters.to;
        return params;
      },
      incidentFilterParams() {
        const params = {};
        if (this.filters.state) params.status = this.filters.state;
        if (this.filters.priority) params.priority = this.filters.priority;
        if (this.filters.category) params.category = this.filters.category;
        if (this.filters.siteId) params.siteId = this.filters.siteId;
        if (this.filters.technicianId) params.responsiblePersonId = this.filters.technicianId;
        if (this.filters.from) params.openedFrom = this.filters.from;
        if (this.filters.to) params.openedTo = this.filters.to;
        return params;
      },
      loadView() {
        if (!this.app.authenticated) return Promise.resolve(false);
        if (this.view === 'agenda') return this.app.loadMaintenancePlans({ reset: true, filters: this.planFilterParams() });
        if (this.view === 'interventions') {
          // The accumulated cost belongs to this view, so it loads with it and
          // follows the same filters instead of waiting for a hidden refresh.
          return Promise.all([
            this.app.loadMaintenanceInterventions({ reset: true, filters: this.interventionFilterParams() }),
            this.app.loadMaintenanceCosts({ filters: this.interventionFilterParams() })
          ]).then((results) => results[0]);
        }
        if (this.view === 'incidents') return this.app.loadMaintenanceIncidents({ reset: true, filters: this.incidentFilterParams() });
        return Promise.resolve(true);
      },
      loadOverview() {
        if (!this.app.authenticated || !this.app.maintenanceAvailable) return Promise.resolve(false);
        return this.app.loadMaintenanceOverview();
      },
      retryAll() {
        this.loadOverview();
        this.loadView();
      },
      scheduleReload() {
        if (!this.app.authenticated) return;
        if (this.reloadTimer) window.clearTimeout(this.reloadTimer);
        this.reloadTimer = window.setTimeout(() => {
          this.reloadTimer = null;
          this.loadView();
        }, 250);
      },
      loadMore() {
        if (this.view === 'agenda') return this.app.loadMoreMaintenancePlans();
        if (this.view === 'interventions') return this.app.loadMoreMaintenanceInterventions();
        if (this.view === 'incidents') return this.app.loadMoreMaintenanceIncidents();
        return Promise.resolve(false);
      },
      currentPage() {
        if (this.view === 'agenda') return this.plansPage;
        if (this.view === 'interventions') return this.interventionsPage;
        return this.incidentsPage;
      },
      hasMore() {
        const page = this.currentPage();
        return !!page && page.items.length < page.total;
      },
      loadPlanDetail(id) {
        const planId = String(id || '');
        if (!planId) return Promise.resolve(false);
        const record = (this.app.universalRecords || []).find((item) => item.target && item.target.kind === 'plan' && item.target.id === planId);
        if (record) this.filters.query = record.target.assetId;
        const known = (this.planning.plans || []).find((plan) => plan.id === planId);
        if (known) this.filters.query = known.assetId;
        this.active.planId = planId;
        if (!this.app.authenticated) return Promise.resolve(false);
        return this.app.loadMaintenancePlan(planId).then(() => {
          const plan = this.openPlan;
          if (plan) {
            this.active.planId = plan.id;
            this.active.planLabel = plan.name || plan.assetName;
          }
          return true;
        });
      },
      setView(view) {
        this.view = view;
        this.filters.query = '';
        this.filters.state = '';
      },
      clearFilters() {
        this.filters = { query: '', state: '', planStatus: '', category: '', siteId: '', type: '', priority: '', technicianId: '', from: '', to: '' };
      },
      setRangePreset(value) {
        const iso = (date) => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
        const dayFromToday = (offset) => {
          const date = new Date();
          date.setDate(date.getDate() + offset);
          return iso(date);
        };
        if (value === 'overdue') {
          this.filters.from = '';
          this.filters.to = dayFromToday(-1);
          return;
        }
        if (!value) {
          this.filters.from = '';
          this.filters.to = '';
          return;
        }
        this.filters.from = dayFromToday(0);
        this.filters.to = dayFromToday(Number(value));
      },
      filterByKpi(kpi) {
        if (!kpi) return;
        this.filters.query = '';
        if (kpi.id === 'overdue') return this.applyKpi('agenda', 'overdue');
        if (kpi.id === 'soon') return this.applyKpi('agenda', 'upcoming');
        if (kpi.id === 'progress') return this.applyKpi('interventions', '');
        return this.applyKpi('incidents', '');
      },
      applyKpi(view, state) {
        if (this.view === view) {
          this.filters.state = state;
          return;
        }
        this.pendingState = state;
        this.view = view;
      },
      openAsset(id) {
        this.app.setHash('#/activo/' + encodeURIComponent(id));
      },
      openIncident(id) {
        this.app.setHash('#/mantenimiento/incidente/' + encodeURIComponent(id));
      },
      newIntervention(assetId) {
        this.active.assetId = assetId || '';
        this.active.interventionId = '';
        this.dialogs.intervention = true;
      },
      newIncident(assetId) {
        this.active.incidentAsset = assetId || '';
        this.dialogs.incident = true;
      },
      editIntervention(item) {
        this.active.assetId = item.assetId;
        this.active.interventionId = item.id;
        this.dialogs.intervention = true;
      },
      openComplete(row) {
        this.active.planId = row.plan.id;
        this.active.assetId = row.asset.id;
        this.active.planLabel = row.asset.name + ' · ' + row.template.label;
        this.dialogs.complete = true;
      },
      openPostpone(row) {
        this.active.planId = row.plan.id;
        this.active.planLabel = row.asset.name + ' · ' + row.template.label;
        this.dialogs.postpone = true;
      },
      cancelPlan(row) {
        const plan = row.plan;
        if (!plan || !this.app.maintenanceEditable) return;
        if (this.pendingCancelPlanId !== plan.id) {
          this.pendingCancelPlanId = plan.id;
          return;
        }
        this.pendingCancelPlanId = '';
        this.app.cancelMaintenancePlan(plan.id, { notes: '' }).then((result) => {
          if (result.ok) this.app.showToast(T('ui.maintenance.notice.plan_cancelled'));
          else if (result.error) this.app.showToast(result.error, 'error');
        });
      },
      incidentSaved(result) {
        this.dialogs.incident = false;
        this.active.incidentAsset = '';
        if (result && result.incident) this.openIncident(result.incident.id);
      },
      interventionSaved() {
        this.dialogs.intervention = false;
        this.active.interventionId = '';
        this.loadView();
        this.loadOverview();
      },
      async completed() {
        this.dialogs.complete = false;
        this.app.showToast(T('ui.maintenance.notice.preventive_completed'));
        await Promise.all([this.loadView(), this.loadOverview()]);
      },
      async postponed() {
        this.dialogs.postpone = false;
        this.app.showToast(T('ui.maintenance.notice.preventive_postponed'));
        await Promise.all([this.loadView(), this.loadOverview()]);
      },
      openAlert(id) {
        this.app.setHash('#/supervision/alerta/' + encodeURIComponent(id));
      },
      isOpenIncident(item) {
        return item.status === 'open' || item.status === 'in_progress';
      },
      interventionCost(item) {
        return item.totalCost !== null && item.totalCost !== undefined ? item.totalCost : null;
      },
      planStatusLabel(status) {
        if (status === 'postponed') return T('ui.maintenance.plan_status.postponed');
        if (status === 'cancelled') return T('ui.maintenance.plan_status.cancelled');
        return T('ui.maintenance.plan_status.active');
      },
      planStatusTone(status) {
        if (status === 'postponed') return 'warn';
        if (status === 'cancelled') return 'neutral';
        return 'ok';
      },
      // A count and its noun are one unit ("1 en curso"): a hard space keeps them
      // together when the card wraps; the spaces around the dot still break.
      hintText(value) {
        return String(value).replace(/(\d+)\s+/g, '$1\u00A0');
      }
    },
    template: `
      <section class="page maint-page" aria-labelledby="maint-title">
        <header class="maint-head">
          <div class="maint-head__copy">
            <p class="eyebrow"><span class="eyebrow__line"></span> {{ $t('ui.maintenance.eyebrow') }}</p>
            <h1 id="maint-title">{{ $t('ui.maintenance.center.title') }}</h1>
          </div>
          <div class="maint-head__actions">
            <button v-if="app.can('assets.edit')" type="button" class="btn btn--primary" data-od-id="maint-new-intervention" @click="newIntervention('')">
              <app-icon name="plus"></app-icon> {{ $t('ui.maintenance.action.new_intervention') }}
            </button>
            <button v-if="app.can('assets.edit')" type="button" class="btn btn--secondary" data-od-id="maint-new-incident" @click="newIncident('')">
              <app-icon name="alert"></app-icon> {{ $t('ui.maintenance.action.new_incident') }}
            </button>
          </div>
        </header>

        <!-- The counts are about to be read; an alert above them explains a dash
             before the agenda below looks like a contradiction. -->
        <div v-if="error" class="form-alert maint-alert" role="alert">
          <span>{{ error }}</span>
          <button type="button" class="text-button" @click="retryAll">{{ $t('ui.common.retry') }}</button>
        </div>

        <div class="maint-kpis" data-od-id="maint-kpis">
          <button v-for="kpi in kpis" :key="kpi.id" type="button" class="maint-kpi" :class="['maint-kpi--' + kpi.tone, { 'is-active': activeKpi === kpi.id, 'is-unknown': kpi.value === null }]" :aria-pressed="activeKpi === kpi.id" :disabled="kpi.value === null" @click="filterByKpi(kpi)">
            <span class="maint-kpi__label">{{ kpi.label }}</span>
            <span class="maint-kpi__value mono">{{ kpi.display }}</span>
            <span v-if="kpi.hint" class="maint-kpi__hint">{{ hintText(kpi.hint) }}</span>
          </button>
        </div>

        <div class="maint-tabs" role="tablist" :aria-label="$t('ui.maintenance.tabs.aria')">
          <button type="button" class="maint-tab" :class="{ 'is-active': view === 'agenda' }" data-maint-tab="agenda" role="tab" :aria-selected="view === 'agenda'" @click="setView('agenda')">{{ $t('ui.maintenance.tab.agenda') }} <span class="maint-tab__count mono">{{ loading ? '—' : totals.plans }}</span></button>
          <button type="button" class="maint-tab" :class="{ 'is-active': view === 'interventions' }" data-maint-tab="interventions" role="tab" :aria-selected="view === 'interventions'" @click="setView('interventions')">{{ $t('ui.maintenance.tab.interventions') }} <span class="maint-tab__count mono">{{ loading ? '—' : totals.interventions }}</span></button>
          <button type="button" class="maint-tab" :class="{ 'is-active': view === 'incidents' }" data-maint-tab="incidents" role="tab" :aria-selected="view === 'incidents'" @click="setView('incidents')">{{ $t('ui.maintenance.tab.incidents') }} <span class="maint-tab__count mono">{{ loading ? '—' : totals.incidents }}</span></button>
          <button type="button" class="maint-tab" :class="{ 'is-active': view === 'alerts' }" data-maint-tab="alerts" role="tab" :aria-selected="view === 'alerts'" @click="setView('alerts')">{{ $t('ui.maintenance.tab.alerts') }} <span class="maint-tab__count mono">{{ loading ? '—' : alerts.length }}</span></button>
        </div>

        <div v-if="loading" class="maint-loading" role="status">{{ $t('ui.maintenance.loading') }}</div>

        <div class="maint-toolbar" data-od-id="maint-filters">
          <div class="maint-toolbar__row">
            <label class="search-field maint-search">
              <span class="sr-only">{{ $t('ui.maintenance.search.label') }}</span>
              <app-icon name="search"></app-icon>
              <input v-model="filters.query" type="search" :placeholder="$t('ui.maintenance.search.placeholder')" data-maint-filter="query">
            </label>
            <label v-if="view === 'agenda'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.plan_status') }}</span>
              <select v-model="filters.planStatus" data-maint-filter="planStatus">
                <option value="">{{ $t('ui.maintenance.filter.all_plans') }}</option>
                <option value="active">{{ $t('ui.maintenance.filter.active_plans') }}</option>
                <option value="postponed">{{ $t('ui.maintenance.filter.postponed_plans') }}</option>
              </select>
            </label>
            <label v-if="view === 'agenda'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.due') }}</span>
              <select v-model="filters.state" data-maint-filter="state">
                <option value="">{{ $t('ui.maintenance.filter.any_due') }}</option>
                <option value="pending">{{ $t('ui.maintenance.filter.pending') }}</option>
                <option value="upcoming">{{ $t('ui.maintenance.filter.upcoming') }}</option>
                <option value="overdue">{{ $t('ui.maintenance.filter.overdue') }}</option>
              </select>
            </label>
            <label v-if="view === 'interventions'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.intervention_state') }}</span>
              <select v-model="filters.state" data-maint-filter="state">
                <option value="">{{ $t('ui.maintenance.filter.all_states') }}</option>
                <option value="open">{{ $t('ui.maintenance.filter.open_feminine') }}</option>
                <option value="in_progress">{{ $t('ui.maintenance.filter.in_progress') }}</option>
                <option value="completed">{{ $t('ui.maintenance.filter.completed_feminine') }}</option>
                <option value="cancelled">{{ $t('ui.maintenance.filter.cancelled_feminine') }}</option>
              </select>
            </label>
            <label v-if="view === 'incidents'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.incident_state') }}</span>
              <select v-model="filters.state" data-maint-filter="state">
                <option value="">{{ $t('ui.maintenance.filter.all_states') }}</option>
                <option value="open">{{ $t('ui.maintenance.filter.open_masculine') }}</option>
                <option value="in_progress">{{ $t('ui.maintenance.filter.in_progress') }}</option>
                <option value="resolved">{{ $t('ui.maintenance.filter.resolved_masculine') }}</option>
                <option value="closed">{{ $t('ui.maintenance.filter.closed_masculine') }}</option>
              </select>
            </label>
            <label v-if="view === 'interventions'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.type') }}</span>
              <select v-model="filters.type" data-maint-filter="type">
                <option value="">{{ $t('ui.maintenance.filter.all_types') }}</option>
                <option v-for="type in types" :key="type.id" :value="type.id">{{ type.label }}</option>
              </select>
            </label>
            <label v-if="view === 'incidents'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.priority') }}</span>
              <select v-model="filters.priority" data-maint-filter="priority">
                <option value="">{{ $t('ui.maintenance.filter.any_priority') }}</option>
                <option v-for="priority in priorities" :key="priority.id" :value="priority.id">{{ priority.label }}</option>
              </select>
            </label>
            <label v-if="view !== 'alerts'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.category') }}</span>
              <select v-model="filters.category" data-maint-filter="category">
                <option value="">{{ $t('ui.maintenance.filter.all_categories') }}</option>
                <option v-for="category in categories" :key="category.id" :value="category.id">{{ category.label }}</option>
              </select>
            </label>
            <label v-if="view !== 'alerts'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.site') }}</span>
              <select v-model="filters.siteId" data-maint-filter="site">
                <option value="">{{ $t('ui.maintenance.filter.all_sites') }}</option>
                <option v-for="site in sites" :key="site.id" :value="site.id">{{ site.label }}</option>
              </select>
            </label>
            <label v-if="view === 'interventions'" class="maint-filter">
              <span class="sr-only">{{ $t('ui.maintenance.filter.period') }}</span>
              <select class="select-field" :value="rangePreset" data-maint-filter="period" @change="setRangePreset($event.target.value)">
                <option value="">{{ $t('ui.maintenance.filter.period_any') }}</option>
                <option value="overdue">{{ $t('ui.maintenance.filter.period_overdue') }}</option>
                <option value="7">{{ $t('ui.maintenance.filter.period_7') }}</option>
                <option value="30">{{ $t('ui.maintenance.filter.period_30') }}</option>
                <option value="90">{{ $t('ui.maintenance.filter.period_90') }}</option>
              </select>
            </label>
            <button v-if="filterCount" type="button" class="text-button text-button--quiet" @click="clearFilters">{{ $t('ui.maintenance.filter.clear') }} <span class="mono">{{ filterCount }}</span></button>
          </div>
        </div>

        <div v-if="view === 'agenda'" class="maint-body" data-od-id="maint-agenda" role="tabpanel" :aria-busy="loading ? 'true' : 'false'">
          <div v-for="group in groups" :key="group.id" class="maint-group">
            <header class="maint-group__head">
              <h2 class="maint-group__title">{{ group.label }} <span class="mono">{{ group.rows.length }}</span></h2>
            </header>
            <div class="maint-list maint-list--flush">
              <article v-for="row in group.rows" :key="row.plan.id" class="maint-row maint-row--plan" :data-maint-plan="row.plan.id">
                <div class="maint-row__main">
                  <button type="button" class="maint-row__name text-button" @click="openAsset(row.asset.id)">{{ assetRef(row.asset.quickCode, row.asset.name) }}</button>
                  <span class="maint-row__meta">
                    <span class="maint-badge" :class="'is-' + planStatusTone(row.plan.status)">{{ planStatusLabel(row.plan.status) }}</span>
                    <span>{{ row.template.label }} · {{ $t('ui.maintenance.row.every_months', { count: row.plan.intervalMonths }) }} · {{ (row.technicianId || row.plan.responsibleLabel) ? personLabel(row.technicianId, row.plan.responsibleLabel) : $t('ui.maintenance.unassigned') }}</span>
                  </span>
                </div>
                <div class="maint-row__due">
                  <strong class="mono">{{ row.dueAt ? fmtDay(row.dueAt) : $t('ui.maintenance.no_schedule') }}</strong>
                  <span>{{ relLabel(row.daysUntil) }}</span>
                </div>
                <div v-if="app.can('assets.edit')" class="maint-row__actions">
                  <button type="button" class="btn btn--secondary btn--small" data-maint-action="complete" @click="openComplete(row)"><app-icon name="check"></app-icon> {{ $t('ui.maintenance.row.complete') }}</button>
                  <button type="button" class="btn btn--ghost btn--small" data-maint-action="postpone" @click="openPostpone(row)">{{ $t('ui.maintenance.row.postpone') }}</button>
                  <button v-if="row.plan.status !== 'cancelled'" type="button" class="btn btn--ghost btn--small" data-maint-action="cancel" @click="cancelPlan(row)">{{ pendingCancelPlanId === row.plan.id ? $t('ui.maintenance.dialog.confirm_cancel_plan') : $t('ui.common.cancel') }}</button>
                </div>
              </article>
            </div>
          </div>
          <div v-if="!groups.length && !loading && !listError" class="empty-state maint-empty">
            <span class="maint-empty__icon"><app-icon name="clock"></app-icon></span>
            <h3>{{ emptyMessage }}</h3>
            <button v-if="filterCount" type="button" class="text-button" @click="clearFilters">{{ $t('ui.maintenance.empty.show_agenda') }}</button>
          </div>
        </div>

        <div v-if="view === 'interventions'" class="maint-body" data-od-id="maint-interventions" role="tabpanel" :aria-busy="loading ? 'true' : 'false'">
          <div class="maint-cost-strip" v-if="costs">
            <span>{{ $t('ui.maintenance.costs.total') }} <strong class="mono">{{ money(costs.total) }}</strong></span>
            <span class="cell-muted">{{ $t('ui.maintenance.costs.count', { count: costs.count || 0 }) }}</span>
          </div>
          <div class="maint-list maint-list--flush">
            <article v-for="item in interventions" :key="item.id" class="maint-row maint-row--intervention" :data-maint-intervention="item.id">
              <div class="maint-row__main">
                <span class="maint-row__type"><app-icon :name="(types.find(t => t.id === item.type) || {}).icon || 'activity'"></app-icon> {{ item.typeLabel }}</span>
                <button type="button" class="maint-row__name text-button" @click="editIntervention(item)">{{ item.title }}</button>
                <span class="maint-row__meta">
                  <button v-if="assetRef(item.assetQuickCode, item.assetName)" type="button" class="maint-link" @click="openAsset(item.assetId)">{{ assetRef(item.assetQuickCode, item.assetName) }}</button>
                  <span>{{ technicianLabel(item.technicianPersonId) }}</span>
                  <span class="mono">{{ fmtDay(item.occurredOn) }}</span>
                  <span v-if="item.attachments && item.attachments.length">{{ $t('ui.maintenance.attachments.count', { count: item.attachments.length }) }}</span>
                </span>
              </div>
              <div class="maint-row__due">
                <span class="maint-status" :class="'is-' + interventionStateMeta(item.status).tone">{{ interventionStateMeta(item.status).label }}</span>
                <strong class="mono">{{ money(interventionCost(item)) }}</strong>
              </div>
              <div v-if="app.can('assets.edit')" class="maint-row__actions">
                <button type="button" class="btn btn--ghost btn--small" data-maint-action="edit" @click="editIntervention(item)">{{ $t('ui.maintenance.row.open') }}</button>
              </div>
            </article>
          </div>
          <div v-if="!interventions.length && !loading && !listError" class="empty-state maint-empty">
            <span class="maint-empty__icon"><app-icon name="activity"></app-icon></span>
            <h3>{{ emptyMessage }}</h3>
            <button v-if="filterCount" type="button" class="text-button" @click="clearFilters">{{ $t('ui.maintenance.empty.remove_filters') }}</button>
          </div>
        </div>

        <div v-if="view === 'incidents'" class="maint-body" data-od-id="maint-incidents" role="tabpanel" :aria-busy="loading ? 'true' : 'false'">
          <div class="maint-list maint-list--cards">
            <article v-for="item in incidents" :key="item.id" class="maint-incident" :data-maint-incident="item.id">
              <header class="maint-incident__head">
                <span class="maint-badge" :class="'is-' + priorityMeta(item.priority).tone">{{ priorityMeta(item.priority).label }}</span>
                <span class="maint-status" :class="'is-' + incidentStateMeta(item.status).tone">{{ incidentStateMeta(item.status).label }}</span>
              </header>
              <button type="button" class="maint-incident__title text-button" data-maint-action="open" @click="openIncident(item.id)">{{ item.title }}</button>
              <p v-if="item.description && item.description !== item.title" class="maint-incident__description">{{ item.description }}</p>
              <dl class="maint-incident__meta">
                <dt>{{ $t('ui.maintenance.incident.primary_asset') }}</dt><dd>{{ assetRef(item.primaryAssetQuickCode, item.primaryAssetName) }}</dd>
                <dt>{{ $t('ui.maintenance.field.responsible') }}</dt><dd>{{ personLabel(item.responsiblePersonId, item.responsibleName) }}</dd>
                <dt>{{ $t('ui.maintenance.incident.opened') }}</dt><dd class="mono">{{ fmtDay(item.openedOn) }}</dd>
                <dt v-if="item.interventionsTotal">{{ $t('ui.maintenance.incident.interventions') }}</dt><dd v-if="item.interventionsTotal" class="mono">{{ item.interventionsTotal }}</dd>
                <dt v-if="item.costs && item.costs.total != null">{{ $t('ui.maintenance.incident.cost') }}</dt><dd v-if="item.costs && item.costs.total != null" class="mono">{{ money(item.costs.total) }}</dd>
              </dl>
              <footer class="maint-incident__foot">
                <button type="button" class="btn btn--ghost btn--small" @click="openIncident(item.id)">{{ $t('ui.maintenance.incident.open_action') }}</button>
              </footer>
            </article>
          </div>
          <div v-if="!incidents.length && !loading && !listError" class="empty-state maint-empty">
            <span class="maint-empty__icon"><app-icon name="alert"></app-icon></span>
            <h3>{{ emptyMessage }}</h3>
            <button v-if="filterCount" type="button" class="text-button" @click="clearFilters">{{ $t('ui.maintenance.empty.remove_filters') }}</button>
          </div>
        </div>

        <div v-if="view === 'alerts'" class="maint-body" data-od-id="maint-alerts" data-maint-alerts-demo role="tabpanel" :aria-busy="loading ? 'true' : 'false'">
          <div class="maint-note maint-note--preview">
            <app-icon name="info"></app-icon>
            <p><strong>{{ $t('ui.maintenance.alerts.preview_title') }}</strong> {{ $t('ui.maintenance.alerts.preview_body') }}</p>
          </div>
          <div class="maint-list maint-list--flush">
            <article v-for="alert in alerts" :key="alert.id" class="maint-row maint-row--alert" :data-maint-alert="alert.id">
              <div class="maint-row__main">
                <span class="maint-row__type"><app-icon :name="alertKindMeta(alert.kind).icon"></app-icon> {{ alertKindMeta(alert.kind).label }}</span>
                <strong class="maint-row__name">{{ alert.message }}</strong>
                <span class="maint-row__meta">
                  <span v-if="assetName(alert.assetId)">{{ assetName(alert.assetId) }}</span>
                  <span v-if="alert.recoveredAt && alert.state !== 'open'">{{ $t('ui.maintenance.alert.recovered_on', { date: fmtDateTime(alert.recoveredAt) }) }}</span>
                </span>
              </div>
              <div class="maint-row__due">
                <span class="maint-status" :class="'is-' + alertStateMeta(alert.state).tone">{{ alertStateMeta(alert.state).label }}</span>
                <span class="mono">{{ fmtDateTime(alert.detectedAt) }}</span>
              </div>
              <div class="maint-row__actions">
                <button type="button" class="btn btn--ghost btn--small" @click="openAlert(alert.id)">{{ $t('ui.maintenance.alert.review') }}</button>
              </div>
            </article>
          </div>
          <div v-if="!alerts.length && !loading" class="empty-state maint-empty">
            <span class="maint-empty__icon"><app-icon name="shield"></app-icon></span>
            <h3>{{ emptyMessage }}</h3>
            <button type="button" class="text-button" @click="clearFilters">{{ $t('ui.maintenance.empty.remove_filters') }}</button>
          </div>
        </div>

        <div v-if="pagerVisible" class="maint-pager">
          <span v-if="currentPage() && currentPage().items.length >= currentPage().total" class="cell-muted">{{ $t('ui.maintenance.pager.all', { count: currentPage().total }) }}</span>
          <span v-else class="cell-muted">{{ $t('ui.maintenance.pager.range', { loaded: currentPage() ? currentPage().items.length : 0, total: currentPage() ? currentPage().total : 0 }) }}</span>
          <button v-if="view === 'agenda' && hasMore()" type="button" class="btn btn--ghost btn--small" data-maint-more="plans" :disabled="loading" @click="loadMore">
            <app-icon name="chevron-right"></app-icon> {{ $t('ui.maintenance.load_more') }}
          </button>
          <button v-if="view === 'interventions' && hasMore()" type="button" class="btn btn--ghost btn--small" data-maint-more="interventions" :disabled="loading" @click="loadMore">
            <app-icon name="chevron-right"></app-icon> {{ $t('ui.maintenance.load_more') }}
          </button>
          <button v-if="view === 'incidents' && hasMore()" type="button" class="btn btn--ghost btn--small" data-maint-more="incidents" :disabled="loading" @click="loadMore">
            <app-icon name="chevron-right"></app-icon> {{ $t('ui.maintenance.load_more') }}
          </button>
        </div>

        <intervention-dialog :open="dialogs.intervention" :app="app" :asset-id="active.assetId" :intervention-id="active.interventionId" @close="dialogs.intervention = false" @saved="interventionSaved"></intervention-dialog>
        <incident-dialog :open="dialogs.incident" :app="app" :primary-asset-id="active.incidentAsset" @close="dialogs.incident = false" @saved="incidentSaved"></incident-dialog>
        <plan-complete-dialog :open="dialogs.complete" :app="app" :plan-id="active.planId" :label="active.planLabel" @close="dialogs.complete = false" @saved="completed"></plan-complete-dialog>
        <postpone-dialog :open="dialogs.postpone" :app="app" :plan-id="active.planId" :label="active.planLabel" @close="dialogs.postpone = false" @saved="postponed"></postpone-dialog>
      </section>
    `
  };

  Views.IncidentDetail = {
    name: 'IncidentDetail',
    components: {
      AppIcon: window.AppIcon,
      InterventionDialog: window.AssetMaintDialogs.InterventionDialog
    },
    props: { app: { type: Object, required: true } },
    data() {
      return {
        note: '',
        actionError: '',
        dialog: false,
        busy: false,
        prepared: null
      };
    },
    computed: {
      incident() {
        const detail = this.app.maintenanceDetail;
        const record = (detail && detail.record) || null;
        if (!record) return null;
        // Never paint a record that does not belong to the routed id: a rejected
        // id must show the unavailable state, not the previous incident.
        const routeId = (this.app.route && this.app.route.incidentId) || '';
        if (routeId && detail.id && detail.id !== routeId) return null;
        return record;
      },
      loading() {
        return !!(this.app.maintenanceDetail && this.app.maintenanceDetail.loading);
      },
      missing() {
        const detail = this.app.maintenanceDetail;
        return !!(detail && detail.missing);
      },
      retryable() {
        const detail = this.app.maintenanceDetail;
        return !!(detail && detail.retryable) && !this.incident;
      },
      error() {
        const detail = this.app.maintenanceDetail;
        if (!detail) return '';
        // A failed read may carry a catalog key so the message follows the locale
        // the page is painted in, not the one that was active when it failed.
        if (detail.errorKey) return T(detail.errorKey);
        return detail.error || '';
      },
      preparedState() {
        const detail = this.app.maintenanceDetail;
        return this.prepared || (detail && detail.prepare) || null;
      },
      primary() {
        return this.incident ? { id: this.incident.primaryAssetId, name: this.incident.primaryAssetName, quickCode: this.incident.primaryAssetQuickCode } : null;
      },
      affected() {
        return this.incident ? (this.incident.affectedAssets || []) : [];
      },
      interventions() {
        return this.incident ? (this.incident.interventions || []) : [];
      },
      events() {
        return this.incident ? (this.incident.events || []) : [];
      },
      canEdit() {
        return this.app.can('assets.edit');
      },
      open() {
        return !!this.incident && (this.incident.status === 'open' || this.incident.status === 'in_progress');
      },
      canClose() {
        return !!this.incident && this.incident.status === 'resolved';
      }
    },
    watch: {
      'app.route.incidentId': {
        immediate: true,
        handler(id) {
          if (id && this.app.authenticated) this.app.loadMaintenanceIncident(id);
        }
      }
    },
    methods: {
      fmtDay,
      fmtDateTime,
      money,
      assetRef,
      plural,
      incidentStateMeta,
      interventionStateMeta,
      priorityMeta,
      back() {
        this.app.setHash('#/mantenimiento');
      },
      retry() {
        const id = (this.app.route && this.app.route.incidentId) || '';
        if (!id || this.loading) return false;
        this.actionError = '';
        return this.app.loadMaintenanceIncident(id);
      },
      openAsset(id) {
        this.app.setHash('#/activo/' + encodeURIComponent(id));
      },
      technicianLabel(id, fallback) {
        return Engine.personName(this.app.people, id) || fallback || T('ui.maintenance.unassigned');
      },
      // A follow-up names the person, never the account that signed the action.
      // The session directory resolves the identifier; a raw login that nobody
      // can resolve is left out instead of being painted.
      eventActor(event) {
        const raw = String((event && event.actor) || '').trim();
        if (!raw) return '';
        const users = (this.app.security && this.app.security.users) || [];
        const match = users.find((user) => user.id === event.actorId) || users.find((user) => user.username === raw);
        if (match) return match.name || match.username || '';
        return /\s/.test(raw) ? raw : '';
      },
      command(action, payload) {
        if (!this.incident || this.busy) return;
        this.busy = true;
        this.actionError = '';
        const run = action === 'acknowledge' ? this.app.acknowledgeMaintenanceIncident
          : action === 'resolve' ? this.app.resolveMaintenanceIncident
            : this.app.closeMaintenanceIncident;
        run.call(this.app, this.incident.id, payload || {}).then((result) => {
          if (result && result.ok === false && result.error) this.actionError = result.error;
          else if (result && result.ok) this.note = '';
        }).finally(() => {
          this.busy = false;
        });
      },
      prepare() {
        if (!this.incident || this.busy) return;
        this.busy = true;
        this.actionError = '';
        this.app.prepareMaintenanceIncident(this.incident.id, { note: this.note }).then((result) => {
          if (!result.ok) {
            this.actionError = result.error || T('ui.incidents.detail.prepare_failed');
            return;
          }
          this.prepared = result.prepared;
        }).finally(() => {
          this.busy = false;
        });
      },
      confirm() {
        if (!this.incident || this.busy) return;
        this.busy = true;
        this.actionError = '';
        this.app.confirmMaintenanceIncident(this.incident.id, { note: this.note }).then((result) => {
          if (!result.ok) {
            this.actionError = result.error || T('ui.incidents.detail.confirm_failed');
            return;
          }
          this.prepared = null;
          this.note = '';
          this.app.showToast(T('ui.incidents.detail.confirmed'));
          return this.app.loadMaintenanceIncident(this.incident.id);
        }).finally(() => {
          this.busy = false;
        });
      },
      interventionSaved() {
        this.dialog = false;
        if (this.incident) this.app.loadMaintenanceIncident(this.incident.id);
      }
    },
    template: `
      <section v-if="incident" class="page maint-page maint-incident-page" aria-labelledby="incident-title">
        <nav class="breadcrumbs" :aria-label="$t('ui.incidents.breadcrumb_aria')">
          <a href="#/mantenimiento" @click.prevent="back">{{ $t('ui.incidents.breadcrumb_maintenance') }}</a>
          <app-icon name="chevron-right"></app-icon>
          <span aria-current="page">{{ $t('ui.incidents.detail.title') }}</span>
        </nav>
        <header class="maint-head maint-head--detail">
          <div class="maint-head__copy">
            <div class="eyebrow"><span class="maint-badge" :class="'is-' + priorityMeta(incident.priority).tone">{{ priorityMeta(incident.priority).label }}</span> <span class="maint-status" :class="'is-' + incidentStateMeta(incident.status).tone">{{ incidentStateMeta(incident.status).label }}</span></div>
            <h1 id="incident-title">{{ incident.title }}</h1>
            <p v-if="incident.description && incident.description !== incident.title" class="page-sub">{{ incident.description }}</p>
            <dl class="maint-incident__head_meta">
              <div><dt>{{ $t('ui.maintenance.incident.primary_asset') }}</dt><dd><button type="button" class="maint-link" @click="openAsset(primary.id)">{{ assetRef(primary.quickCode, primary.name) }}</button></dd></div>
              <div><dt>{{ $t('ui.maintenance.field.responsible') }}</dt><dd>{{ technicianLabel(incident.responsiblePersonId, incident.responsibleName) }}</dd></div>
              <div><dt>{{ $t('ui.maintenance.incident.opened') }}</dt><dd class="mono">{{ fmtDay(incident.openedOn) }}</dd></div>
              <div v-if="incident.resolvedAt"><dt>{{ $t('ui.incidents.detail.resolution') }}</dt><dd class="mono">{{ fmtDateTime(incident.resolvedAt) }}</dd></div>
              <div v-if="incident.costs && incident.costs.total != null"><dt>{{ $t('ui.maintenance.incident.cost_total') }}</dt><dd class="mono">{{ money(incident.costs.total) }}</dd></div>
            </dl>
          </div>
          <div class="maint-head__actions">
            <button v-if="canEdit && open" type="button" class="btn btn--primary" data-od-id="incident-new-intervention" @click="dialog = true"><app-icon name="plus"></app-icon> {{ $t('ui.maintenance.action.new_intervention') }}</button>
            <button v-if="canEdit && open && incident.status === 'open'" type="button" class="btn btn--secondary" data-maint-action="acknowledge" :disabled="busy" @click="command('acknowledge')">{{ $t('ui.incidents.detail.take') }}</button>
            <button v-if="canEdit && canClose" type="button" :class="['btn', open ? 'btn--secondary' : 'btn--primary']" data-maint-action="close" :disabled="busy" @click="command('close')">{{ $t('ui.incidents.detail.close') }}</button>
          </div>
        </header>

        <div v-if="actionError || error" class="form-alert" role="alert">{{ actionError || error }}</div>

        <section v-if="canEdit && open" class="maint-panel" aria-labelledby="incident-resolution-title">
          <header class="maint-panel__head">
            <div>
              <p class="eyebrow">{{ $t('ui.incidents.detail.resolution_eyebrow') }}</p>
              <h2 id="incident-resolution-title">{{ $t('ui.incidents.detail.resolution_title') }}</h2>
            </div>
            <span v-if="preparedState" class="maint-status is-scheduled">{{ $t('ui.incidents.detail.resolution_prepared') }}</span>
          </header>
          <p class="cell-muted">{{ $t('ui.incidents.detail.resolution_lead') }}</p>
          <label class="field">
            <span class="field__label">{{ $t('ui.incidents.detail.note_label') }}</span>
            <textarea v-model="note" rows="3" class="input-shell input-shell--plain" :placeholder="$t('ui.incidents.detail.note_placeholder')"></textarea>
          </label>
          <footer class="maint-panel__actions">
            <button type="button" class="btn btn--secondary btn--small" data-maint-action="prepare" :disabled="busy" @click="prepare">{{ preparedState ? $t('ui.incidents.detail.reprepare') : $t('ui.incidents.detail.prepare') }}</button>
            <button v-if="preparedState" type="button" class="btn btn--primary btn--small" data-maint-action="confirm" :disabled="busy" @click="confirm">{{ $t('ui.incidents.detail.confirm') }}</button>
            <button v-if="!preparedState && incident.status === 'in_progress'" type="button" class="btn btn--ghost btn--small" data-maint-action="resolve" :disabled="busy" @click="command('resolve', { note: note })">{{ $t('ui.incidents.detail.resolve') }}</button>
          </footer>
        </section>

        <div class="maint-detail-grid">
          <section class="maint-panel" aria-labelledby="incident-events-title">
            <header class="maint-panel__head">
              <div><p class="eyebrow">{{ $t('ui.incidents.detail.followup') }}</p><h2 id="incident-events-title">{{ $t('ui.incidents.detail.actions_title') }}</h2></div>
              <span class="mono cell-muted">{{ $t('ui.incidents.detail.actions_count', { count: events.length }) }}</span>
            </header>
            <ol v-if="events.length" class="maint-timeline">
              <li v-for="event in events" :key="event.id" class="maint-timeline__item">
                <span class="maint-timeline__dot"></span>
                <div>
                  <strong>{{ event.label }}</strong>
                  <span class="mono cell-muted">{{ event.action === 'created' ? fmtDay(incident.openedOn) : fmtDateTime(event.at) }}<template v-if="eventActor(event)"> · {{ eventActor(event) }}</template></span>
                  <p v-if="event.text && !event.text.startsWith(event.label)">{{ event.text }}</p>
                </div>
              </li>
            </ol>
            <p v-else class="cell-muted maint-aside-note">{{ $t('ui.incidents.detail.no_actions') }}</p>
          </section>

          <section class="maint-panel" aria-labelledby="incident-assets-title">
            <header class="maint-panel__head"><div><p class="eyebrow">{{ $t('ui.incidents.detail.scope') }}</p><h2 id="incident-assets-title">{{ $t('ui.incidents.detail.devices') }}</h2></div></header>
            <ul class="maint-mini-list">
              <li class="maint-mini-list__item">
                <span class="maint-mini-list__icon"><app-icon name="alert"></app-icon></span>
                <div>
                  <strong>{{ assetRef(primary.quickCode, primary.name) }}</strong>
                  <span class="maint-mini-list__meta">{{ $t('ui.maintenance.incident.primary_asset') }}</span>
                </div>
              </li>
              <li v-for="asset in affected" :key="asset.id" class="maint-mini-list__item">
                <span class="maint-mini-list__icon"><app-icon name="activity"></app-icon></span>
                <div>
                  <button type="button" class="maint-link maint-mini-list__title" @click="openAsset(asset.id)">{{ assetRef(asset.quickCode, asset.name) }}</button>
                  <span class="maint-mini-list__meta">{{ $t('ui.incidents.detail.affected') }}</span>
                </div>
              </li>
            </ul>
            <p v-if="!affected.length" class="cell-muted maint-aside-note">{{ $t('ui.incidents.detail.no_affected') }}</p>
          </section>

          <section class="maint-panel maint-panel--wide" aria-labelledby="incident-interventions-title">
            <header class="maint-panel__head">
              <div><p class="eyebrow">{{ $t('ui.incidents.detail.repairs') }}</p><h2 id="incident-interventions-title">{{ $t('ui.incidents.detail.interventions_title') }}</h2></div>
              <span class="mono cell-muted">{{ interventions.length }}</span>
            </header>
            <div v-if="interventions.length" class="maint-list maint-list--flush">
              <article v-for="item in interventions" :key="item.id" class="maint-row maint-row--intervention">
                <div class="maint-row__main">
                  <strong class="maint-row__name">{{ item.title }}</strong>
                  <span class="maint-row__meta"><span>{{ technicianLabel(item.technicianPersonId, item.technicianName) }}</span><span class="mono">{{ $t('ui.maintenance.incident.intervention_on') }} {{ fmtDay(item.occurredOn) }}</span><span>{{ interventionStateMeta(item.status).label }}</span></span>
                </div>
                <!-- The header already totals the cost. With a single
                     intervention the row would repeat that same figure; the
                     breakdown appears only when there is more than one line to
                     add up. -->
                <div v-if="interventions.length > 1" class="maint-row__due">
                  <span class="cell-muted">{{ $t('ui.maintenance.incident.cost') }}</span>
                  <strong class="mono">{{ money(item.totalCost) }}</strong>
                </div>
              </article>
            </div>
            <p v-else class="cell-muted maint-aside-note">{{ $t('ui.incidents.detail.no_interventions') }}</p>
          </section>
        </div>

        <intervention-dialog :open="dialog" :app="app" :asset-id="incident.primaryAssetId" :preset="{ incidentId: incident.id, assetId: incident.primaryAssetId, assetName: primary ? primary.name : '', assetQuickCode: primary ? primary.quickCode : '' }" @close="dialog = false" @saved="interventionSaved"></intervention-dialog>
      </section>
      <section v-else class="page maint-page">
        <div v-if="loading" class="loading-state" role="status">{{ $t('ui.incidents.detail.loading') }}</div>
        <div v-else class="empty-state">
          <h3>{{ missing ? $t('ui.incidents.detail.missing_title') : $t('ui.incidents.detail.title') }}</h3>
          <p>{{ retryable ? error : (missing || !error ? $t('ui.incidents.detail.missing_body') : error) }}</p>
          <div class="maint-panel__actions">
            <button v-if="retryable" type="button" class="btn btn--primary" data-maint-action="retry" :disabled="loading" @click="retry">{{ $t('ui.common.retry') }}</button>
            <button type="button" class="btn btn--secondary" @click="back">{{ $t('ui.incidents.detail.back_to_maintenance') }}</button>
          </div>
        </div>
      </section>
    `
  };
})();
