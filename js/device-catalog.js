(() => {
  const MODULES = {
    access_control: "Access control",
    alarm: "Alarm",
    video: "Video",
    sensing: "Sensors",
    lighting: "Lighting",
    switching: "Switch control",
    environment: "Environment",
    climate: "Climate",
    energy: "Energy",
    water: "Water",
    closure: "Doors & shades",
    appliance: "Appliances",
    media: "Media",
    gateway: "Gateway & network",
    workforce: "Workforce",
  };

  const catalog = [
    { id: "living-room-ceiling", name: "Living room ceiling", type: "Light", area: "Living Room", protocol: "Matter", model: "Ceiling Combo", brand: "Xthings", firmware: "1.4.2", online: true, state: "On", power: "Mains", summary: "On", detail: "Brightness 68%", icon: "☼", thumb: "light-thumb", tags: ["Lighting", "Matter"], modules: ["lighting"], light: { on: true, brightness: 68, temperature: 3200 } },
    { id: "hallway-switch", name: "Hallway switch", type: "Switch", area: "Main Entrance", protocol: "Matter", model: "Wall Switch", brand: "Xthings", firmware: "1.1.0", online: true, state: "Off", power: "Mains", summary: "Off", detail: "Single relay", icon: "switch", thumb: "light-thumb", tags: ["Switch", "Matter"], modules: ["switching"], outputs: [{ id: "relay", label: "Hallway light", on: false }] },
    { id: "kitchen-plug", name: "Kitchen plug", type: "Plug", area: "Living Room", protocol: "Matter", model: "Energy Plug", brand: "Xthings", firmware: "2.0.1", online: true, state: "On", power: "42 W", summary: "On", detail: "42 W", icon: "⌁", thumb: "light-thumb", tags: ["Switch", "Energy"], modules: ["switching", "energy"], outputs: [{ id: "plug", label: "Plug", on: true }], energy: { today: "0.8 kWh", current: "42 W" } },
    { id: "front-door-lock", name: "Front door lock", type: "Lock", area: "Main Entrance", protocol: "Matter", model: "Matter Lock", brand: "U-tec", firmware: "3.2.8", online: true, state: "Locked", power: "Battery 92%", summary: "Locked", detail: "Battery 92%", icon: "lock", thumb: "lock-thumb", tags: ["Access", "Matter"], modules: ["access_control"], lock: "Locked", readings: [{ label: "Door contact", value: "Closed" }] },
    { id: "entrance-controller", name: "Main entrance controller", type: "Access controller", area: "Main Entrance", protocol: "Ethernet", model: "Access Controller", brand: "Xthings", firmware: "1.8.0", online: true, state: "Armed", power: "Mains", summary: "Armed", detail: "NO schedule", icon: "⌂", thumb: "lock-thumb", tags: ["Access", "Workforce"], modules: ["access_control", "workforce"], lock: "Locked", workforce: { last: "Alex · Card · 08:12", point: "Staff entrance" } },
    { id: "staff-reader", name: "Staff card reader", type: "Card reader", area: "Main Entrance", protocol: "Ethernet", model: "NFC Reader", brand: "Checkpoint", firmware: "4.0.3", online: true, state: "Ready", power: "PoE", summary: "Ready", detail: "NFC / Card", icon: "▣", thumb: "sensor-thumb", tags: ["Access", "Workforce"], modules: ["workforce", "access_control"], reader: "NFC / Card", workforce: { last: "No tap in the last hour", point: "Staff entrance" } },
    { id: "front-door-contact", name: "Front door contact", type: "Door sensor", area: "Main Entrance", protocol: "Z-Wave", model: "Door Contact", brand: "Aqara", firmware: "1.2.4", online: true, state: "Closed", power: "Battery 81%", summary: "Closed", detail: "Battery 81%", icon: "▯", thumb: "sensor-thumb", tags: ["Sensor", "Z-Wave"], modules: ["sensing", "closure"], readings: [{ label: "Contact", value: "Closed" }, { label: "Battery", value: "81%" }], closure: "Closed" },
    { id: "hallway-motion", name: "Hallway motion", type: "Motion sensor", area: "Living Room", protocol: "Z-Wave", model: "Motion Sensor", brand: "Aqara", firmware: "2.1.0", online: true, state: "Clear", power: "Battery 64%", summary: "Clear", detail: "Battery 64%", icon: "motion", thumb: "sensor-thumb", tags: ["Sensor", "Z-Wave"], modules: ["sensing"], readings: [{ label: "Motion", value: "Clear" }, { label: "Battery", value: "64%" }] },
    { id: "bedroom-temperature", name: "Bedroom temperature", type: "Temperature sensor", area: "Bedroom Wing", protocol: "Matter", model: "Climate Sensor", brand: "Xthings", firmware: "1.0.9", online: true, state: "22.4°C", power: "Battery 88%", summary: "22.4°C", detail: "Humidity 46%", icon: "climate", thumb: "climate-thumb", tags: ["Sensor", "Environment"], modules: ["sensing", "environment"], readings: [{ label: "Temperature", value: "22.4°C" }, { label: "Humidity", value: "46%" }], air: { label: "Comfortable", temperature: "22.4°C", humidity: "46%", co2: "—" } },
    { id: "laundry-leak", name: "Laundry leak sensor", type: "Leak sensor", area: "Laundry", protocol: "Z-Wave", model: "Leak Sensor", brand: "Zooz", firmware: "1.4.2", online: true, state: "Dry", power: "Battery 76%", summary: "Dry", detail: "Battery 76%", icon: "≋", thumb: "water-thumb", tags: ["Sensor", "Water"], modules: ["sensing"], readings: [{ label: "Water", value: "Dry" }, { label: "Battery", value: "76%" }] },
    { id: "hallway-smoke", name: "Hallway smoke & CO", type: "Alarm", area: "Bedroom Wing", protocol: "Matter", model: "Smoke & CO Alarm", brand: "Xthings", firmware: "5.1.0", online: true, state: "Armed", power: "Mains", summary: "Armed", detail: "Smoke clear · CO clear", icon: "smoke", thumb: "alarm-thumb", tags: ["Alarm", "Sensor"], modules: ["alarm", "sensing"], alarm: { armed: true, sound: "Silent", active: false, reason: "No smoke or CO reported" }, readings: [{ label: "Smoke", value: "Clear" }, { label: "CO", value: "Clear" }] },
    { id: "heat-pump", name: "Heat pump", type: "Thermostat", area: "Bedroom Wing", protocol: "Matter", model: "Climate Station", brand: "Xthings", firmware: "2.3.1", online: true, state: "Cooling", power: "1.2 kW", summary: "23.5°C", detail: "Cooling · 1.2 kW", icon: "≈", thumb: "climate-thumb", tags: ["Climate", "Energy"], modules: ["climate", "sensing", "energy"], climate: { current: 24.6, target: 23.5, mode: "Cool", fan: "Auto" }, readings: [{ label: "Humidity", value: "48%" }], energy: { today: "6.4 kWh", current: "1.2 kW" } },
    { id: "living-ac", name: "Living room air conditioner", type: "Air conditioner", area: "Living Room", protocol: "Wi-Fi", model: "Split AC", brand: "Xthings", firmware: "1.6.0", online: true, state: "Cool", power: "860 W", summary: "Cool", detail: "Target 24°C", icon: "❄", thumb: "climate-thumb", tags: ["Climate", "Environment"], modules: ["climate", "environment"], climate: { current: 25.1, target: 24, mode: "Cool", fan: "Low" }, air: { label: "Good", temperature: "25.1°C", humidity: "51%", co2: "720 ppm" } },
    { id: "bedroom-fan", name: "Bedroom fan", type: "Fan", area: "Bedroom Wing", protocol: "Matter", model: "Ceiling Fan", brand: "Xthings", firmware: "1.0.4", online: true, state: "Low", power: "18 W", summary: "Low", detail: "Oscillation off", icon: "≈", thumb: "climate-thumb", tags: ["Environment", "Switch"], modules: ["switching"], fan: { on: true, speed: "Low", oscillation: false }, outputs: [{ id: "fan", label: "Fan", on: true }] },
    { id: "living-curtain", name: "Living room curtain", type: "Curtain", area: "Living Room", protocol: "Matter", model: "Shade Motor", brand: "Aqara", firmware: "2.2.0", online: true, state: "40% open", power: "Mains", summary: "40% open", detail: "Shade motor", icon: "▤", thumb: "light-thumb", tags: ["Closure", "Matter"], modules: ["closure"], closure: { position: 40 } },
    { id: "office-air", name: "Office air quality", type: "Air quality", area: "Bedroom Wing", protocol: "Matter", model: "Air Monitor", brand: "Xthings", firmware: "1.3.5", online: true, state: "Good", power: "USB", summary: "Good", detail: "CO₂ 640 ppm", icon: "○", thumb: "sensor-thumb", tags: ["Environment", "Sensor"], modules: ["environment", "sensing"], air: { label: "Good", temperature: "23.0°C", humidity: "44%", co2: "640 ppm" }, readings: [{ label: "PM2.5", value: "8 µg/m³" }, { label: "CO₂", value: "640 ppm" }] },
    { id: "laundry-washer", name: "Laundry washer", type: "Washer", area: "Laundry", protocol: "Wi-Fi", model: "Washer", brand: "Xthings", firmware: "3.0.2", online: true, state: "Idle", power: "2 W", summary: "Idle", detail: "Eco cotton", icon: "▣", thumb: "water-thumb", tags: ["Appliance", "Energy"], modules: ["appliance", "energy"], appliance: { stage: "Idle", progress: 0, program: "Eco" }, energy: { today: "1.1 kWh", current: "2 W" } },
    { id: "garden-valve", name: "Garden irrigation valve", type: "Irrigation valve", area: "Back Garden", protocol: "Z-Wave", model: "ZEN17 Relay", brand: "Zooz", firmware: "1.9.0", online: true, state: "Closed", power: "Mains", summary: "Closed", detail: "Next run 06:30", icon: "≋", thumb: "water-thumb", tags: ["Water", "Z-Wave"], modules: ["water"], water: { open: false, flow: "0 L/min", schedule: "Tomorrow 06:30" } },
    { id: "living-speaker", name: "Living room speaker", type: "Speaker", area: "Living Room", protocol: "Wi-Fi", model: "Room Speaker", brand: "Xthings", firmware: "4.2.0", online: true, state: "Paused", power: "Mains", summary: "Paused", detail: "Volume 35%", icon: "♪", thumb: "light-thumb", tags: ["Media", "Wi-Fi"], modules: ["media"], media: { title: "Evening playlist", artist: "Paused", playing: false, volume: 35 } },
    { id: "home-gateway", name: "Home gateway", type: "Gateway", area: "Unassigned", protocol: "Ethernet", model: "Station Bridge", brand: "Xthings", firmware: "0.9.6", online: true, state: "Online", power: "Mains", summary: "2 devices", detail: "Matter · Z-Wave", icon: "⌁", thumb: "sensor-thumb", tags: ["Gateway", "Ethernet"], modules: ["gateway"], connected: 2 },
    { id: "garage-camera", name: "Garage camera", type: "Camera", area: "Back Garden", protocol: "ONVIF", model: "Turret Camera", brand: "Xthings", firmware: "2.4.1", online: false, state: "Offline", power: "PoE", summary: "Offline", detail: "1080P", icon: "◉", thumb: "camera-list-thumb", tags: ["Video", "ONVIF"], modules: ["video", "sensing"], readings: [{ label: "Motion", value: "Unavailable" }, { label: "Stream", value: "1080P" }] },
  ];

  catalog.forEach((device) => {
    device.activity = [
      { time: "Just now", title: device.state },
      { time: "12:38", title: "Capability profile refreshed" },
    ];
    device.rules = [{ name: `${device.area} scene`, enabled: true, description: "Uses only capabilities this device reports." }];
  });

  const runtime = new Map();
  let openId = null;
  let tabsBound = false;

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character]);

  function clone(device) {
    return JSON.parse(JSON.stringify(device));
  }

  function stateFor(id) {
    if (!runtime.has(id)) {
      const source = catalog.find((device) => device.id === id);
      if (!source) return null;
      runtime.set(id, clone(source));
    }
    return runtime.get(id);
  }

  const deviceIcons = {
    switch: `<svg viewBox="0 0 24 24"><rect x="8" y="3.5" width="8" height="17" rx="1.8"/><path d="M12 7.2v4.2"/><circle cx="12" cy="15.2" r="1.15" fill="currentColor" stroke="none"/></svg>`,
    lock: `<svg viewBox="0 0 24 24"><rect x="6.5" y="10.5" width="11" height="8.2" rx="1.6"/><path d="M9 10.5V8.2a3 3 0 0 1 6 0v2.3"/></svg>`,
    motion: `<svg viewBox="0 0 24 24"><circle cx="12" cy="6.6" r="2"/><path d="M8.4 18.8c.5-2.8 1.8-4.2 3.6-4.2s3.1 1.4 3.6 4.2"/><path d="M4.8 9.2a6.2 6.2 0 0 1 2.6-2"/><path d="M19.2 9.2a6.2 6.2 0 0 0-2.6-2"/></svg>`,
    climate: `<svg viewBox="0 0 24 24"><path d="M10 13.2V6.2a2 2 0 1 1 4 0v7a3.1 3.1 0 1 1-4 0Z"/><path d="M12 8.2v4.6"/></svg>`,
    smoke: `<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="4.2"/><circle cx="12" cy="13" r="1.15" fill="currentColor" stroke="none"/><path d="M8 5.2c.7.9 1.8 1.4 4 1.4s3.3-.5 4-1.4"/><path d="M7.2 8c.6.7 1.5 1 2.4 1"/></svg>`,
  };
  const cameraIcon = `<svg viewBox="0 0 24 24"><path d="M9 7.5 10.2 6h3.6L15 7.5h2.2A1.8 1.8 0 0 1 19 9.3v7.4a1.8 1.8 0 0 1-1.8 1.8H6.8A1.8 1.8 0 0 1 5 16.7V9.3A1.8 1.8 0 0 1 6.8 7.5H9Z"/><circle cx="12" cy="12.6" r="2.5"/></svg>`;

  function cardMarkup(device) {
    const search = escapeHtml(`${device.name} ${device.type} ${device.area} ${device.protocol} ${device.tags.join(" ")}`.toLowerCase());
    if (device.type === "Camera") {
      const status = device.online ? "online" : "offline";
      const label = device.online ? "Online" : "Offline";
      return `<article class="device-card catalog-camera" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="${escapeHtml(device.protocol)}" data-search="${search}"><div class="device-card-top"><div class="device-thumb camera-list-thumb" aria-hidden="true">${cameraIcon}</div><span class="device-status ${status}"><i></i> ${label}</span><button class="kebab" type="button">⋮</button></div><h3>${escapeHtml(device.name)}</h3><p>${escapeHtml(device.area)} · ${escapeHtml(device.model)}</p><div class="device-area"><span>Area</span><strong>${escapeHtml(device.area)}</strong><button class="area-change" data-area-device="${escapeHtml(device.id)}" type="button">Change</button></div><div class="device-tags">${device.tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div><div class="device-card-footer"><div><strong>${escapeHtml(device.summary)}</strong><small>${escapeHtml(device.detail)}</small></div><div class="device-card-actions"><button class="control-panel-button" data-control-device="${escapeHtml(device.id)}" type="button">Control panel</button></div></div><div class="list-only list-camera-name"><span class="list-camera-shot list-camera-shot-offline"></span><h3>${escapeHtml(device.name)}</h3></div><p class="list-only">${escapeHtml(device.area)} · Camera</p><strong class="list-only list-camera-resolution">1080P</strong><div class="list-only list-camera-live"><button class="mini-button" type="button" disabled>Live</button></div><div class="device-card-actions list-only list-camera-action"><button class="control-panel-button" data-control-device="${escapeHtml(device.id)}" type="button">Control panel</button></div></article>`;
    }
    const mark = deviceIcons[device.icon] || escapeHtml(device.icon);
    return `<article class="device-card" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="${escapeHtml(device.protocol)}" data-search="${search}"><div class="device-card-top"><div class="device-thumb ${escapeHtml(device.thumb)}">${mark}</div><span class="device-status online"><i></i> Online</span><button class="kebab" type="button">⋮</button></div><h3>${escapeHtml(device.name)}</h3><p>${escapeHtml(device.area)} · ${escapeHtml(device.model)}</p><div class="device-area"><span>Area</span><strong>${escapeHtml(device.area)}</strong><button class="area-change" data-area-device="${escapeHtml(device.id)}" type="button">Change</button></div><div class="device-tags">${device.tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div><div class="device-card-footer"><div><strong>${escapeHtml(device.summary)}</strong><small>${escapeHtml(device.detail)}</small></div><div class="device-card-actions"><button class="control-panel-button" data-control-device="${escapeHtml(device.id)}" type="button">Control panel</button></div></div></article>`;
  }

  window.stationDeviceCatalog = catalog;
  window.stationCatalogMarkup = () => catalog.map(cardMarkup).join("");

  function moduleCard(title, body, primary) {
    return `<section class="control-card${primary ? " primary-control" : ""}"><div class="control-card-heading"><div><span class="eyebrow">${primary ? "PRIMARY CONTROL" : "CAPABILITY"}</span><h3>${escapeHtml(title)}</h3></div></div>${body}</section>`;
  }

  function buttons(items) {
    return `<div class="control-button-grid">${items.map((item) => `<button type="button" class="${item.selected ? "selected" : ""}" data-control-action="${escapeHtml(item.action)}">${escapeHtml(item.label)}</button>`).join("")}</div>`;
  }

  function moduleBody(device, id) {
    if (id === "lighting" && device.light) {
      return `<div class="control-state-row"><strong>${device.light.on ? "On" : "Off"}</strong><span>${escapeHtml(device.name)}</span></div>${buttons([{ label: device.light.on ? "Turn off" : "Turn on", action: "light-toggle", selected: device.light.on }])}<label class="control-range"><span>Brightness <b data-value-for="brightness">${device.light.brightness}%</b></span><input data-control-range="brightness" type="range" min="1" max="100" value="${device.light.brightness}"></label><label class="control-range"><span>Color temperature <b data-value-for="temperature">${device.light.temperature} K</b></span><input data-control-range="temperature" type="range" min="2700" max="6500" step="100" value="${device.light.temperature}"></label>`;
    }
    if (id === "switching") {
      const outputs = (device.outputs || []).map((output) => `<div class="control-state-row"><strong>${escapeHtml(output.label)}</strong><span>${output.on ? "On" : "Off"}</span></div>${buttons([{ label: output.on ? "Turn off" : "Turn on", action: `output:${output.id}`, selected: output.on }])}`).join("");
      const fan = device.fan ? `<div class="control-setting-grid"><label>Speed<select data-control-select="fan-speed">${["Low", "Medium", "High", "Auto"].map((speed) => `<option${speed === device.fan.speed ? " selected" : ""}>${speed}</option>`).join("")}</select></label><label>Oscillation<button class="button button-secondary" type="button" data-control-action="fan-oscillation">${device.fan.oscillation ? "On" : "Off"}</button></label></div>` : "";
      return outputs + fan || `<p class="control-empty">No controls reported</p>`;
    }
    if (id === "access_control") {
      if (device.reader) return `<div class="control-metric"><strong>${escapeHtml(device.reader)}</strong><span>Reader only · lock commands stay on the door controller</span></div>`;
      return `<div class="lock-state"><span>⌂</span><div><strong>${escapeHtml(device.lock || "Locked")}</strong><small>${escapeHtml(device.area)}</small></div></div>${buttons([{ label: "Lock", action: "lock", selected: device.lock !== "Unlocked" }, { label: "Unlock", action: "unlock", selected: device.lock === "Unlocked" }])}`;
    }
    if (id === "alarm" && device.alarm) {
      return `<div class="control-metric"><strong>${device.alarm.active ? "Alarm active" : device.alarm.armed ? "Armed" : "Disarmed"}</strong><span>${escapeHtml(device.alarm.reason)}</span></div><div class="control-fact-row"><span>Siren</span><b>${escapeHtml(device.alarm.sound)}</b></div>${buttons([{ label: "Arm", action: "arm", selected: device.alarm.armed }, { label: "Disarm", action: "disarm", selected: !device.alarm.armed }, { label: device.alarm.sound === "Testing" ? "Stop test" : "Test siren", action: "siren-test" }, { label: device.alarm.sound === "Silenced" ? "Restore sound" : "Silence siren", action: "siren-silence" }])}<p class="control-note">${device.alarm.active ? "The trigger is still active. Silencing does not resolve it." : "Detection stays on when the siren is silenced."}</p>`;
    }
    if (id === "video") {
      return `<div class="control-video-preview"><span>${escapeHtml(device.area.toUpperCase())}</span><b>◉</b></div>${buttons([{ label: "Open live view", action: "view:live", selected: true }, { label: "Playback", action: "view:playback" }])}`;
    }
    if (id === "sensing") {
      const readings = device.readings || [];
      return readings.length ? `<div class="metric-pair">${readings.map((reading) => `<div><span>${escapeHtml(reading.label)}</span><strong>${escapeHtml(reading.value)}</strong></div>`).join("")}</div>` : `<p class="control-empty">No readings reported</p>`;
    }
    if (id === "environment" && device.air) {
      return `<div class="metric-pair"><div><span>Air quality</span><strong>${escapeHtml(device.air.label)}</strong></div><div><span>Temperature</span><strong>${escapeHtml(device.air.temperature)}</strong></div><div><span>Humidity</span><strong>${escapeHtml(device.air.humidity)}</strong></div><div><span>CO₂</span><strong>${escapeHtml(device.air.co2)}</strong></div></div>`;
    }
    if (id === "climate" && device.climate) {
      return `<div class="climate-reading"><strong>${device.climate.current}°</strong><span>Current temperature</span></div><div class="control-setting-grid"><label>Target<input data-control-number="target" type="number" min="10" max="35" step="0.5" value="${device.climate.target}">°C</label><label>Mode<select data-control-select="climate-mode">${["Auto", "Heat", "Cool", "Off"].map((mode) => `<option${mode === device.climate.mode ? " selected" : ""}>${mode}</option>`).join("")}</select></label><label>Fan speed<select data-control-select="climate-fan">${["Auto", "Low", "Medium", "High"].map((speed) => `<option${speed === device.climate.fan ? " selected" : ""}>${speed}</option>`).join("")}</select></label></div>`;
    }
    if (id === "energy" && device.energy) {
      return `<div class="metric-pair"><div><span>Today</span><strong>${escapeHtml(device.energy.today)}</strong></div><div><span>Current</span><strong>${escapeHtml(device.energy.current)}</strong></div></div>`;
    }
    if (id === "water" && device.water) {
      return `<div class="control-state-row"><strong>${device.water.open ? "Open" : "Closed"}</strong><span>${escapeHtml(device.water.schedule)}</span></div>${buttons([{ label: "Open valve", action: "valve-open", selected: device.water.open }, { label: "Close valve", action: "valve-close", selected: !device.water.open }])}<div class="control-fact-row"><span>Flow rate</span><b>${escapeHtml(device.water.flow)}</b></div>`;
    }
    if (id === "closure" && device.closure) {
      if (typeof device.closure === "string") return `<div class="control-metric"><strong>${escapeHtml(device.closure)}</strong><span>Last confirmed contact</span></div>`;
      return `<div class="control-state-row"><strong>${device.closure.position}%</strong><span>Open position</span></div><label class="control-range"><span>Position <b data-value-for="position">${device.closure.position}%</b></span><input data-control-range="position" type="range" min="0" max="100" value="${device.closure.position}"></label>${buttons([{ label: "Open", action: "shade-open" }, { label: "Close", action: "shade-close" }])}`;
    }
    if (id === "appliance" && device.appliance) {
      const running = device.appliance.stage === "Running";
      const paused = device.appliance.stage === "Paused";
      return `<div class="control-metric"><strong>${escapeHtml(device.appliance.stage)}</strong><span>${escapeHtml(device.appliance.program)} · ${device.appliance.progress}%</span></div><div class="control-progress"><i style="width:${device.appliance.progress}%"></i></div>${buttons([{ label: running ? "Pause cycle" : paused ? "Resume cycle" : "Start cycle", action: "appliance-toggle", selected: running }, { label: device.appliance.program, action: "appliance-program" }])}`;
    }
    if (id === "media" && device.media) {
      return `<div class="control-metric"><strong>${escapeHtml(device.media.title)}</strong><span>${escapeHtml(device.media.playing ? "Playing" : device.media.artist)}</span></div>${buttons([{ label: device.media.playing ? "Pause" : "Play", action: "media-toggle", selected: device.media.playing }, { label: device.media.volume ? "Mute" : "Restore sound", action: "media-mute" }])}<label class="control-range"><span>Volume <b data-value-for="volume">${device.media.volume}%</b></span><input data-control-range="volume" type="range" min="0" max="100" value="${device.media.volume}"></label>`;
    }
    if (id === "gateway") return `<div class="control-metric"><strong>${device.connected ?? "—"}</strong><span>Connected devices · ${escapeHtml(device.protocol)}</span></div>`;
    if (id === "workforce" && device.workforce) return `<div class="control-metric"><strong>${escapeHtml(device.workforce.point)}</strong><span>${escapeHtml(device.workforce.last)}</span></div>`;
    return `<p class="control-empty">No additional data reported</p>`;
  }

  function controlView(device) {
    const [primary, ...rest] = device.modules;
    const main = `${moduleCard(MODULES[primary] || primary, moduleBody(device, primary), true)}${rest.length ? `<div class="control-capability-grid">${rest.map((id) => moduleCard(MODULES[id] || id, moduleBody(device, id), false)).join("")}</div>` : ""}`;
    const side = `<aside class="station-control-side"><section class="control-card"><div class="control-card-heading"><div><span class="eyebrow">RECENT ACTIVITY</span><h3>Latest events</h3></div></div>${device.activity.slice(0, 4).map((event) => `<div class="control-activity-row"><span class="activity-marker green"></span><div><strong>${escapeHtml(event.title)}</strong><small>Last confirmed state</small></div><time>${escapeHtml(event.time)}</time></div>`).join("")}</section><section class="control-card"><div class="control-card-heading"><div><span class="eyebrow">AUTOMATION</span><h3>Linked scenes</h3></div></div>${device.rules.map((rule) => `<div class="control-fact-row"><span>${escapeHtml(rule.name)}</span><b>${rule.enabled ? "Active" : "Off"}</b></div><p class="control-note">${escapeHtml(rule.description)}</p>`).join("")}</section></aside>`;
    return `<div class="station-control-layout"><div>${main}</div>${side}</div>`;
  }

  function activityView(device) {
    return `<section class="control-card">${device.activity.map((event) => `<div class="control-activity-row"><span class="activity-marker blue"></span><div><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(device.name)}</small></div><time>${escapeHtml(event.time)}</time></div>`).join("")}</section>`;
  }

  function automationView(device) {
    return `<section class="control-card"><div class="control-card-heading"><div><span class="eyebrow">AUTOMATION</span><h3>Conditions and actions</h3></div></div>${device.rules.map((rule) => `<div class="control-metric"><strong>${escapeHtml(rule.name)}</strong><span>${rule.enabled ? "Active" : "Disabled"} · ${escapeHtml(rule.description)}</span></div>`).join("")}<p class="control-note">Only conditions and actions backed by this device's capabilities appear here.</p></section>`;
  }

  function infoView(device) {
    const facts = [["Brand", device.brand], ["Model", device.model], ["Device ID", device.id], ["Firmware", device.firmware], ["Protocol", device.protocol], ["Location", device.area], ["Type", device.type]];
    return `<section class="control-card"><div class="control-card-heading"><div><span class="eyebrow">DEVICE INFO</span><h3>Capability summary</h3></div></div><div class="device-tags">${device.modules.map((id) => `<span>${escapeHtml(MODULES[id] || id)}</span>`).join("")}</div>${facts.map(([label, value]) => `<div class="control-fact-row"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join("")}</section>`;
  }

  function settingsView() {
    return `<section class="control-card"><div class="control-card-heading"><div><span class="eyebrow">CONFIGURATION</span><h3>Configuration</h3></div></div><p class="control-note">This device does not expose configuration settings.</p></section>`;
  }

  function paint(device) {
    const content = document.querySelector("#controlPanelContent");
    if (!content) return;
    const view = device.view || "control";
    document.querySelectorAll("[data-control-tab]").forEach((button) => button.classList.toggle("selected", button.dataset.controlTab === view));
    content.innerHTML = view === "activity" ? activityView(device) : view === "info" ? infoView(device) : view === "settings" ? settingsView(device) : controlView(device);
    document.querySelector("#controlDeviceTitle").textContent = device.name;
    document.querySelector("#controlDeviceSubtitle").textContent = `${device.area} · ${device.model}`;
    document.querySelector("#controlStatusBar").innerHTML = `<span class="control-online"><i></i>Online</span><span>${escapeHtml(device.state)}</span><span>${escapeHtml(device.power)}</span><span>${escapeHtml(device.area)}</span>`;
  }

  function remember(device, title) {
    device.activity.unshift({ time: "Just now", title });
    device.activity = device.activity.slice(0, 8);
    device.state = title;
    if (typeof showToast === "function") showToast(`${device.name} · ${title}`);
  }

  function applyAction(device, action) {
    if (action === "light-toggle" && device.light) {
      device.light.on = !device.light.on;
      device.summary = device.light.on ? "On" : "Off";
      remember(device, device.summary);
    } else if (action.startsWith("output:")) {
      const output = device.outputs.find((item) => item.id === action.slice(7));
      if (output) {
        output.on = !output.on;
        device.summary = output.on ? "On" : "Off";
        remember(device, `${output.label} · ${device.summary}`);
      }
    } else if (action === "lock") {
      device.lock = "Locked";
      device.summary = "Locked";
      remember(device, "Locked");
    } else if (action === "unlock") {
      device.lock = "Unlocked";
      device.summary = "Unlocked";
      remember(device, "Unlocked");
    } else if (action === "arm" && device.alarm) {
      device.alarm.armed = true;
      device.summary = "Armed";
      remember(device, "Armed");
    } else if (action === "disarm" && device.alarm) {
      device.alarm.armed = false;
      device.summary = "Disarmed";
      remember(device, "Disarmed");
    } else if (action === "siren-test" && device.alarm) {
      device.alarm.sound = device.alarm.sound === "Testing" ? "Silent" : "Testing";
      remember(device, device.alarm.sound === "Testing" ? "Siren test" : "Test stopped");
    } else if (action === "siren-silence" && device.alarm) {
      device.alarm.sound = device.alarm.sound === "Silenced" ? "Silent" : "Silenced";
      remember(device, device.alarm.sound);
    } else if (action === "valve-open" && device.water) {
      device.water.open = true;
      device.summary = "Open";
      remember(device, "Valve open");
    } else if (action === "valve-close" && device.water) {
      device.water.open = false;
      device.summary = "Closed";
      remember(device, "Valve closed");
    } else if (action === "shade-open" && device.closure?.position != null) {
      device.closure.position = 100;
      device.summary = "Open";
      remember(device, "Open");
    } else if (action === "shade-close" && device.closure?.position != null) {
      device.closure.position = 0;
      device.summary = "Closed";
      remember(device, "Closed");
    } else if (action === "appliance-toggle" && device.appliance) {
      device.appliance.stage = device.appliance.stage === "Running" ? "Paused" : "Running";
      if (!device.appliance.progress) device.appliance.progress = 8;
      device.summary = device.appliance.stage;
      remember(device, device.appliance.stage);
    } else if (action === "media-toggle" && device.media) {
      device.media.playing = !device.media.playing;
      device.summary = device.media.playing ? "Playing" : "Paused";
      remember(device, device.summary);
    } else if (action === "media-mute" && device.media) {
      device.media.volume = device.media.volume ? 0 : 35;
      remember(device, device.media.volume ? "Sound restored" : "Muted");
    } else if (action === "fan-oscillation" && device.fan) {
      device.fan.oscillation = !device.fan.oscillation;
      device.detail = device.fan.oscillation ? "Oscillation on" : "Oscillation off";
      remember(device, `Oscillation ${device.fan.oscillation ? "on" : "off"}`);
    } else if (action === "view:live" || action === "view:playback") {
      document.querySelector("#deviceControlModal")?.querySelector("[data-close-modal]")?.click();
      if (typeof showView === "function") showView(action === "view:live" ? "live" : "playback");
      return;
    }
    paint(device);
  }

  function bindControls() {
    const content = document.querySelector("#controlPanelContent");
    if (!content || content.dataset.bound === "1") return;
    content.dataset.bound = "1";
    content.addEventListener("click", (event) => {
      const button = event.target.closest("[data-control-action]");
      const device = stateFor(openId);
      if (!button || !device) return;
      applyAction(device, button.dataset.controlAction);
    });
    content.addEventListener("input", (event) => {
      const device = stateFor(openId);
      const range = event.target.closest("[data-control-range]");
      if (!device || !range) return;
      const key = range.dataset.controlRange;
      const label = content.querySelector(`[data-value-for="${key}"]`);
      if (key === "brightness" && device.light) device.light.brightness = Number(range.value);
      if (key === "temperature" && device.light) device.light.temperature = Number(range.value);
      if (key === "position" && device.closure) device.closure.position = Number(range.value);
      if (key === "volume" && device.media) device.media.volume = Number(range.value);
      if (label) label.textContent = key === "temperature" ? `${range.value} K` : `${range.value}%`;
    });
    content.addEventListener("change", (event) => {
      const device = stateFor(openId);
      if (!device) return;
      const range = event.target.closest("[data-control-range]");
      const select = event.target.closest("[data-control-select]");
      const number = event.target.closest("[data-control-number]");
      if (range) {
        const key = range.dataset.controlRange;
        const unit = key === "temperature" ? "K" : "%";
        remember(device, `${key} · ${range.value}${unit}`);
        paint(device);
      } else if (select && device.fan && select.dataset.controlSelect === "fan-speed") {
        device.fan.speed = select.value;
        device.summary = select.value;
        remember(device, `Fan · ${select.value}`);
        paint(device);
      } else if (select && device.climate && select.dataset.controlSelect === "climate-mode") {
        device.climate.mode = select.value;
        device.state = select.value;
        remember(device, select.value);
        paint(device);
      } else if (select && device.climate && select.dataset.controlSelect === "climate-fan") {
        device.climate.fan = select.value;
        remember(device, `Fan · ${select.value}`);
        paint(device);
      } else if (number && device.climate) {
        device.climate.target = Number(number.value);
        remember(device, `Target · ${number.value}°C`);
        paint(device);
      }
    });
  }

  function bindTabs() {
    if (tabsBound) return;
    tabsBound = true;
    document.querySelectorAll("[data-control-tab]").forEach((button) => button.addEventListener("click", () => {
      const device = stateFor(openId);
      if (!device) return;
      device.view = button.dataset.controlTab;
      paint(device);
    }));
  }

  window.renderStationDeviceControl = (deviceId) => {
    const device = stateFor(deviceId);
    if (!device) return false;
    openId = deviceId;
    bindTabs();
    bindControls();
    paint(device);
    return true;
  };
})();
