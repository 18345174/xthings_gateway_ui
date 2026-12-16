(() => {
  const PLACE_KEY = "xthings-dashboard-places";
  const SUGGESTED_PLACES = [
    { name: "Shenzhen", country: "China", admin1: "Guangdong", latitude: 22.5431, longitude: 114.0579, timezone: "Asia/Shanghai" },
    { name: "Beijing", country: "China", admin1: "Beijing", latitude: 39.9075, longitude: 116.39723, timezone: "Asia/Shanghai" },
    { name: "Shanghai", country: "China", admin1: "Shanghai", latitude: 31.22222, longitude: 121.45806, timezone: "Asia/Shanghai" },
    { name: "Hong Kong", country: "Hong Kong", admin1: "", latitude: 22.27832, longitude: 114.17469, timezone: "Asia/Hong_Kong" },
    { name: "Singapore", country: "Singapore", admin1: "", latitude: 1.28967, longitude: 103.85007, timezone: "Asia/Singapore" },
    { name: "Tokyo", country: "Japan", admin1: "Tokyo", latitude: 35.6895, longitude: 139.69171, timezone: "Asia/Tokyo" },
    { name: "Seoul", country: "South Korea", admin1: "Seoul", latitude: 37.566, longitude: 126.9784, timezone: "Asia/Seoul" },
    { name: "London", country: "United Kingdom", admin1: "England", latitude: 51.50853, longitude: -0.12574, timezone: "Europe/London" },
    { name: "Paris", country: "France", admin1: "Ile-de-France", latitude: 48.85341, longitude: 2.3488, timezone: "Europe/Paris" },
    { name: "New York", country: "United States", admin1: "New York", latitude: 40.71427, longitude: -74.00597, timezone: "America/New_York" },
    { name: "Los Angeles", country: "United States", admin1: "California", latitude: 34.05223, longitude: -118.24368, timezone: "America/Los_Angeles" },
    { name: "Dubai", country: "United Arab Emirates", admin1: "Dubai", latitude: 25.07725, longitude: 55.30927, timezone: "Asia/Dubai" },
    { name: "Sydney", country: "Australia", admin1: "New South Wales", latitude: -33.86785, longitude: 151.20732, timezone: "Australia/Sydney" }
  ];
  const defaultPlace = () => Object.assign({}, SUGGESTED_PLACES[0]);
  const zoneOk = (zone) => { try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); return true; } catch (error) { return false; } };
  const readPlaces = () => {
    const fallback = { weather: defaultPlace(), clock: defaultPlace() };
    try {
      const saved = JSON.parse(localStorage.getItem(PLACE_KEY) || "null");
      if (saved && saved.weather && zoneOk(saved.weather.timezone) && Number.isFinite(Number(saved.weather.latitude))) fallback.weather = saved.weather;
      if (saved && saved.clock && zoneOk(saved.clock.timezone)) fallback.clock = saved.clock;
    } catch (error) {}
    return fallback;
  };
  const savedPlaces = readPlaces();
  const AREAS = [
    ["all", "All", "home"],
    ["Living Room", "Living Room", "grid"],
    ["Entrance", "Entrance", "door"],
    ["Bedroom", "Bedroom", "bed"],
    ["Garden", "Garden", "flower"],
    ["Laundry", "Laundry", "wave"]
  ];
  const sampleDevices = [
    { id: "ceiling", kind: "light", area: "Living Room", type: "Light", name: "Ceiling", on: true, onLabel: "On", offLabel: "Off" },
    { id: "front-door", kind: "lock", area: "Entrance", type: "Lock", name: "Front door", on: true, onLabel: "Locked", offLabel: "Unlocked" },
    { id: "bedroom-sensor", kind: "sensor", area: "Bedroom", type: "Sensor", name: "Bedroom", value: "22.4°", detail: "Temperature" },
    { id: "heat-pump", kind: "climate", area: "Bedroom", type: "Climate", name: "Heat pump", on: true, value: "23.5°", detail: "Now · Cooling" }
  ];
  const virtualSensors = [
    { id: "door-contact", kind: "contact", area: "Entrance", type: "Door", name: "Entry", value: "Closed", detail: "Entrance" },
    { id: "pir-living", kind: "motion", area: "Living Room", type: "PIR", name: "Motion", value: "Clear", detail: "Living Room" },
    { id: "water-laundry", kind: "leak", area: "Laundry", type: "Water", name: "Leak", value: "Dry", detail: "Laundry" },
    { id: "smoke-bedroom", kind: "smoke", area: "Bedroom", type: "Smoke", name: "Alarm", value: "Normal", detail: "Bedroom" }
  ];

  const state = {
    filter: "all",
    camera: 0,
    summary: null,
    weather: null,
    weatherPlace: savedPlaces.weather,
    clock: savedPlaces.clock,
    controls: sampleDevices.map((item) => Object.assign({}, item))
  };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));

  const root = () => document.querySelector("#view-dashboard");

  const icon = (name) => {
    const paths = {
      home: '<path d="M4 11.5 12 5l8 6.5"/><path d="M7 10.5V19h10v-8.5"/>',
      grid: '<rect x="5" y="5" width="5.5" height="5.5" rx="1"/><rect x="13.5" y="5" width="5.5" height="5.5" rx="1"/><rect x="5" y="13.5" width="5.5" height="5.5" rx="1"/><rect x="13.5" y="13.5" width="5.5" height="5.5" rx="1"/>',
      door: '<path d="M7 4h8a1 1 0 0 1 1 1v15H6V5a1 1 0 0 1 1-1Z"/><path d="M14 12h.01"/>',
      bed: '<path d="M4 18V9h16v9"/><path d="M4 14h16"/><path d="M7 14v-2.5A2.5 2.5 0 0 1 9.5 9H11"/>',
      flower: '<path d="M12 13v7"/><path d="M12 13c-3 0-4-2-4-4 2 0 4 1 4 4Z"/><path d="M12 13c3 0 4-2 4-4-2 0-4 1-4 4Z"/>',
      wave: '<path d="M4 9c2 0 2 2 4 2s2-2 4-2 2 2 4 2 2-2 4-2"/><path d="M4 15c2 0 2 2 4 2s2-2 4-2 2 2 4 2 2-2 4-2"/>',
      light: '<path d="M9 16h6"/><path d="M10 19h4"/><path d="M8 12a4 4 0 1 1 8 0c0 1.6-1 2.5-1.6 3.2-.4.4-.6.8-.6 1.3h-3.6c0-.5-.2-.9-.6-1.3C9 14.5 8 13.6 8 12Z"/>',
      lock: '<rect x="7" y="10" width="10" height="8" rx="2"/><path d="M9 10V8a3 3 0 0 1 6 0v2"/>',
      sensor: '<path d="M10 5h4v10a2 2 0 1 1-4 0V5Z"/><path d="M12 17v2"/>',
      climate: '<path d="M12 5v8"/><path d="M9 8a3 3 0 1 0 6 0"/><circle cx="12" cy="16.5" r="2.5"/>',
      motion: '<path d="M4 12h2"/><path d="M8 8.5c1.8 1.8 1.8 5.2 0 7"/><path d="M12 5.5c3.2 3.2 3.2 9.8 0 13"/><circle cx="4.2" cy="12" r=".8" fill="currentColor" stroke="none"/>',
      leak: '<path d="M12 4s5 6 5 9a5 5 0 0 1-10 0c0-3 5-9 5-9Z"/>',
      smoke: '<path d="M8 16h8a3 3 0 0 0 .4-6 4.2 4.2 0 0 0-8-1.1A2.8 2.8 0 0 0 8 16Z"/><path d="M8 19h.01M12 19h.01M16 19h.01"/>',
      chevron: '<path d="m9 6 6 6-6 6"/>',
      back: '<path d="m14 6-6 6 6 6"/>',
      sun: '<circle cx="12" cy="12" r="3.2"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2M6.2 6.2l1.4 1.4M16.4 16.4l1.4 1.4M17.8 6.2l-1.4 1.4M7.6 16.4l-1.4 1.4"/>',
      cloud: '<path d="M8 17h8a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6-1.2A3.5 3.5 0 0 0 8 17Z"/>',
      rain: '<path d="M8 14h8a3.2 3.2 0 0 0 .3-6.4 4.6 4.6 0 0 0-8.8-1A3.2 3.2 0 0 0 8 14Z"/><path d="M9 16.5 8 19M12 16.5 11 19M15 16.5 14 19"/>',
      snow: '<path d="M12 3.5v17M5.2 7.5l13.6 9M18.8 7.5l-13.6 9"/>'
    };
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.home) + '</svg>';
  };

  const placeParts = (date, timeZone) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, weekday: "long", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || "";
    return { weekday: get("weekday"), month: get("month"), day: get("day"), hour: Number(get("hour")), minute: get("minute") };
  };

  const greeting = (hour) => hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const areaKey = (area) => {
    const value = String(area || "");
    if (/entrance/i.test(value)) return "Entrance";
    if (/bed/i.test(value)) return "Bedroom";
    if (/garden/i.test(value)) return "Garden";
    if (/laundry/i.test(value)) return "Laundry";
    if (/living/i.test(value)) return "Living Room";
    return "Living Room";
  };

  const weatherKind = (code) => {
    const value = Number(code);
    if (!Number.isFinite(value)) return "clear";
    if (value === 0) return "clear";
    if (value <= 3) return "cloud";
    if (value <= 48) return "fog";
    if (value === 85 || value === 86 || (value >= 71 && value <= 77)) return "snow";
    if (value >= 95) return "storm";
    if (value >= 80 && value <= 82) return "shower";
    if (value <= 67) return "rain";
    return "cloud";
  };

  const weatherText = (code) => ({
    clear: "Clear",
    cloud: "Partly cloudy",
    fog: "Fog",
    rain: "Rain",
    shower: "Showers",
    snow: "Snow",
    storm: "Storm"
  })[weatherKind(code)] || "Cloud";

  const weatherIcon = (code) => {
    const kind = weatherKind(code);
    if (kind === "clear") return "sun";
    if (kind === "snow") return "snow";
    if (kind === "cloud" || kind === "fog") return "cloud";
    return "rain";
  };

  const ensure = () => {
    const view = root();
    if (!view || view.dataset.ready === "1") return view;
    view.dataset.ready = "1";
    view.innerHTML = [
      '<div class="dash">',
      '<section class="dash-hero">',
      '<div class="dash-hello"><div class="dash-hello-mark">' + icon("home") + '</div><div><small id="dashGreeting">Good afternoon</small><strong id="dashUserName"></strong></div></div>',
      '<div class="dash-clock"><div><p id="dashDate">—</p><small id="dashPlace">Shenzhen</small></div><b id="dashTime">--:--</b><button class="dash-zone" id="dashZoneButton" type="button" aria-haspopup="listbox" aria-expanded="false"><span>TIMEZONE</span><strong id="dashZoneName">Asia/Shanghai</strong><small id="dashZoneCity">Shenzhen</small><i class="dash-caret">' + icon("chevron") + '</i></button></div>',
      '</section>',
      '<div class="dash-main">',
      '<article class="dash-weather" id="dashWeather"><div class="dash-weather-art" id="dashWeatherArt"></div><canvas class="dash-weather-fx" id="dashWeatherFx" aria-hidden="true"></canvas><button class="dash-location" id="dashLocationButton" type="button" aria-haspopup="listbox" aria-expanded="false"><span>LOCATION</span><b id="dashLocationName">Shenzhen</b><i class="dash-caret">' + icon("chevron") + '</i></button><p class="dash-temp" id="dashTemp">--°</p><p class="dash-condition" id="dashCondition">Loading weather</p><div class="dash-forecast" id="dashForecast"></div><div class="dash-hourly"><svg id="dashHourly" viewBox="0 0 640 90"></svg><div class="dash-hours" id="dashHours"></div></div></article>',
      '<aside class="dash-attention"><header><h2>Needs attention</h2><span id="dashLatest">Latest 0</span></header><div class="dash-events" id="dashEvents"></div></aside>',
      '</div>',
      '<div class="dash-filters" id="dashFilters" role="tablist" aria-label="Rooms"></div>',
      '<div class="dash-board">',
      '<div class="dash-devices" id="dashDevices"></div>',
      '<article class="dash-camera" id="dashCamera"></article>',
      '<div class="dash-virtual" id="dashVirtual"></div>',
      '</div>',
      '<div class="dash-picker" id="dashLocationPicker" hidden><input id="dashLocationSearch" type="search" placeholder="Search a city" autocomplete="off" aria-label="Weather location"><div class="dash-picker-list" id="dashLocationResults"></div></div>',
      '<div class="dash-picker" id="dashClockPicker" hidden><input id="dashClockSearch" type="search" placeholder="Search a city" autocomplete="off" aria-label="Clock city and timezone"><div class="dash-picker-list" id="dashClockResults"></div></div>',
      '</div>'
    ].join("");
    bindStatic();
    bindPickers();
    renderFilters();
    renderDevices();
    renderVirtual();
    renderWeatherArt();
    return view;
  };

  const bindStatic = () => {
    const view = root();
    view.querySelector("#dashFilters").addEventListener("click", (event) => {
      const button = event.target.closest("[data-area]");
      if (!button) return;
      state.filter = button.dataset.area;
      renderFilters();
      renderDevices();
      renderVirtual();
    });
    view.querySelector("#dashDevices").addEventListener("click", (event) => {
      const button = event.target.closest("[data-control]");
      if (!button) return;
      const device = state.controls.find((item) => item.id === button.dataset.control);
      if (!device || device.kind === "sensor") return;
      device.on = button.dataset.value === "on";
      if (device.kind === "climate") device.detail = device.on ? "Now · Cooling" : "Now · Idle";
      renderDevices();
    });
    view.querySelector("#dashCamera").addEventListener("click", (event) => {
      const button = event.target.closest("[data-step]");
      if (!button) return;
      const cameras = cameraList();
      if (!cameras.length) return;
      state.camera = (state.camera + Number(button.dataset.step) + cameras.length) % cameras.length;
      renderCamera();
    });
    view.querySelector("#dashEvents").addEventListener("click", (event) => {
      if (event.target.closest("[data-open-activity]") && typeof window.showView === "function") window.showView("activity");
    });
  };

  const renderFilters = () => {
    const host = root().querySelector("#dashFilters");
    host.innerHTML = AREAS.map(([id, label, glyph]) =>
      '<button class="dash-filter' + (state.filter === id ? " is-selected" : "") + '" type="button" data-area="' + id + '" aria-pressed="' + (state.filter === id) + '"><i>' + icon(glyph) + '</i>' + label + '</button>'
    ).join("");
  };

  const visibleControls = () => state.controls.filter((item) => state.filter === "all" || item.area === state.filter);

  const artFor = (kind) => {
    if (kind === "light") return '<svg viewBox="0 0 120 90"><path d="M34 78h52M60 78V48" stroke="#c9b8a4" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M38 48h44l-6 12H44L38 48Z" fill="#f4efe8" stroke="#d9cbbd"/><circle cx="60" cy="28" r="14" fill="#f7e7c4" stroke="#e3d3b4"/></svg>';
    if (kind === "lock") return '<svg viewBox="0 0 120 90"><rect x="62" y="16" width="34" height="62" rx="3" fill="#d7e3da"/><rect x="70" y="24" width="18" height="28" rx="2" fill="#f7fbf8"/><circle cx="84" cy="58" r="3" fill="#8eab98"/></svg>';
    if (kind === "sensor") return '<svg viewBox="0 0 120 90"><rect x="70" y="14" width="14" height="48" rx="7" fill="#d9e7f5"/><circle cx="77" cy="68" r="10" fill="#7ec8e3"/><rect x="73" y="24" width="8" height="22" rx="4" fill="#f7fbfe"/></svg>';
    return '<svg viewBox="0 0 120 90"><circle cx="86" cy="46" r="18" fill="none" stroke="#f0b4b0" stroke-width="8"/><circle cx="86" cy="46" r="6" fill="#fff5f4"/></svg>';
  };

  const renderDevices = () => {
    const host = root().querySelector("#dashDevices");
    const items = visibleControls();
    if (!items.length) {
      host.innerHTML = '<p class="dash-empty">No controls in this room yet.</p>';
      return;
    }
    host.innerHTML = items.map((item) => {
      const big = item.kind === "light" ? (item.on ? item.onLabel : item.offLabel)
        : item.kind === "lock" ? (item.on ? item.onLabel : item.offLabel)
        : item.value;
      const sub = item.kind === "sensor" || item.kind === "climate" ? '<p class="sub">' + escapeHtml(item.detail || "") + '</p>' : "";
      let control = "";
      if (item.kind === "light" || item.kind === "lock") {
        control = '<div class="dash-toggle"><button type="button" data-control="' + item.id + '" data-value="on" class="' + (item.on ? "is-on" : "") + '">' + item.onLabel + '</button><button type="button" data-control="' + item.id + '" data-value="off" class="' + (!item.on ? "is-on" : "") + '">' + item.offLabel + '</button></div>';
      } else if (item.kind === "climate") {
        control = '<button class="dash-round' + (item.on ? " is-on" : "") + '" type="button" data-control="' + item.id + '" data-value="' + (item.on ? "off" : "on") + '" aria-label="Toggle heat pump"><span></span></button>';
      }
      return '<article class="dash-card ' + item.kind + '"><div class="dash-card-top"><i>' + icon(item.kind) + '</i><div><small>' + escapeHtml(item.type) + '</small><b>' + escapeHtml(item.name) + '</b></div></div><p class="dash-state">' + escapeHtml(big) + '</p>' + sub + '<div class="dash-art">' + artFor(item.kind) + '</div>' + control + '</article>';
    }).join("");
  };


  const renderVirtual = () => {
    const host = root().querySelector("#dashVirtual");
    if (!host) return;
    const items = virtualSensors.filter((item) => state.filter === "all" || item.area === state.filter);
    if (!items.length) {
      host.innerHTML = '<p class="dash-empty">No sensors in this room.</p>';
      return;
    }
    const glyph = { contact: "door", motion: "motion", leak: "leak", smoke: "smoke" };
    host.innerHTML = items.map((item) =>
      '<article class="dash-card ' + item.kind + '"><div class="dash-card-top"><i>' + icon(glyph[item.kind] || "sensor") + '</i><div><small>' + escapeHtml(item.type) + '</small><b>' + escapeHtml(item.name) + '</b></div></div><div class="dash-readout"><p class="dash-state">' + escapeHtml(item.value) + '</p><p class="sub">' + escapeHtml(item.detail) + '</p></div></article>'
    ).join("");
  };

  const cameraList = () => (state.summary?.devices || []).filter((device) => device.kind === "camera");

  const renderCamera = () => {
    const host = root().querySelector("#dashCamera");
    const cameras = cameraList();
    if (!cameras.length) {
      host.innerHTML = '<div class="dash-camera-fallback">No camera connected</div>';
      host.dataset.cameraId = "";
      return;
    }
    state.camera = (state.camera + cameras.length) % cameras.length;
    const camera = cameras[state.camera];
    const events = (state.summary?.vlm_events || []).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const recent = events.find((event) => event.camera === camera.name || event.entity_id === camera.primary_entity_id);
    const preview = recent?.snapshot_url || "";
    const live = camera.snapshot_url || "";
    const area = camera.area && camera.area !== "Unassigned" ? camera.area : "Station";
    if (host.dataset.cameraId === camera.id && host.querySelector("img")) {
      const count = host.querySelector(".dash-cam-count");
      if (count) count.textContent = (state.camera + 1) + " / " + cameras.length;
      return;
    }
    host.dataset.cameraId = camera.id;
    host.innerHTML = [
      (preview || live) ? '<img alt="' + escapeHtml(camera.name) + ' picture" src="' + escapeHtml(preview || live) + '">' : '<div class="dash-camera-fallback">Waiting for picture</div>',
      '<div class="dash-camera-shade"></div>',
      '<span class="dash-live">LIVE</span>',
      '<span class="dash-cam-count">' + (state.camera + 1) + ' / ' + cameras.length + '</span>',
      '<button class="dash-cam-nav prev" type="button" data-step="-1" aria-label="Previous camera">' + icon("back") + '</button>',
      '<button class="dash-cam-nav next" type="button" data-step="1" aria-label="Next camera">' + icon("chevron") + '</button>',
      '<div class="dash-cam-copy"><strong>' + escapeHtml(camera.name) + '</strong><small>' + escapeHtml(area) + '</small></div>'
    ].join("");
    const image = host.querySelector("img");
    if (!image) return;
    image.addEventListener("error", () => {
      if (live && image.getAttribute("src") !== live) image.src = live;
    });
    if (preview && live && preview !== live) {
      const probe = new Image();
      probe.onload = () => {
        if (host.dataset.cameraId === camera.id) image.src = live;
      };
      probe.src = live;
    }
  };

  const riskClass = (level) => {
    const value = String(level || "").toLowerCase();
    if (value === "high" || value === "critical") return ["high", "High"];
    if (value === "medium" || value === "warning") return ["warning", "Warning"];
    if (value === "low") return ["low", "Low"];
    return ["clear", "Clear"];
  };

  const eventTime = (value) => {
    const date = new Date(String(value || "").replace(/(\+\d{2})(\d{2})$/, "$1:$2"));
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("en-GB", { timeZone: state.clock.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  };

  const renderEvents = () => {
    const events = (state.summary?.vlm_events || []).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 3);
    const host = root().querySelector("#dashEvents");
    root().querySelector("#dashLatest").textContent = "Latest " + events.length;
    if (!events.length) {
      host.innerHTML = '<p class="dash-empty">Nothing needs attention.</p>';
      return;
    }
    host.innerHTML = events.map((event) => {
      const tone = riskClass(event.risk_level);
      const shot = event.snapshot_url || "";
      return '<button class="dash-event" type="button" data-open-activity="1"><span>' + (shot ? '<img alt="" src="' + escapeHtml(shot) + '">' : '<span class="dash-event-fallback">' + icon("home") + '</span>') + '</span><span><strong>' + escapeHtml(event.camera || "Camera") + ' · VLM</strong><p>' + escapeHtml(event.behavior || event.risk_reason || "Motion detected") + '</p></span><span class="dash-event-side"><span class="dash-pill ' + tone[0] + '">' + tone[1] + '</span><time>' + escapeHtml(eventTime(event.created_at)) + '</time></span></button>';
    }).join("");
  };

  const weatherFx = (() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const kinds = ["clear", "cloud", "fog", "rain", "shower", "snow", "storm"];
    const animated = (name) => name === "cloud" || name === "fog" || name === "rain" || name === "shower" || name === "snow" || name === "storm";
    let kind = "clear";
    let drops = [];
    let running = false;
    let raf = 0;
    let last = 0;
    let flash = 0;
    let nextBolt = 0;
    let width = 0;
    let height = 0;
    let builtW = -1;
    let builtH = -1;
    const rand = (min, max) => min + Math.random() * (max - min);
    const canvasOf = () => root()?.querySelector("#dashWeatherFx");
    const visible = () => {
      const view = root();
      return Boolean(view && view.classList.contains("active") && !document.hidden);
    };
    const resize = () => {
      const canvas = canvasOf();
      const card = root()?.querySelector("#dashWeather");
      if (!canvas || !card) return null;
      const rect = card.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const nextW = Math.max(1, Math.round(width * dpr));
      const nextH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
        builtW = -1;
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx;
    };
    const spawn = (name) => {
      if (name === "snow") {
        return { x: rand(-24, width + 24), y: rand(-height, height), r: rand(1.5, 3.8), speed: rand(18, 48), drift: rand(12, 30), phase: rand(0, Math.PI * 2), alpha: rand(0.72, 1) };
      }
      if (name === "fog" || name === "cloud") {
        return { x: rand(-width * 0.2, width), y: rand(height * (name === "fog" ? 0.18 : 0.08), height * (name === "fog" ? 0.7 : 0.4)), rx: rand(name === "fog" ? 90 : 34, name === "fog" ? 190 : 86), ry: rand(name === "fog" ? 16 : 12, name === "fog" ? 40 : 24), speed: rand(name === "fog" ? 8 : 5, name === "fog" ? 20 : 14), alpha: name === "fog" ? rand(0.05, 0.13) : rand(0.28, 0.48) };
      }
      const heavy = name === "shower" || name === "storm";
      return { x: rand(-40, width + 60), y: rand(-height, height), len: rand(heavy ? 16 : 11, heavy ? 28 : 20), speed: rand(heavy ? 460 : 300, heavy ? 760 : 520), alpha: rand(0.25, heavy ? 0.72 : 0.55), wide: rand(0, 1) > 0.82 };
    };
    const fill = (name) => {
      const count = { cloud: 6, fog: 8, rain: 72, shower: 112, snow: 58, storm: 88 }[name] || 0;
      drops = Array.from({ length: count }, () => spawn(name));
    };
    const drawSnow = (ctx, dt, now) => {
      drops.forEach((drop) => {
        drop.y += drop.speed * dt;
        drop.x += Math.sin(now / 800 + drop.phase) * drop.drift * dt;
        if (drop.y > height + 10) {
          drop.y = rand(-28, -6);
          drop.x = rand(-24, width + 24);
        }
        ctx.fillStyle = "rgba(255,255,255," + drop.alpha + ")";
        ctx.strokeStyle = "rgba(118, 152, 184," + Math.min(0.85, drop.alpha) + ")";
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(drop.x, drop.y, Math.max(1, drop.r * 0.42), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (drop.r > 2.2) {
          ctx.beginPath();
          ctx.moveTo(drop.x - drop.r, drop.y);
          ctx.lineTo(drop.x + drop.r, drop.y);
          ctx.moveTo(drop.x, drop.y - drop.r);
          ctx.lineTo(drop.x, drop.y + drop.r);
          ctx.moveTo(drop.x - drop.r * 0.72, drop.y - drop.r * 0.72);
          ctx.lineTo(drop.x + drop.r * 0.72, drop.y + drop.r * 0.72);
          ctx.moveTo(drop.x + drop.r * 0.72, drop.y - drop.r * 0.72);
          ctx.lineTo(drop.x - drop.r * 0.72, drop.y + drop.r * 0.72);
          ctx.stroke();
        }
      });
    };
    const drawRain = (ctx, dt, now) => {
      const wind = 0.18 + Math.sin(now / 1700) * 0.07;
      ctx.lineCap = "round";
      drops.forEach((drop) => {
        drop.y += drop.speed * dt;
        drop.x -= drop.speed * wind * dt;
        if (drop.y > height + 24) {
          drop.y = rand(-60, -12);
          drop.x = rand(0, width + 80);
        }
        ctx.strokeStyle = "rgba(244,250,255," + drop.alpha + ")";
        ctx.lineWidth = drop.wide ? 1.7 : 1.1;
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y);
        ctx.lineTo(drop.x - drop.len * wind, drop.y + drop.len);
        ctx.stroke();
      });
      if (kind !== "storm") return;
      if (!nextBolt) nextBolt = now + rand(1400, 2800);
      else if (now > nextBolt) {
        flash = 0.42;
        nextBolt = now + rand(3200, 7600);
      }
      if (flash <= 0) return;
      const glow = ctx.createLinearGradient(0, 0, 0, height * 0.72);
      glow.addColorStop(0, "rgba(255,255,255," + flash + ")");
      glow.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height * 0.72);
      flash = Math.max(0, flash - dt * 2.4);
    };
    const drawDrift = (ctx, dt) => {
      drops.forEach((drop) => {
        drop.x += drop.speed * dt;
        if (drop.x - drop.rx > width + 30) drop.x = -drop.rx - 20;
        ctx.fillStyle = "rgba(255,255,255," + drop.alpha + ")";
        ctx.beginPath();
        ctx.ellipse(drop.x, drop.y, drop.rx, drop.ry * 0.72, 0, 0, Math.PI * 2);
        ctx.ellipse(drop.x - drop.rx * 0.42, drop.y + drop.ry * 0.18, drop.rx * 0.55, drop.ry * 0.55, 0, 0, Math.PI * 2);
        ctx.ellipse(drop.x + drop.rx * 0.4, drop.y + drop.ry * 0.12, drop.rx * 0.46, drop.ry * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
      });
    };
    const draw = (ctx, dt, now) => {
      ctx.clearRect(0, 0, width, height);
      if (kind === "snow") drawSnow(ctx, dt, now);
      else if (kind === "rain" || kind === "shower" || kind === "storm") drawRain(ctx, dt, now);
      else drawDrift(ctx, dt);
    };
    const stop = () => {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const tick = (now) => {
      raf = 0;
      if (!running) return;
      if (!visible() || !animated(kind)) {
        running = false;
        return;
      }
      const ctx = resize();
      if (!ctx || width < 2 || height < 2) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (builtW < 0 || Math.abs(builtW - width) > 8 || Math.abs(builtH - height) > 8) {
        fill(kind);
        builtW = width;
        builtH = height;
      }
      if (!last) last = now;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      draw(ctx, dt, now);
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (running || reduced || !animated(kind) || !visible()) return;
      running = true;
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    return {
      set(next) {
        const name = kinds.includes(next) ? next : "clear";
        if (name !== kind) {
          kind = name;
          drops = [];
          builtW = -1;
          flash = 0;
          nextBolt = 0;
        }
        if (!animated(kind) || reduced) {
          stop();
          const ctx = resize();
          if (ctx) ctx.clearRect(0, 0, width, height);
          return;
        }
        start();
      },
      watch() {
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) stop();
          else start();
        });
        const view = root();
        if (!view || !("MutationObserver" in window)) return;
        new MutationObserver(() => {
          if (visible()) start();
          else stop();
        }).observe(view, { attributes: true, attributeFilter: ["class"] });
      }
    };
  })();

  const renderWeatherArt = () => {
    const kind = state.weather ? weatherKind(state.weather.current.weather_code) : "clear";
    const card = root().querySelector("#dashWeather");
    ["clear", "cloud", "fog", "rain", "shower", "snow", "storm"].forEach((name) => card.classList.toggle("is-" + name, name === kind));
    const hills = {
      clear: ["#8fb7d8", "#6794bf", "#4e7ea8"],
      cloud: ["#93aec7", "#7899b4", "#6486a3"],
      fog: ["#c5d3dc", "#b3c4d0", "#9eb2c1"],
      rain: ["#8eabc4", "#6f92b0", "#567ea0"],
      shower: ["#7f9db8", "#6287a6", "#4c7090"],
      snow: ["#f7fbff", "#e7eef6", "#d5e2ee"],
      storm: ["#6d8498", "#566f86", "#42596e"]
    }[kind] || ["#8fb7d8", "#6794bf", "#4e7ea8"];
    const showSun = kind === "clear" || kind === "cloud";
    const tree = kind === "snow" ? "#f4f7fb" : "#e59a55";
    const trunk = kind === "snow" ? "#d5e0ea" : "#b97843";
    const peak = kind === "storm" ? "0.4" : kind === "snow" ? "0.96" : "0.92";
    root().querySelector("#dashWeatherArt").innerHTML = [
      '<svg viewBox="0 0 760 430" preserveAspectRatio="xMidYMid slice">',
      showSun ? '<circle cx="610" cy="78" r="34" fill="#ffe08a"/>' : (kind === "snow" ? '<circle cx="608" cy="72" r="16" fill="#f7fbff"/>' : ''),
      '<g fill="#fff" opacity="' + peak + '">',
      '<path d="M150 126l28-34 28 34h-56Z"/><path d="M250 110l24-30 24 30h-48Z"/><path d="M430 96l22-28 22 28h-44Z"/><path d="M690 150l20-24 20 24h-40Z"/>',
      '</g>',
      '<path d="M40 250c70-40 90-10 150-48 40 34 70 20 120-8 54 30 90 8 140-24 48 34 86 16 140-10 40 20 70 8 130-18v130H40Z" fill="' + hills[0] + '"/>',
      '<path d="M0 300c80-54 120-20 190-62 70 36 100 10 170-28 62 40 110 16 176-22 58 34 96 12 150-16v150H0Z" fill="' + hills[1] + '"/>',
      '<path d="M-10 348c90-48 150-16 230-58 78 34 130 6 210-36 70 42 130 12 210-24v120H-10Z" fill="' + hills[2] + '"/>',
      '<path d="M78 236c18-28 28-28 46 0-16 8-30 8-46 0Z" fill="' + tree + '"/><rect x="98" y="236" width="6" height="18" rx="3" fill="' + trunk + '"/>',
      '</svg>'
    ].join("");
    weatherFx.set(kind);
  };

  const ownerName = () => {
    const owner = document.querySelector("#view-account .account-hero h2");
    const name = owner?.textContent?.trim();
    return name || "Station";
  };
  const renderUserName = () => {
    const name = root()?.querySelector("#dashUserName");
    if (name) name.textContent = ownerName();
  };
  const renderClock = () => {
    const parts = placeParts(new Date(), state.clock.timezone);
    renderPlaceLabels();
    renderUserName();
    root().querySelector("#dashGreeting").textContent = greeting(parts.hour);
    root().querySelector("#dashDate").textContent = parts.weekday + ", " + parts.day + " " + parts.month;
    root().querySelector("#dashTime").textContent = String(parts.hour).padStart(2, "0") + ":" + parts.minute;
  };

  const renderHourly = (payload) => {
    const times = payload.hourly.time;
    const temps = payload.hourly.temperature_2m;
    const zone = state.weatherPlace.timezone;
    const now = placeParts(new Date(), zone);
    const stamp = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).format(new Date()).replace(" ", "T").slice(0, 13);
    let start = times.findIndex((time) => time.slice(0, 13) === stamp);
    if (start < 0) start = 0;
    const points = [0, 2, 4, 6, 8, 10].map((offset) => {
      const index = Math.min(start + offset, temps.length - 1);
      const hour = Number(times[index].slice(11, 13));
      const label = offset === 0 ? "Now" : (hour % 12 || 12) + (hour < 12 ? " AM" : " PM");
      return { temp: temps[index], label };
    });
    const values = points.map((point) => point.temp);
    const min = Math.min(...values) - 1;
    const max = Math.max(...values) + 1;
    const coords = points.map((point, index) => {
      const x = 20 + index * 118;
      const y = 18 + (1 - (point.temp - min) / (max - min)) * 48;
      return [x, y, point.temp];
    });
    const line = coords.map((point) => point[0] + "," + point[1]).join(" ");
    root().querySelector("#dashHourly").innerHTML = '<polyline points="' + line + '" fill="none" stroke="#3ec6e0" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>' + coords.map((point, index) => '<g><circle cx="' + point[0] + '" cy="' + point[1] + '" r="' + (index === 0 ? 6 : 3.5) + '" fill="' + (index === 0 ? "#7ee0c2" : "#fff") + '" stroke="#3ec6e0" stroke-width="2"/><text x="' + point[0] + '" y="' + (point[1] - 12) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#24384d">' + Math.round(point[2]) + '°</text></g>').join("");
    root().querySelector("#dashHours").innerHTML = points.map((point) => "<span>" + point.label + "</span>").join("");
  };

  const renderForecast = (payload) => {
    const host = root().querySelector("#dashForecast");
    host.innerHTML = payload.daily.time.slice(0, 3).map((day, index) => {
      const label = index === 0 ? "Today" : new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(day + "T12:00:00Z"));
      const code = payload.daily.weather_code[index];
      return '<div class="dash-day"><b>' + label + '</b>' + icon(weatherIcon(code)) + '<strong>' + Math.round(payload.daily.temperature_2m_max[index]) + '°</strong><i></i><small>' + Math.round(payload.daily.temperature_2m_min[index]) + '°</small></div>';
    }).join("");
  };

  const renderWeather = () => {
    const payload = state.weather;
    if (!payload) return;
    const code = payload.current.weather_code;
    const todayMax = payload.daily.temperature_2m_max[0];
    const todayMin = payload.daily.temperature_2m_min[0];
    root().querySelector("#dashTemp").textContent = Math.round(payload.current.temperature_2m) + "°";
    root().querySelector("#dashCondition").textContent = weatherText(code) + " · " + Math.round(todayMax) + "° / " + Math.round(todayMin) + "°";
    renderForecast(payload);
    renderHourly(payload);
    renderWeatherArt();
  };

  const applySummary = (summary) => {
    state.summary = summary;
    const real = (summary.devices || []).filter((device) => device.kind !== "camera");
    if (real.length) {
      state.controls = real.map((device) => ({
        id: device.id,
        kind: ["light", "lock", "climate"].includes(device.kind) ? device.kind : "sensor",
        area: areaKey(device.area),
        type: device.kind || "Device",
        name: device.name,
        on: device.online !== false,
        onLabel: "On",
        offLabel: "Off",
        value: device.online ? "On" : "Off",
        detail: device.area || ""
      }));
    }
    renderEvents();
    renderCamera();
  };

  const refresh = async () => {
    ensure();
    try {
      const response = await fetch("/api/station/summary", { cache: "no-store" });
      if (response.ok) applySummary(await response.json());
    } catch (error) {
      renderCamera();
    }
  };

  const refreshWeather = async () => {
    try {
      const place = state.weatherPlace;
      const response = await fetch("https://api.open-meteo.com/v1/forecast?latitude=" + encodeURIComponent(place.latitude) + "&longitude=" + encodeURIComponent(place.longitude) + "&current=temperature_2m,weather_code&hourly=temperature_2m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=" + encodeURIComponent(place.timezone) + "&forecast_days=3");
      if (!response.ok) return;
      state.weather = await response.json();
      renderWeather();
    } catch (error) {
      root().querySelector("#dashCondition").textContent = "Weather unavailable";
    }
  };

  
  const savePlaces = () => localStorage.setItem(PLACE_KEY, JSON.stringify({ weather: state.weatherPlace, clock: state.clock }));
  const placeDetail = (place) => [place.admin1, place.country, place.timezone].filter(Boolean).join(" · ");
  const renderPlaceLabels = () => {
    const view = root();
    if (!view) return;
    const setText = (id, value) => { const el = view.querySelector("#" + id); if (el) el.textContent = value; };
    setText("dashLocationName", state.weatherPlace.name);
    setText("dashZoneName", state.clock.timezone);
    setText("dashZoneCity", state.clock.name);
    setText("dashPlace", state.clock.country ? state.clock.name + " · " + state.clock.country : state.clock.name);
  };
  const searchPlaces = async (query) => {
    const text = query.trim();
    if (text.length < 2) return SUGGESTED_PLACES.slice();
    const language = /[\u3400-\u9fff]/.test(text) ? "zh" : "en";
    const response = await fetch("https://geocoding-api.open-meteo.com/v1/search?count=6&language=" + language + "&format=json&name=" + encodeURIComponent(text));
    if (!response.ok) return [];
    const data = await response.json();
    return (data.results || []).filter((item) => item.timezone && zoneOk(item.timezone) && item.latitude != null).map((item) => ({
      name: item.name, country: item.country || "", admin1: item.admin1 || "", latitude: item.latitude, longitude: item.longitude, timezone: item.timezone
    }));
  };
  const resultMarkup = (places) => places.length ? places.map((place, index) => '<button class="dash-place" type="button" data-place="' + index + '"><strong>' + escapeHtml(place.name) + '</strong><small>' + escapeHtml(placeDetail(place)) + '</small></button>').join("") : '<p class="dash-picker-empty">No matching city</p>';
  const closePickers = () => {
    const view = root();
    if (!view) return;
    view.querySelectorAll(".dash-picker").forEach((panel) => { panel.hidden = true; });
    view.querySelectorAll("[aria-expanded='true']").forEach((button) => button.setAttribute("aria-expanded", "false"));
  };
  const positionPicker = (button, panel) => {
    const rect = button.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 24);
    let left = rect.left;
    if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;
    panel.style.top = Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 380)) + "px";
    panel.style.left = Math.max(12, left) + "px";
    panel.style.width = width + "px";
  };
  const showPlaces = async (kind, query) => {
    const token = (state.pickerToken = (state.pickerToken || 0) + 1);
    const list = root().querySelector(kind === "weather" ? "#dashLocationResults" : "#dashClockResults");
    list.innerHTML = '<p class="dash-picker-empty">Searching…</p>';
    let places = [];
    try { places = await searchPlaces(query); } catch (error) { places = []; }
    if (token !== state.pickerToken) return;
    state.pickerResults = places;
    state.pickerKind = kind;
    list.innerHTML = resultMarkup(places);
  };
  const applyPlace = (kind, place) => {
    if (!place) return;
    const next = { name: place.name, country: place.country || "", admin1: place.admin1 || "", latitude: place.latitude, longitude: place.longitude, timezone: place.timezone };
    if (kind === "weather") {
      state.weatherPlace = next;
      savePlaces();
      renderPlaceLabels();
      const condition = root().querySelector("#dashCondition");
      if (condition) condition.textContent = "Loading " + next.name;
      refreshWeather();
    } else {
      state.clock = next;
      savePlaces();
      renderClock();
      if (state.summary) renderEvents();
    }
    closePickers();
  };
  const bindPickers = () => {
    const view = root();
    const open = (kind) => {
      const button = view.querySelector(kind === "weather" ? "#dashLocationButton" : "#dashZoneButton");
      const panel = view.querySelector(kind === "weather" ? "#dashLocationPicker" : "#dashClockPicker");
      const opening = panel.hidden;
      closePickers();
      if (!opening) return;
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      positionPicker(button, panel);
      const input = panel.querySelector("input");
      input.value = "";
      input.focus();
      showPlaces(kind, "");
    };
    view.querySelector("#dashLocationButton").addEventListener("click", () => open("weather"));
    view.querySelector("#dashZoneButton").addEventListener("click", () => open("clock"));
    view.querySelectorAll(".dash-picker input").forEach((input) => {
      input.addEventListener("input", () => {
        clearTimeout(state.pickerTimer);
        const kind = input.id === "dashLocationSearch" ? "weather" : "clock";
        state.pickerTimer = setTimeout(() => showPlaces(kind, input.value), 220);
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closePickers();
        if (event.key === "Enter" && state.pickerResults && state.pickerResults[0]) {
          event.preventDefault();
          applyPlace(input.id === "dashLocationSearch" ? "weather" : "clock", state.pickerResults[0]);
        }
      });
    });
    view.querySelectorAll(".dash-picker-list").forEach((list) => {
      list.addEventListener("click", (event) => {
        const button = event.target.closest("[data-place]");
        if (!button) return;
        applyPlace(list.id === "dashLocationResults" ? "weather" : "clock", state.pickerResults[Number(button.dataset.place)]);
      });
    });
    document.addEventListener("click", (event) => {
      if (event.target.closest(".dash-picker, #dashLocationButton, #dashZoneButton")) return;
      closePickers();
    });
    window.addEventListener("resize", closePickers);
  };

  const boot = () => {
    ensure();
    weatherFx.watch();
    renderClock();
    refresh();
    refreshWeather();
    setInterval(renderClock, 30000);
    setInterval(refresh, 20000);
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
