(function () {
  'use strict';

  const Engine = window.AssetMapEngine;

  // Human-visible copy comes from the shared catalog. The runtime is resolved at
  // call time so the component still loads in a harness without i18n.
  function tr(key, params) {
    const runtime = typeof window !== 'undefined' ? window.ItsmI18n : null;
    return runtime ? runtime.t(key, params) : '';
  }
  const Data = window.AssetMapData;
  const FloorLogic = window.AssetMapFloorLogic || { computed: {}, methods: {} };

  // The canonical map payload carries organization geometry only. Cartographic
  // preferences (base, labels, clusters, camera) are local presentation state
  // persisted in `app.maps.prefs`, so they are composed for reads when the
  // active map model has none. Nothing is written to either side.
  // MapLibre is only used by the map views, so it loads on the first mount. A
  // failed load clears the cached promise so a later visit retries.
  let mapLibreReady = null;
  function loadMapLibre() {
    if (window.maplibregl) return Promise.resolve();
    if (!mapLibreReady) {
      const assets = [
        Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'assets/vendor/maplibre-gl.css' }),
        Object.assign(document.createElement('script'), { src: 'assets/vendor/maplibre-gl.js' })
      ];
      mapLibreReady = Promise.all(assets.map((element) => new Promise((resolve, reject) => {
        element.onload = () => resolve();
        element.onerror = () => reject(new Error('Could not load MapLibre'));
        document.head.appendChild(element);
      }))).catch((error) => {
        mapLibreReady = null;
        throw error;
      });
    }
    return mapLibreReady;
  }

  function mapsWithPrefs(maps, app) {
    if (!maps || maps.prefs) return maps;
    const local = Engine.mapsOf(app);
    if (!local || !local.prefs) return maps;
    return Object.assign({}, maps, { prefs: local.prefs });
  }

  // The explorer keeps the geographic view and the interior floor view in one
  // component so filters, selection and the location tree survive when the
  // manager moves between them. MapLibre is instantiated once and only hidden
  // while a floor is open, which keeps pan/zoom state intact.
  const MapExplorer = {
    name: 'MapExplorer',
    props: {
      app: { type: Object, required: true },
      focusId: { type: String, default: '' }
    },
    // Measured availability comes from the shared monitoring join, never from
    // the administrative inventory status rendered beside it.
    mixins: [window.AssetInfrastructureMonitoring],
    data() {
      const shared = (this.app && this.app.explorerFilters) || {};
      return {
        filters: {
          categories: Array.isArray(shared.categories) ? shared.categories.slice() : [],
          sites: Array.isArray(shared.sites) ? shared.sites.slice() : [],
          states: (shared.states || []).slice(),
          locations: (shared.locations || []).slice(),
          search: shared.search || ''
        },
        level: 'geo',
        activeSiteId: '',
        activeFloorId: '',
        openSiteId: '',
        openBuildingId: '',
        selectedId: (this.app && this.app.explorerSelection) || '',
        // A deep-link focus stays pending until the asset exists; once it is
        // applied the person owns the selection and an inventory refresh must
        // not take it back.
        focusPending: '',
        selectedRoom: '',
        floorZoom: 1,
        filtersOpen: false,
        layersOpen: false,
        screenClusters: [],
        screenLabels: [],
        stageSize: { w: 640, h: 560 },
        mapZoom: 0,
        mapReady: false,
        mapError: '',
        mapTimer: null,
        reduced: false,
        announce: '',
        drag: null,
        resizeObserver: null,
        syncFrame: 0,
        // The map canvas can take the whole window without leaving the route:
        // filters, selection, the MapLibre instance and its camera stay mounted.
        expanded: false,
        expandFrame: 0,
        // Authenticated floor plan + selected asset detail. The plan image is a
        // revoked object URL, never a filesystem path or unauthenticated URL.
        floorPlanState: 'idle',
        floorPlanMeta: null,
        floorPlanSrc: '',
        floorPlanError: '',
        floorPlanVisible: true,
        floorViewport: null,
        selectedDetail: null,
        pendingFit: false
      };
    },
    computed: Object.assign({}, FloorLogic.computed, {
      source() {
        const app = this.app;
        if (!app || !app.serverMapMode) return app;
        const org = app.organizationMapSource;
        if (this._sourceFor === org) return this._source;
        const proxy = new Proxy(app, {
          get(target, prop) {
            if (prop === 'assets') return org.assets;
            if (prop === 'sites') return org.sites;
            if (prop === 'maps') return mapsWithPrefs(org.maps, target);
            if (prop === 'categories') return org.categories;
            if (prop === 'assetAdmin') return org.assetAdmin;
            const value = target[prop];
            return typeof value === 'function' ? value.bind(target) : value;
          }
        });
        this._source = proxy;
        this._sourceFor = org;
        return proxy;
      },
      maps() {
        return Engine.mapsOf(this.source);
      },
      prefs() {
        return this.maps.prefs;
      },
      categories() {
        return this.app.categories || [];
      },
      sites() {
        return this.app.sites || [];
      },
      statuses() {
        // The filter list shows the same administrative label as the inspector,
        // so a configured status keeps its own text instead of the stored code.
        const seen = [];
        Engine.statusOptions(this.source).forEach((status) => {
          const label = this.statusLabel({ status: status });
          if (label && seen.indexOf(label) === -1) seen.push(label);
        });
        return seen;
      },
      canEdit() {
        return typeof this.app.can === 'function' ? this.app.can('assets.edit') : true;
      },
      counts() {
        return Engine.counts(this.source, this.filters);
      },
      // Every count carries its own plural form so a single asset reads
      // "1 activo" and not "1 activos" in the page summary. The template joins
      // the parts so each one wraps as a whole; joining them here split
      // "2 sin sede" across two lines at 390.
      metaParts() {
        const counts = this.counts;
        const parts = [
          counts.assets + ' ' + tr('ui.map.meta.assets', counts.assets),
          counts.sites + ' ' + tr('ui.map.meta.sites', counts.sites),
          counts.floors + ' ' + tr('ui.map.meta.floors', counts.floors),
          counts.plans + ' ' + tr('ui.map.meta.plans', counts.plans)
        ];
        // Assets with no site never appear in the tree; saying how many are
        // left out keeps the header and the tree adding up.
        if (counts.unplaced) parts.push(tr('ui.map.meta.unplaced', counts.unplaced));
        return parts;
      },
      tree() {
        return Engine.tree(this.source, this.filters);
      },
      sitePoints() {
        return Engine.sitePoints(this.source, this.filters);
      },
      // Before MapLibre paints, software WebGL can take seconds. The stage still
      // has to say where the sites are, so the same coordinates are projected
      // into the stage rectangle and the real map replaces them when ready.
      previewClusters() {
        if (this.mapReady || !this.sitePoints.length) return [];
        const points = this.sitePoints;
        const lngs = points.map((point) => point.lng);
        const lats = points.map((point) => point.lat);
        const minLng = Math.min.apply(null, lngs);
        const maxLng = Math.max.apply(null, lngs);
        const minLat = Math.min.apply(null, lats);
        const maxLat = Math.max.apply(null, lats);
        const width = this.stageSize.w || 640;
        const height = this.stageSize.h || 560;
        const pad = Math.min(88, width / 4);
        const spanLng = Math.max(maxLng - minLng, 0.002);
        const spanLat = Math.max(maxLat - minLat, 0.002);
        const scale = Math.min((width - pad * 2) / spanLng, (height - pad * 2) / spanLat);
        const midLng = (minLng + maxLng) / 2;
        const midLat = (minLat + maxLat) / 2;
        const projected = points.map((point) => ({
          id: point.id,
          x: width / 2 + (point.lng - midLng) * scale,
          y: height / 2 - (point.lat - midLat) * scale,
          point: point
        }));
        return Engine.clusterPoints(projected, this.prefs.clusters ? 74 : 1).map((cluster) => {
          const sites = cluster.points.map((item) => item.point);
          return {
            id: cluster.id,
            x: cluster.x,
            y: cluster.y,
            count: sites.reduce((sum, point) => sum + point.count, 0),
            title: sites.length === 1 ? sites[0].site.label : tr('ui.map.cluster.sites', { count: sites.length })
          };
        });
      },
      serverMapMode() {
        return !!(this.app && this.app.serverMapMode);
      },
      mapSourceLoading() {
        const org = this.app && this.app.organization;
        return Boolean(this.serverMapMode && org && org.map && org.map.loading);
      },
      mapSourceFailed() {
        const org = this.app && this.app.organization;
        return Boolean(this.serverMapMode && org && org.map && org.map.error);
      },
      plan() {
        if (!this.serverMapMode) return this.floorView ? this.floorView.plan : null;
        const meta = this.floorPlanMeta;
        if (!meta || !this.floorPlanSrc) return null;
        return {
          id: 'plan-' + this.activeFloorId,
          floor: this.activeFloorId,
          name: meta.planRef || meta.planPage || (this.floorContext && this.floorContext.floorName) || tr('ui.map.plan.fallback_name'),
          src: this.floorPlanSrc,
          width: Number(meta.width) || Engine.PLAN_W,
          height: Number(meta.height) || Engine.PLAN_H,
          format: meta.contentType || '',
          visible: this.floorPlanVisible,
          opacity: Number(this.prefs.planOpacity) || 1
        };
      },
      availablePlans() {
        if (!this.serverMapMode) return this.maps.plans;
        return this.plan ? [this.plan] : [];
      },
      selectedAsset() {
        if (!this.selectedId) return null;
        const base = (this.source.assets || []).find((asset) => asset.id === this.selectedId) || null;
        if (!base || !this.selectedDetail || this.selectedDetail.id !== base.id) return base;
        const mapped = window.AssetOrganization && window.AssetOrganization.mapAsset
          ? window.AssetOrganization.mapAsset(this.selectedDetail)
          : null;
        if (!mapped) return base;
        // The detail read enriches category, technical FOV metadata and images;
        // the map position still comes from the canonical map payload.
        return Object.assign({}, base, mapped, {
          positionX: base.positionX,
          positionY: base.positionY
        });
      },
      floorLooseGroups() {
        if (!this.floorView) return [];
        const onCanvas = {};
        this.roomChips.forEach((room) => { onCanvas[room.id] = true; });
        const groups = this.floorView.rooms
          .filter((room) => room.count > 0 && !onCanvas[room.id])
          .map((room) => ({ id: room.id, name: room.name, assets: room.assets }));
        if (this.floorView.orphans.length) {
          groups.push({
            id: 'floor-orphans',
            name: tr('ui.map.no_room'),
            assets: this.floorView.orphans
          });
        }
        return groups.filter((group) => group.assets.length);
      },
      activeSite() {
        return this.activeSiteId ? Engine.siteById(this.source, this.activeSiteId) : null;
      },
      activeSiteGeo() {
        return this.activeSiteId ? Engine.siteGeo(this.source, this.activeSiteId) : null;
      },
      activeSiteStats() {
        if (!this.activeSiteId) return null;
        return this.sitePoints.find((point) => point.id === this.activeSiteId) || null;
      },
      activeFilterCount() {
        return this.filters.categories.length + this.filters.sites.length + this.filters.states.length + (this.filters.locations || []).length;
      },
      graphHref() {
        const base = '#/infra/grafo';
        return this.selectedId ? base + '/activo/' + encodeURIComponent(this.selectedId) : base;
      },
      mapZoomLabel() {
        // A zoom level is a multiplier, not a percentage: 6,2 reads "6,2×".
        return (Math.round(this.mapZoom * 10) / 10).toFixed(1).replace('.', ',') + '×';
      },
      legend() {
        const families = [];
        (this.source.assets || []).forEach((asset) => {
          if (this.filters.categories.length && this.filters.categories.indexOf(asset.category) === -1) return;
          const family = window.AssetRelationsData ? window.AssetRelationsData.familyOf(asset.category) : 'network';
          if (!families.some((item) => item.id === family)) {
            families.push({ id: family, label: window.AssetRelationsData ? window.AssetRelationsData.familyLabel(family) : family });
          }
        });
        return families;
      }
    }),
    watch: {
      // Assets arrive after the map style: the first open fits the sites as soon
      // as they exist, then leaves the camera to the person.
      sitePoints: {
        handler() { if (this.pendingFit) this.fitSites(); }
      },
      filters: {
        deep: true,
        handler(value) {
          this.app.explorerFilters = {
            categories: value.categories.slice(),
            sites: value.sites.slice(),
            states: value.states.slice(),
            locations: (value.locations || []).slice(),
            search: value.search
          };
          this.selectedRoom = '';
          this.scheduleSync();
        }
      },
      'app.explorerFilters': {
        deep: true,
        handler(value) {
          if (!value) return;
          if (sameList(value.categories, this.filters.categories)
            && sameList(value.sites, this.filters.sites)
            && sameList(value.states, this.filters.states)
            && sameList(value.locations, this.filters.locations)
            && (value.search || '') === this.filters.search) return;
          this.filters = {
            categories: (value.categories || []).slice(),
            sites: (value.sites || []).slice(),
            states: (value.states || []).slice(),
            locations: (value.locations || []).slice(),
            search: value.search || ''
          };
        }
      },
      'app.explorerSelection'(value) {
        if (!value || value === this.selectedId) return;
        this.selectedId = value;
      },
      'prefs.labels'() {
        this.syncScreen();
      },
      'prefs.clusters'() {
        this.scheduleSync();
      },
      'prefs.base'() {
        this.applyMapColors();
      },
      'prefs.showPlans'() {
        this.applyFloorPlanStyle();
      },
      'prefs.planOpacity'() {
        this.applyFloorPlanStyle();
      },
      activeFloorId(value) {
        this.loadFloorPlan(value);
      },
      focusId(value) {
        this.focusPending = value || '';
        this.applyFocus(value);
      },
      // The inventory can land after the route: a cold deep link would
      // otherwise find no asset, drop the focus and open the inspector with
      // nothing selected. Only the unresolved focus is retried, so a later
      // inventory refresh never overrides what the person selected.
      'source.assets'() {
        if (this.focusPending) this.applyFocus(this.focusPending);
      },
      selectedId(value) {
        // Opening another asset, or closing the inspector, is an explicit
        // choice: it cancels the route intent, so the deep link cannot reopen
        // its asset when the inventory finally contains it. A close with no
        // selection is already the empty case and needs nothing here.
        if (this.focusPending && value !== this.focusPending) this.focusPending = '';
        this.app.explorerSelection = value || '';
        this.loadAssetDetail(value);
      }
    },
    mounted() {
      this.reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      const initial = this.focusId || this.selectedId;
      this.focusPending = this.focusId || '';
      if (initial) {
        const asset = (this.source.assets || []).find((item) => item.id === initial);
        if (asset) {
          this.focusPending = '';
          this.selectedId = initial;
          const floorId = Engine.floorOfAsset(this.source, asset);
          if (floorId) this.openFloor(floorId, { keepSelection: true, silent: true });
        }
      } else if (this.app.explorerSelection) {
        this.selectedId = this.app.explorerSelection;
      }
      if (!this.activeSiteId && this.activeFloorId) {
        const floor = Engine.floorById(this.source, this.activeFloorId);
        if (floor) this.activeSiteId = floor.site;
      }
      // The tree opens with the first site that has buildings, so its floors
      // are one glance away instead of hidden behind a collapsed row.
      if (!this.openSiteId) {
        const first = this.tree.find((item) => item.buildings && item.buildings.length);
        this.openSiteId = this.activeSiteId || (first ? first.id : '');
      }
      if (!this.openBuildingId) {
        const floor = this.activeFloorId ? Engine.floorById(this.source, this.activeFloorId) : null;
        const site = this.tree.find((item) => item.id === this.openSiteId);
        const building = floor && floor.building
          ? floor.building
          : (site && site.buildings[0] ? site.buildings[0].id : '');
        if (building) this.openBuildingId = building;
      }
      this.$nextTick(() => {
        this.initMap();
        this.loadFloorPlan(this.activeFloorId);
        this.loadAssetDetail(this.selectedId);
      });
      window.addEventListener('asset-theme-change', this.applyMapColors);
      window.addEventListener('resize', this.syncScreen);
      if (typeof window.ResizeObserver === 'function' && this.$refs.stage) {
        this.resizeObserver = new window.ResizeObserver(() => this.syncScreen());
        this.resizeObserver.observe(this.$refs.stage);
      }
    },
    beforeUnmount() {
      window.removeEventListener('asset-theme-change', this.applyMapColors);
      window.removeEventListener('resize', this.syncScreen);
      window.removeEventListener('pointermove', this.onMarkerMove);
      window.removeEventListener('pointerup', this.onMarkerUp);
      if (this.resizeObserver) this.resizeObserver.disconnect();
      clearTimeout(this.mapTimer);
      if (this.syncFrame) window.cancelAnimationFrame(this.syncFrame);
      if (this.expandFrame) window.cancelAnimationFrame(this.expandFrame);
      this.lockPageScroll(false);
      if (this.map) {
        this.map.remove();
        this.map = null;
      }
      this.releaseFloorPlan();
      this.releaseAssetDetail();
    },
    methods: Object.assign({}, FloorLogic.methods, {
      mapColors() {
        const root = document.documentElement;
        const dark = !!root && root.getAttribute('data-theme') === 'dark';
        return dark
          ? { bg: '#081a22', country: '#0f2831', region: '#123038', line: '#2c4a52', regionLine: '#3a5b62', detail: '#17393f' }
          : { bg: '#eef5f3', country: '#e3edea', region: '#f8fbfa', line: '#c2d5d1', regionLine: '#a6c2bd', detail: '#eaf3f0' };
      },
      mapStyle() {
        const colors = this.mapColors();
        const prefs = this.maps.prefs;
        return {
          version: 8,
          sources: {
            base: { type: 'geojson', data: 'assets/geo/basemap.geojson' }
          },
          layers: [
            { id: 'infra-bg', type: 'background', paint: { 'background-color': colors.bg } },
            {
              id: 'infra-country-fill', type: 'fill', source: 'base',
              filter: ['==', ['get', 'kind'], 'country'],
              paint: { 'fill-color': colors.country }
            },
            {
              id: 'infra-region-fill', type: 'fill', source: 'base',
              filter: ['==', ['get', 'kind'], 'region'],
              paint: { 'fill-color': colors.region, 'fill-opacity': prefs.base === 'detalle' ? 1 : 0.6 }
            },
            {
              id: 'infra-region-line', type: 'line', source: 'base',
              filter: ['==', ['get', 'kind'], 'region'],
              paint: { 'line-color': colors.regionLine, 'line-width': 0.8, 'line-dasharray': [3, 3], 'line-opacity': prefs.base === 'detalle' ? 0.9 : 0.5 }
            },
            {
              id: 'infra-country-line', type: 'line', source: 'base',
              filter: ['==', ['get', 'kind'], 'country'],
              paint: { 'line-color': colors.line, 'line-width': 1.6 }
            }
          ]
        };
      },
      initMap() {
        if (this.map || !this.$refs.mapCanvas) return;
        if (!window.maplibregl) {
          loadMapLibre().then(() => this.initMap(), () => { this.mapError = tr('ui.map.error.engine'); });
          return;
        }
        if (typeof window.maplibregl.supported === 'function' && !window.maplibregl.supported()) {
          this.mapError = tr('ui.map.error.webgl');
          return;
        }
        // Recent MapLibre builds no longer expose supported(); probing for a
        // WebGL context here is what keeps a browser without it from sitting on
        // "Cargando el mapa…" for ten seconds before saying anything.
        const probe = document.createElement('canvas');
        const context = probe.getContext('webgl2') || probe.getContext('webgl');
        if (!context) {
          this.mapError = tr('ui.map.error.webgl');
          return;
        }
        try {
          this.map = new window.maplibregl.Map({
            container: this.$refs.mapCanvas,
            style: this.mapStyle(),
            center: [this.maps.prefs.center.lng, this.maps.prefs.center.lat],
            zoom: this.maps.prefs.zoom,
            minZoom: 4,
            maxZoom: 12,
            dragRotate: false,
            pitchWithRotate: false,
            attributionControl: false,
            fadeDuration: 0
          });
        } catch (error) {
          this.mapError = tr('ui.map.error.init');
          return;
        }
        // A canvas that never reaches `load` used to stay silently empty with a
        // 0 % zoom label. The map is only one way to reach a site, so the timeout
        // says so and offers a retry instead of pretending the layer loaded.
        clearTimeout(this.mapTimer);
        this.mapTimer = setTimeout(() => {
          if (!this.mapReady && !this.mapError) this.mapError = tr('ui.map.error.timeout');
        }, 6000);
        this.map.on('load', () => {
          clearTimeout(this.mapTimer);
          this.mapReady = true;
          this.mapError = '';
          this.mapZoom = this.map.getZoom();
          this.syncScreen();
          // A camera the person never moved is still the country-wide default,
          // and there every site fell inside one cluster. Fit the sites on the
          // first open; a camera the person moved is kept as it is.
          const defaults = Data.prefs || {};
          const camera = this.maps.prefs;
          const untouched = defaults.center && Math.abs(camera.zoom - defaults.zoom) < 0.01
            && Math.abs(camera.center.lat - defaults.center.lat) < 0.001
            && Math.abs(camera.center.lng - defaults.center.lng) < 0.001;
          // A camera saved on a wide screen can leave every site outside a
          // phone-sized stage. Fit whenever no site is in view, not only when
          // the camera is still the factory default.
          const view = this.map.getBounds();
          const inView = this.sitePoints.some((point) => view.contains([point.lng, point.lat]));
          if (!this.activeSiteId && (!inView || untouched)) { this.pendingFit = true; this.fitSites(); }
          this.focusActiveSite(false);
        });
        this.map.on('error', (event) => {
          if (!this.mapReady && !this.mapError) this.mapError = tr(event && event.error ? 'ui.map.error.base' : 'ui.map.error.render');
        });
        this.map.on('move', this.syncScreen);
        this.map.on('zoom', () => { this.mapZoom = this.map.getZoom(); });
        this.map.on('moveend', () => {
          const center = this.map.getCenter();
          Engine.setPrefs(this.app, {
            zoom: Math.round(this.map.getZoom() * 100) / 100,
            center: { lat: center.lat, lng: center.lng }
          });
        });
      },
      retryMap() {
        clearTimeout(this.mapTimer);
        if (this.map) {
          try { this.map.remove(); } catch (error) { /* already gone */ }
          this.map = null;
        }
        this.mapReady = false;
        this.mapError = '';
        this.$nextTick(() => this.initMap());
      },
      mapCameraDuration() {
        return this.reduced || !this.prefs.animations ? 0 : 620;
      },
      applyMapColors() {
        if (!this.map || !this.mapReady) return;
        const colors = this.mapColors();
        try {
          this.map.setPaintProperty('infra-bg', 'background-color', colors.bg);
          this.map.setPaintProperty('infra-country-fill', 'fill-color', colors.country);
          this.map.setPaintProperty('infra-region-fill', 'fill-color', colors.region);
          this.map.setPaintProperty('infra-region-fill', 'fill-opacity', this.prefs.base === 'detalle' ? 1 : 0.6);
          this.map.setPaintProperty('infra-region-line', 'line-color', colors.regionLine);
          this.map.setPaintProperty('infra-region-line', 'line-opacity', this.prefs.base === 'detalle' ? 0.9 : 0.5);
          this.map.setPaintProperty('infra-country-line', 'line-color', colors.line);
        } catch (error) {
          // Style not ready yet; the next theme event retries.
        }
      },
      scheduleSync() {
        if (!this.map) return;
        if (this.syncFrame) return;
        this.syncFrame = window.requestAnimationFrame(() => {
          this.syncFrame = 0;
          this.syncScreen();
        });
      },
      syncScreen() {
        const stage = this.$refs.stage;
        if (stage) {
          const rect = stage.getBoundingClientRect();
          if (rect.width && rect.height) this.stageSize = { w: Math.round(rect.width), h: Math.round(rect.height) };
        }
        if (!this.map || !this.mapReady) {
          this.screenClusters = [];
          return;
        }
        const clusters = Engine.clusterPoints(this.sitePoints.map((point) => {
          const projected = this.map.project([point.lng, point.lat]);
          return { id: point.id, x: projected.x, y: projected.y, point: point };
        }), this.prefs.clusters ? 74 : 1);

        this.screenClusters = clusters.map((cluster) => {
          const points = cluster.points.map((item) => item.point);
          return {
            id: cluster.id,
            x: cluster.x,
            y: cluster.y,
            count: points.reduce((sum, point) => sum + point.count, 0),
            sites: points,
            title: points.length === 1 ? points[0].site.label : tr('ui.map.cluster.sites', { count: points.length }),
            empty: points.every((point) => !point.count)
          };
        });

        this.screenLabels = this.prefs.labels ? (this.maps.labels || []).map((label) => {
          const projected = this.map.project([label.lng, label.lat]);
          return { name: label.name, kind: label.kind, x: projected.x, y: projected.y };
        }).filter((label) => label.x > -40 && label.y > -20) : [];
      },
      activateCluster(cluster) {
        if (cluster.sites.length > 1) {
          const bounds = new window.maplibregl.LngLatBounds();
          cluster.sites.forEach((point) => bounds.extend([point.lng, point.lat]));
          this.map.fitBounds(bounds, { padding: this.fitPadding(), maxZoom: 11, duration: this.mapCameraDuration() });
          this.announce = tr('ui.map.announce.cluster', { count: cluster.sites.length });
          return;
        }
        this.selectSite(cluster.sites[0].id);
      },
      // The phone canvas is short and keeps its control stack on the right edge:
      // symmetric 90px padding left the site pills under those controls.
      fitPadding() {
        return window.matchMedia('(max-width: 720px)').matches
          ? { top: 24, right: 110, bottom: 24, left: 24 }
          : 90;
      },
      zoomMap(factor) {
        if (!this.map) return;
        this.map.easeTo({ zoom: this.map.getZoom() * factor, duration: this.mapCameraDuration() });
      },
      fitSites() {
        if (!this.map || !this.sitePoints.length) return;
        const bounds = new window.maplibregl.LngLatBounds();
        this.sitePoints.forEach((point) => bounds.extend([point.lng, point.lat]));
        this.map.fitBounds(bounds, { padding: this.fitPadding(), maxZoom: 11, duration: this.mapCameraDuration() });
        this.pendingFit = false;
      },
      focusActiveSite(animate) {
        if (!this.map || !this.activeSiteGeo || !this.activeSiteId) return;
        this.map.easeTo({
          center: [this.activeSiteGeo.lng, this.activeSiteGeo.lat],
          zoom: Math.max(this.map.getZoom(), 9.2),
          duration: animate === false ? 0 : this.mapCameraDuration()
        });
      },
      toggleBase() {
        Engine.setPrefs(this.app, { base: this.prefs.base === 'detalle' ? 'esquema' : 'detalle' });
        this.announce = tr('ui.map.announce.base', { base: this.prefs.base === 'detalle' ? tr('ui.map.announce.base_detail') : tr('ui.map.announce.base_schema') });
      },
      // ----------------------------------------------------------- expanded,
      // The expanded canvas is a layout state of this mounted component. MapLibre
      // and the floor map are only resized, never re-created, so filters,
      // selection and camera stay exactly where the user left them.
      toggleExpand() {
        this.expanded = !this.expanded;
        this.lockPageScroll(this.expanded);
        this.resizeMaps();
      },
      collapseExpand() {
        if (!this.expanded) return;
        this.expanded = false;
        this.lockPageScroll(false);
        this.resizeMaps();
      },
      onStageKeydown(event) {
        if (!event || event.key !== 'Escape' || !this.expanded) return;
        event.preventDefault();
        this.collapseExpand();
        const trigger = this.$refs.expandToggle;
        if (trigger && typeof trigger.focus === 'function') trigger.focus();
      },
      lockPageScroll(locked) {
        const body = typeof document !== 'undefined' ? document.body : null;
        if (!body || !body.classList) return;
        body.classList.toggle('map-workspace-expanded', !!locked);
      },
      resizeMaps() {
        this.$nextTick(() => {
          this.resizeMountedMaps();
          if (this.expandFrame) window.cancelAnimationFrame(this.expandFrame);
          this.expandFrame = window.requestAnimationFrame(() => {
            this.expandFrame = 0;
            this.resizeMountedMaps();
          });
        });
      },
      resizeMountedMaps() {
        [this.map, this._floorMap].forEach((map) => {
          if (!map || typeof map.resize !== 'function') return;
          try {
            map.resize();
          } catch (error) {
            // A removed map instance has nothing left to resize.
          }
        });
      },
      // ------------------------------------------------------------ navigation,
      selectSite(siteId, options) {
        const site = Engine.siteById(this.app, siteId);
        if (!site) return;
        this.activeSiteId = siteId;
        this.openSiteId = siteId;
        this.level = 'geo';
        this.selectedRoom = '';
        if (!options || options.keepSelection !== true) this.selectedId = '';
        this.selectSiteBuildings(siteId);
        const geo = Engine.siteGeo(this.source, siteId);
        if (this.map && geo) {
          this.map.easeTo({
            center: [geo.lng, geo.lat],
            zoom: Math.max(this.map.getZoom(), 9.4),
            duration: this.mapCameraDuration()
          });
        }
        this.announce = tr('ui.map.announce.site_selected', { site: site.label, count: Engine.siteCount(this.app, this.filters, siteId) });
      },
      selectSiteBuildings(siteId) {
        const site = Engine.siteById(this.app, siteId);
        this.openSiteId = siteId;
        this.openBuildingId = '';
        const tree = this.tree.find((item) => item.id === siteId);
        if (tree && tree.buildings.length === 1) this.openBuildingId = tree.buildings[0].id;
      },
      toggleSite(siteId) {
        this.openSiteId = this.openSiteId === siteId ? '' : siteId;
      },
      toggleBuilding(buildingId) {
        this.openBuildingId = this.openBuildingId === buildingId ? '' : buildingId;
      },
      isSiteOpen(siteId) {
        return this.openSiteId === siteId;
      },
      isBuildingOpen(buildingId) {
        return this.openBuildingId === buildingId;
      },
      openAsset(id) {
        const asset = (this.source.assets || []).find((item) => item.id === id);
        if (asset) this.app.openAsset(asset);
      },
      applyFocus(value) {
        if (!value || this.selectedId === value) {
          this.focusPending = '';
          return false;
        }
        const asset = (this.source.assets || []).find((item) => item.id === value);
        if (!asset) return false;
        this.focusPending = '';
        this.selectedId = asset.id;
        const floorId = Engine.floorOfAsset(this.source, asset);
        if (floorId) this.openFloor(floorId, { keepSelection: true });
        return true;
      },

      selectAsset(id) {
        const asset = (this.source.assets || []).find((item) => item.id === id);
        if (!asset) return;
        this.selectedId = id;
        this.selectedRoom = '';
        const floorId = Engine.floorOfAsset(this.source, asset);
        if (floorId && (this.level === 'floor' || this.activeFloorId === floorId)) {
          this.activeFloorId = floorId;
          this.activeSiteId = asset.site;
        }
        const category = this.app.categories.find((item) => item.id === asset.category);
        this.announce = asset.name + ', ' + (category ? category.label : asset.category) + ', ' + (this.app.sites.find((item) => item.id === asset.site) || {}).label + '.';
        this.infraMonitorSelect(id);
      },
      openGraph() {
        this.app.setHash(this.graphHref);
      },
      goToConfig() {
        this.layersOpen = false;
        this.app.goToConfig('mapas');
      },
      // --------------------------------------------------------------- filters,
      toggleList(list, value) {
        const index = list.indexOf(value);
        if (index === -1) list.push(value);
        else list.splice(index, 1);
      },
      clearFilters() {
        this.filters = { categories: [], sites: [], states: [], locations: [], search: '' };
        this.announce = tr('ui.map.announce.filters_reset');
      },
      siteCount(siteId) {
        return Engine.siteCount(this.app, this.filters, siteId);
      },
      // ------------------------------------------------------------- floor view,
      setPref(key, value) {
        const patch = {};
        patch[key] = value;
        Engine.setPrefs(this.app, patch);
      },
      iconFor(category) {
        return iconFor(category);
      },
      // --------------------------------------------------- authenticated plan,
      async loadFloorPlan(floorId) {
        if (!floorId || !this.serverMapMode) {
          this.releaseFloorPlan();
          return;
        }
        if (this._planFloor === floorId && (this.floorPlanState === 'loading' || this.floorPlanState === 'ready')) return;
        this.releaseFloorPlan();
        this._planFloor = floorId;
        const serial = this._planSerial;
        const controller = typeof window.AbortController === 'function' ? new window.AbortController() : null;
        this._planController = controller;
        this.floorPlanState = 'loading';
        this.floorPlanError = '';
        try {
          const location = encodeURIComponent(floorId);
          const signal = controller ? controller.signal : undefined;
          const meta = await window.AssetAccess.request(this, '/locations/' + location + '/plan/meta', { signal });
          if (serial !== this._planSerial) return;
          const blob = await window.AssetAccess.request(this, '/locations/' + location + '/plan', {
            responseType: 'blob',
            signal
          });
          if (serial !== this._planSerial) return;
          if (!blob || typeof blob.size !== 'number' || !blob.size) throw new Error(tr('ui.map.error.plan_empty'));
          this.floorPlanMeta = meta;
          this.floorPlanSrc = URL.createObjectURL(blob);
          this.floorPlanState = 'ready';
          this.floorPlanVisible = true;
          await this.$nextTick();
          if (serial === this._planSerial) this.mountFloorMap();
        } catch (error) {
          if (serial !== this._planSerial) return;
          if (error && error.name === 'AbortError') return;
          this.floorPlanState = error && error.status === 404 ? 'empty' : 'error';
          this.floorPlanError = (error && error.message) || tr('ui.map.error.plan_load');
        }
      },
      releaseFloorPlan() {
        this._planSerial = (this._planSerial || 0) + 1;
        if (this._planController) {
          this._planController.abort();
          this._planController = null;
        }
        this.destroyFloorMap();
        if (this.floorPlanSrc) URL.revokeObjectURL(this.floorPlanSrc);
        this.floorPlanSrc = '';
        this.floorPlanMeta = null;
        this.floorPlanState = 'idle';
        this.floorPlanError = '';
        this.floorPlanVisible = true;
        this.floorViewport = null;
        this._planFloor = '';
        this._floorFitZoom = null;
      },
      destroyFloorMap() {
        if (!this._floorMap) return;
        try { this._floorMap.remove(); } catch (error) { /* already gone */ }
        this._floorMap = null;
        this._floorMapReady = false;
      },
      mountFloorMap() {
        const canvas = this.$refs.floorCanvas;
        if (!canvas || !this.floorPlanSrc) return;
        if (!window.maplibregl) {
          loadMapLibre().then(() => this.mountFloorMap(), () => {
            this.floorPlanState = 'error';
            this.floorPlanError = tr('ui.map.error.maplibre');
          });
          return;
        }
        this.destroyFloorMap();
        const map = new window.maplibregl.Map({
          container: canvas,
          style: {
            version: 8,
            sources: {},
            layers: [{ id: 'floor-background', type: 'background', paint: { 'background-color': this.mapColors().bg } }]
          },
          bounds: [[0, 0], [Engine.PLAN_W / Engine.PLAN_H, 1]],
          fitBoundsOptions: { padding: 0, duration: 0 },
          minZoom: 0,
          maxZoom: 16,
          dragRotate: false,
          pitchWithRotate: false,
          attributionControl: false,
          renderWorldCopies: false,
          fadeDuration: 0
        });
        this._floorMap = map;
        map.on('load', () => {
          if (this._floorMap !== map) return;
          try {
            map.addSource('floor-plan', {
              type: 'image',
              url: this.floorPlanSrc,
              // Synthetic plan pixels. MapLibre places the image by its four
              // corners; the original map coordinate system is untouched.
              coordinates: [
                [0, 1],
                [Engine.PLAN_W / Engine.PLAN_H, 1],
                [Engine.PLAN_W / Engine.PLAN_H, 0],
                [0, 0]
              ]
            });
            map.addLayer({
              id: 'floor-plan-layer',
              type: 'raster',
              source: 'floor-plan',
              paint: { 'raster-opacity': Number(this.prefs.planOpacity) || 1 }
            });
            this._floorMapReady = true;
            this.applyFloorPlanStyle();
            map.fitBounds([[0, 0], [Engine.PLAN_W / Engine.PLAN_H, 1]], { padding: 0, duration: 0 });
            this.syncFloorViewport();
          } catch (error) {
            this.floorPlanState = 'error';
            this.floorPlanError = tr('ui.map.error.plan_draw');
          }
        });
        map.on('move', this.syncFloorViewport);
        map.on('idle', () => {
          if (this._floorMap !== map) return;
          if (this._floorFitZoom === null) {
            this._floorFitZoom = map.getZoom();
            this.floorZoom = 1;
          }
        });
        map.on('error', () => {
          if (this._floorMap === map && !this._floorMapReady && this.floorPlanState === 'ready') {
            this.floorPlanError = tr('ui.map.error.plan_load');
          }
        });
      },
      syncFloorViewport() {
        const map = this._floorMap;
        if (!map || !this._floorMapReady) return;
        const topLeft = map.project([0, 1]);
        const bottomRight = map.project([Engine.PLAN_W / Engine.PLAN_H, 0]);
        const left = Math.min(topLeft.x, bottomRight.x);
        const top = Math.min(topLeft.y, bottomRight.y);
        const width = Math.abs(bottomRight.x - topLeft.x);
        const height = Math.abs(bottomRight.y - topLeft.y);
        if (!(width > 0 && height > 0)) return;
        this.floorViewport = { left, top, width, height };
        if (this._floorFitZoom !== null) {
          const ratio = Math.pow(2, map.getZoom() - this._floorFitZoom);
          this.floorZoom = Math.max(0.75, Math.min(3, Math.round(ratio * 100) / 100));
        }
      },
      applyFloorPlanStyle() {
        const map = this._floorMap;
        if (!map || !this._floorMapReady) return;
        const visible = this.prefs.showPlans !== false && this.floorPlanVisible;
        try {
          map.setLayoutProperty('floor-plan-layer', 'visibility', visible ? 'visible' : 'none');
          map.setPaintProperty('floor-plan-layer', 'raster-opacity', Math.max(0.2, Math.min(1, Number(this.prefs.planOpacity) || 1)));
        } catch (error) {
          // Layer not ready; the load callback applies the current state.
        }
      },
      floorPaperStyle() {
        return this.serverMapMode ? { width: '100%' } : { width: Math.round(this.floorZoom * 100) + '%' };
      },
      floorOverlayStyle() {
        if (!this.serverMapMode || !this.floorViewport) return null;
        return {
          left: this.floorViewport.left + 'px',
          top: this.floorViewport.top + 'px',
          width: this.floorViewport.width + 'px',
          height: this.floorViewport.height + 'px'
        };
      },
      floorTop(value) {
        return this.percentY(Number(value) || 0);
      },
      floorMeta(count, placed) {
        return count + ' ' + tr('ui.map.meta.assets', count) + ' · ' +
          placed + ' ' + tr('ui.map.meta.positioned', placed);
      },
      togglePlan(plan) {
        if (!this.serverMapMode) {
          FloorLogic.methods.togglePlan.call(this, plan);
          return;
        }
        this.floorPlanVisible = !this.floorPlanVisible;
        this.applyFloorPlanStyle();
        this.announce = this.floorPlanVisible ? tr('ui.map.announce.plan_visible', { name: plan.name || '' }) : tr('ui.map.announce.plan_hidden', { name: plan.name || '' });
      },
      setPlanOpacity(value) {
        if (!this.serverMapMode) {
          FloorLogic.methods.setPlanOpacity.call(this, value);
          return;
        }
        const opacity = Math.max(0.2, Math.min(1, Number(value) || 1));
        Engine.setPrefs(this.app, { planOpacity: opacity });
        this.applyFloorPlanStyle();
      },
      openPlan(planId) {
        if (!this.serverMapMode) {
          FloorLogic.methods.openPlan.call(this, planId);
          return;
        }
        const plan = this.availablePlans.find((item) => item.id === planId);
        if (plan) this.openFloor(plan.floor);
      },
      zoomFloor(factor) {
        if (!this.serverMapMode || !this._floorMap) {
          FloorLogic.methods.zoomFloor.call(this, factor);
          return;
        }
        if (factor > 1) this._floorMap.zoomIn({ duration: this.reduced ? 0 : 180 });
        else this._floorMap.zoomOut({ duration: this.reduced ? 0 : 180 });
      },
      resetFloorZoom() {
        if (!this.serverMapMode || !this._floorMap) {
          FloorLogic.methods.resetFloorZoom.call(this);
          return;
        }
        this._floorFitZoom = null;
        this._floorMap.fitBounds([[0, 0], [Engine.PLAN_W / Engine.PLAN_H, 1]], { padding: 0, duration: 0 });
        this.floorZoom = 1;
        this.syncFloorViewport();
      },
      // ----------------------------------------------------- selected detail,
      async loadAssetDetail(assetId) {
        if (!assetId || !this.serverMapMode) {
          this.releaseAssetDetail();
          return;
        }
        if (this.selectedDetail && this.selectedDetail.id === assetId) return;
        this.releaseAssetDetail();
        const serial = (this._assetSerial = (this._assetSerial || 0) + 1);
        const controller = typeof window.AbortController === 'function' ? new window.AbortController() : null;
        this._assetController = controller;
        try {
          const payload = await window.AssetAccess.request(this, '/assets/' + encodeURIComponent(assetId), {
            signal: controller ? controller.signal : undefined
          });
          if (serial !== this._assetSerial || this.selectedId !== assetId) return;
          this.selectedDetail = payload && payload.id === assetId ? payload : null;
        } catch (error) {
          if (serial !== this._assetSerial) return;
          this.selectedDetail = null;
        }
      },
      releaseAssetDetail() {
        this._assetSerial = (this._assetSerial || 0) + 1;
        if (this._assetController) {
          this._assetController.abort();
          this._assetController = null;
        }
        this.selectedDetail = null;
      },
      categoryLabel(id) {
        const category = this.app.categories.find((item) => item.id === id);
        return category ? category.label : id;
      },
      siteLabel(id) {
        const site = Engine.siteById(this.app, id);
        return site ? site.label : id;
      },
      statusTone(asset) {
        return asset && asset.statusTone ? 'tone tone--' + asset.statusTone : 'tone';
      },
      // Inventory status is administrative state, never device reachability. The
      // server catalog is the authority for its label: a custom or renamed status
      // keeps the configured text, and only the four built-in ids fall back to the
      // shared catalog. An unknown id is shown as stored instead of invented.
      statusLabel(asset) {
        const status = asset && asset.status ? String(asset.status) : '';
        if (!status) return '';
        const admin = (this.app && this.app.assetAdmin) || null;
        const configured = admin && Array.isArray(admin.statuses) ? admin.statuses : [];
        const match = configured.find((entry) => entry && (entry.id === status || entry.label === status));
        if (match && match.label) return match.label;
        const key = 'ui.inventory.status.' + status;
        const runtime = typeof window !== 'undefined' ? window.ItsmI18n : null;
        if (runtime && typeof runtime.te === 'function' && runtime.te(key)) return tr(key);
        return status;
      },
      progressWidth(count) {
        const total = Math.max(1, this.counts.total);
        return Math.max(4, Math.round((count / total) * 100));
      }
    }),
    template: `
      <div class="map-page" :class="{ 'is-expanded': expanded }" data-od-id="infra-explorer">
        <header class="map-page__head">
          <div class="map-page__titles">
            <p class="eyebrow">{{ $t('ui.map.explorer.eyebrow') }}</p>
            <h1 id="infra-title">{{ $t('ui.map.explorer.title') }}</h1>
            <p class="map-page__meta mono">
              <template v-for="(part, index) in metaParts" :key="part">
                <span class="map-page__meta-part">{{ part }}</span><span v-if="index < metaParts.length - 1" class="map-page__meta-sep" aria-hidden="true"> · </span>
              </template>
            </p>
          </div>
          <nav class="infra-tabs" :aria-label="$t('ui.map.aria.view_mode')">
            <a class="infra-tab is-active" href="#/infra/mapa" aria-current="page">
              <app-icon name="map-pin"></app-icon> {{ $t('ui.map.tab.map') }}
            </a>
            <a class="infra-tab" :href="graphHref">
              <app-icon name="network"></app-icon> {{ $t('ui.map.tab.graph') }}
            </a>
          </nav>
        </header>

        <div class="map-toolbar-wrap">
        <div class="map-toolbar" data-od-id="map-toolbar">
          <label class="map-search">
            <app-icon name="search"></app-icon>
            <input type="search" v-model="filters.search" :placeholder="$t('ui.map.aria.search_placeholder')"
                   :aria-label="$t('ui.map.aria.search')">
          </label>
          <div class="map-toolbar__actions">
            <button type="button" class="btn btn--ghost btn--small" :aria-expanded="filtersOpen ? 'true' : 'false'"
                    data-od-id="map-filters-toggle" @click="filtersOpen = !filtersOpen">
              <app-icon name="sliders"></app-icon> {{ $t('ui.map.toolbar.filters') }}
              <span v-if="activeFilterCount" class="map-badge mono">{{ activeFilterCount }}</span>
            </button>
            <button type="button" class="btn btn--ghost btn--small" :aria-expanded="layersOpen ? 'true' : 'false'"
                    data-od-id="map-layers-toggle" @click="layersOpen = !layersOpen">
              <app-icon name="layers"></app-icon> {{ $t('ui.map.toolbar.layers') }}
            </button>
            <button v-if="level === 'floor'" type="button" class="btn btn--secondary btn--small"
                    data-od-id="map-back-geo" @click="backToGeo">
              <app-icon name="map-pin"></app-icon> {{ $t('ui.map.filter.back') }}
            </button>
          </div>
        </div>

        <section v-if="filtersOpen" class="map-filters" data-od-id="map-filters" :aria-label="$t('ui.map.aria.filters')">
          <fieldset class="graph-filter-group">
            <legend>{{ $t('ui.map.filter.category') }}</legend>
            <label v-for="category in categories" :key="category.id" class="graph-check">
              <input type="checkbox" :checked="filters.categories.includes(category.id)"
                     @change="toggleList(filters.categories, category.id)">
              <span>{{ category.label }}</span>
            </label>
          </fieldset>
          <fieldset class="graph-filter-group">
            <legend>{{ $t('ui.map.filter.site') }}</legend>
            <label v-for="site in sites" :key="site.id" class="graph-check">
              <input type="checkbox" :checked="filters.sites.includes(site.id)"
                     @change="toggleList(filters.sites, site.id)">
              <span>{{ site.label }}</span>
            </label>
          </fieldset>
          <fieldset class="graph-filter-group">
            <legend>{{ $t('ui.map.filter.state') }}</legend>
            <label v-for="status in statuses" :key="status" class="graph-check">
              <input type="checkbox" :checked="filters.states.includes(status) || filters.states.includes((app.assetAdmin.statuses.find(s=>s.label===status)||{}).id)"
                     @change="toggleList(filters.states, (app.assetAdmin.statuses.find(s=>s.label===status)||{}).id || status)">
              <span>{{ status }}</span>
            </label>
          </fieldset>
          <div class="map-filters__foot">
            <label class="map-check">
              <input type="checkbox" :checked="prefs.showRetired" @change="setPref('showRetired', $event.target.checked)">
              <span>{{ $t('ui.map.filter.show_retired') }}</span>
            </label>
            <button type="button" class="text-button" @click="clearFilters">{{ $t('ui.map.filter.clear') }}</button>
          </div>
        </section>

        <section v-if="layersOpen" class="map-popover" data-od-id="map-layers" :aria-label="$t('ui.map.aria.layers')">
          <header class="map-popover__head">
            <h2>{{ $t('ui.map.layers.title') }}</h2>
            <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.close_layers')" @click="layersOpen = false">
              <app-icon name="close"></app-icon>
            </button>
          </header>
          <div class="map-popover__body">
            <fieldset class="map-layers__group">
              <legend>{{ $t('ui.map.layers.base') }}</legend>
              <label class="map-radio">
                <input type="radio" name="map-base" value="esquema" :checked="prefs.base === 'esquema'"
                       @change="setPref('base', 'esquema')">
                <span>{{ $t('ui.map.layers.schema') }}</span>
              </label>
              <label class="map-radio">
                <input type="radio" name="map-base" value="detalle" :checked="prefs.base === 'detalle'"
                       @change="setPref('base', 'detalle')">
                <span>{{ $t('ui.map.layers.detail') }}</span>
              </label>
            </fieldset>
            <label class="map-check">
              <input type="checkbox" :checked="prefs.labels !== false" @change="setPref('labels', $event.target.checked)">
              <span>{{ $t('ui.map.layers.city_labels') }}</span>
            </label>
            <label class="map-check">
              <input type="checkbox" :checked="prefs.clusters !== false" @change="setPref('clusters', $event.target.checked)">
              <span>{{ $t('ui.map.layers.clusters') }}</span>
            </label>
            <label class="map-check">
              <input type="checkbox" :checked="prefs.showPlans !== false" @change="setPref('showPlans', $event.target.checked)">
              <span>{{ $t('ui.map.layers.floor_plans') }}</span>
            </label>
            <label class="map-check">
              <input type="checkbox" :checked="prefs.animations !== false" @change="setPref('animations', $event.target.checked)">
              <span>{{ $t('ui.map.layers.animations') }}</span>
            </label>
            <label class="map-range">
              <span>{{ $t('ui.map.layers.opacity') }} <span class="mono">{{ Math.round(prefs.planOpacity * 100) }}%</span></span>
              <input type="range" min="0.2" max="1" step="0.05" :value="prefs.planOpacity" @input="setPlanOpacity($event.target.value)">
            </label>
            <h3 class="map-popover__subhead">{{ $t('ui.map.layers.available') }}</h3>
            <ul class="map-plan-list">
              <li v-for="plan in availablePlans" :key="plan.id" class="map-plan-list__row">
                <label class="map-check">
                  <input type="checkbox" :checked="plan.visible" @change="togglePlan(plan)">
                  <span>{{ plan.name }}</span>
                </label>
                <span class="mono map-plan-list__floor">{{ floorLabel(plan.floor) }}</span>
                <button type="button" class="text-button" @click="openPlan(plan.id)">{{ $t('ui.map.action.open') }}</button>
              </li>
            </ul>
            <button type="button" class="btn btn--secondary btn--small map-popover__cta" @click="goToConfig">
              <app-icon name="sliders"></app-icon> {{ $t('ui.map.layers.manage') }}
            </button>
          </div>
        </section>

        </div>

        <div class="map-layout" :class="'map-layout--' + level">
          <aside class="map-tree" data-od-id="map-locations" :aria-label="$t('ui.map.aria.locations')">
            <header class="map-tree__head">
              <h2>{{ $t('ui.map.tree.locations') }}</h2>
              <span class="mono">{{ counts.sites }} {{ $t('ui.map.meta.sites', counts.sites) }} · {{ counts.floors }} {{ $t('ui.map.meta.floors', counts.floors) }}</span>
            </header>
            <ul class="loc-tree">
              <li v-for="site in tree" :key="site.id" class="loc-tree__site">
                <div class="loc-tree__row" :class="{ 'is-active': activeSiteId === site.id }">
                  <button type="button" class="loc-tree__toggle" :aria-expanded="isSiteOpen(site.id) ? 'true' : 'false'"
                          :aria-label="$t('ui.map.aria.expand_site', { site: site.name })" @click="toggleSite(site.id)">
                    <app-icon :name="isSiteOpen(site.id) ? 'chevron-down' : 'chevron-right'"></app-icon>
                  </button>
                  <button type="button" class="loc-tree__label" @click="selectSite(site.id)">
                    <span class="loc-tree__dot" aria-hidden="true"></span>
                    <span class="loc-tree__name">{{ site.name }}</span>
                    <span class="mono loc-tree__count">{{ site.count }}</span>
                  </button>
                </div>
                <ul v-if="isSiteOpen(site.id)" class="loc-tree__buildings">
                  <li v-for="building in site.buildings" :key="building.id">
                    <button type="button" class="loc-tree__building" :aria-expanded="isBuildingOpen(building.id) ? 'true' : 'false'"
                            @click="toggleBuilding(building.id)">
                      <app-icon :name="isBuildingOpen(building.id) ? 'chevron-down' : 'chevron-right'"></app-icon>
                      <app-icon name="building"></app-icon>
                      <span>{{ building.name }}</span>
                      <span class="mono loc-tree__count">{{ building.count }}</span>
                    </button>
                    <ul v-if="isBuildingOpen(building.id)" class="loc-tree__floors">
                      <li v-for="floor in building.floors" :key="floor.id">
                        <button type="button" class="loc-tree__floor" :class="{ 'is-active': activeFloorId === floor.id }"
                                :aria-current="activeFloorId === floor.id ? 'true' : null" @click="openFloor(floor.id)">
                          <span class="loc-tree__floor-name">{{ floor.name }}</span>
                          <span v-if="floor.plan" class="loc-tree__plan" :title="$t('ui.map.aria.plan_available')">
                            <app-icon name="layers"></app-icon>
                          </span>
                          <span class="mono loc-tree__count">{{ floor.count }}</span>
                        </button>
                        <ul v-if="activeFloorId === floor.id" class="loc-tree__rooms">
                          <li v-for="room in floor.rooms" :key="room.id">
                            <button type="button" class="loc-tree__room" :class="{ 'is-active': selectedRoom === room.id }"
                                    @click="selectRoom(room.id, floor.id)">
                              <span>{{ room.name }}</span>
                              <span class="mono loc-tree__count">{{ room.count }}</span>
                            </button>
                          </li>
                        </ul>
                      </li>
                    </ul>
                  </li>
                </ul>
              </li>
            </ul>
            <p class="map-tree__foot">{{ $t('ui.map.tree.rooms_note') }}</p>
          </aside>

          <div ref="stage" class="map-stage-wrap" :class="{ 'is-expanded': expanded }" @keydown="onStageKeydown">
            <button ref="expandToggle" type="button" class="icon-button map-expand-toggle"
                    data-od-id="map-expand" :aria-pressed="expanded ? 'true' : 'false'"
                    :aria-label="expanded ? $t('ui.map.aria.collapse_canvas') : $t('ui.map.aria.expand_canvas')"
                    @click="toggleExpand">
              <app-icon :name="expanded ? 'chevron-down' : 'arrow-up-right'"></app-icon>
            </button>
            <div v-show="level === 'geo'" class="map-stage" data-od-id="map-geo">
              <div ref="mapCanvas" class="map-canvas" role="application"
                   :aria-label="$t('ui.map.aria.map_canvas')"></div>
              <div v-if="!mapReady && !mapError && sitePoints.length" class="map-preview" aria-hidden="true">
                <span v-for="cluster in previewClusters" :key="'preview-' + cluster.id" class="map-preview__marker"
                      :style="{ left: cluster.x + 'px', top: cluster.y + 'px' }">
                  <span class="map-preview__dot"></span>
                  <span class="map-preview__count mono">{{ cluster.count }}</span>
                  <span class="map-preview__label">{{ cluster.title }}</span>
                </span>
                <span class="map-preview__note">{{ $t('ui.map.preview.loading') }}</span>
              </div>
              <!-- Without a canvas the sites still have to be somewhere: the
                   projected chips would land under the error card. The fallback
                   lists them at the foot of the stage, clear of the notice. -->
              <div v-if="mapError && previewClusters.length" class="map-fallback" aria-hidden="true">
                <span v-for="cluster in previewClusters" :key="'fallback-' + cluster.id" class="map-preview__marker">
                  <span class="map-preview__dot"></span>
                  <span class="map-preview__count mono">{{ cluster.count }}</span>
                  <span class="map-preview__label">{{ cluster.title }}</span>
                </span>
              </div>
              <div class="map-overlay" aria-hidden="true">
                <span v-for="label in screenLabels" :key="'label-' + label.name + label.kind"
                      class="map-label" :class="'map-label--' + label.kind"
                      :style="{ left: label.x + 'px', top: label.y + 'px' }">{{ label.name }}</span>
                <button v-for="cluster in screenClusters" :key="cluster.id" type="button"
                        class="map-marker" :class="{ 'is-empty': cluster.empty, 'is-cluster': cluster.sites.length > 1, 'is-selected': activeSiteId && cluster.sites.length === 1 && cluster.sites[0].id === activeSiteId }"
                        :style="{ left: cluster.x + 'px', top: cluster.y + 'px' }"
                        :aria-label="$t('ui.map.aria.cluster', { title: cluster.title, count: cluster.count })"
                        @click="activateCluster(cluster)">
                  <span class="map-marker__dot" aria-hidden="true"></span>
                  <span class="map-marker__body">
                    <span class="map-marker__count mono">{{ cluster.count }}</span>
                    <span class="map-marker__label">{{ cluster.title }}</span>
                  </span>
                </button>
              </div>
              <div class="map-controls" role="group" :aria-label="$t('ui.map.aria.map_controls')">
                <button type="button" class="icon-button" :disabled="!mapReady" :aria-label="$t('ui.map.aria.zoom_in')" @click="zoomMap(1.4)">
                  <app-icon name="plus"></app-icon>
                </button>
                <button type="button" class="icon-button" :disabled="!mapReady" :aria-label="$t('ui.map.aria.zoom_out')" @click="zoomMap(0.7)">
                  <app-icon name="minus"></app-icon>
                </button>
                <span v-if="mapReady" class="map-controls__value mono">{{ mapZoomLabel }}</span>
                <button type="button" class="icon-button" :disabled="!mapReady" :aria-label="$t('ui.map.aria.fit_sites')" @click="fitSites">
                  <app-icon name="grid"></app-icon>
                </button>
                <button type="button" class="icon-button map-controls__base" :aria-pressed="prefs.base === 'detalle' ? 'true' : 'false'"
                        :aria-label="$t('ui.map.aria.toggle_base')" @click="toggleBase">
                  <app-icon name="layers"></app-icon>
                </button>
              </div>
              <p v-if="mapReady && legend.length" class="map-legend" :aria-label="$t('ui.map.aria.legend')">
                <span v-for="item in legend" :key="item.id" class="map-legend__item">
                  <span class="graph-swatch" :class="'graph-swatch--' + item.id" aria-hidden="true"></span>{{ item.label }}
                </span>
              </p>
              <p v-if="mapReady" class="map-attribution">{{ $t('ui.map.attribution') }}</p>
              <p v-if="!mapReady && !mapError" class="map-status" :class="{ 'map-status--quiet': sitePoints.length }" role="status" aria-live="polite">
                <span class="noc-spinner" aria-hidden="true"></span>{{ $t('ui.map.state.loading') }}
              </p>
              <div v-if="mapError" class="map-error" role="alert">
                <app-icon name="alert"></app-icon>
                <p>{{ mapError }} {{ $t('ui.map.error.sites_still_available') }}</p>
                <button type="button" class="btn btn--secondary btn--small" @click="retryMap">{{ $t('ui.map.action.retry') }}</button>
              </div>
              <p v-if="!sitePoints.length && !mapSourceLoading && !mapSourceFailed" class="map-empty">{{ $t('ui.map.empty.no_sites') }}</p>
              <a v-if="!sitePoints.length && !mapSourceLoading && !mapSourceFailed && canEdit" class="text-button" href="#/configuracion/sedes">{{ $t('ui.map.empty.add_site') }}</a>
            </div>

            <div v-show="level === 'floor'" class="map-stage map-stage--floor" data-od-id="map-floor">
              <header class="floor-head">
                <div>
                  <p class="eyebrow">{{ floorContext.siteName }} · {{ floorContext.buildingName }}</p>
                  <h2>{{ floorContext.floorName }}</h2>
                </div>
                <p class="mono floor-head__meta">
                  {{ floorMeta(floorView ? floorView.count : 0, floorView ? floorView.placedCount : 0) }}
                </p>
              </header>
              <!-- The stage body owns the floating controls and legend, so they
                   can never sit over the loose-group panel below them. -->
              <div class="floor-stage-body">
              <div class="floor-scroll">
                <div ref="paper" class="floor-paper" :style="floorPaperStyle">
                  <template v-if="serverMapMode">
                    <div ref="floorCanvas" class="floor-map" aria-hidden="true"></div>
                    <div v-if="floorPlanState === 'loading'" class="floor-noplan" role="status">
                      <app-icon name="layers"></app-icon>
                      <p>{{ $t('ui.map.floor.loading') }}</p>
                    </div>
                    <div v-else-if="floorPlanState === 'empty'" class="floor-noplan">
                      <app-icon name="layers"></app-icon>
                      <p>{{ $t('ui.map.floor.no_plan') }}</p>
                    </div>
                    <div v-else-if="floorPlanState === 'error'" class="floor-noplan floor-noplan--error" role="alert">
                      <app-icon name="alert"></app-icon>
                      <p>{{ floorPlanError }}</p>
                      <button type="button" class="text-button" @click="loadFloorPlan(activeFloorId)">{{ $t('ui.map.action.retry') }}</button>
                    </div>
                  </template>
                  <img v-else-if="plan && prefs.showPlans !== false" :src="plan.src" class="floor-plan"
                       :alt="$t('ui.map.aria.plan_alt', { building: floorContext.buildingName, floor: floorContext.floorName })"
                       :style="{ opacity: plan.opacity }">
                  <div v-else-if="!serverMapMode" class="floor-noplan">
                    <app-icon name="layers"></app-icon>
                    <p>{{ $t('ui.map.floor.no_plan') }}</p>
                  </div>
                  <div class="floor-overlay" :class="{ 'floor-overlay--map': serverMapMode }" :style="floorOverlayStyle">
                    <button v-for="room in roomChips" :key="room.id" type="button" class="floor-room"
                            :class="{ 'is-active': selectedRoom === room.id }"
                            :style="{ left: percentX(room.x) + '%', top: floorTop(room.y) + '%' }"
                            :aria-label="$t('ui.map.aria.room_grouped', { room: room.name, count: room.count })"
                            @click="selectRoom(room.id, activeFloorId)">
                      <span class="floor-room__name">{{ room.name }}</span>
                      <span class="floor-room__count mono">+{{ room.count }}</span>
                    </button>
                    <button v-for="marker in floorMarkers" :key="marker.id" type="button"
                            class="floor-marker" :class="['floor-marker--' + marker.family, { 'is-selected': marker.selected, 'is-cluster': marker.count > 1 }]"
                            :style="{ left: percentX(marker.x) + '%', top: floorTop(marker.y) + '%' }"
                            :aria-label="marker.count > 1 ? $t('ui.map.aria.asset_grouped', { count: marker.count }) : $t('ui.map.aria.asset_label', { name: marker.asset.name, category: categoryLabel(marker.asset.category) })"
                            @pointerdown="startMarkerDrag(marker, $event)"
                            @keydown="startMarkerKey($event, marker)"
                            @click="marker.count > 1 ? zoomFloor(1.35) : selectAsset(marker.asset.id)">
                      <app-icon :name="marker.icon" class="floor-marker__icon"></app-icon>
                      <span v-if="marker.count > 1" class="floor-marker__count mono">{{ marker.count }}</span>
                      <span v-else class="floor-marker__code mono">{{ marker.asset.code }}</span>
                    </button>
                    <p v-if="floorView && !floorView.count" class="floor-empty">
                      {{ $t(floorEmptyMessage) }}
                    </p>
                  </div>
                </div>
              </div>
              <div class="floor-bottom">
              <div class="floor-controls" role="group" :aria-label="$t('ui.map.aria.floor_controls')">
                <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.zoom_floor_in')" @click="zoomFloor(1.25)">
                  <app-icon name="plus"></app-icon>
                </button>
                <span class="floor-controls__value mono">{{ Math.round(floorZoom * 100) }}%</span>
                <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.zoom_floor_out')" @click="zoomFloor(0.8)">
                  <app-icon name="minus"></app-icon>
                </button>
                <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.fit_floor')" @click="resetFloorZoom">
                  <app-icon name="grid"></app-icon>
                </button>
                <button v-if="plan" type="button" class="icon-button" :aria-pressed="plan.visible ? 'true' : 'false'"
                        :aria-label="$t('ui.map.aria.toggle_plan')" @click="togglePlan(plan)">
                  <app-icon name="eye"></app-icon>
                </button>
              </div>
              <p class="map-legend" :aria-label="$t('ui.map.aria.legend')">
                <span v-for="item in legend" :key="item.id" class="map-legend__item">
                  <span class="graph-swatch" :class="'graph-swatch--' + item.id" aria-hidden="true"></span>{{ item.label }}
                </span>
                <span class="map-legend__hint">{{ $t('ui.map.floor.drag_hint') }}</span>
              </p>
              </div>
              </div>
              <section v-if="floorLooseGroups.length" class="floor-groups" :aria-label="$t('ui.map.aria.loose')">
                <header class="floor-groups__head">
                  <h3>{{ $t('ui.map.floor.loose_title') }}</h3>
                  <p>{{ $t('ui.map.floor.loose_note') }}</p>
                </header>
                <details v-for="group in floorLooseGroups" :key="group.id" class="floor-group">
                  <summary class="floor-group__summary">
                    <span>{{ group.name }}</span>
                    <span class="mono">{{ group.assets.length }}</span>
                  </summary>
                  <ul class="floor-group__list">
                    <li v-for="asset in group.assets" :key="asset.id">
                      <button type="button" class="floor-group__asset" @click="selectAsset(asset.id)">
                        <span>{{ asset.name }}</span>
                        <span class="mono">{{ asset.code }}</span>
                      </button>
                    </li>
                  </ul>
                </details>
              </section>
            </div>
          </div>

          <aside class="map-inspector" data-od-id="map-inspector" :aria-label="$t('ui.map.aria.selection')">
            <template v-if="selectedAsset">
              <header class="map-inspector__head">
                <div>
                  <p class="eyebrow">{{ categoryLabel(selectedAsset.category) }}</p>
                  <h2>{{ selectedAsset.name }}</h2>
                  <p class="mono map-inspector__code">{{ selectedAsset.code }}</p>
                </div>
                <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.close_selection')" @click="selectedId = ''">
                  <app-icon name="close"></app-icon>
                </button>
              </header>
              <p class="map-inspector__path">
                <app-icon name="map-pin"></app-icon> {{ selectedPath }}
              </p>
              <div class="map-inspector__meta">
                <span :class="statusTone(selectedAsset)">{{ statusLabel(selectedAsset) }}</span>
                <span v-if="selectedAsset.ip" class="mono">{{ selectedAsset.ip }}</span>
                <span v-if="selectedAsset.assignee">{{ selectedAsset.assignee }}</span>
              </div>

              <section class="infra-monitor" data-od-id="map-monitor" :aria-label="$t('ui.infra.monitor.title')">
                <header class="infra-monitor__head">
                  <h3 class="infra-monitor__title">{{ $t('ui.infra.monitor.title') }}</h3>
                  <button type="button" class="btn btn--ghost btn--small" data-od-id="map-monitor-refresh"
                          :disabled="infraMonitorPane.loading" :aria-busy="infraMonitorPane.loading ? 'true' : 'false'"
                          @click="refreshSelectedMonitoring">
                    <app-icon name="refresh" :class="{ 'infra-monitor__spin': infraMonitorPane.loading }"></app-icon>
                    {{ infraMonitorPane.loading ? $t('ui.monitoring.action.refreshing') : $t('ui.monitoring.action.refresh') }}
                  </button>
                </header>
                <p class="infra-monitor__state">
                  <span class="status-pill" :class="'status--' + infraMonitorPane.tone">{{ infraMonitorPane.known ? infraMonitorPane.statusLabel : $t('ui.infra.monitor.unknown') }}</span>
                  <span v-if="infraMonitorPane.known && infraMonitorPane.reasonLabel" class="infra-monitor__reason">{{ infraMonitorPane.reasonLabel }}</span>
                </p>
                <p v-if="infraMonitorPane.error" class="infra-monitor__error" role="alert">{{ infraMonitorPane.error }}</p>
                <dl v-if="infraMonitorPane.values.length" class="infra-monitor__values">
                  <div v-for="fact in infraMonitorPane.values" :key="fact.key" class="infra-monitor__fact">
                    <dt>{{ fact.label }}</dt>
                    <dd class="mono">{{ fact.value }}</dd>
                  </div>
                </dl>
                <ul v-if="infraMonitorPane.recent.length" class="infra-monitor__alerts" :aria-label="$t('ui.monitoring.center.active_alerts')">
                  <li v-for="alert in infraMonitorPane.recent" :key="alert.id" class="infra-monitor__alert">
                    <app-icon name="alert"></app-icon>
                    <span>{{ alert.label }}</span>
                  </li>
                </ul>
                <p class="infra-monitor__note">{{ infraMonitorPane.note }}</p>
              </section>

              <section v-if="camera" class="map-camera" data-od-id="map-camera-fov">
                <header class="map-camera__head">
                  <h3><app-icon name="camera"></app-icon> {{ $t('ui.map.camera.title') }}</h3>
                  <span class="mono">{{ camera.range }}</span>
                </header>
                <img :src="camera.src" :alt="camera.alt" class="map-camera__image" width="640" height="400">
                <p class="map-camera__caption">{{ camera.caption }}</p>
                <p class="map-camera__meta mono">{{ camera.heading }}<span v-if="camera.angle"> · {{ $t('ui.map.camera.angle', { angle: camera.angle }) }}</span></p>
              </section>

              <div class="map-inspector__actions">
                <button type="button" class="btn btn--primary btn--small" data-od-id="map-open-asset" @click="openAsset(selectedAsset.id)">
                  <app-icon name="file-text"></app-icon> {{ $t('ui.map.action.open_asset') }}
                </button>
                <button type="button" class="btn btn--secondary btn--small" data-od-id="map-open-graph" @click="openGraph">
                  <app-icon name="network"></app-icon> {{ $t('ui.map.action.view_graph') }}
                </button>
              </div>
              <div class="map-inspector__actions map-inspector__actions--ghost">
                <button type="button" class="btn btn--ghost btn--small" @click="showAssetFloor">
                  <app-icon name="layers"></app-icon> {{ $t('ui.map.action.view_floor') }}
                </button>
                <button v-if="canEdit && maps.positions[selectedAsset.id]" type="button" class="btn btn--ghost btn--small"
                        @click="clearPosition(selectedAsset.id)">
                  <app-icon name="restore"></app-icon> {{ $t('ui.map.action.clear_position') }}
                </button>
              </div>
              <dl class="map-facts">
                <div><dt>{{ $t('ui.map.filter.site') }}</dt><dd>{{ siteLabel(selectedAsset.site) }}</dd></div>
                <div><dt>{{ $t('ui.map.field.location') }}</dt><dd>{{ selectedAsset.location }}</dd></div>
                <div><dt>{{ $t('ui.map.field.floor') }}</dt><dd>{{ floorLabel(activeFloorId) || $t('ui.map.no_floor') }}</dd></div>
                <div><dt>{{ $t('ui.map.field.position') }}</dt><dd>{{ maps.positions[selectedAsset.id] ? $t('ui.map.position.individual') : $t('ui.map.position.grouped') }}</dd></div>
              </dl>
            </template>

            <template v-else-if="selectedRoomData">
              <header class="map-inspector__head">
                <div>
                  <p class="eyebrow">{{ $t('ui.map.room') }}</p>
                  <h2>{{ selectedRoomData.room.name }}</h2>
                  <p class="mono map-inspector__code">{{ floorContext.floorName }}</p>
                </div>
                <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.close_room')" @click="selectedRoom = ''">
                  <app-icon name="close"></app-icon>
                </button>
              </header>
              <p class="map-inspector__note">
                {{ $t('ui.map.room.loose_note', { count: selectedRoomData.assets.length }) }}
              </p>
              <ul class="map-asset-list">
                <li v-for="asset in selectedRoomData.assets" :key="asset.id">
                  <button type="button" class="map-asset-list__row" @click="selectAsset(asset.id)">
                    <span class="map-asset-list__name">{{ asset.name }}</span>
                    <span class="mono">{{ asset.code }}</span>
                  </button>
                </li>
              </ul>
              <p v-if="!selectedRoomData.assets.length" class="map-inspector__note">{{ $t('ui.map.room.no_assets') }}</p>
            </template>

            <template v-else-if="activeSite">
              <header class="map-inspector__head">
                <div>
                  <p class="eyebrow">{{ $t('ui.map.filter.site') }}</p>
                  <h2>{{ activeSite.label }}</h2>
                  <p v-if="activeSiteGeo && activeSiteGeo.address" class="map-inspector__address">{{ activeSiteGeo.address }}</p>
                </div>
                <button type="button" class="icon-button" :aria-label="$t('ui.map.aria.clear_selection')" @click="activeSiteId = ''">
                  <app-icon name="close"></app-icon>
                </button>
              </header>
              <p class="map-inspector__note">{{ activeSiteGeo ? activeSiteGeo.address : '' }}</p>
              <div class="map-metrics">
                <div class="map-metrics__item">
                  <span class="mono">{{ activeSiteStats ? activeSiteStats.count : 0 }}</span>
                  <span>{{ $t('ui.map.metric.filtered', activeSiteStats ? activeSiteStats.count : 0) }}</span>
                </div>
                <div class="map-metrics__item">
                  <span class="mono">{{ activeSiteStats ? activeSiteStats.total : 0 }}</span>
                  <span>{{ $t('ui.map.metric.inventory') }}</span>
                </div>
                <div class="map-metrics__item">
                  <span class="mono">{{ activeSiteStats ? activeSiteStats.floors : 0 }}</span>
                  <span>{{ $t('ui.map.metric.floors', activeSiteStats ? activeSiteStats.floors : 0) }}</span>
                </div>
                <div class="map-metrics__item">
                  <span class="mono">{{ activeSiteStats ? activeSiteStats.cameras : 0 }}</span>
                  <span>{{ $t('ui.map.metric.cameras', activeSiteStats ? activeSiteStats.cameras : 0) }}</span>
                </div>
              </div>
              <h3 class="map-inspector__subhead">{{ $t('ui.map.site.plans_title') }}</h3>
              <ul class="map-plan-list">
                <li v-for="floor in activeSiteFloors"
                    :key="floor.id" class="map-plan-list__row">
                  <span class="map-plan-list__name">{{ floor.name }}</span>
                  <span class="mono map-plan-list__floor">{{ floor.count }} {{ $t('ui.map.floor.asset_count', floor.count) }}</span>
                  <button type="button" class="text-button" @click="openFloor(floor.id)">{{ $t('ui.map.action.open') }}</button>
                </li>
              </ul>
              <div class="map-inspector__actions">
                <button type="button" class="btn btn--secondary btn--small" @click="focusActiveSite(true)">
                  <app-icon name="map-pin"></app-icon> {{ $t('ui.map.action.center') }}
                </button>
              </div>
            </template>

            <template v-else>
              <header class="map-inspector__head">
                <div>
                  <p class="eyebrow">{{ $t('ui.map.inspector.explorer') }}</p>
                  <h2>{{ $t('ui.map.explorer.eyebrow') }}</h2>
                </div>
              </header>
              <p class="map-inspector__note">
                {{ $t('ui.map.inspector.empty_note') }}
              </p>
              <ul class="map-per-site">
                <li v-for="site in sitePoints" :key="site.id">
                  <button type="button" class="map-per-site__row" @click="selectSite(site.id)">
                    <span class="map-per-site__name">{{ site.site.label }}</span>
                    <span class="map-per-site__bar" aria-hidden="true">
                      <span :style="{ width: progressWidth(site.count) + '%' }"></span>
                    </span>
                    <span class="mono">{{ site.count }}</span>
                  </button>
                </li>
                <li v-if="counts.unplaced">
                  <div class="map-per-site__row map-per-site__row--static">
                    <span class="map-per-site__name">{{ $t('ui.map.inspector.unplaced') }}</span>
                    <span class="map-per-site__bar" aria-hidden="true"></span>
                    <span class="mono">{{ counts.unplaced }}</span>
                  </div>
                </li>
              </ul>
              <dl class="map-facts">
                <div><dt>{{ $t('ui.map.fact.plants') }}</dt><dd>{{ counts.floors }}</dd></div>
                <div><dt>{{ $t('ui.map.fact.plans') }}</dt><dd>{{ counts.plans }}</dd></div>
                <div><dt>{{ $t('ui.map.fact.rooms') }}</dt><dd>{{ counts.rooms }}</dd></div>
                <div><dt>{{ $t('ui.map.fact.cameras') }}</dt><dd>{{ counts.cameras }}</dd></div>
              </dl>
            </template>
          </aside>
        </div>
        <p class="sr-only" aria-live="polite">{{ announce }}</p>
      </div>
    `
  };

  function iconFor(category) {
    const map = {
      computadoras: 'desktop',
      notebooks: 'laptop',
      servidores: 'server',
      impresoras: 'printer',
      switches: 'network',
      monitores: 'display',
      camaras: 'camera',
      ups: 'battery',
      virtualizacion: 'box',
      contenedores: 'package'
    };
    return map[category] || 'box';
  }

  function sameList(a, b) {
    const left = a || [];
    const right = b || [];
    if (left.length !== right.length) return false;
    return left.every((value, index) => value === right[index]);
  }

  window.AssetMapViews = window.AssetMapViews || {};
  window.AssetMapViews.MapExplorer = MapExplorer;
  window.AssetMapViews.IconFor = iconFor;
})();
