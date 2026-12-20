(() => {
  const MODE_KEY = "xthings-home-frame-mode";
  const AREA_KEY = "xthings-home-frame-area";
  const SCENES = [
    { id: "home", name: "Home", mode: null },
    { id: "away", name: "Away", mode: "away", tag: "Arms Away" },
    { id: "sleep", name: "Sleep", mode: "stay", tag: "Arms Stay" },
    { id: "wake", name: "Wake Up", mode: "disarmed" }
  ];
  const state = {
    summary: null,
    mode: localStorage.getItem(MODE_KEY) || "disarmed",
    area: localStorage.getItem(AREA_KEY) || "all",
    notice: "",
    delayUntil: 0,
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
  const clock = (date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(date || state.now);
  const devices = () => state.summary?.devices || [];
  const inArea = (device) => state.area === "all" || device.area === state.area;
  const cameras = () => devices().filter((device) => device.kind === "camera" && inArea(device));
  const others = () => devices().filter((device) => device.kind !== "camera" && inArea(device));
  const events = () => [...(state.summary?.vlm_events || [])].sort((a, b) => (eventDate(b.created_at)?.getTime() || 0) - (eventDate(a.created_at)?.getTime() || 0));
  const activity = () => [...(state.summary?.activity_events || [])].sort((a, b) => (eventDate(b.time)?.getTime() || 0) - (eventDate(a.time)?.getTime() || 0));
  const openView = (view) => { if (typeof window.showView === "function") window.showView(view); };

  const isOpenSensor = (device) => /\b(open|unlocked|leak|wet|triggered)\b/i.test(`${device.status_label || ""} ${device.lock_state || ""} ${device.switch_state || ""}`);
  const isSafety = (device) => /water|leak|smoke|fire/i.test(`${device.name || ""} ${device.device_class || ""} ${device.status_label || ""}`);
  const batteryLow = (device) => Number.isFinite(Number(device.battery)) && Number(device.battery) <= 20;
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
    localStorage.setItem(MODE_KEY, mode);
    state.delayUntil = mode === "disarmed" ? 0 : Date.now() + 45000;
    state.notice = mode === "disarmed" ? "" : `Exit delay 00:45${source ? ` · ${source}` : ""}`;
    render();
  };

  const bars = () => {
    const counts = Array.from({ length: 24 }, () => 0);
    const start = new Date(state.now);
    start.setHours(0, 0, 0, 0);
    const end = start.getTime() + 24 * 3600000;
    const stamp = (value) => eventDate(value);
    [...events().map((item) => stamp(item.created_at)), ...activity().map((item) => stamp(item.time))].forEach((time) => {
      if (!time) return;
      const ms = time.getTime();
      if (ms < start.getTime() || ms >= end) return;
      counts[time.getHours()] += 1;
    });
    const max = Math.max(1, ...counts);
    return counts.map((count) => `<i style="height:${count ? Math.max(4, Math.round((count / max) * 68)) : 0}px"></i>`).join("");
  };

  const recentLines = () => {
    const rows = [
      ...events().map((event) => ({ time: eventDate(event.created_at), text: event.behavior || event.camera || "Camera event" })),
      ...activity().map((event) => ({ time: eventDate(event.time), text: event.message || event.device_name || "Device event" }))
    ].filter((item) => item.time && item.text !== "sample").sort((a, b) => b.time - a.time).slice(0, 2);
    if (!rows.length) return "<p>No recent events</p>";
    return rows.map((item) => `<p>${escapeHtml(clock(item.time))}  ${escapeHtml(item.text)}</p>`).join("");
  };

  const attention = () => {
    const items = [];
    if (state.mode !== "disarmed") {
      others().filter(isOpenSensor).forEach((device) => items.push({ tone: "alarm", tag: "Alarm", title: `${device.name} opened while armed`, action: "Disarm", view: "devices" }));
    }
    others().filter((device) => isSafety(device) && isOpenSensor(device)).forEach((device) => items.push({ tone: "alarm", tag: "Alarm", title: `${device.name} needs attention`, action: "Devices", view: "devices" }));
    events().filter((event) => (event.risk_level || "none") !== "none").forEach((event) => items.push({
      tone: String(event.risk_level).toLowerCase() === "high" ? "alarm" : "ai",
      tag: String(event.risk_level).toLowerCase() === "high" ? "Alarm" : "AI",
      title: `${event.camera || "Camera"} · ${event.behavior || "Analyzed"}`,
      action: "View",
      view: "activity",
      event
    }));
    others().filter((device) => device.online === false || batteryLow(device)).forEach((device) => items.push({
      tone: "maintain",
      tag: "Maintenance",
      title: device.online === false ? `${device.name} offline` : `${device.name} battery low`,
      action: "Devices",
      view: "devices"
    }));
    return items;
  };

  const featured = (items) => items.find((item) => item.event && item.event.snapshot_url) || items.find((item) => item.event);

  const securityCard = () => {
    const openDevices = others().filter(isOpenSensor);
    const delay = Math.max(0, Math.ceil((state.delayUntil - Date.now()) / 1000));
    const notice = delay ? state.notice.replace(/00:45/, `00:${String(delay).padStart(2, "0")}`) : state.notice;
    const sensorValue = openDevices.length ? `${openDevices.length} open` : "All closed";
    const sensorDetail = openDevices.length === 1 ? openDevices[0].name : openDevices.length > 1 ? openDevices.slice(0, 2).map((device) => device.name).join(", ") : "";
    return `<section class="hf-card hf-security">
      <div class="hf-status">
        <span class="hf-mark ${escapeHtml(state.mode)}" aria-hidden="true">${state.mode === "stay" ? house : shield}</span>
        <div>
          <small>Current status</small>
          <strong>${escapeHtml(modeLabel())}</strong>
        </div>
      </div>
      <div class="hf-sensor${openDevices.length ? " is-open" : ""}">
        <small>Sensors</small>
        <strong>${escapeHtml(sensorValue)}</strong>
        ${sensorDetail ? `<em>${escapeHtml(sensorDetail)}</em>` : ""}
      </div>
      <div class="hf-arms">
        ${["disarmed", "stay", "away"].map((mode) => `<button type="button" data-mode="${mode}" class="${state.mode === mode ? "is-on" : ""}">${mode === "disarmed" ? "Disarm" : mode === "stay" ? "Arm Stay" : "Arm Away"}</button>`).join("")}
      </div>
      ${notice ? `<div class="hf-notice">${escapeHtml(notice)}</div>` : ""}
    </section>`;
  };

  const sceneCard = () => `<section class="hf-card hf-scenes">
    <div class="hf-card-title"><h2>Scenes</h2></div>
    <div class="hf-scene-row">${SCENES.map((scene) => `<button class="hf-scene" type="button" data-scene="${scene.id}"><b>${escapeHtml(scene.name)}</b>${scene.tag ? `<i>${escapeHtml(scene.tag)}</i>` : ""}</button>`).join("")}<button class="hf-scene hf-scene-add" type="button" aria-label="Add scene"><b>+</b></button></div>
  </section>`;

  const activityCard = () => `<section class="hf-card hf-activity">
    <button class="hf-link hf-activity-all" type="button" data-open="activity">View all</button>
    <div class="hf-activity-grid">
      <div class="hf-activity-label"><h2>24-hour activity</h2></div>
      <div class="hf-facts">
        <h3>Recent</h3>
        <h3>Next plan</h3>
      </div>
      <div class="hf-chart">
        <div class="hf-bars" aria-hidden="true">${bars()}</div>
        <div class="hf-axis" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      </div>
      <div class="hf-facts">
        <div>${recentLines()}</div>
        <div><p>None scheduled</p><p>From Automation, not from a scene</p></div>
      </div>
    </div>
  </section>`;

  const attentionCard = () => {
    const items = attention();
    const lead = featured(items);
    const rest = items.filter((item) => item !== lead);
    if (!items.length) {
      return `<section class="hf-card hf-attention"><h2>Needs Attention</h2><div class="hf-empty"><div><b>✓</b><strong>Nothing needs attention</strong><small>Last check ${escapeHtml(clock(state.now))}</small></div></div></section>`;
    }
    const leadMarkup = lead?.event ? `<button class="hf-vlm ${lead.tone}" type="button" data-open="activity">
      <span class="hf-shot">${lead.event.snapshot_url ? `<img alt="" src="${escapeHtml(lead.event.snapshot_url)}">` : ""}<b>LIVE</b></span>
      <span><small>VLM analysis</small><p>${escapeHtml(lead.event.behavior || "Scene analyzed")}</p><p>${escapeHtml(lead.event.risk_reason || `${lead.event.people ?? 0} people`)}</p><em>View analysis</em></span>
      <span class="hf-risk ${lead.tone === "alarm" ? "high" : ""}"><small>Risk level</small><strong>${escapeHtml(riskWord(lead.event.risk_level))}</strong><small>Review</small></span>
    </button>` : "";
    const rows = (lead?.event ? rest : items).map((item) => `<button class="hf-row ${item.tone}" type="button" data-open="${item.view}"><i></i><span><small>${escapeHtml(item.tag)}</small><strong>${escapeHtml(item.title)}</strong></span><em>${escapeHtml(item.action)}</em></button>`).join("");
    return `<section class="hf-card hf-attention"><h2>Needs Attention</h2>${leadMarkup}${rows}</section>`;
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
  const deviceButton = (device) => {
    const batteryValue = batteryPercent(device.battery);
    const batteryTone = batteryValue === null ? "" : batteryValue <= 20 ? "low" : batteryValue <= 50 ? "mid" : "high";
    const battery = batteryValue === null ? "" : `<span class="device-battery ${batteryTone}">${batteryIcon(batteryValue)}${batteryValue}%</span>`;
    const type = deviceTypeName(device.device_class) || "Z-Wave";
    const node = device.node_id === undefined || device.node_id === null || device.node_id === "" ? "" : ` · Node ${escapeHtml(String(device.node_id))}`;
    const switched = device.control_type === "switch" || device.control_type === "lock";
    const on = device.control_type === "switch" ? device.switch_state === "on" : device.lock_state === "locked";
    const label = device.control_type === "switch" ? (device.switch_state === "on" ? "On" : device.switch_state === "off" ? "Off" : "Unknown") : (device.lock_state === "locked" ? "Locked" : device.lock_state === "unlocked" ? "Unlocked" : "Unknown");
    const command = device.control_type === "switch" ? (on ? "off" : "on") : (on ? "unlock" : "lock");
    const action = switched
      ? `<div class="device-card-action"><span>${escapeHtml(label)}</span><button class="card-switch${on ? " is-on" : ""}" type="button" data-card-command="${command}" aria-label="${escapeHtml(label)}"><i></i></button></div>`
      : `<p class="device-facts">${escapeHtml(deviceFacts(device))}</p>`;
    return `<article class="device-card device-card-plain" data-zwave-device="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area || "")}">
      <div class="device-card-top"><span class="device-icon" aria-hidden="true"><i data-lucide="${lucideName(device)}"></i></span><div class="device-card-identity"><h3>${escapeHtml(device.name)}</h3><p class="device-meta">${escapeHtml(type)}${node}</p></div>${battery}</div>
      ${action}
    </article>`;
  };
  const cameraButton = (device) => `<button class="hf-cam" type="button" data-open="live">${device.snapshot_url ? `<img alt="${escapeHtml(device.name)}" src="${escapeHtml(device.snapshot_url)}">` : ""}<b>${device.online === false ? "OFF" : "LIVE"}</b><span>${escapeHtml(device.name)}</span></button>`;

  const floor = () => {
    const cams = cameras();
    const cards = others();
    const areas = ["all", ...new Set(devices().map((device) => device.area).filter(Boolean))];
    const remainder = cams.length % 3;
    const besideCount = remainder === 1 ? Math.min(6, cards.length) : remainder === 2 ? Math.min(2, cards.length) : 0;
    const beside = cards.slice(0, besideCount);
    const below = cards.slice(besideCount);
    const count = !cams.length ? "count-0" : remainder === 1 ? "count-1" : remainder === 2 ? "count-2" : "count-3";
    const complete = remainder ? cams.slice(0, -remainder) : cams;
    const tail = remainder ? cams.slice(-remainder) : [];
    return `<section class="hf-card hf-floor">
      <h2>Devices by area</h2>
      <div class="hf-areas">${areas.map((area) => `<button type="button" data-area="${escapeHtml(area)}" class="${state.area === area ? "is-on" : ""}">${escapeHtml(area === "all" ? "All" : area)}</button>`).join("")}</div>
      ${complete.length ? `<div class="hf-cams count-3">${complete.map(cameraButton).join("")}</div>` : ""}
      ${tail.length || beside.length ? `<div class="hf-cams ${count}">${tail.map(cameraButton).join("")}${beside.length ? `<div class="hf-side">${beside.map(deviceButton).join("")}</div>` : ""}</div>` : ""}
      ${below.length ? `<div class="hf-device-row">${below.map(deviceButton).join("")}</div>` : ""}
      ${!cams.length && !cards.length ? `<p class="hf-none">No devices in this area.</p>` : ""}
    </section>`;
  };

  const render = () => {
    const view = root();
    if (!view) return;
    view.classList.add("hf-root");
    const place = "Los Angeles";
    const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(state.now);
    view.innerHTML = `<div class="hf">
      <header class="hf-head"><h1>Hello</h1><p>${place} · ${escapeHtml(when)}</p></header>
      <div class="hf-top"><div class="hf-left">${securityCard()}${sceneCard()}</div>${attentionCard()}</div>
      ${activityCard()}
      ${floor()}
    </div>`;
    view.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => setMode(button.dataset.mode)));
    view.querySelectorAll("[data-scene]").forEach((button) => button.addEventListener("click", () => {
      const scene = SCENES.find((item) => item.id === button.dataset.scene);
      if (scene?.mode) setMode(scene.mode, scene.name);
    }));
    view.querySelectorAll("[data-open]").forEach((button) => button.addEventListener("click", () => openView(button.dataset.open)));
    view.querySelectorAll("[data-area]").forEach((button) => button.addEventListener("click", () => {
      state.area = button.dataset.area;
      localStorage.setItem(AREA_KEY, state.area);
      render();
    }));
    window.lucide?.createIcons({ attrs: { width: "20", height: "20", "stroke-width": "1.75" } });
  };

  const refresh = async () => {
    try {
      const response = await fetch("/api/station/summary", { cache: "no-store" });
      if (response.ok) state.summary = await response.json();
    } catch (error) {}
    state.now = new Date();
    if (state.delayUntil && Date.now() >= state.delayUntil) {
      state.delayUntil = 0;
      state.notice = "";
    }
    render();
  };

  const boot = () => {
    if (!root()) return;
    refresh();
    setInterval(refresh, 20000);
    setInterval(() => {
      if (!state.delayUntil) return;
      state.now = new Date();
      if (Date.now() >= state.delayUntil) {
        state.delayUntil = 0;
        state.notice = "";
      }
      render();
    }, 1000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
