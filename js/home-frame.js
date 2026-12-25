(() => {
  const MODE_KEY = "xthings-home-frame-mode";
  const SCENE_KEY = "xthings-home-frame-scene";
  const SCENE_ACTIONS_KEY = "xthings-home-frame-scene-actions";
  const AREA_KEY = "xthings-home-frame-area";
  const DELAY_KEY = "xthings-home-frame-delay";
  const DELAY_NOTICE_KEY = "xthings-home-frame-delay-notice";
  const SCENE_LIST_KEY = "xthings-home-frame-scene-list";
  const DEFAULT_SCENES = [
    { id: "home", name: "Home", icon: "house" },
    { id: "away", name: "Away", icon: "shield" },
    { id: "sleep", name: "Sleep", icon: "moon" },
    { id: "wake", name: "Wake Up", icon: "sun" }
  ];
  const storedMode = localStorage.getItem(MODE_KEY) || "disarmed";
  const storedScene = localStorage.getItem(SCENE_KEY);
  const storedDelay = Number(localStorage.getItem(DELAY_KEY) || 0);
  const pendingDelay = storedMode !== "disarmed" && Number.isFinite(storedDelay) && storedDelay > Date.now() ? storedDelay : 0;
  if (!pendingDelay) {
    localStorage.removeItem(DELAY_KEY);
    localStorage.removeItem(DELAY_NOTICE_KEY);
  }
  const sceneForMode = (mode, preferred) => {
    if (mode === "away") return "away";
    if (mode === "stay") return "sleep";
    return preferred === "home" || preferred === "wake" ? preferred : "home";
  };
  const state = {
    summary: null,
    mode: storedMode,
    scene: sceneForMode(storedMode, storedScene),
    area: localStorage.getItem(AREA_KEY) || "all",
    notice: pendingDelay ? (localStorage.getItem(DELAY_NOTICE_KEY) || "Exit delay 00:45") : "",
    delayUntil: pendingDelay,
    todayHours: null,
    countedKeys: new Set(),
    now: new Date()
  };

  const root = () => document.querySelector("#view-dashboard");
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
  const eventDate = (value) => {
    const date = new Date(String(value || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const ZONE = "America/Los_Angeles";
  const zoneParts = (date) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(date);
    const value = (type) => parts.find((part) => part.type === type)?.value || "";
    const hour = Number(value("hour"));
    return { year: value("year"), month: value("month"), day: value("day"), hour: hour === 24 ? 0 : hour };
  };
  const zoneHour = (date) => zoneParts(date).hour;
  const zoneDayKey = (date) => {
    const parts = zoneParts(date);
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const clock = (date) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(date || state.now);
  const placeStamp = (date = new Date()) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
  const devices = () => state.summary?.devices || [];
  const inArea = (device) => state.area === "all" || device.area === state.area;
  const cameras = () => devices().filter((device) => device.kind === "camera" && inArea(device));
  const others = () => devices().filter((device) => device.kind !== "camera" && inArea(device));
  const events = () => [...(state.summary?.vlm_events || [])].sort((a, b) => (eventDate(b.created_at)?.getTime() || 0) - (eventDate(a.created_at)?.getTime() || 0));
  const activity = () => [...(state.summary?.activity_events || [])].sort((a, b) => (eventDate(b.time)?.getTime() || 0) - (eventDate(a.time)?.getTime() || 0));
  const openView = (view) => { if (typeof window.showView === "function") window.showView(view); };

  const isOpenSensor = (device) => /\b(open|unlocked|leak|wet|triggered)\b/i.test(`${device.status_label || ""} ${device.lock_state || ""} ${device.switch_state || ""}`);
  const isSafety = (device) => /water|leak|smoke|fire/i.test(`${device.name || ""} ${device.device_class || ""} ${device.status_label || ""}`);
  const batteryLow = (device) => {
    const level = batteryPercent(device.battery);
    return level !== null && level <= 20;
  };
  const riskWord = (level) => {
    const value = String(level || "none").toLowerCase();
    if (value === "high" || value === "critical") return "High risk";
    if (value === "medium" || value === "low" || value === "warning") return value === "low" ? "Low risk" : "Medium risk";
    return "Clear";
  };
  const modeLabel = () => ({ disarmed: "Disarmed", stay: "Armed Stay", away: "Armed Away" }[state.mode] || "Disarmed");

  const house = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 11.2 12 4l8 7.2"/><path d="M7 10.5V20h10v-9.5"/></svg>`;
  const shield = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3 5 6v6c0 4.2 2.8 7.2 7 8.8 4.2-1.6 7-4.6 7-8.8V6l-7-3Z"/></svg>`;

  const setMode = (mode, source) => {
    const openDevice = others().find(isOpenSensor);
    if (mode === "away" && openDevice) {
      state.notice = `${openDevice.name} is open. Away did not start. ${modeLabel()} remains.`;
      render();
      return;
    }
    state.mode = mode;
    state.scene = sceneForMode(mode, source === "Home" ? "home" : source === "Wake Up" ? "wake" : state.scene);
    localStorage.setItem(MODE_KEY, mode);
    localStorage.setItem(SCENE_KEY, state.scene);
    state.delayUntil = mode === "disarmed" ? 0 : Date.now() + 45000;
    state.notice = mode === "disarmed" ? "" : `Exit delay 00:45${source ? ` · ${source}` : ""}`;
    if (state.delayUntil) {
      localStorage.setItem(DELAY_KEY, String(state.delayUntil));
      localStorage.setItem(DELAY_NOTICE_KEY, state.notice);
    } else {
      localStorage.removeItem(DELAY_KEY);
      localStorage.removeItem(DELAY_NOTICE_KEY);
    }
    render();
  };

  const dayStart = (date = state.now) => {
    const parts = zoneParts(date);
    const wall = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 0, 0, 0);
    let utc = wall;
    for (let pass = 0; pass < 3; pass += 1) {
      const shown = zoneParts(new Date(utc));
      const shownUtc = Date.UTC(Number(shown.year), Number(shown.month) - 1, Number(shown.day), shown.hour, 0, 0);
      utc = wall - (shownUtc - utc);
    }
    return new Date(utc);
  };
  const isVlmSample = (item) => Boolean(item && (item.entity_id || String(item.snapshot_url || "").includes("/api/station/activity/vlm/")));
  const hourCounts = () => {
    if (Array.isArray(state.todayHours) && state.todayHours.length === 24) return state.todayHours.slice();
    const counts = Array.from({ length: 24 }, () => 0);
    const start = dayStart();
    const end = start.getTime() + 24 * 3600000;
    const stamp = (value) => eventDate(value);
    [...events().filter((item) => !isVlmSample(item)).map((item) => stamp(item.created_at)), ...activity().map((item) => stamp(item.time))].forEach((time) => {
      if (!time) return;
      const ms = time.getTime();
      if (ms < start.getTime() || ms >= end) return;
      counts[zoneHour(time)] += 1;
    });
    return counts;
  };
  const applyTodayHours = (payload) => {
    const raw = payload?.today_hours;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const start = dayStart();
    const end = start.getTime() + 24 * 3600000;
    const counts = Array.from({ length: 24 }, () => 0);
    Object.entries(raw).forEach(([hour, count]) => {
      const date = eventDate(`${hour}:00:00Z`);
      if (!date) return;
      const ms = date.getTime();
      if (ms < start.getTime() || ms >= end) return;
      counts[zoneHour(date)] += Number(count) || 0;
    });
    state.todayHours = counts;
    state.countedKeys = new Set([
      ...(payload.vlm_events || []).map((item) => `vlm:${item.id}`),
      ...(payload.activity_events || []).map((item) => `activity:${item.id}`),
    ]);
  };
  const countFreshEvents = (items, seen, field, prefix) => {
    if (!Array.isArray(state.todayHours)) return;
    const start = dayStart().getTime();
    const end = start + 24 * 3600000;
    items.forEach((item) => {
      const key = `${prefix}:${item?.id}`;
      if (!item || item.id == null || seen.has(String(item.id)) || state.countedKeys?.has(key)) return;
      const date = eventDate(item[field]);
      if (!date || date.getTime() < start || date.getTime() >= end) return;
      state.todayHours[zoneHour(date)] += 1;
      state.countedKeys.add(key);
    });
  };

  const alertIcon = {
    alarm: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3 5 6v6c0 4.2 2.8 7.2 7 8.8 4.2-1.6 7-4.6 7-8.8V6l-7-3Z"/></svg>`,
    battery: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="7" width="16" height="10" rx="2"/><path d="M20 10h1.2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H20"/><path d="M5 12h6"/></svg>`,
    offline: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 9 9-6 9 6"/><path d="M5 10.5V20h14v-9.5"/><path d="m9 20 6-7"/></svg>`,
    ai: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8.5 6 6h12l2 2.5v9A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5v-9Z"/><circle cx="12" cy="13" r="2.4"/></svg>`
  };

  const attention = () => {
    const items = [];
    const asleep = (device) => String(device.status_label || "").toLowerCase() === "asleep";
    const offline = (device) => device.online === false && !asleep(device);
    if (state.mode !== "disarmed") {
      others().filter(isOpenSensor).forEach((device) => items.push({ kind: "alarm", tag: "Alarm", title: device.name, detail: "Opened while armed", view: "devices" }));
    }
    others().filter((device) => isSafety(device) && isOpenSensor(device)).forEach((device) => items.push({ kind: "alarm", tag: "Alarm", title: device.name, detail: "Safety sensor triggered", view: "devices" }));
    events().slice(0, 8).forEach((event) => {
      const behavior = String(event.behavior || "").replace(/\s+/g, " ").trim() || "Scene analyzed";
      items.push({
        kind: "ai",
        action: "analysis",
        eventId: event.id,
        cameraId: event.camera_id || "",
        createdAt: event.created_at || "",
        tag: whenLabel(event.created_at),
        title: event.camera || "Camera",
        detail: behavior,
        shot: event.snapshot_url || ""
      });
    });
    others().forEach((device) => {
      if (offline(device)) items.push({ kind: "offline", tag: "Offline", title: device.name, detail: "Not responding", view: "devices" });
      const level = batteryPercent(device.battery);
      if (level !== null && level <= 20) items.push({ kind: "battery", action: "device", deviceId: device.id, tag: whenLabel(deviceSeen(device)), title: device.name, detail: "Battery low" });
    });
    return items;
  };

  const securityCard = () => {
    const openDevices = others().filter(isOpenSensor);
    const delay = Math.max(0, Math.ceil((state.delayUntil - Date.now()) / 1000));
    const countdown = delay ? state.notice.replace(/00:45/, `00:${String(delay).padStart(2, "0")}`) : "";
    const notice = delay ? "" : state.notice;
    const sensorValue = openDevices.length ? `${openDevices.length} open` : "All closed";
    const sensorDetail = openDevices.length === 1 ? openDevices[0].name : openDevices.length > 1 ? openDevices.slice(0, 2).map((device) => device.name).join(", ") : "";
    return `<section class="hf-card hf-security">
      <div class="hf-status">
        <span class="hf-mark ${escapeHtml(state.mode)}" aria-hidden="true">${state.mode === "stay" ? house : shield}</span>
        <div>
          <small class="${countdown ? "is-delay" : ""}">${escapeHtml(countdown || "Current status")}</small>
          <strong>${escapeHtml(modeLabel())}</strong>
        </div>
      </div>
      <div class="hf-sensor${openDevices.length ? " is-open" : ""}">
        <small>Sensors</small>
        <strong>${escapeHtml(sensorValue)}</strong>
        ${sensorDetail ? `<em>${escapeHtml(sensorDetail)}</em>` : ""}
      </div>
      <div class="hf-arms" role="group" aria-label="Security mode">
        ${[
          ["disarmed", "Disarm", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8.2a4 4 0 0 1 7.5-1.8"/></svg>`],
          ["stay", "Arm Stay", house],
          ["away", "Arm Away", shield]
        ].map(([mode, label, icon]) => `<button type="button" data-mode="${mode}" aria-pressed="${state.mode === mode ? "true" : "false"}" class="${state.mode === mode ? "is-on" : ""}"><span class="hf-arm-ico" aria-hidden="true">${icon}</span><span>${label}</span></button>`).join("")}
      </div>
      ${notice ? `<div class="hf-notice">${escapeHtml(notice)}</div>` : ""}
    </section>`;
  };

  const sceneSvg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const SCENE_ICON_SVG = {
    house: sceneSvg(`<path d="M4 11.2 12 4l8 7.2"/><path d="M7 10.5V20h10v-9.5"/>`),
    shield: sceneSvg(`<path d="M12 3 5 6v6c0 4.2 2.8 7.2 7 8.8 4.2-1.6 7-4.6 7-8.8V6l-7-3Z"/>`),
    moon: sceneSvg(`<path d="M16 3.2A8.5 8.5 0 1 0 20.8 15 7 7 0 0 1 16 3.2Z"/>`),
    sun: sceneSvg(`<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>`),
    bed: sceneSvg(`<path d="M3 18V11a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7"/><path d="M3 14h18M6 9V7a2 2 0 0 1 2-2h2v4"/>`),
    lamp: sceneSvg(`<path d="M9 21h6M12 15v6"/><path d="M8 15h8l1-5H7l1 5Z"/><path d="M12 4v3M9.5 6.2 8 4.8M14.5 6.2 16 4.8"/>`),
    coffee: sceneSvg(`<path d="M5 8h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4V8Z"/><path d="M16 9h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 4c.4.8.4 1.4 0 2.2M11 4c.4.8.4 1.4 0 2.2"/>`),
    film: sceneSvg(`<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>`),
    music: sceneSvg(`<path d="M9 18V6l10-2v12"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="16" r="2"/>`),
    lock: sceneSvg(`<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>`),
    door: sceneSvg(`<path d="M6 21V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16"/><path d="M4 21h16"/><path d="M15 12h.1"/>`),
    bell: sceneSvg(`<path d="M6 16V10a6 6 0 1 1 12 0v6l1 2H5l1-2Z"/><path d="M10 19a2 2 0 0 0 4 0"/>`),
    leaf: sceneSvg(`<path d="M5 19C13 19 19 11 19 5 13 5 5 11 5 19Z"/><path d="M8 16c2-2 4-4 7-6"/>`),
    car: sceneSvg(`<path d="M3 16h18l-2-6H7L3 16Z"/><path d="M6 16v2M18 16v2"/><path d="M7 10l1.5-4h7L17 10"/>`),
    meal: sceneSvg(`<path d="M6 3v7M4 3v4a2 2 0 0 0 4 0V3M6 10v11"/><path d="M16 3v8M14 5c0 2 2 3 2 6v9"/>`),
    bath: sceneSvg(`<path d="M5 12h14v2a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5v-2Z"/><path d="M7 12V7a2 2 0 0 1 2-2h1"/><path d="M6 19l-1 2M18 19l1 2"/>`),
    book: sceneSvg(`<path d="M5 5h6a3 3 0 0 1 3 3v12H8a3 3 0 0 0-3 3V5Z"/><path d="M19 5h-6a3 3 0 0 0-3 3"/><path d="M14 20h5a3 3 0 0 1 3-3V5"/>`),
    heart: sceneSvg(`<path d="M12 19s-6.5-3.8-6.5-8A3.5 3.5 0 0 1 12 9a3.5 3.5 0 0 1 6.5 2c0 4.2-6.5 8-6.5 8Z"/>`),
    star: sceneSvg(`<path d="m12 3 2.4 5.2L20 9l-4 3.8.9 5.7L12 15.8 7.1 18.5 8 12.8 4 9l5.6-.8L12 3Z"/>`),
    cloud: sceneSvg(`<path d="M7 17h10a4 4 0 0 0 .4-8 5.5 5.5 0 0 0-10.6 1.6A3.5 3.5 0 0 0 7 17Z"/>`)
  };
  const SCENE_ICONS = Object.keys(SCENE_ICON_SVG);
  const sceneIcon = (scene) => SCENE_ICON_SVG[scene.icon] || SCENE_ICON_SVG.house;
  const sceneList = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(SCENE_LIST_KEY) || "");
      if (!Array.isArray(parsed) || !parsed.length) return DEFAULT_SCENES.map((item) => ({ ...item }));
      const saved = parsed.flatMap((item) => {
        if (!item || !item.id || !item.name) return [];
        return [{ id: String(item.id), name: String(item.name).slice(0, 24), icon: SCENE_ICONS.includes(item.icon) ? item.icon : "house" }];
      });
      return saved.length ? saved : DEFAULT_SCENES.map((item) => ({ ...item }));
    } catch (error) {
      return DEFAULT_SCENES.map((item) => ({ ...item }));
    }
  };
  const saveSceneList = (list) => localStorage.setItem(SCENE_LIST_KEY, JSON.stringify(list));
  const sceneById = (id) => sceneList().find((item) => item.id === id);
  const controllableDevices = () => devices().filter((device) => device.control_type === "switch" || device.control_type === "lock");
  const actionAllowed = (device, action) => device?.control_type === "switch" ? action === "on" || action === "off" : device?.control_type === "lock" ? action === "lock" || action === "unlock" : false;
  const actionLabel = (action) => ({ on: "Turn on", off: "Turn off", lock: "Lock", unlock: "Unlock" }[action] || action);
  const loadSceneActions = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(SCENE_ACTIONS_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      return {};
    }
  };
  const sceneActions = (id) => {
    const saved = loadSceneActions()[id];
    if (!Array.isArray(saved)) return [];
    const known = new Map(controllableDevices().map((device) => [device.id, device]));
    return saved.filter((item) => actionAllowed(known.get(item.deviceId), item.action));
  };
  const sceneStatus = (scene) => {
    const count = sceneActions(scene.id).length;
    return count ? `${count} device${count === 1 ? "" : "s"}` : "Not set";
  };
  const saveSceneActions = (id, actions) => {
    const all = loadSceneActions();
    all[id] = actions;
    localStorage.setItem(SCENE_ACTIONS_KEY, JSON.stringify(all));
  };
  const sendDeviceAction = async (device, action) => {
    const route = device.control_type === "lock" ? "lock" : "switch";
    const response = await fetch(`/api/station/zwave/node/${device.node_id}/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ action })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.accepted === false) throw new Error(payload.error || payload.message || "Command failed");
  };
  const runScene = async (scene) => {
    const actions = sceneActions(scene.id);
    const known = new Map(controllableDevices().map((device) => [device.id, device]));
    let sent = 0;
    let failed = 0;
    await Promise.all(actions.map(async (item) => {
      const device = known.get(item.deviceId);
      if (!device?.node_id) {
        failed += 1;
        return;
      }
      try {
        await sendDeviceAction(device, item.action);
        sent += 1;
      } catch (error) {
        failed += 1;
      }
    }));
    const toast = document.getElementById("toast");
    const message = failed ? `${scene.name}: ${sent} sent, ${failed} failed` : `${scene.name}: ${sent} action${sent === 1 ? "" : "s"} sent`;
    if (toast) {
      toast.textContent = message;
      toast.classList.add("show");
      window.clearTimeout(runScene.timer);
      runScene.timer = window.setTimeout(() => toast.classList.remove("show"), 3200);
    }
    refresh();
  };
  let sceneDraft = [];
  let sceneMeta = { id: "", name: "", icon: "house" };
  let sceneIconsOpen = false;
  const defaultAction = (device) => device.control_type === "lock" ? "lock" : "on";
  const actionChoices = (device) => device.control_type === "lock" ? [["lock", "Lock"], ["unlock", "Unlock"]] : [["on", "Turn on"], ["off", "Turn off"]];
  const sceneDevice = (id) => controllableDevices().find((device) => device.id === id);
  const paintSceneEditor = () => {
    const box = document.getElementById("hfSceneDialog");
    if (!box) return;
    const known = sceneDraft.flatMap((item) => {
      const device = sceneDevice(item.deviceId);
      return device && actionAllowed(device, item.action) ? [{ ...item, device }] : [];
    });
    sceneDraft = known.map(({ deviceId, action }) => ({ deviceId, action }));
    const list = box.querySelector("[data-scene-devices]");
    list.innerHTML = known.length
      ? known.map(({ device, action }) => `<article class="hf-scene-device"><div><b>${escapeHtml(device.name || "Device")}</b><small>${escapeHtml(device.area || device.control_type)}</small></div><div class="hf-scene-choices">${actionChoices(device).map(([value, label]) => `<button type="button" data-scene-action="${value}" data-scene-target="${escapeHtml(device.id)}" class="${value === action ? "is-on" : ""}">${label}</button>`).join("")}</div><button class="hf-scene-remove" type="button" data-scene-remove="${escapeHtml(device.id)}" aria-label="Remove ${escapeHtml(device.name || "device")}">×</button></article>`).join("")
      : `<p class="hf-scene-none">${controllableDevices().length ? "No devices yet." : "No switches or locks are available."}</p>`;
    const used = new Set(sceneDraft.map((item) => item.deviceId));
    const available = controllableDevices().filter((device) => !used.has(device.id)).sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));
    box.querySelector("[data-scene-picker]").innerHTML = available.length
      ? available.map((device) => `<button type="button" data-scene-pick="${escapeHtml(device.id)}"><b>${escapeHtml(device.name || "Device")}</b><small>${escapeHtml([device.area, device.control_type === "lock" ? "Lock" : "Switch"].filter(Boolean).join(" · "))}</small></button>`).join("")
      : `<p class="hf-scene-none">${controllableDevices().length ? "Every available device is already added." : "No switches or locks are available."}</p>`;
    box.querySelector("[data-scene-add]").hidden = !available.length;
    box.querySelector("[data-scene-current]").innerHTML = sceneIcon({ icon: sceneMeta.icon });
    box.querySelector("[data-scene-current]").setAttribute("aria-expanded", sceneIconsOpen ? "true" : "false");
    const icons = box.querySelector("[data-scene-icons]");
    icons.classList.toggle("is-open", sceneIconsOpen);
    icons.innerHTML = sceneIconsOpen
      ? SCENE_ICONS.map((icon) => `<button type="button" data-scene-icon="${icon}" class="${sceneMeta.icon === icon ? "is-on" : ""}" aria-label="${icon}">${sceneIcon({ icon })}</button>`).join("")
      : "";
  };
  const showScenePane = (name) => {
    const box = document.getElementById("hfSceneDialog");
    if (!box) return;
    box.querySelector("[data-scene-pane='edit']").hidden = name !== "edit";
    box.querySelector("[data-scene-pane='pick']").hidden = name !== "pick";
  };
  const sceneDialog = () => {
    let box = document.getElementById("hfSceneDialog");
    if (box) return box;
    box = document.createElement("div");
    box.id = "hfSceneDialog";
    box.className = "hf-dialog";
    box.hidden = true;
    box.innerHTML = `<form class="hf-dialog-card hf-scene-dialog" role="dialog" aria-modal="true" aria-labelledby="hfSceneTitle"><button class="hf-dialog-close" type="button" data-dialog-close aria-label="Close">×</button><section data-scene-pane="edit"><div class="hf-scene-editor"><h2 id="hfSceneTitle">Edit scene</h2><div class="hf-scene-identity"><button class="hf-scene-current" type="button" data-scene-current data-scene-icon-toggle aria-label="Change icon"></button><label class="hf-scene-name">Name<input data-scene-name maxlength="24" autocomplete="off" placeholder="Scene name"></label></div><div class="hf-scene-icons" data-scene-icons></div><p>These devices run when the scene is tapped.</p><div data-scene-devices></div><button class="hf-scene-add" type="button" data-scene-add><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add device</button><div class="hf-scene-editor-actions"><button type="button" data-dialog-close>Cancel</button><button type="submit">Save</button></div></div></section><section data-scene-pane="pick" hidden><div class="hf-scene-editor"><button class="hf-scene-back" type="button" data-scene-back>Back</button><h2>Add device</h2><p>Choose one device to add.</p><div class="hf-scene-picker" data-scene-picker></div></div></section></form>`;
    const close = () => {
      if (box.hidden) return;
      box.hidden = true;
      window.syncPageScrollLock?.();
    };
    box.addEventListener("click", (event) => {
      if (event.target === box || event.target.closest("[data-dialog-close]")) {
        close();
        return;
      }
      if (event.target.closest("[data-scene-add]")) {
        showScenePane("pick");
        return;
      }
      if (event.target.closest("[data-scene-back]")) {
        showScenePane("edit");
        return;
      }
      const pick = event.target.closest("[data-scene-pick]");
      if (pick) {
        const device = sceneDevice(pick.dataset.scenePick);
        if (device && !sceneDraft.some((item) => item.deviceId === device.id)) sceneDraft.push({ deviceId: device.id, action: defaultAction(device) });
        paintSceneEditor();
        showScenePane("edit");
        return;
      }
      const remove = event.target.closest("[data-scene-remove]");
      if (remove) {
        sceneDraft = sceneDraft.filter((item) => item.deviceId !== remove.dataset.sceneRemove);
        paintSceneEditor();
        return;
      }
      const choice = event.target.closest("[data-scene-action]");
      if (choice) {
        sceneDraft = sceneDraft.map((item) => item.deviceId === choice.dataset.sceneTarget ? { ...item, action: choice.dataset.sceneAction } : item);
        paintSceneEditor();
        return;
      }
      if (event.target.closest("[data-scene-icon-toggle]")) {
        sceneIconsOpen = true;
        paintSceneEditor();
        return;
      }
      const icon = event.target.closest("[data-scene-icon]");
      if (icon) {
        sceneMeta.icon = icon.dataset.sceneIcon;
        sceneIconsOpen = false;
        paintSceneEditor();
      }
    });
    box.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!sceneMeta.id) return;
      const name = box.querySelector("[data-scene-name]").value.trim().slice(0, 24) || "Scene";
      const current = sceneList();
      const next = { id: sceneMeta.id, name, icon: SCENE_ICONS.includes(sceneMeta.icon) ? sceneMeta.icon : "house" };
      const index = current.findIndex((item) => item.id === next.id);
      if (index >= 0) current[index] = next;
      else current.push(next);
      saveSceneList(current);
      saveSceneActions(next.id, sceneDraft);
      close();
      render();
    });
    box.addEventListener("wheel", (event) => {
      const card = box.querySelector(".hf-dialog-card");
      const canScroll = card && card.contains(event.target) && card.scrollHeight > card.clientHeight + 1;
      if (!canScroll) event.preventDefault();
    }, { passive: false });
    document.body.append(box);
    return box;
  };
  const openSceneEditor = (scene) => {
    const box = sceneDialog();
    sceneMeta = { id: scene.id, name: scene.name, icon: scene.icon || "house" };
    sceneIconsOpen = false;
    sceneDraft = sceneActions(scene.id).map((item) => ({ deviceId: item.deviceId, action: item.action }));
    box.dataset.scene = scene.id;
    box.querySelector("[data-scene-name]").value = scene.name;
    paintSceneEditor();
    showScenePane("edit");
    const wasHidden = box.hidden;
    box.hidden = false;
    if (wasHidden) window.syncPageScrollLock?.();
  };
  const sceneCard = () => `<section class="hf-card hf-scenes">
    <div class="hf-card-title"><h2>Scenes</h2><button class="hf-scene-create" type="button" data-scene-create aria-label="Add scene"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></button></div>
    <div class="hf-scene-row" role="group" aria-label="Scenes">${sceneList().map((scene) => `<div class="hf-scene"><button class="hf-scene-main" type="button" data-scene="${escapeHtml(scene.id)}"><span class="hf-scene-ico" aria-hidden="true">${sceneIcon(scene)}</span><span class="hf-scene-copy"><b>${escapeHtml(scene.name)}</b><i>${escapeHtml(sceneStatus(scene))}</i></span></button><button class="hf-scene-edit" type="button" data-scene-edit="${escapeHtml(scene.id)}" aria-label="Edit ${escapeHtml(scene.name)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg></button></div>`).join("")}</div>
  </section>`;

  const activityCard = () => {
    const counts = hourCounts();
    const total = counts.reduce((sum, count) => sum + count, 0);
    const peak = Math.max(0, ...counts);
    const scale = Math.max(1, peak);
    const mid = Math.round(scale / 2);
    const hour = zoneHour(state.now);
    const chart = counts.map((count, index) => {
      const height = count ? Math.max(4, Math.round((count / scale) * 128)) : 2;
      return `<i class="${index === hour ? "is-now" : ""}${count ? "" : " is-empty"}" style="height:${height}px" title="${count}"></i>`;
    }).join("");
    const yAxis = [scale, mid, 0].filter((value, index, all) => all.indexOf(value) === index).map((value) => `<span>${value}</span>`).join("");
    return `<section class="hf-card hf-activity">
      <div class="hf-activity-head">
        <h2>24-hour activity</h2>
        <span>${total ? `${total} event${total === 1 ? "" : "s"} today` : "No events today"}</span>
      </div>
      <div class="hf-chart">
        <div class="hf-plot">
          <div class="hf-yaxis" aria-hidden="true">${yAxis}</div>
          <div class="hf-bars" aria-hidden="true">${chart}</div>
        </div>
        <div class="hf-axis" aria-hidden="true"><div class="hf-xaxis"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>
      </div>
    </section>`;
  };

  const whenLabel = (value) => {
    const date = value instanceof Date ? value : eventDate(value);
    if (!date) return "";
    const time = clock(date);
    if (zoneDayKey(date) === zoneDayKey(state.now)) return time;
    return `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, month: "short", day: "numeric" }).format(date)} ${time}`;
  };
  const deviceSeen = (device) => {
    const stamps = [];
    (device.log || []).forEach((item) => stamps.push(eventDate(item.time)));
    activity().forEach((item) => {
      if (item.device_id === device.id || item.node_id === device.node_id) stamps.push(eventDate(item.time));
    });
    stamps.push(eventDate(device.last_seen));
    return stamps.filter(Boolean).sort((left, right) => right - left)[0] || null;
  };
  const attentionCard = () => {
    const items = attention();
    const body = items.length
      ? `<div class="hf-attention-list">${items.map((item) => {
          const action = item.action === "analysis"
            ? ` data-attention="analysis" data-event-id="${escapeHtml(item.eventId)}"`
            : item.action === "device"
              ? ` data-attention="device" data-device-id="${escapeHtml(item.deviceId)}"`
              : ` data-open="${escapeHtml(item.view)}"`;
          const review = item.cameraId ? ` data-review-camera="${escapeHtml(item.cameraId)}" data-review-name="${escapeHtml(item.title)}" data-review-event="${escapeHtml(item.eventId)}" data-review-start="${escapeHtml(item.createdAt)}"` : "";
          return `<button class="hf-alert is-${escapeHtml(item.kind)}${item.cameraId ? " is-event" : ""}" type="button"${action}${review}><span class="hf-alert-icon">${item.shot ? `<img alt="" src="${escapeHtml(item.shot)}">` : alertIcon[item.kind] || ""}</span><span class="hf-alert-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></span>${item.tag ? `<time class="hf-alert-time">${escapeHtml(item.tag)}</time>` : ""}</button>`;
        }).join("")}</div>`
      : `<div class="hf-empty"><div><b>✓</b><strong>All clear</strong><small>Nothing needs attention</small></div></div>`;
    return `<section class="hf-card hf-attention"><div class="hf-attention-head"><h2>Needs Attention</h2></div>${body}</section>`;
  };
  const analysisDialog = () => {
    let box = document.getElementById("hfAnalysisDialog");
    if (box) return box;
    box = document.createElement("div");
    box.id = "hfAnalysisDialog";
    box.className = "hf-dialog";
    box.hidden = true;
    box.innerHTML = `<div class="hf-dialog-card hf-analysis" role="dialog" aria-modal="true" aria-labelledby="hfAnalysisTitle"><div class="hf-analysis-photo"><img data-dialog-image alt="" /></div><div class="hf-analysis-copy"><button class="hf-dialog-close" type="button" data-dialog-close aria-label="Close">×</button><p class="hf-analysis-kicker">Vision analysis</p><h2 id="hfAnalysisTitle" data-dialog-title></h2><p class="hf-analysis-time" data-dialog-time></p><div class="hf-analysis-stats"><div class="hf-analysis-stat"><span>People</span><b data-dialog-count></b></div><div class="hf-analysis-stat"><span>Risk</span><b data-dialog-risk></b></div></div><div class="hf-analysis-scene"><span data-dialog-label>Scene</span><p data-dialog-body></p></div></div></div>`;
    const close = () => {
      if (box.hidden) return;
      box.hidden = true;
      window.syncPageScrollLock?.();
    };
    box.addEventListener("click", (event) => {
      if (event.target === box || event.target.closest("[data-dialog-close]")) close();
    });
    box.addEventListener("wheel", (event) => {
      const card = box.querySelector(".hf-dialog-card");
      const canScroll = card && card.contains(event.target) && card.scrollHeight > card.clientHeight + 1;
      if (!canScroll) event.preventDefault();
    }, { passive: false });
    box.addEventListener("touchmove", (event) => {
      const card = box.querySelector(".hf-dialog-card");
      if (!card || !card.contains(event.target)) event.preventDefault();
    }, { passive: false });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    document.body.append(box);
    return box;
  };
  const openAnalysis = (event) => {
    const box = analysisDialog();
    const image = box.querySelector("[data-dialog-image]");
    const people = Number(event.people);
    const behavior = String(event.behavior || "").replace(/\s+/g, " ").trim() || "Scene analyzed";
    const risk = String(event.risk_level || "none").toLowerCase();
    const riskLabel = risk === "high" ? "High" : risk === "low" ? "Low" : "Clear";
    box.querySelector(".hf-dialog-card").classList.toggle("is-text", !event.snapshot_url);
    image.hidden = !event.snapshot_url;
    image.src = event.snapshot_url || "";
    image.alt = event.camera || "Camera analysis";
    box.querySelector("[data-dialog-title]").textContent = event.camera || "Camera";
    box.querySelector("[data-dialog-time]").textContent = whenLabel(event.created_at);
    box.querySelector("[data-dialog-count]").textContent = Number.isFinite(people) ? String(people) : "–";
    const riskNode = box.querySelector("[data-dialog-risk]");
    riskNode.textContent = riskLabel;
    riskNode.className = risk === "high" ? "is-high" : risk === "low" ? "is-low" : "is-clear";
    box.querySelector("[data-dialog-label]").textContent = people > 0 ? "Behavior" : "Scene";
    box.querySelector("[data-dialog-body]").textContent = behavior;
    const wasHidden = box.hidden;
    box.hidden = false;
    if (wasHidden) window.syncPageScrollLock?.();
  };

  const batteryPercent = (value) => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
    return null;
  };
  const batteryIcon = (level) => {
    const value = Math.max(0, Math.min(100, Math.round(Number(level))));
    const width = value === 0 ? 0 : Math.max(2, Math.round(value / 100 * 14));
    const tone = value <= 20 ? "low" : value <= 50 ? "mid" : "high";
    return `<svg class="battery-icon ${tone}" viewBox="0 0 24 24" aria-hidden="true"><rect x="1.5" y="7" width="18" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"></rect><path d="M20.5 10h1.2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H20.5" fill="currentColor"></path>${width ? `<rect x="3.5" y="9" width="${width}" height="6" rx="1" fill="currentColor"></rect>` : ""}</svg>`;
  };
  const deviceTypeName = (value) => {
    const parts = String(value || "").split("/").map((part) => part.trim()).filter(Boolean);
    const specific = parts.length > 1 ? parts[parts.length - 1] : parts[0] || "";
    return /^(unused|unknown|not used|n\/a)$/i.test(specific) ? (parts[0] || "") : specific;
  };
  const lucideName = (device) => {
    if (device.control_type === "lock") return "lock";
    if (device.control_type === "switch") return "power";
    if (device.control_type === "thermostat" || device.sensor_page === "climate") return "thermometer";
    if (device.sensor_page === "water") return "droplet";
    if (device.sensor_page === "vibration") return "activity";
    if (device.sensor_page === "motion") return "footprints";
    if (device.sensor_page === "glass") return "scan";
    return "bell";
  };
  const deviceFacts = (device) => {
    if (device.control_type === "thermostat") {
      const state = device.thermostat || {};
      const temperature = state.temperature?.value ? `${state.temperature.value}${state.temperature.unit || ""}` : "";
      return [temperature, state.mode?.label, state.operating_state?.label].filter(Boolean).join(" · ");
    }
    if (device.sensor_page === "water") return /leak|wet/i.test(device.status_label || "") ? "Leak" : "Clear";
    if (device.sensor_page === "motion") return /motion|active/i.test(device.status_label || "") ? "Motion" : "Clear";
    return device.status_label || (device.online === false ? "Offline" : "Ready");
  };
  const deviceStatus = (device) => {
    if (device.control_type === "switch") {
      if (device.switch_state === "on") return { label: "On", tone: "good" };
      if (device.switch_state === "off") return { label: "Off", tone: "idle" };
    }
    if (device.control_type === "lock") {
      if (device.lock_state === "locked") return { label: "Locked", tone: "good" };
      if (device.lock_state === "unlocked") return { label: "Unlocked", tone: "warn" };
    }
    const label = device.status_label || (device.online === false ? "Offline" : "Ready");
    const lower = String(label).toLowerCase();
    if (lower === "asleep") return { label: "Asleep", tone: "idle" };
    if (lower === "ready" || lower === "awake" || lower === "responding") return { label, tone: "good" };
    if (/leak|wet|triggered|open/.test(lower)) return { label, tone: "warn" };
    return { label, tone: device.online === false ? "bad" : "idle" };
  };
  const deviceButton = (device) => {
    const batteryValue = batteryPercent(device.battery);
    const batteryTone = batteryValue === null ? "" : batteryValue <= 20 ? "low" : batteryValue <= 50 ? "mid" : "high";
    const battery = batteryValue === null ? "" : `<span class="device-battery ${batteryTone}">${batteryIcon(batteryValue)}${batteryValue}%</span>`;
    const type = deviceTypeName(device.device_class) || "Z-Wave";
    const control = window.stationCardControl?.(device);
    const action = control
      ? `<div class="device-card-action"><span>${escapeHtml(control.label)}</span><button class="card-switch${control.on ? " is-on" : ""}${control.loading ? " is-loading" : ""}" type="button" data-card-command="${escapeHtml(control.command)}" aria-label="${escapeHtml(control.aria)}"${control.disabled ? " disabled" : ""}><i></i></button></div>`
      : `<p class="device-facts">${escapeHtml(deviceFacts(device))}</p>`;
    return `<article class="device-card device-card-plain" data-zwave-device="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area || "")}">
      <div class="device-card-top"><span class="device-icon" aria-hidden="true"><i data-lucide="${lucideName(device)}"></i></span><div class="device-card-identity"><h3>${escapeHtml(device.name)}</h3><p class="device-meta">${escapeHtml(type)}</p></div>${battery}</div>
      ${action}
    </article>`;
  };
  const cameraShot = (device) => {
    if (!device.snapshot_url) return "";
    const id = String(device.primary_entity_id || device.id || "");
    const current = id ? document.querySelector(`#view-dashboard [data-live-snapshot="${CSS.escape(id)}"]`) : null;
    const base = current?.src.split("?")[0] || "";
    if (base.endsWith(device.snapshot_url)) return current.src;
    return `${device.snapshot_url}?t=${Date.now()}`;
  };
  const cameraButton = (device) => {
    const live = `/api/station/camera/${encodeURIComponent(device.id)}/live.mjpeg`;
    return `<button class="hf-cam" type="button" data-review-camera="${escapeHtml(device.id)}" data-review-name="${escapeHtml(device.name)}"><img alt="${escapeHtml(device.name)}" src="${escapeHtml(live)}"><span class="hf-cam-meta"><b class="${device.online === false ? "is-off" : ""}">${device.online === false ? "OFF" : "LIVE"}</b><strong>${escapeHtml(device.name)}</strong></span></button>`;
  };

  const floor = () => {
    const all = devices().filter(inArea);
    const cams = cameras();
    const cards = others();
    const areas = ["all", ...new Set(devices().map((device) => device.area).filter(Boolean))];
    const areaCount = (area) => devices().filter((device) => area === "all" || device.area === area).length;
    const cameraRows = cams.length ? `<div class="hf-cams">${cams.map(cameraButton).join("")}</div>` : "";
    const below = cards.length ? `<div class="hf-device-grid">${cards.map(deviceButton).join("")}</div>` : "";
    const mixed = "";
    const summary = [`${cams.length} camera${cams.length === 1 ? "" : "s"}`, `${cards.length} device${cards.length === 1 ? "" : "s"}`].join(" · ");
    return `<section class="hf-card hf-floor">
      <div class="hf-floor-head"><h2>Devices by area</h2><span>${summary}</span></div>
      <div class="hf-areas">${areas.map((area) => `<button type="button" data-area="${escapeHtml(area)}" class="${state.area === area ? "is-on" : ""}">${escapeHtml(area === "all" ? "All" : area)}<b>${areaCount(area)}</b></button>`).join("")}</div>
      ${cameraRows}${mixed}${below}
      ${!all.length ? `<p class="hf-none">No devices in this area.</p>` : ""}
    </section>`;
  };

  const mergeById = (incoming, existing) => {
    const next = Array.isArray(incoming) ? incoming : [];
    const prev = Array.isArray(existing) ? existing : [];
    const seen = new Set();
    const merged = [];
    [...next, ...prev].forEach((item) => {
      if (!item || item.id == null || item.id === "") return;
      const id = String(item.id);
      if (seen.has(id)) return;
      seen.add(id);
      merged.push(item);
    });
    return merged.sort((left, right) => (eventDate(right.created_at || right.time)?.getTime() || 0) - (eventDate(left.created_at || left.time)?.getTime() || 0)).slice(0, 100);
  };
  const render = () => {
    const view = root();
    if (!view) return;
    const listScroll = view.querySelector(".hf-attention-list")?.scrollTop || 0;
    const pageX = window.scrollX;
    const pageY = window.scrollY;
    view.classList.add("hf-root");
    const when = placeStamp();
    view.innerHTML = `<div class="hf">
      <header class="hf-head"><h1>Hello</h1><p data-vegas-clock>Las Vegas · ${escapeHtml(when)}</p></header>
      <div class="hf-top"><div class="hf-left">${securityCard()}${sceneCard()}</div><div class="hf-attention-slot">${attentionCard()}</div></div>
      ${activityCard()}
      ${floor()}
    </div>`;
    view.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));
    view.querySelector("[data-scene-create]")?.addEventListener("click", () => openSceneEditor({ id: `scene-${Date.now().toString(36)}`, name: "", icon: "house" }));
    view.querySelectorAll("[data-scene]").forEach((button) => button.addEventListener("click", () => {
      const scene = sceneById(button.dataset.scene);
      if (!scene) return;
      if (!sceneActions(scene.id).length) openSceneEditor(scene);
      else runScene(scene);
    }));
    view.querySelectorAll("[data-scene-edit]").forEach((button) => button.addEventListener("click", () => {
      const scene = sceneById(button.dataset.sceneEdit);
      if (scene) openSceneEditor(scene);
    }));
    view.querySelectorAll("[data-open]").forEach((button) => button.addEventListener("click", () => openView(button.dataset.open)));
    const nextList = view.querySelector(".hf-attention-list");
    if (nextList) nextList.scrollTop = listScroll;
    if (pageX || pageY) window.scrollTo(pageX, pageY);
    view.querySelector(".hf-attention-list")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-attention]");
      if (!button) return;
      event.preventDefault();
      if (button.dataset.attention === "analysis") {
        const item = events().find((entry) => String(entry.id) === button.dataset.eventId);
        if (item?.camera_id && window.openStationReview) {
          event.stopPropagation();
          window.openStationReview({ id: item.camera_id, name: item.camera || item.camera_id, eventId: item.id, eventStart: item.created_at || "" });
          return;
        }
        if (item) openAnalysis(item);
        return;
      }
      if (button.dataset.attention === "device") window.openStationDeviceControl?.(button.dataset.deviceId);
    });
    view.querySelectorAll("[data-area]").forEach((button) => button.addEventListener("click", () => {
      state.area = button.dataset.area;
      localStorage.setItem(AREA_KEY, state.area);
      render();
    }));
    window.lucide?.createIcons({ attrs: { width: "20", height: "20", "stroke-width": "1.75" } });
  };

  const refresh = async () => {
    const current = state.summary || {};
    state.now = new Date();
    const start = dayStart();
    const end = new Date(start.getTime() + 24 * 3600000);
    const stamp = (date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");
    const activityUrl = `/api/station/activity?since=${encodeURIComponent(stamp(start))}&until=${encodeURIComponent(stamp(end))}`;
    try {
      const [devicesResponse, activityResponse] = await Promise.all([
        fetch("/api/station/devices", { cache: "no-store" }),
        fetch(activityUrl, { cache: "no-store" })
      ]);
      const next = { ...current };
      if (devicesResponse.ok) {
        const payload = await devicesResponse.json();
        next.devices = payload.devices || [];
        if (payload.areas) next.areas = payload.areas;
        if (payload.default_area) next.default_area = payload.default_area;
        if (payload.connectors) next.connectors = payload.connectors;
        if (payload.counts) next.counts = payload.counts;
      }
      if (activityResponse.ok) {
        const payload = await activityResponse.json();
        next.vlm_events = mergeById(payload.vlm_events, current.vlm_events);
        next.activity_events = mergeById(payload.activity_events, current.activity_events);
        applyTodayHours(payload);
      }
      state.summary = next;
    } catch (error) {}
    if (state.delayUntil && Date.now() >= state.delayUntil) {
      state.delayUntil = 0;
      state.notice = "";
      localStorage.removeItem(DELAY_KEY);
      localStorage.removeItem(DELAY_NOTICE_KEY);
    }
    render();
  };

  window.refreshHomeFrame = (summary) => {
    if (summary) {
      const previous = state.summary || {};
      const previousVlm = new Set((previous.vlm_events || []).map((item) => String(item.id)));
      const previousActivity = new Set((previous.activity_events || []).map((item) => String(item.id)));
      summary.vlm_events = mergeById(summary.vlm_events, previous.vlm_events);
      summary.activity_events = mergeById(summary.activity_events, previous.activity_events);
      state.now = new Date();
      countFreshEvents((summary.vlm_events || []).filter((item) => !isVlmSample(item)), previousVlm, "created_at", "vlm");
      countFreshEvents(summary.activity_events, previousActivity, "time", "activity");
      if ((!Array.isArray(summary.devices) || !summary.devices.length) && Array.isArray(previous.devices) && previous.devices.length) {
        summary.devices = previous.devices;
      }
      state.summary = summary;
    }
    if (root()) render();
  };

  const boot = () => {
    if (!root()) return;
    refresh();
    setInterval(refresh, 20000);
    setInterval(() => {
      const vegas = root()?.querySelector("[data-vegas-clock]");
      if (vegas) vegas.textContent = `Las Vegas · ${placeStamp()}`;
      if (!state.delayUntil) return;
      state.now = new Date();
      if (Date.now() >= state.delayUntil) {
        state.delayUntil = 0;
        state.notice = "";
        localStorage.removeItem(DELAY_KEY);
        localStorage.removeItem(DELAY_NOTICE_KEY);
        render();
        return;
      }
      const label = root()?.querySelector(".hf-status small");
      const delay = Math.max(0, Math.ceil((state.delayUntil - Date.now()) / 1000));
      const text = state.notice.replace(/00:45/, `00:${String(delay).padStart(2, "0")}`);
      if (label) label.textContent = text;
      else render();
    }, 1000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
