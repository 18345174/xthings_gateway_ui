(() => {
  const state = { summary: null, snapshotTimer: null, liveSocket: null };

  const ZONE = "America/Los_Angeles";
  const zoneParts = (date) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(date);
    const value = (type) => parts.find((part) => part.type === type)?.value || "00";
    const hour = Number(value("hour"));
    return {
      year: value("year"), month: value("month"), day: value("day"),
      hour: String(hour === 24 ? 0 : hour).padStart(2, "0"),
      minute: value("minute"), second: value("second")
    };
  };
  const zoneText = (date, options) => new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...options }).format(date);
  const text = (value) => document.createTextNode(String(value));
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]);

  async function api(path, options = {}) {
    const response = await fetch(path, {
      cache: "no-store",
      ...options,
    });
    if (!response.ok) throw new Error(`${path} returned ${response.status}`);
    return response.json();
  }

  function setText(selector, value) {
    const element = document.querySelector(selector);
    if (element) element.textContent = value;
  }

  function statusClass(status) {
    return ["connected", "ready"].includes(status) ? "" : status === "offline" ? "degraded" : "waiting";
  }

  function zwaveDetail(zwave) {
    if (!zwave.adapter_available) return "Service ready · insert USB adapter";
    if (zwave.status !== "connected") return "USB adapter detected · driver starting";
    const ready = zwave.ready_nodes || 0;
    const paired = zwave.paired_nodes || 0;
    return paired ? `Controller ready · ${ready}/${paired} nodes ready` : "Controller ready · waiting for inclusion";
  }

  function camerasOnly(devices) {
    return (devices || []).filter((device) => device.kind === "camera");
  }

  function dashboardArea(device) {
    return !device.area || device.area === "Unassigned" ? "Cameras" : device.area;
  }

  function deviceStateLabel(device) {
    if (device.kind === "camera") return device.online ? "Live" : "Offline";
    return device.status_label || (device.online ? "Responding" : "Offline");
  }

  function cardControl(device) {
    if (device.control_type === "switch") {
      const pending = pendingSwitch && pendingSwitch.id === device.id && pendingSwitch.state !== device.switch_state ? pendingSwitch.state : null;
      const on = device.switch_state === "on";
      return {
        label: pending === "on" ? "Turning on" : pending === "off" ? "Turning off" : on ? "On" : device.switch_state === "off" ? "Off" : "Unknown",
        on,
        loading: Boolean(pending),
        command: on ? "off" : "on",
        aria: on ? "Turn off" : "Turn on",
        disabled: !device.control_available || Boolean(pending),
      };
    }
    if (device.control_type === "lock") {
      const pending = pendingLock && pendingLock.id === device.id && pendingLock.state !== device.lock_state ? pendingLock.state : null;
      const on = device.lock_state === "locked";
      return {
        label: pending === "locked" ? "Locking" : pending === "unlocked" ? "Unlocking" : on ? "Locked" : device.lock_state === "unlocked" ? "Unlocked" : "Unknown",
        on,
        loading: Boolean(pending),
        command: on ? "unlock" : "lock",
        aria: on ? "Unlock" : "Lock",
        disabled: !device.control_available || Boolean(pending),
      };
    }
    return null;
  }

  window.stationCardControl = cardControl;

  function cardFactValue(reading) {
    if (!reading) return "";
    const unit = String(reading.unit || "");
    const value = String(reading.value ?? "");
    if (!value) return "";
    if (!unit || value.includes(unit)) return value;
    return unit.startsWith("°") || unit === "%" ? `${value}${unit}` : `${value} ${unit}`;
  }

  function cardSensorFacts(device) {
    if (device.control_type === "thermostat") {
      const state = device.thermostat || {};
      return [cardFactValue(state.temperature), state.mode?.label, state.operating_state?.label].filter(Boolean);
    }
    if (device.control_type !== "sensor") return [];
    const readings = [];
    const listed = Array.isArray(device.readings) ? device.readings : null;
    if (listed) {
      listed.forEach((reading) => {
        const value = sensorReadingValue(reading);
        if (value) readings.push({ label: reading.label || "", value, unit: typeof reading.unit === "string" ? reading.unit : "" });
      });
    } else {
      (device.features || []).forEach((feature) => {
        if (["Configuration", "Identity", "Version", "Firmware update"].includes(feature.title)) return;
        (feature.readings || []).forEach((reading) => {
          const value = sensorReadingValue(reading);
          if (value) readings.push({ label: reading.label || feature.title, value, unit: typeof reading.unit === "string" ? reading.unit : "" });
        });
      });
    }
    const kind = sensorKind(device);
    const active = sensorDisplayActive(device, kind, readings, sensorEvents(device));
    if (kind === "climate") {
      const temperature = readings.find((item) => /temperature/i.test(item.label));
      const humidity = readings.find((item) => /humidity/i.test(item.label));
      return [cardFactValue(temperature), cardFactValue(humidity)].filter(Boolean);
    }
    if (kind === "water") return [active ? "Leak" : "Clear"];
    if (kind === "vibration") return [active ? "Impact" : "Clear"];
    if (kind === "motion") return [active ? "Motion" : "Clear"];
    if (kind === "glass") return [active ? "Glass break" : "Clear"];
    return [];
  }

  function deviceLucideIcon(device) {
    if (device.control_type === "lock") return "lock";
    if (device.control_type === "switch") return "power";
    if (device.control_type === "thermostat") return "thermometer";
    if (device.sensor_page === "water") return "droplet";
    if (device.sensor_page === "climate") return "thermometer";
    if (device.sensor_page === "vibration") return "activity";
    if (device.sensor_page === "motion") return "footprints";
    if (device.sensor_page === "glass") return "scan";
    return "bell";
  }

  function deviceIconClass(device) {
    if (device.kind === "camera") return "camera-thumb";
    if (device.control_type === "thermostat") return "climate-thumb";
    if (device.control_type === "switch") return "light-thumb";
    if (device.control_type === "lock") return "lock-thumb";
    return "sensor-thumb";
  }

  function deviceActionMarkup(device, className = "mini-button") {
    if (device.kind === "zwave") {
      return `<button class="${className}" data-zwave-device="${escapeHtml(device.id)}" type="button">Control panel</button>`;
    }
    return `<button class="${className}" data-live-camera="${escapeHtml(device.primary_entity_id)}" type="button">Open</button>`;
  }

  function statusMarkup(name, detail, status = "ready") {
    return `<div class="poc-status-chip ${statusClass(status)}"><i></i><span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small></span></div>`;
  }

  function eventTime(value) {
    const created = new Date(String(value || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(created.getTime()) ? 0 : created.getTime();
  }

  function attentionItems(summary) {
    const items = [];
    const newestFirst = [...(summary.vlm_events || [])].sort((a, b) => eventTime(b.created_at) - eventTime(a.created_at));
    let railOrder = 0;
    for (const event of newestFirst) {
      const created = new Date(eventTime(event.created_at) || NaN);
      const minutesAgo = Number.isNaN(created.getTime()) ? 0 : Math.max(0, Math.round((Date.now() - created.getTime()) / 60000));
      const level = event.risk_level || "none";
      items.push({
        id: event.id,
        railOrder: railOrder++,
        minutesAgo,
        severity: level === "high" ? "critical" : level === "low" ? "warning" : "ok",
        severityLabel: level === "none" ? "正常" : level === "high" ? "高风险" : "需关注",
        type: "Cameras",
        icon: "◉",
        time: Number.isNaN(created.getTime()) ? "" : zoneText(created, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        age: minutesAgo === 0 ? "刚刚" : `${minutesAgo} 分钟前`,
        source: "Station VLM",
        deviceName: event.camera,
        title: event.behavior || "已分析",
        cardDetail: event.risk_reason || "",
        evidenceLabel: "人数",
        evidenceValue: String(event.people ?? 0),
        summary: `${event.behavior || ""} ${event.risk_reason || ""}`.trim(),
        facts: [["相机", event.camera], ["人数", String(event.people ?? 0)], ["风险", level], ["时间", event.created_at || ""]],
        recommendation: level === "none" ? "当前画面未发现需要处理的风险。" : "请查看截图并确认现场情况。",
        snapshotUrl: event.snapshot_url,
        aiResult: event.behavior,
        aiConfidence: level,
      });
    }
    const zwave = summary.connectors?.zwave_js;
    if (zwave && !zwave.adapter_available) {
      items.push({
        id: "zwave-controller-offline",
        railOrder: 1000,
        minutesAgo: 0,
        severity: "warning",
        severityLabel: "Service",
        type: "Devices",
        icon: "Z",
        time: zoneText(new Date(), { hour12: false, hour: "2-digit", minute: "2-digit" }),
        age: "Just now",
        source: "Z-Wave JS",
        deviceName: "Z-Wave controller",
        title: "Z-Wave controller not connected",
        cardDetail: "Insert a compatible USB adapter",
        evidenceLabel: "Adapter",
        evidenceValue: "Not detected",
        summary: "The Z-Wave JS service is ready, but no compatible controller adapter is available for device communication.",
        facts: [["Detected", "Just now"], ["Service", "Z-Wave JS"], ["Adapter", "Not detected"], ["Affected feature", "Device inclusion"]],
        recommendation: "Connect a supported Z-Wave controller, then refresh Station status.",
      });
    } else if (zwave && zwave.status === "connected" && !zwave.all_nodes_ready) {
      items.push({
        id: "zwave-network-warning",
        railOrder: 1001,
        minutesAgo: 0,
        severity: "warning",
        severityLabel: "Service",
        type: "Devices",
        icon: "Z",
        time: zoneText(new Date(), { hour12: false, hour: "2-digit", minute: "2-digit" }),
        age: "Just now",
        source: "Z-Wave JS",
        deviceName: "Z-Wave network",
        title: "Z-Wave network needs review",
        cardDetail: `${zwave.ready_nodes}/${zwave.paired_nodes} nodes ready`,
        evidenceLabel: "Network",
        evidenceValue: `${zwave.ready_nodes}/${zwave.paired_nodes} nodes ready`,
        summary: "One or more paired Z-Wave devices have not completed interview or are not currently reachable.",
        facts: [["Detected", "Just now"], ["Paired nodes", String(zwave.paired_nodes)], ["Ready nodes", String(zwave.ready_nodes)], ["Service", "Z-Wave JS"]],
        recommendation: "Check device power and radio range, then run a network health check.",
      });
    }
    if (summary.connectors.onvif.online < summary.connectors.onvif.total) {
      items.push({
        id: "camera-stream-unavailable",
        railOrder: 1002,
        minutesAgo: 0,
        severity: "critical",
        severityLabel: "Camera",
        type: "Cameras",
        icon: "◉",
        time: zoneText(new Date(), { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        age: "Just now",
        source: "ONVIF",
        deviceName: "ONVIF cameras",
        title: "Camera stream unavailable",
        cardDetail: `${summary.connectors.onvif.total - summary.connectors.onvif.online} ONVIF camera offline`,
        evidenceLabel: "Cameras",
        evidenceValue: `${summary.connectors.onvif.total - summary.connectors.onvif.online} offline`,
        summary: "One or more configured ONVIF cameras are not delivering a stream to Station.",
        facts: [["Detected", "Just now"], ["Online cameras", String(summary.connectors.onvif.online)], ["Configured cameras", String(summary.connectors.onvif.total)], ["Source", "ONVIF"]],
        recommendation: "Check camera power and network access, then refresh Station.",
      });
    }
    return items;
  }

  function renderAttention(summary) {
    const items = attentionItems(summary);
    const riskOverview = document.querySelector("#view-overview .risk-overview");
    if (riskOverview) {
      const cameras = camerasOnly(summary.devices);
      const eventCamera = cameras.find((camera) => /cam-?0?2/i.test(camera.name)) || cameras[1] || cameras[0];
      window.stationRiskEventMedia = eventCamera ? {
        "vlm-back-gate": {
          snapshotUrl: eventCamera.snapshot_url,
          deviceName: eventCamera.name,
        },
      } : {};
      window.stationServiceRiskEvents = items;
      window.renderStationRiskEvents?.(items);
    }
    const eventCount = riskOverview?.querySelectorAll("[data-risk-event-id]").length || 0;
    document.querySelectorAll(".nav-item[data-view='activity'] b, .attention-number").forEach((badge) => {
      badge.textContent = String(eventCount);
    });
    document.querySelectorAll("#view-overview .metric-card").forEach((card) => {
      if (card.textContent.includes("Needs attention")) {
        card.querySelector("strong").textContent = String(items.length);
        card.querySelector("small").textContent = items.length ? items[0].title : "No active alerts";
      }
    });
  }


  const UNLOCKED_NOTICE_MS = 5 * 60 * 1000;
  const notificationSeenOpen = new Map();
  let notificationSignature = "";

  function readDismissedNotifications() {
    try {
      const value = JSON.parse(localStorage.getItem("station-notification-dismissed") || "[]");
      return new Set(Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
    } catch {
      return new Set();
    }
  }

  function writeDismissedNotifications(keys) {
    localStorage.setItem("station-notification-dismissed", JSON.stringify([...keys]));
  }

  function notificationRows(device, summary) {
    const rows = [...(device.log || [])];
    (summary.activity_events || []).forEach((item) => {
      if (item.device_id === device.id || item.node_id === device.node_id) rows.push(item);
    });
    return rows.sort((a, b) => String(b.time || "").localeCompare(String(a.time || "")));
  }

  function durationLabel(ms) {
    const minutes = Math.max(1, Math.round(ms / 60000));
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.max(1, Math.round(minutes / 60));
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }

  function lockOpenSince(device, summary) {
    if (device.control_type !== "lock" || device.lock_state !== "unlocked") {
      notificationSeenOpen.delete(device.id);
      return null;
    }
    for (const row of notificationRows(device, summary)) {
      if (row.kind === "lock") break;
      if (row.kind === "unlock") {
        const opened = eventTime(row.time);
        return opened || null;
      }
    }
    if (!notificationSeenOpen.has(device.id)) notificationSeenOpen.set(device.id, Date.now());
    return notificationSeenOpen.get(device.id);
  }

  function activeLeakSince(device, summary) {
    if (device.sensor_page !== "water") return null;
    for (const row of notificationRows(device, summary)) {
      const message = String(row.message || "");
      if (/water leak cleared/i.test(message)) return null;
      if (/water leak detected/i.test(message)) {
        const detected = eventTime(row.time);
        return detected || Date.now();
      }
    }
    return null;
  }

  function notificationConditions(summary) {
    const items = [];
    (summary.devices || []).forEach((device) => {
      if (device.kind !== "zwave") return;
      if (device.state === "no_response" || device.status_label === "No response") {
        items.push({
          key: `offline:${device.id}`,
          tone: "critical",
          title: `${device.name || "Device"} is not responding`,
          detail: device.area || "Unassigned",
          age: "Now",
          deviceId: device.id,
          reviewId: null,
        });
      }
      const opened = lockOpenSince(device, summary);
      if (opened && Date.now() - opened >= UNLOCKED_NOTICE_MS) {
        items.push({
          key: `unlocked:${device.id}:${opened}`,
          tone: "warning",
          title: `${device.name || "Lock"} is still unlocked`,
          detail: device.area || "Unassigned",
          age: durationLabel(Date.now() - opened),
          deviceId: device.id,
          reviewId: null,
        });
      }
      const leak = activeLeakSince(device, summary);
      if (leak) {
        items.push({
          key: `leak:${device.id}:${leak}`,
          tone: "critical",
          title: `${device.name || "Leak sensor"} detected water`,
          detail: device.area || "Unassigned",
          age: durationLabel(Date.now() - leak),
          deviceId: device.id,
          reviewId: null,
        });
      }
    });
    (summary.activity_events || []).forEach((event) => {
      if (event.reviewed || event.kind !== "alert") return;
      const created = eventTime(event.time);
      items.push({
        key: `alert:${event.id}`,
        tone: "critical",
        title: activityPresentation(event).title,
        detail: [event.device_name, event.area].filter(Boolean).join(" · "),
        age: activityAgeLabel(new Date(created)) || "",
        deviceId: event.device_id,
        reviewId: Number.isInteger(event.id) ? event.id : null,
      });
    });
    return items;
  }

  function visibleNotifications(summary) {
    const items = notificationConditions(summary);
    const active = new Set(items.map((item) => item.key));
    const dismissed = readDismissedNotifications();
    let changed = false;
    [...dismissed].forEach((key) => {
      if (!active.has(key)) {
        dismissed.delete(key);
        changed = true;
      }
    });
    if (changed) writeDismissedNotifications(dismissed);
    return items.filter((item) => !dismissed.has(item.key));
  }

  function notificationRow(item) {
    return `<button class="notification-item" type="button" data-notification-key="${escapeHtml(item.key)}" data-device-id="${escapeHtml(item.deviceId || "")}">
      <i class="notification-dot ${escapeHtml(item.tone)}"></i>
      <span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail || "Station")}</small></span>
      <time>${escapeHtml(item.age || "")}</time>
    </button>`;
  }

  function renderNotifications() {
    const summary = state.summary || {};
    const items = visibleNotifications(summary);
    const badge = document.querySelector("#notificationButton b");
    if (badge) {
      badge.textContent = items.length > 9 ? "9+" : String(items.length);
      badge.hidden = items.length === 0;
    }
    const panel = document.getElementById("notificationPanel");
    if (!panel) return;
    const signature = items.map((item) => `${item.key}|${item.age}|${item.title}`).join("\n");
    if (panel.dataset.signature === signature && panel.childElementCount) {
      notificationSignature = signature;
      return;
    }
    notificationSignature = signature;
    panel.dataset.signature = signature;
    const list = items.length
      ? items.map(notificationRow).join("")
      : `<p class="notification-empty">No alerts</p>`;
    panel.innerHTML = `<div class="notification-head"><strong>Notifications</strong><button type="button" data-notification-clear ${items.length ? "" : "disabled"}>Clear</button></div><div class="notification-list">${list}</div><button class="notification-footer" type="button" data-notification-activity>View activity</button>`;
  }

  function clearNotifications() {
    const items = notificationConditions(state.summary || {});
    const dismissed = readDismissedNotifications();
    items.forEach((item) => dismissed.add(item.key));
    writeDismissedNotifications(dismissed);
    const ids = items.map((item) => item.reviewId);
    reviewNotificationIds(ids).catch((error) => console.error(error));
    const panel = document.getElementById("notificationPanel");
    if (panel) delete panel.dataset.signature;
    renderNotifications();
  }

  async function reviewNotificationIds(ids) {
    const clean = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))];
    if (!clean.length) return;
    const response = await fetch("/api/station/activity/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ ids: clean }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Could not update notifications");
    const reviewed = new Set(clean);
    (state.summary?.activity_events || []).forEach((event) => {
      if (reviewed.has(event.id)) event.reviewed = true;
    });
  }

  async function ensureNotificationActivity() {
    if (Array.isArray(state.summary?.activity_events)) return;
    try {
      const payload = await api("/api/station/activity");
      if (!state.summary || Array.isArray(state.summary.activity_events)) return;
      state.summary.activity_events = payload.activity_events || [];
      renderNotifications();
    } catch (error) {
      console.error(error);
    }
  }

  function closeNotificationPanel() {
    const panel = document.getElementById("notificationPanel");
    const button = document.getElementById("notificationButton");
    if (panel) panel.hidden = true;
    if (button) button.setAttribute("aria-expanded", "false");
  }

  function bindNotifications() {
    const root = document.querySelector(".notification-menu");
    const button = document.getElementById("notificationButton");
    const panel = document.getElementById("notificationPanel");
    if (!root || !button || !panel || root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const willOpen = panel.hidden;
      panel.hidden = !willOpen;
      button.setAttribute("aria-expanded", String(willOpen));
      if (willOpen) {
        document.getElementById("accountMenu")?.setAttribute("hidden", "");
        document.getElementById("userMenu")?.setAttribute("aria-expanded", "false");
        ensureNotificationActivity().finally(renderNotifications);
      }
    });
    panel.addEventListener("click", (event) => {
      event.stopPropagation();
      if (event.target.closest("[data-notification-activity]")) {
        closeNotificationPanel();
        if (typeof showView === "function") showView("activity");
        return;
      }
      if (event.target.closest("[data-notification-clear]")) {
        clearNotifications();
        return;
      }
      const item = event.target.closest("[data-notification-key]");
      if (!item) return;
      const deviceId = item.dataset.deviceId;
      closeNotificationPanel();
      if (deviceId) openZwaveControl(deviceId);
    });
    document.addEventListener("click", closeNotificationPanel);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeNotificationPanel();
    });
    window.setInterval(() => {
      const summary = state.summary || {};
      const signature = visibleNotifications(summary).map((item) => `${item.key}|${item.age}`).join("\n");
      if (signature !== notificationSignature) renderNotifications();
    }, 15000);
  }



  const AUTOMATION_ICONS = ["moon", "sun", "clock", "lock", "droplet", "bell", "shield", "thermometer", "wind", "house", "siren", "waves"];
  const AUTOMATION_WHEN_DEVICES = {
    "Bolt Z-wave FP": ["Unlocked", "Locked"],
    "震动传感器": ["Impact detected", "Clear"],
    "水浸传感器": ["Water detected", "Dry"],
    "温度传感器": ["Above setpoint", "Below setpoint"],
  };
  const AUTOMATION_THEN_DEVICES = {
    "Bolt Z-wave FP": ["Lock", "Unlock"],
    "水阀": ["Turn off", "Turn on"],
    "空调面板": ["Turn off", "Set heat", "Set cool"],
  };

  function paintAutomationIcon(host, name) {
    if (!host) return;
    host.innerHTML = `<i data-lucide="${name}"></i>`;
    window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "16", height: "16", "stroke-width": "1.75" } });
  }

  function fillAutomationSelect(select, values, selected) {
    select.innerHTML = values.map((value) => `<option value="${value}">${value}</option>`).join("");
    if (values.includes(selected)) select.value = selected;
  }

  function automationSummary(data) {
    const when = data.whenType === "time" ? data.whenTime : data.whenState;
    const middle = data.conditionType === "device" ? data.conditionState : data.whenDevice || "Any";
    const action = data.thenType === "alert" ? "Record alert" : `${data.thenAction} ${data.thenDevice}`.trim();
    return [when, middle, action];
  }

  function bindAutomationExamples() {
    const root = document.getElementById("view-automations");
    const editor = document.getElementById("automationEditor");
    if (!root || root.dataset.examplesBound === "true") return;
    if (root.querySelector(".af-page")) {
      root.dataset.examplesBound = "true";
      const editorPane = root.querySelector(".af-editor");
      const dialog = root.querySelector(".af-dialog");
      const iconPicker = editorPane.querySelector("[data-af-icon-picker]");
      const iconTrigger = editorPane.querySelector("[data-af-icon-trigger]");
      const TRIGGER_TYPES = [["device", "Device state"], ["sensor", "Sensor"], ["contact", "Contact"], ["temperature", "Temperature"], ["humidity", "Humidity"], ["power", "Power"], ["time", "Time"], ["schedule", "Schedule"], ["sun", "Sunrise / sunset"], ["event", "Event"]];
      const STATION_EVENTS = [["manual-lock", "Manual lock"], ["manual-unlock", "Manual unlock"], ["rf-lock", "Remote lock"], ["rf-unlock", "Remote unlock"], ["impact", "Impact detected"], ["leak", "Water leak detected"], ["leak-clear", "Water leak cleared"], ["turned-on", "Turned on"], ["turned-off", "Turned off"]];
      const CONDITION_TYPES = [["device", "Device state"], ["numeric", "Number"], ["time", "Time"], ["day", "Day"], ["sun", "Sun"], ["online", "Device online"], ["group", "Group"]];
      const CHILD_TYPES = CONDITION_TYPES.filter(([value]) => value !== "group");
      const ACTION_TYPES = [["device", "Device"], ["scene", "Scene"], ["notify", "Notification"], ["delay", "Delay"], ["wait", "Wait"], ["repeat", "Repeat"], ["branch", "If / else"], ["parallel", "Parallel"], ["automation", "Automation"], ["variable", "Variable"], ["webhook", "Webhook"]];
      const WEEK = [["1", "Mon"], ["2", "Tue"], ["3", "Wed"], ["4", "Thu"], ["5", "Fri"], ["6", "Sat"], ["7", "Sun"]];
      const pad = (value) => String(value).padStart(2, "0");
      const hours = Array.from({ length: 24 }, (_, index) => pad(index));
      const minutes = Array.from({ length: 60 }, (_, index) => pad(index));
      const liveDevices = () => (state.summary?.devices || []).filter((device) => device && device.id && device.name && device.kind !== "camera");
      const ensureLiveDevices = async () => {
        if (liveDevices().length) return liveDevices();
        try {
          const payload = await api("/api/station/devices");
          const devices = Array.isArray(payload?.devices) ? payload.devices : [];
          if (devices.length) {
            if (!state.summary) state.summary = {};
            state.summary.devices = devices;
            if (payload.areas) state.summary.areas = payload.areas;
          }
        } catch (error) {
          console.error(error);
        }
        return liveDevices();
      };
      const hasReading = (device, pattern) => (device.readings || []).some((reading) => pattern.test(`${reading.label || ""} ${reading.unit || ""}`)) || pattern.test(JSON.stringify(device.thermostat || {}));
      const devicesFor = (type) => {
        const devices = liveDevices();
        if (type === "sensor") return devices.filter((device) => device.control_type === "sensor");
        if (type === "contact") return devices.filter((device) => device.control_type === "lock" || device.door_status);
        if (type === "temperature" || type === "numeric") return devices.filter((device) => hasReading(device, /temperature|humidity/i));
        if (type === "humidity") return devices.filter((device) => hasReading(device, /humidity/i));
        if (type === "power") return devices.filter((device) => (device.readings || []).some((reading) => /(?:^|\s)(?:w|kw|watt|watts)(?:\s|$)/i.test(`${reading.unit || ""}`) || /electric|consumption|power\s*meter|watt/i.test(`${reading.label || ""} ${reading.unit || ""}`)));
        if (type === "device" || type === "online" || type === "wait" || type === "branch" || type === "parallel") return devices;
        return devices;
      };
      const controllable = () => liveDevices().filter((device) => ["lock", "switch", "thermostat"].includes(device.control_type));
      const deviceById = (id) => liveDevices().find((device) => device.id === id);
      const observedStates = (device) => {
        if (!device) return [];
        if (device.control_type === "lock") return ["Locked", "Unlocked", device.door_status ? "Open" : "", device.door_status ? "Closed" : ""].filter(Boolean);
        if (device.control_type === "switch") return ["On", "Off"];
        if (device.control_type === "thermostat") {
          const options = device.thermostat?.mode?.options || [];
          return options.map((item) => item.label).concat(device.thermostat?.operating_state?.label).filter(Boolean);
        }
        const kind = sensorKind(device);
        if (kind === "water") return ["Leak", "Clear"];
        if (kind === "vibration") return ["Impact", "Clear"];
        if (kind === "motion") return ["Motion", "Clear"];
        if (kind === "glass") return ["Glass break", "Clear"];
        return [...new Set((device.readings || []).map((reading) => reading.state).concat(device.status_label).filter(Boolean))];
      };
      const commandsFor = (device) => {
        if (!device) return [];
        if (device.control_type === "lock") return [["lock", "Lock"], ["unlock", "Unlock"]];
        if (device.control_type === "switch") return [["on", "Turn on"], ["off", "Turn off"]];
        if (device.control_type === "thermostat") {
          const state = device.thermostat || {};
          const modes = (state.mode?.options || []).map((item) => [`mode:${item.value}`, `Mode ${item.label}`]);
          const fans = (state.fan_mode?.options || []).map((item) => [`fan:${item.value}`, `Fan ${item.label}`]);
          return [...modes, ...fans];
        }
        return [];
      };
      const thermostatLoads = new Map();
      const ensureThermostat = (device) => {
        if (!device || device.control_type !== "thermostat" || !device.node_id) return Promise.resolve(device);
        if (device.thermostat?.mode?.options?.length) return Promise.resolve(device);
        if (!thermostatLoads.has(device.id)) {
          thermostatLoads.set(device.id, api(`/api/station/zwave/node/${device.node_id}`).then((detail) => {
            if (detail?.thermostat) device.thermostat = detail.thermostat;
            return device;
          }).catch((error) => {
            thermostatLoads.delete(device.id);
            console.error(error);
            return device;
          }));
        }
        return thermostatLoads.get(device.id);
      };
      const scenes = () => {
        try {
          const parsed = JSON.parse(localStorage.getItem("xthings-home-frame-scene-list") || "[]");
          if (!Array.isArray(parsed)) return [];
          return parsed.map((item) => typeof item === "string" ? item : item?.name).filter(Boolean);
        } catch (error) {
          return [];
        }
      };
      const options = (pairs, selected) => pairs.map(([value, label]) => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
      const listOptions = (values, selected, empty) => values.length
        ? values.map((value) => `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(value)}</option>`).join("")
        : `<option value="">${escapeHtml(empty)}</option>`;
      const deviceOptions = (devices, selected) => devices.length
        ? devices.map((device) => `<option value="${escapeHtml(device.id)}"${device.id === selected ? " selected" : ""}>${escapeHtml(device.name)}</option>`).join("")
        : `<option value="">No devices</option>`;
      const clock = (name, values, selected) => `<select data-field="${name}">${values.map((value) => `<option value="${value}"${value === selected ? " selected" : ""}>${value}</option>`).join("")}</select>`;
      const weekButtons = (selected) => {
        const days = new Set(String(selected || "").split(",").filter(Boolean));
        return `<div class="af-days-field af-span"><span>Week</span><div class="af-week">${WEEK.map(([value, label]) => `<button type="button" data-weekday="${value}" class="${days.has(value) ? "is-on" : ""}">${label}</button>`).join("")}</div></div>`;
      };
      const paintIcon = (target, name) => { if (target) target.innerHTML = `<i data-lucide="${name}"></i>`; };
      iconPicker.innerHTML = AUTOMATION_ICONS.map((name) => `<button type="button" data-icon-choice="${name}" aria-label="${name}"><i data-lucide="${name}"></i></button>`).join("");
      const closeMenus = () => editorPane.querySelectorAll(".af-device-menu").forEach((menu) => { menu.hidden = true; });
      const paintMenu = (select) => {
        const menu = select._deviceMenu;
        if (!menu) return;
        menu.button.textContent = select.selectedOptions[0]?.textContent || "Choose";
        menu.list.innerHTML = [...select.options].map((option) => `<button type="button" data-value="${escapeHtml(option.value)}" class="${option.selected ? "is-on" : ""}">${escapeHtml(option.textContent)}</button>`).join("");
      };
      const ensureMenu = (select) => {
        if (!select?.matches("[data-device-menu]")) return;
        if (!select._deviceMenu) {
          select.hidden = true;
          const wrap = document.createElement("div");
          wrap.className = "af-device-menu-wrap";
          const button = document.createElement("button");
          button.type = "button";
          button.className = "af-device-menu-button";
          const list = document.createElement("div");
          list.className = "af-device-menu";
          list.hidden = true;
          wrap.append(button, list);
          select.insertAdjacentElement("afterend", wrap);
          button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            const opening = list.hidden;
            closeMenus();
            if (!opening) return;
            const rect = button.getBoundingClientRect();
            list.hidden = false;
            list.style.left = `${rect.left}px`;
            list.style.width = `${rect.width}px`;
            list.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - 228)}px`;
          });
          list.addEventListener("click", (event) => {
            const choice = event.target.closest("[data-value]");
            if (!choice) return;
            event.preventDefault();
            event.stopPropagation();
            select.value = choice.dataset.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
            paintMenu(select);
            list.hidden = true;
          });
          select._deviceMenu = { button, list };
        }
        paintMenu(select);
      };
      const bindMenus = (scope) => scope.querySelectorAll("[data-device-menu]").forEach(ensureMenu);
      const devicesOf = (type) => type === "action" ? controllable() : devicesFor(type);
      const resolveDeviceId = (type, selected) => {
        const devices = devicesOf(type);
        return selected && devices.some((device) => device.id === selected) ? selected : (devices[0]?.id || "");
      };
      const deviceField = (field, type, selected) => `<label>Device<select data-field="${field}" data-device-menu>${deviceOptions(devicesOf(type), resolveDeviceId(type, selected))}</select></label>`;
      const stateField = (field, deviceId, selected, label = "State") => {
        const states = observedStates(deviceById(deviceId));
        return `<label>${label}<select data-field="${field}">${listOptions(states, states.includes(selected) ? selected : "", "No state")}</select></label>`;
      };
      const commandField = (field, deviceId, selected, label = "Action") => {
        const commands = commandsFor(deviceById(deviceId));
        const value = commands.some(([command]) => command === selected) ? selected : "";
        return `<label>${label}<select data-field="${field}">${options(commands, value) || `<option value="">No action</option>`}</select></label>`;
      };
      const numberField = (field, label, value) => `<label>${label}<input data-field="${field}" type="number" min="0" value="${escapeHtml(value || "0")}" /></label>`;
      const textField = (field, label, value) => `<label>${label}<input data-field="${field}" type="text" value="${escapeHtml(value || "")}" /></label>`;
      const triggerFields = (data) => {
        const type = data.type || "time";
        if (["device", "sensor", "contact"].includes(type)) {
          const deviceId = resolveDeviceId(type, data.device || "");
          return `${deviceField("device", type, deviceId)}${stateField("state", deviceId, data.state, "Becomes")}`;
        }
        if (["temperature", "humidity", "power"].includes(type)) return `${deviceField("device", type, data.device)}${`<label>Compare<select data-field="op"><option value="above"${data.op === "below" ? "" : " selected"}>Above</option><option value="below"${data.op === "below" ? " selected" : ""}>Below</option></select></label>`}${numberField("value", "Value", data.value || "0")}`;
        if (type === "time") return `<label>Hour${clock("hour", hours, data.hour || "08")}</label><label>Minute${clock("minute", minutes, data.minute || "00")}</label>`;
        if (type === "schedule") return `${weekButtons(data.week)}<label>Hour${clock("hour", hours, data.hour || "08")}</label><label>Minute${clock("minute", minutes, data.minute || "00")}</label>`;
        if (type === "sun") return `<label>When<select data-field="state"><option value="sunset"${data.state === "sunrise" ? "" : " selected"}>Sunset</option><option value="sunrise"${data.state === "sunrise" ? " selected" : ""}>Sunrise</option></select></label>`;
        if (type === "event") {
          const choices = data.text && !STATION_EVENTS.some(([value]) => value === data.text) ? [[data.text, data.text], ...STATION_EVENTS] : STATION_EVENTS;
          return `<label>Event<select data-field="text">${options(choices, data.text || choices[0][0])}</select></label>`;
        }
        return `<p class="af-history af-span">Runs only when someone starts it.</p>`;
      };
      const conditionFields = (data, nested = false) => {
        const type = data.type || "device";
        if (type === "device" || type === "online") {
          const deviceId = resolveDeviceId(type === "online" ? "online" : "device", data.device || "");
          return `${deviceField("device", type === "online" ? "online" : "device", deviceId)}${type === "online" ? "" : stateField("state", deviceId, data.state, "Is")}`;
        }
        if (type === "numeric") return `${deviceField("device", "numeric", data.device)}<label>Compare<select data-field="op"><option value="above"${data.op === "below" ? "" : " selected"}>Above</option><option value="below"${data.op === "below" ? " selected" : ""}>Below</option></select></label>${numberField("value", "Value", data.value || "0")}`;
        if (type === "time") return `<label>From${clock("hour", hours, data.hour || "18")}</label><label>Minute${clock("minute", minutes, data.minute || "00")}</label><label>To${clock("endHour", hours, data.endHour || "23")}</label><label>Minute${clock("endMinute", minutes, data.endMinute || "00")}</label>`;
        if (type === "day") return weekButtons(data.week);
        if (type === "sun") return `<label>When<select data-field="state"><option value="after-sunset"${data.state === "before-sunrise" ? "" : " selected"}>After sunset</option><option value="before-sunrise"${data.state === "before-sunrise" ? " selected" : ""}>Before sunrise</option></select></label>`;
        if (type === "group" && !nested) {
          const children = Array.isArray(data.children) && data.children.length ? data.children : [{ type: "device" }, { type: "time" }];
          return `<div class="af-choice af-logic af-span" data-group-logic><button type="button" data-group="and" class="${data.logic === "or" ? "" : "is-on"}">All</button><button type="button" data-group="or" class="${data.logic === "or" ? "is-on" : ""}">Any</button></div>${children.map((child) => `<div class="af-child af-span" data-child><div class="af-fields">${typeSelect(CHILD_TYPES, child.type || "device")}${conditionFields(child, true)}</div></div>`).join("")}`;
        }
        return "";
      };
      const actionFields = (data) => {
        const type = data.type || "device";
        if (type === "device") {
          const deviceId = resolveDeviceId("action", data.device || "");
          return `${deviceField("device", "action", deviceId)}${commandField("command", deviceId, data.command)}`;
        }
        if (type === "scene") return `<label>Scene<select data-field="text">${listOptions(scenes(), data.text, "No scenes")}</select></label>`;
        if (type === "notify") return textField("text", "Message", data.text);
        if (type === "delay") return `${numberField("value", "Wait", data.value || "5")}<label>Unit<select data-field="unit"><option value="seconds"${data.unit === "minutes" || data.unit === "hours" ? "" : " selected"}>Seconds</option><option value="minutes"${data.unit === "minutes" ? " selected" : ""}>Minutes</option><option value="hours"${data.unit === "hours" ? " selected" : ""}>Hours</option></select></label>`;
        if (type === "wait") {
          const deviceId = resolveDeviceId("device", data.device || "");
          return `${deviceField("device", "device", deviceId)}${stateField("state", deviceId, data.state, "Until")}${numberField("value", "Timeout minutes", data.value || "2")}`;
        }
        if (type === "repeat") return numberField("value", "Times", data.value || "2");
        if (type === "branch") {
          const deviceId = resolveDeviceId("device", data.device || "");
          const thenId = resolveDeviceId("action", data.device2 || "");
          const elseId = resolveDeviceId("action", data.device3 || "");
          return `${deviceField("device", "device", deviceId)}${stateField("state", deviceId, data.state, "If")}${deviceField("device2", "action", thenId)}${commandField("command", thenId, data.command, "Then")}${deviceField("device3", "action", elseId)}${commandField("command2", elseId, data.command2, "Else")}`;
        }
        if (type === "parallel") {
          const deviceId = resolveDeviceId("action", data.device || "");
          const secondId = resolveDeviceId("action", data.device2 || "");
          return `${deviceField("device", "action", deviceId)}${commandField("command", deviceId, data.command, "Action")}${deviceField("device2", "action", secondId)}${commandField("command2", secondId, data.command2, "Action")}`;
        }
        if (type === "automation") {
          const names = [...root.querySelectorAll(".af-rule h3")].map((item) => item.textContent).filter((name) => name && name !== editorPane.querySelector("[data-af-title]").value);
          return `<label>Rule<select data-field="text">${listOptions(names, data.text, "No other rules")}</select></label><label>Do<select data-field="command"><option value="run"${data.command === "enable" || data.command === "disable" ? "" : " selected"}>Run</option><option value="enable"${data.command === "enable" ? " selected" : ""}>Enable</option><option value="disable"${data.command === "disable" ? " selected" : ""}>Disable</option></select></label>`;
        }
        if (type === "variable") return `${textField("text", "Name", data.text)}${textField("state", "Value", data.state)}`;
        return textField("text", "URL", data.text);
      };
      const typeSelect = (kinds, selected) => `<label>Type<select data-field="type">${options(kinds, selected)}</select></label>`;
      const renderItem = (item, data, kinds, fields) => {
        item.dataset.type = data.type || kinds[0][0];
        item.innerHTML = `<div class="af-item-head">${typeSelect(kinds, item.dataset.type)}<button type="button" data-remove aria-label="Remove">×</button></div><div class="af-fields">${fields(data)}</div>`;
        bindMenus(item);
      };
      const lists = { trigger: ["[data-af-triggers]", TRIGGER_TYPES, triggerFields], condition: ["[data-af-conditions]", CONDITION_TYPES, conditionFields], action: ["[data-af-actions]", ACTION_TYPES, actionFields] };
      const addItem = (kind, data = {}) => {
        const [selector, kinds, fields] = lists[kind];
        const item = document.createElement("article");
        item.className = "af-item";
        item.dataset.item = kind;
        const next = { type: kinds[0][0], ...data };
        renderItem(item, next, kinds, fields);
        editorPane.querySelector(selector).append(item);
      };
      const readItem = (item) => {
        const data = {};
        const owns = (node) => node.closest("[data-child], [data-item]") === item;
        item.querySelectorAll("[data-field]").forEach((field) => {
          if (owns(field)) data[field.dataset.field] = field.value;
        });
        data.type = data.type || item.dataset.type || "device";
        const days = [...item.querySelectorAll("[data-weekday]")].filter(owns);
        if (days.length) data.week = days.filter((button) => button.classList.contains("is-on")).map((button) => button.dataset.weekday).join(",");
        const group = [...item.querySelectorAll("[data-group].is-on")].find(owns);
        if (group) data.logic = group.dataset.group;
        const nested = [...item.querySelectorAll(":scope > .af-fields > [data-child]")];
        if (nested.length) data.children = nested.map(readItem);
        return data;
      };
      const redrawItem = (item) => {
        if (!item.isConnected) return;
        const data = readItem(item);
        if (item.matches("[data-child]")) {
          item.innerHTML = `<div class="af-fields">${typeSelect(CHILD_TYPES, data.type)}${conditionFields(data, true)}</div>`;
          bindMenus(item);
          return;
        }
        if (lists[item.dataset.item]) renderItem(item, data, lists[item.dataset.item][1], lists[item.dataset.item][2]);
      };
      const refreshThermostatItems = () => {
        const jobs = [...editorPane.querySelectorAll("[data-item], [data-child]")].map((item) => {
          const data = readItem(item);
          const devices = [data.device, data.device2, data.device3].map(deviceById).filter((device) => device?.control_type === "thermostat" && !device.thermostat?.mode?.options?.length);
          if (!devices.length) return null;
          return Promise.all(devices.map(ensureThermostat)).then(() => { if (!dialog.hidden) redrawItem(item); });
        }).filter(Boolean);
        return Promise.all(jobs);
      };
      const selectedRow = () => root.querySelector(".af-rule.is-selected");
      const phrase = (data) => {
        const device = deviceById(data.device);
        const name = device?.name || "";
        if (data.type === "time") return `${data.hour || "08"}:${data.minute || "00"}`;
        if (data.type === "schedule") return `${data.week ? "Selected days" : "No day"} ${data.hour || "08"}:${data.minute || "00"}`;
        if (data.type === "device" || data.type === "sensor" || data.type === "contact") return [name, data.state].filter(Boolean).join(" ");
        if (data.type === "event") return STATION_EVENTS.find(([value]) => value === data.text)?.[1] || data.text || "Event";
        if (data.type === "notify") return data.text || "Notification";
        if (data.type === "delay") return `Wait ${data.value || "0"} ${data.unit || "seconds"}`;
        if (data.type === "scene") return data.text || "Scene";
        return data.type || "None";
      };
      const writeCard = (row, config) => {
        row.dataset.afConfig = JSON.stringify(config);
        const lines = row.querySelectorAll("p strong, p b");
        if (lines[0]) lines[0].textContent = config.triggers?.length ? `${phrase(config.triggers[0])}${config.triggers.length > 1 ? ` +${config.triggers.length - 1}` : ""}` : "None";
        if (lines[1]) lines[1].textContent = config.conditions?.length ? phrase(config.conditions[0]) : "None";
        if (lines[2]) lines[2].textContent = config.actions?.length ? phrase(config.actions[0]) : "None";
      };
      const sceneCommands = (name) => {
        let scenes = [];
        let saved = {};
        try { scenes = JSON.parse(localStorage.getItem("xthings-home-frame-scene-list") || "[]"); } catch (error) { scenes = []; }
        try { saved = JSON.parse(localStorage.getItem("xthings-home-frame-scene-actions") || "{}"); } catch (error) { saved = {}; }
        const scene = (Array.isArray(scenes) ? scenes : []).find((item) => (typeof item === "string" ? item : item?.name) === name);
        const id = typeof scene === "string" ? scene : scene?.id;
        const actions = id && Array.isArray(saved[id]) ? saved[id] : [];
        return actions.filter((item) => item?.deviceId && item.action).map((item) => ({ device: item.deviceId, command: item.action }));
      };
      const readConfig = () => ({
        enabled: selectedRow()?.querySelector(".switch input")?.checked !== false,
        triggerLogic: editorPane.querySelector("[data-af-trigger-logic] .is-on")?.dataset.logic || "or",
        triggerWindow: editorPane.querySelector("[data-af-window]").value,
        triggers: [...editorPane.querySelectorAll("[data-af-triggers] > [data-item]")].map(readItem),
        conditionLogic: editorPane.querySelector("[data-af-condition-logic] .is-on")?.dataset.logic || "and",
        conditions: [...editorPane.querySelectorAll("[data-af-conditions] > [data-item]")].map(readItem),
        actions: [...editorPane.querySelectorAll("[data-af-actions] > [data-item]")].map(readItem).map((action) => action.type === "scene" ? { ...action, commands: sceneCommands(action.text) } : action),
        mode: editorPane.querySelector("[data-af-mode]").value,
        limit: editorPane.querySelector("[data-af-limit]").value,
      });
      const save = () => {
        let row = selectedRow();
        const config = readConfig();
        const name = editorPane.querySelector("[data-af-title]").value.trim() || "New automation";
        if (!row) row = createRule();
        row.dataset.afName = name;
        row.dataset.afIcon = draftIcon;
        paintIcon(row.querySelector(".af-symbol"), draftIcon);
        window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
        row.querySelector("h3").textContent = name;
        row.dataset.automationState = config.enabled ? "active" : "paused";
        const toggle = row.querySelector(".switch input");
        if (toggle) {
          toggle.checked = config.enabled;
          toggle.setAttribute("aria-label", name);
        }
        syncChrome();
        writeCard(row, config);
        persistRules();
        closeEditor();
      };
      let persistTimer = 0;
      const newRuleId = () => {
        if (crypto.randomUUID) return crypto.randomUUID();
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      };
      const ruleRecord = (row) => {
        if (!row.dataset.afId) row.dataset.afId = newRuleId();
        let config = {};
        if (row.dataset.afConfig) {
          try {
            const parsed = JSON.parse(row.dataset.afConfig);
            if (parsed && typeof parsed === "object") config = parsed;
          } catch (error) {
            console.error(error);
          }
        }
        const lines = row.querySelectorAll("p strong, p b");
        return {
          id: row.dataset.afId,
          name: row.dataset.afName || "New automation",
          icon: row.dataset.afIcon || "clock",
          state: row.dataset.automationState === "active" ? "active" : "paused",
          config,
          trigger: lines[0]?.textContent || "None",
          condition: lines[1]?.textContent || "None",
          action: lines[2]?.textContent || "None",
        };
      };
      const persistRules = () => {
        window.clearTimeout(persistTimer);
        persistTimer = window.setTimeout(() => {
          const automations = [...root.querySelectorAll(".af-rule")].map(ruleRecord);
          api("/api/station/automations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ automations }),
          }).catch((error) => console.error(error));
        }, 300);
      };
      const renderStoredRules = (rules) => {
        const list = root.querySelector(".af-list");
        list.replaceChildren();
        rules.forEach((rule) => {
          const icon = AUTOMATION_ICONS.includes(rule.icon) ? rule.icon : "clock";
          const name = String(rule.name || "New automation");
          const row = document.createElement("article");
          row.className = "af-rule";
          row.dataset.afId = String(rule.id || newRuleId());
          row.dataset.automationState = rule.state === "active" ? "active" : "paused";
          row.dataset.afName = name;
          row.dataset.afIcon = icon;
          if (rule.config && typeof rule.config === "object") row.dataset.afConfig = JSON.stringify(rule.config);
          else if (typeof rule.config === "string" && rule.config) row.dataset.afConfig = rule.config;
          row.innerHTML = `<span class="af-symbol"><i data-lucide="${icon}"></i></span><div><h3></h3><p><span>Trigger</span><strong></strong></p><p><span>Condition</span><strong></strong></p><p><span>Action</span><b></b></p></div><div class="af-tools"><label class="switch"><input type="checkbox" /><span></span></label><button class="af-delete" type="button" data-af-delete aria-label="Delete"><i data-lucide="trash-2"></i></button></div>`;
          row.querySelector("h3").textContent = name;
          const lines = row.querySelectorAll("p strong, p b");
          if (lines[0]) lines[0].textContent = String(rule.trigger || "None");
          if (lines[1]) lines[1].textContent = String(rule.condition || "None");
          if (lines[2]) lines[2].textContent = String(rule.action || "None");
          const input = row.querySelector("input");
          input.checked = rule.state === "active";
          input.setAttribute("aria-label", name);
          list.append(row);
          bindRule(row);
        });
        window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
      };
      const loadStoredRules = async () => {
        try {
          const payload = await api("/api/station/automations");
          let rules = Array.isArray(payload?.automations) ? payload.automations : [];
          if (!rules.length) {
            const legacy = localStorage.getItem("xthings-station-automations");
            localStorage.removeItem("xthings-station-automations");
            if (legacy) {
              const parsed = JSON.parse(legacy);
              if (Array.isArray(parsed) && parsed.length) {
                const saved = await api("/api/station/automations", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ automations: parsed.map((rule) => ({ ...rule, id: rule.id || newRuleId(), config: typeof rule.config === "string" ? JSON.parse(rule.config || "{}") : (rule.config || {}) })) }),
                });
                rules = Array.isArray(saved?.automations) ? saved.automations : [];
              }
            }
          } else {
            localStorage.removeItem("xthings-station-automations");
          }
          if (rules.length && dialog.hidden) renderStoredRules(rules);
        } catch (error) {
          console.error(error);
        }
      };
      const legacyConfig = (row) => {
        if (row.dataset.afConfig) {
          try { return JSON.parse(row.dataset.afConfig); } catch (error) { console.error(error); }
        }
        const [hour, minute] = String(row.dataset.afTime || "22:30").split(":");
        const named = liveDevices().find((device) => device.name === row.dataset.afDevice);
        const trigger = row.dataset.afKind === "device"
            ? { type: "device", device: named?.id || "", state: row.dataset.afBecomes || "" }
            : { type: row.dataset.afWeek ? "schedule" : "time", hour: hour || "22", minute: minute || "30", week: row.dataset.afWeek || "" };
        return { enabled: row.dataset.automationState !== "paused", triggerLogic: "or", triggerWindow: "60", triggers: [trigger], conditionLogic: "and", conditions: [], actions: [{ type: "device" }], mode: "single", limit: "1" };
      };
      let draftIcon = "clock";
      const syncChrome = () => {
        const triggerLogic = editorPane.querySelector("[data-af-trigger-logic] .is-on")?.dataset.logic || "or";
        const mode = editorPane.querySelector("[data-af-mode]").value;
        editorPane.querySelector("[data-af-trigger-window]").hidden = triggerLogic !== "and";
        editorPane.querySelector("[data-af-limit-wrap]").hidden = mode === "single" || mode === "restart";
      };
      const paintFrom = (config, name, icon) => {
        editorPane.querySelector("[data-af-title]").value = name || "";
        editorPane.querySelectorAll("[data-af-trigger-logic] button").forEach((button) => button.classList.toggle("is-on", button.dataset.logic === (config.triggerLogic || "or")));
        editorPane.querySelector("[data-af-window]").value = config.triggerWindow || "60";
        editorPane.querySelectorAll("[data-af-condition-logic] button").forEach((button) => button.classList.toggle("is-on", button.dataset.logic === (config.conditionLogic || "and")));
        editorPane.querySelector("[data-af-mode]").value = config.mode || "single";
        editorPane.querySelector("[data-af-limit]").value = config.limit || "1";
        syncChrome();
        ["trigger", "condition", "action"].forEach((kind) => { editorPane.querySelector(lists[kind][0]).innerHTML = ""; });
        (config.triggers || []).forEach((item) => addItem("trigger", item));
        (config.conditions || []).forEach((item) => addItem("condition", item));
        (config.actions || []).forEach((item) => addItem("action", item));
        draftIcon = icon || "clock";
        paintIcon(iconTrigger, draftIcon);
        iconPicker.querySelectorAll("button").forEach((button) => button.classList.toggle("selected", button.dataset.iconChoice === draftIcon));
        window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
      };
      const paint = (row) => paintFrom(legacyConfig(row), row.dataset.afName || "", row.dataset.afIcon || "clock");
      const chooseIcon = (name) => {
        draftIcon = name;
        paintIcon(iconTrigger, name);
        iconPicker.querySelectorAll("button").forEach((button) => button.classList.toggle("selected", button.dataset.iconChoice === name));
        window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
      };
      const bindRule = (row) => {
        row.addEventListener("click", () => openDialog(row));
        row.querySelector(".switch")?.addEventListener("click", (event) => event.stopPropagation());
        row.querySelector("[data-af-delete]")?.addEventListener("click", (event) => {
          event.stopPropagation();
          deletingRow = row;
          const name = row.dataset.afName || row.querySelector("h3")?.textContent || "this automation";
          document.getElementById("automationDeleteText").textContent = `Delete “${name}”?`;
          openModal("#automationDelete");
        });
        row.querySelector(".switch input")?.addEventListener("change", () => {
          const input = row.querySelector(".switch input");
          row.dataset.automationState = input.checked ? "active" : "paused";
          applyFilter(root.querySelector("[data-automation-filter].selected")?.dataset.automationFilter || "all");
          persistRules();
          if (input.checked) openDialog(row);
        });
      };
      const applyFilter = (filter) => {
        root.querySelectorAll(".af-rule").forEach((row) => { row.hidden = filter !== "all" && row.dataset.automationState !== filter; });
      };
      const createRule = () => {
        const row = document.createElement("article");
        row.className = "af-rule";
        row.dataset.afId = newRuleId();
        row.dataset.automationState = "active";
        row.dataset.afName = "New automation";
        row.dataset.afIcon = "clock";
        row.dataset.afConfig = JSON.stringify({ enabled: true, triggerLogic: "or", triggerWindow: "60", triggers: [{ type: "time", hour: "08", minute: "00" }], conditionLogic: "and", conditions: [], actions: [{ type: "device" }], mode: "single", limit: "1" });
        row.innerHTML = `<span class="af-symbol"><i data-lucide="clock"></i></span><div><h3>New automation</h3><p><span>Trigger</span><strong>08:00</strong></p><p><span>Condition</span><strong>None</strong></p><p><span>Action</span><b>None</b></p></div><div class="af-tools"><label class="switch"><input type="checkbox" checked aria-label="New automation" /><span></span></label><button class="af-delete" type="button" data-af-delete aria-label="Delete"><i data-lucide="trash-2"></i></button></div>`;
        root.querySelector(".af-list").prepend(row);
        bindRule(row);
        return row;
      };
      const closeEditor = () => {
        dialog.hidden = true;
        iconPicker.hidden = true;
        closeMenus();
        window.syncPageScrollLock?.();
        root.querySelectorAll(".af-rule.is-selected").forEach((item) => item.classList.remove("is-selected"));
      };
      const openDialog = (row) => {
        const adding = !row;
        root.querySelectorAll(".af-rule").forEach((item) => item.classList.toggle("is-selected", item === row));
        if (row) paint(row);
        else paintFrom({ enabled: true, triggerLogic: "or", triggerWindow: "60", triggers: [{ type: "time", hour: "08", minute: "00" }], conditionLogic: "and", conditions: [], actions: [{ type: "device" }], mode: "single", limit: "1" }, "", "clock");
        if (!liveDevices().length) ensureLiveDevices().then(() => { if (!dialog.hidden && selectedRow() === row) row ? paint(row) : paintFrom({ enabled: true, triggerLogic: "or", triggerWindow: "60", triggers: [{ type: "time", hour: "08", minute: "00" }], conditionLogic: "and", conditions: [], actions: [{ type: "device" }], mode: "single", limit: "1" }, editorPane.querySelector("[data-af-title]").value, draftIcon); });
        editorPane.querySelector("[data-af-page]").textContent = adding ? "Add" : "Edit";
        iconPicker.hidden = true;
        closeMenus();
        dialog.hidden = false;
        window.syncPageScrollLock?.();
        window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
        refreshThermostatItems();
      };
      let deletingRow = null;
      document.getElementById("automationDeleteConfirm")?.addEventListener("click", () => {
        if (!deletingRow) return;
        const row = deletingRow;
        deletingRow = null;
        if (selectedRow() === row) closeEditor();
        row.remove();
        persistRules();
        closeModal(document.getElementById("automationDelete"));
      });
      root.querySelectorAll(".af-rule").forEach(bindRule);
      loadStoredRules();
      root.querySelectorAll("[data-automation-filter]").forEach((button) => {
        button.addEventListener("click", () => {
          root.querySelectorAll("[data-automation-filter]").forEach((item) => item.classList.toggle("selected", item === button));
          applyFilter(button.dataset.automationFilter);
        });
      });
      root.querySelector(".af-create")?.addEventListener("click", () => openDialog(null));
      editorPane.addEventListener("click", (event) => {
        const weekday = event.target.closest("[data-weekday]");
        if (weekday) {
          weekday.classList.toggle("is-on");
          return;
        }
        const logic = event.target.closest("[data-logic]");
        if (logic) {
          logic.parentElement.querySelectorAll("button").forEach((button) => button.classList.toggle("is-on", button === logic));
          syncChrome();
          return;
        }
        const group = event.target.closest("[data-group]");
        if (group) {
          group.parentElement.querySelectorAll("button").forEach((button) => button.classList.toggle("is-on", button === group));
          return;
        }
        const remove = event.target.closest("[data-remove]");
        if (remove) {
          remove.closest("[data-item]")?.remove();
          return;
        }
        const add = event.target.closest("[data-af-add]");
        if (add) {
          addItem(add.dataset.afAdd, add.dataset.afAdd === "trigger" ? { type: "time", hour: "08", minute: "00" } : {});
          return;
        }
        if (event.target.closest("[data-af-save]")) save();
      });
      editorPane.addEventListener("change", (event) => {
        const field = event.target.closest("[data-field]");
        const item = field?.closest("[data-child], [data-item]");
        if (field && item && (field.dataset.field === "type" || field.dataset.field.startsWith("device"))) {
          const redraw = () => {
            if (!item.isConnected) return;
            const data = readItem(item);
            if (field.dataset.field === "device" || field.dataset.field === "device2" || field.dataset.field === "device3") {
              data[field.dataset.field] = field.value;
              if (field.dataset.field === "device") data.state = "";
              if (field.dataset.field === "device2") data.command = "";
              if (field.dataset.field === "device3") data.command2 = "";
            }
            if (item.matches("[data-child]")) {
              item.innerHTML = `<div class="af-fields">${typeSelect(CHILD_TYPES, data.type)}${conditionFields(data, true)}</div>`;
              bindMenus(item);
            } else if (lists[item.dataset.item]) {
              renderItem(item, data, lists[item.dataset.item][1], lists[item.dataset.item][2]);
            }
          };
          redraw();
          refreshThermostatItems();
          const menu = item.querySelector("[data-device-menu]");
          if (menu && !menu.value && !liveDevices().length) ensureLiveDevices().then(redraw);
        }
        syncChrome();
      });
      iconTrigger.addEventListener("click", (event) => {
        event.stopPropagation();
        iconPicker.hidden = !iconPicker.hidden;
        iconTrigger.setAttribute("aria-expanded", String(!iconPicker.hidden));
        window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
      });
      iconPicker.addEventListener("click", (event) => {
        const button = event.target.closest("[data-icon-choice]");
        if (!button) return;
        chooseIcon(button.dataset.iconChoice);
        iconPicker.hidden = true;
        iconTrigger.setAttribute("aria-expanded", "false");
      });
      dialog.addEventListener("click", (event) => {
        if (!event.target.closest(".af-device-menu, .af-device-menu-button")) closeMenus();
        if (!event.target.closest("[data-af-icon-picker]") && event.target !== iconTrigger) iconPicker.hidden = true;
        if (event.target === dialog || event.target.closest("[data-close-modal]")) closeEditor();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !dialog.hidden) closeEditor();
      });
      window.refreshAutomationSources = () => {
        if (dialog.hidden) return;
        const stale = [...editorPane.querySelectorAll("[data-device-menu]")].some((select) => select.options.length === 1 && select.value === "");
        const row = selectedRow();
        if (stale && row) paint(row);
      };
      window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "18", height: "18", "stroke-width": "1.75" } });
      return;
    }

    if (!editor) return;
    root.dataset.examplesBound = "true";
    let editingRow = null;
    let deletingRow = null;
    let selectedIcon = "moon";
    const picker = document.getElementById("automationIconPicker");
    picker.innerHTML = AUTOMATION_ICONS.map((name) => `<button type="button" data-icon-choice="${name}" aria-label="${name}"><i data-lucide="${name}"></i></button>`).join("");
    window.lucide?.createIcons({ icons: window.lucide.icons, attrs: { width: "16", height: "16", "stroke-width": "1.75" } });
    const applyFilter = (state) => {
      root.querySelectorAll(".automation-row").forEach((row) => {
        row.hidden = state !== "all" && row.dataset.automationState !== state;
      });
    };
    const rowName = (row) => row.querySelector("h3")?.textContent?.trim() || "Automation";
    const readRow = (row) => ({
      icon: row.dataset.icon || "moon",
      whenType: row.dataset.whenType || "time",
      whenTime: row.dataset.whenTime || "22:30",
      whenDevice: row.dataset.whenDevice || "Bolt Z-wave FP",
      whenState: row.dataset.whenState || "",
      conditionType: row.dataset.conditionType || "none",
      conditionDevice: row.dataset.conditionDevice || "Bolt Z-wave FP",
      conditionState: row.dataset.conditionState || "",
      thenType: row.dataset.thenType || "device",
      thenDevice: row.dataset.thenDevice || "Bolt Z-wave FP",
      thenAction: row.dataset.thenAction || "",
    });
    const selectChoice = (group, value) => {
      group.querySelectorAll("button").forEach((button) => button.classList.toggle("selected", button.dataset.value === value));
    };
    const syncWhenDevice = (device, state) => {
      fillAutomationSelect(document.getElementById("automationWhenDevice"), Object.keys(AUTOMATION_WHEN_DEVICES), device);
      const states = AUTOMATION_WHEN_DEVICES[document.getElementById("automationWhenDevice").value] || [];
      fillAutomationSelect(document.getElementById("automationWhenState"), states, state);
    };
    const syncConditionDevice = (device, state) => {
      fillAutomationSelect(document.getElementById("automationConditionDevice"), Object.keys(AUTOMATION_WHEN_DEVICES), device);
      const states = AUTOMATION_WHEN_DEVICES[document.getElementById("automationConditionDevice").value] || [];
      fillAutomationSelect(document.getElementById("automationConditionState"), states, state);
    };
    const syncThenDevice = (device, action) => {
      fillAutomationSelect(document.getElementById("automationThenDevice"), Object.keys(AUTOMATION_THEN_DEVICES), device);
      const actions = AUTOMATION_THEN_DEVICES[document.getElementById("automationThenDevice").value] || [];
      fillAutomationSelect(document.getElementById("automationThenAction"), actions, action);
    };
    const showPanels = () => {
      const whenType = document.querySelector("#automationWhenType .selected")?.dataset.value || "time";
      const conditionType = document.querySelector("#automationConditionType .selected")?.dataset.value || "none";
      const thenType = document.querySelector("#automationThenType .selected")?.dataset.value || "device";
      editor.querySelectorAll("[data-when-panel]").forEach((panel) => { panel.hidden = panel.dataset.whenPanel !== whenType; });
      editor.querySelector("[data-condition-panel]").hidden = conditionType !== "device";
      editor.querySelector("[data-then-panel]").hidden = thenType !== "device";
    };
    const chooseIcon = (name) => {
      selectedIcon = name;
      paintAutomationIcon(document.getElementById("automationIconTrigger"), name);
      picker.querySelectorAll("button").forEach((button) => button.classList.toggle("selected", button.dataset.iconChoice === name));
    };
    const openEditor = (row) => {
      editingRow = row;
      const data = readRow(row);
      document.getElementById("automationEditorName").value = rowName(row);
      chooseIcon(data.icon);
      picker.hidden = true;
      document.getElementById("automationIconTrigger").setAttribute("aria-expanded", "false");
      selectChoice(document.getElementById("automationWhenType"), data.whenType);
      selectChoice(document.getElementById("automationConditionType"), data.conditionType);
      selectChoice(document.getElementById("automationThenType"), data.thenType);
      document.getElementById("automationWhenTime").value = data.whenTime || "22:30";
      syncWhenDevice(data.whenDevice, data.whenState);
      syncConditionDevice(data.conditionDevice, data.conditionState);
      syncThenDevice(data.thenDevice, data.thenAction);
      showPanels();
      openModal("#automationEditor");
    };
    root.querySelectorAll(".automation-symbol").forEach((symbol) => paintAutomationIcon(symbol, symbol.closest(".automation-row")?.dataset.icon || "moon"));
    root.querySelectorAll("[data-automation-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        root.querySelectorAll("[data-automation-filter]").forEach((item) => item.classList.toggle("selected", item === button));
        applyFilter(button.dataset.automationFilter);
      });
    });
    root.querySelectorAll(".automation-row .switch").forEach((control) => {
      control.addEventListener("click", (event) => event.stopPropagation());
    });
    root.querySelectorAll(".automation-row .switch input").forEach((input) => {
      input.addEventListener("change", () => {
        const row = input.closest(".automation-row");
        if (!row) return;
        row.dataset.automationState = input.checked ? "active" : "paused";
        applyFilter(document.querySelector("#view-automations [data-automation-filter].selected")?.dataset.automationFilter || "all");
      });
    });
    root.querySelectorAll(".automation-row").forEach((row) => row.addEventListener("click", () => openEditor(row)));
    editor.querySelectorAll(".automation-choice").forEach((group) => {
      group.addEventListener("click", (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        selectChoice(group, button.dataset.value);
        showPanels();
      });
    });
    document.getElementById("automationWhenDevice").addEventListener("change", () => syncWhenDevice(document.getElementById("automationWhenDevice").value, ""));
    document.getElementById("automationConditionDevice").addEventListener("change", () => syncConditionDevice(document.getElementById("automationConditionDevice").value, ""));
    document.getElementById("automationThenDevice").addEventListener("change", () => syncThenDevice(document.getElementById("automationThenDevice").value, ""));
    document.getElementById("automationIconTrigger").addEventListener("click", () => {
      picker.hidden = !picker.hidden;
      document.getElementById("automationIconTrigger").setAttribute("aria-expanded", String(!picker.hidden));
    });
    picker.addEventListener("click", (event) => {
      const button = event.target.closest("[data-icon-choice]");
      if (!button) return;
      chooseIcon(button.dataset.iconChoice);
      picker.hidden = true;
      document.getElementById("automationIconTrigger").setAttribute("aria-expanded", "false");
    });
    document.getElementById("automationEditorDelete").addEventListener("click", () => {
      if (!editingRow) return;
      deletingRow = editingRow;
      document.getElementById("automationDeleteText").textContent = `Delete “${rowName(editingRow)}”? This only removes the example from this page.`;
      openModal("#automationDelete");
    });
    document.getElementById("automationEditorSave").addEventListener("click", () => {
      if (!editingRow) return;
      const data = {
        icon: selectedIcon,
        whenType: document.querySelector("#automationWhenType .selected").dataset.value,
        whenTime: document.getElementById("automationWhenTime").value,
        whenDevice: document.getElementById("automationWhenDevice").value,
        whenState: document.getElementById("automationWhenState").value,
        conditionType: document.querySelector("#automationConditionType .selected").dataset.value,
        conditionDevice: document.getElementById("automationConditionDevice").value,
        conditionState: document.getElementById("automationConditionState").value,
        thenType: document.querySelector("#automationThenType .selected").dataset.value,
        thenDevice: document.getElementById("automationThenDevice").value,
        thenAction: document.getElementById("automationThenAction").value,
      };
      if (data.whenType === "time" && !data.whenTime) return;
      const name = document.getElementById("automationEditorName").value.trim();
      if (!name) return;
      const previous = rowName(editingRow);
      editingRow.dataset.icon = data.icon;
      editingRow.dataset.whenType = data.whenType;
      editingRow.dataset.whenTime = data.whenTime;
      editingRow.dataset.whenDevice = data.whenType === "device" ? data.whenDevice : "";
      editingRow.dataset.whenState = data.whenType === "device" ? data.whenState : "";
      editingRow.dataset.conditionType = data.conditionType;
      editingRow.dataset.conditionDevice = data.conditionType === "device" ? data.conditionDevice : "";
      editingRow.dataset.conditionState = data.conditionType === "device" ? data.conditionState : "";
      editingRow.dataset.thenType = data.thenType;
      editingRow.dataset.thenDevice = data.thenType === "device" ? data.thenDevice : "";
      editingRow.dataset.thenAction = data.thenType === "device" ? data.thenAction : "";
      editingRow.querySelector("h3").textContent = name;
      const input = editingRow.querySelector(".switch input");
      if (input) input.setAttribute("aria-label", name);
      const [when, middle, action] = automationSummary({
        ...data,
        whenDevice: editingRow.dataset.whenDevice,
        whenState: editingRow.dataset.whenState,
        conditionState: editingRow.dataset.conditionState,
        thenDevice: editingRow.dataset.thenDevice,
        thenAction: editingRow.dataset.thenAction,
      });
      const tokens = editingRow.querySelectorAll(".rule-token");
      [when, middle, action].forEach((value, index) => { if (tokens[index]) tokens[index].textContent = value; });
      paintAutomationIcon(editingRow.querySelector(".automation-symbol"), data.icon);
      root.querySelectorAll(".history-list strong").forEach((item) => {
        if (item.textContent.trim() === previous) item.textContent = name;
      });
      closeModal(editor);
      editingRow = null;
    });
    document.getElementById("automationDeleteConfirm")?.addEventListener("click", () => {
      if (!deletingRow) return;
      const name = rowName(deletingRow);
      deletingRow.remove();
      root.querySelectorAll(".history-list > div").forEach((item) => {
        if (item.querySelector("strong")?.textContent.trim() === name) item.remove();
      });
      const list = root.querySelector(".automation-list");
      if (list && !list.querySelector(".automation-row") && !list.querySelector(".automation-empty")) {
        const empty = document.createElement("p");
        empty.className = "automation-empty";
        empty.textContent = "No automations";
        list.append(empty);
      }
      closeModal(document.getElementById("automationDelete"));
      closeModal(editor);
      deletingRow = null;
      editingRow = null;
    });
  }

  function bindAccountMenu() {
    const root = document.querySelector(".account-menu");
    const button = document.getElementById("userMenu");
    const panel = document.getElementById("accountMenu");
    if (!root || !button || !panel || root.dataset.bound === "true") return;
    root.dataset.bound = "true";
    const setOpen = (open) => {
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      if (open) closeNotificationPanel();
    };
    const toggle = (event) => {
      event.stopPropagation();
      setOpen(panel.hidden);
    };
    button.addEventListener("click", toggle);
    document.getElementById("mobileMore")?.addEventListener("click", toggle);
    panel.addEventListener("click", (event) => {
      event.stopPropagation();
      if (event.target.closest("[data-view]")) setOpen(false);
    });
    document.addEventListener("click", () => setOpen(false));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") setOpen(false);
    });
  }

  function renderStatus(summary) {
    const connectors = summary.connectors || {};
    document.querySelectorAll(".poc-status-strip").forEach((strip) => strip.remove());
    if (summary.counts) document.querySelectorAll(".nav-item[data-view='devices'] b").forEach((badge) => {
      badge.textContent = String(summary.counts.devices);
    });
    document.querySelectorAll(".nav-item[data-view='automations'] b").forEach((badge) => {
      badge.textContent = "0";
    });
    renderNotifications();
    const userIdentity = document.querySelector("#userMenu > span:nth-child(2)");
    if (userIdentity) {
      userIdentity.querySelector("strong").textContent = "POC Owner";
      userIdentity.querySelector("small").textContent = "Local admin";
    }
    if (summary.counts) setText("#syncButton span", `${summary.counts.online} devices synced`);
    if (connectors.onvif) setText(".station-connection", connectors.onvif.status === "connected" ? "Station online · local POC" : "Station degraded");
  }

  function renderOverview(summary) {
    renderAttention(summary);
    setText("[data-home-camera-count]", `${summary.connectors.onvif.online} camera${summary.connectors.onvif.online === 1 ? "" : "s"}`);
    setText("[data-home-device-count]", `${summary.counts.online} device${summary.counts.online === 1 ? "" : "s"}`);

    const spotlight = document.querySelector("#view-overview .spotlight-list");
    if (spotlight) {
      spotlight.innerHTML = summary.devices.map((device) => `
        <article class="spotlight-row">
          <div class="device-thumb ${deviceIconClass(device)}">${device.kind === "camera" ? "◉" : escapeHtml(device.icon || "Z")}</div>
          <div class="device-main"><strong>${escapeHtml(device.name)}</strong><span>${escapeHtml(device.protocol)} · ${escapeHtml(device.transport)}</span></div>
          <div class="device-state"><b>${escapeHtml(deviceStateLabel(device))}</b><small>${escapeHtml(device.profile || device.device_class || device.area)}</small></div>
          ${deviceActionMarkup(device)}
        </article>
      `).join("");
    }
    const controls = document.getElementById("overviewControlGrid");
    if (controls) {
      controls.dataset.deviceCount = String(Math.min(summary.devices.length, 4));
      const signature = summary.devices.map((device) => `${device.id}:${device.online}:${device.area}:${device.snapshot_url}`).join(",");
      if (controls.dataset.homeSignature !== signature) {
        controls.dataset.homeSignature = signature;
        const useFeatureCamera = summary.devices.length >= 4;
        const deviceMarkup = summary.devices.map((device, index) => {
        if (device.kind === "camera") {
          return `
            <article class="overview-device-tile camera-tile ${useFeatureCamera && index === 0 ? "camera-feature" : ""}" data-dashboard-device="${escapeHtml(device.id)}" data-dashboard-area="${escapeHtml(dashboardArea(device))}">
              <button class="tile-remove" type="button" data-remove-dashboard="${escapeHtml(device.id)}" aria-label="Remove ${escapeHtml(device.name)}">×</button>
              <div class="overview-camera-preview ${device.online ? "garden-camera" : "camera-offline"}">
                <img class="live-camera-thumb" src="${escapeHtml(device.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(device.name)} snapshot" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" />
                <div class="camera-overlay-top">
                  <span class="camera-context-chip"><b>◉</b> Camera</span>
                  <span class="tile-state-pill ${device.online ? "live" : ""}"><i></i>${device.online ? "Live" : "Offline"}</span>
                </div>
                <div class="camera-overlay-copy">
                  <span>${escapeHtml(dashboardArea(device))}</span>
                  <strong>${escapeHtml(device.name)}</strong>
                  <small>${escapeHtml(device.profile)} · ${escapeHtml(device.transport)}</small>
                </div>
              </div>
              <div class="camera-card-footer">${deviceActionMarkup(device, "overview-wide-action")}</div>
            </article>`;
        }
        return `
          <article class="overview-device-tile poc-zwave-tile ${escapeHtml(device.control_type)}" data-dashboard-device="${escapeHtml(device.id)}" data-dashboard-area="${escapeHtml(dashboardArea(device))}">
            <button class="tile-remove" type="button" data-remove-dashboard="${escapeHtml(device.id)}" aria-label="Remove ${escapeHtml(device.name)}">×</button>
            <div class="poc-zwave-preview">
              <span class="device-thumb ${deviceIconClass(device)}">${escapeHtml(device.icon || "Z")}</span>
              <span><b>${escapeHtml(device.status_label || "Unknown")}</b><small>Node ${escapeHtml(String(device.node_id).padStart(3, "0"))} · ${escapeHtml(device.transport)}</small></span>
              <em class="${device.security_missing ? "restricted" : ""}">${device.security_missing ? "S2 key required" : "Ready"}</em>
            </div>
            <div class="overview-tile-head"><span class="overview-tile-identity"><strong>${escapeHtml(device.name)}</strong><small>${escapeHtml(device.device_class || "Paired Z-Wave node")}</small></span></div>
            ${deviceActionMarkup(device, "overview-wide-action")}
          </article>`;
        }).join("");
        const emptyMarkup = summary.devices.length
          ? ""
          : `<article class="home-empty-control"><span>⌂</span><div><strong>Your home is ready for its first device</strong><small>Add a Matter or Z-Wave device to begin.</small></div><button class="button button-primary" data-view-target="devices" type="button">Add a device</button></article>`;
        controls.innerHTML = `${emptyMarkup}${deviceMarkup}<button class="dashboard-add-tile" id="addOverviewDevice" type="button"><span>＋</span><strong>Add control</strong><small>Choose another Station device</small></button>`;
        controls.querySelectorAll("[data-view-target]").forEach((button) => {
          button.addEventListener("click", () => document.querySelector(`[data-view='${button.dataset.viewTarget}']`)?.click());
        });
        controls.querySelector("#addOverviewDevice")?.addEventListener("click", (event) => {
          event.stopImmediatePropagation();
          document.querySelectorAll('input[name="dashboardDevice"]').forEach((input) => { input.checked = false; });
          window.openModal?.("#dashboardPickerModal");
        });
      }
      const pickerList = document.querySelector("#dashboardPickerModal .dashboard-device-list");
      if (pickerList) {
        pickerList.innerHTML = summary.devices.length
          ? summary.devices.map((device) => `
              <label>
                <span class="device-thumb ${deviceIconClass(device)}">${device.kind === "camera" ? "◉" : escapeHtml(device.icon || "Z")}</span>
                <span><strong>${escapeHtml(device.name)}</strong><small>${escapeHtml(dashboardArea(device))} · ${escapeHtml(device.protocol)}</small></span>
                <input type="radio" name="dashboardDevice" value="${escapeHtml(device.id)}" />
              </label>`).join("")
          : `<p class="dashboard-picker-empty">No Station devices are available yet.</p>`;
      }
      setText("#dashboardCount", `${summary.devices.length} controls`);
    }
    const dashboardSave = document.querySelector("#view-overview .dashboard-save-state");
    if (dashboardSave) {
      dashboardSave.querySelector("strong").textContent = "Saved on this Station";
      dashboardSave.querySelector("small").textContent = "Live updates from Station";
    }
    const viewAll = document.querySelector("#view-overview .spotlight-list")?.closest(".panel")?.querySelector(".text-button");
    if (viewAll) viewAll.textContent = `View all ${summary.counts.devices} →`;
    const recent = document.querySelector("#view-overview .activity-list");
    if (recent) {
      recent.innerHTML = `
        <div class="activity-row"><span class="activity-marker green"></span><div><strong>Home Assistant Core connected</strong><small>Version ${escapeHtml(summary.connectors.home_assistant.version)}</small></div><time>Now</time></div>
        <div class="activity-row"><span class="activity-marker blue"></span><div><strong>ONVIF inventory synchronized</strong><small>${summary.connectors.onvif.online}/${summary.connectors.onvif.total} camera streams ready</small></div><time>Now</time></div>
        <div class="activity-row"><span class="activity-marker purple"></span><div><strong>Matter.js controller ready</strong><small>Loopback WebSocket · 0 paired nodes</small></div><time>Now</time></div>
        <div class="activity-row"><span class="activity-marker ${summary.connectors.zwave_js.all_nodes_ready ? "green" : "orange"}"></span><div><strong>Z-Wave controller ${summary.connectors.zwave_js.status === "connected" ? "connected" : "starting"}</strong><small>${escapeHtml(zwaveDetail(summary.connectors.zwave_js))}</small></div><time>Now</time></div>`;
    }
  }

  function snapshotSrc(device) {
    const current = document.querySelector(`#deviceGrid [data-live-snapshot="${CSS.escape(device.primary_entity_id || "")}"]`);
    const base = current ? String(current.src || "").split("?")[0] : "";
    if (base && device.snapshot_url && base.endsWith(device.snapshot_url)) return current.src;
    return `${device.snapshot_url}?t=${Date.now()}`;
  }

  function syncDeviceNames(summary) {
    (summary.devices || []).forEach((device) => {
      const selector = device.kind === "camera"
        ? `#deviceGrid [data-device-id="${CSS.escape(device.id)}"]`
        : `#deviceGrid [data-zwave-device="${CSS.escape(device.id)}"]`;
      const card = document.querySelector(selector);
      if (!card || !device.name) return;
      card.querySelectorAll("h3").forEach((title) => {
        if (title.textContent !== device.name) title.textContent = device.name;
      });
      const search = device.kind === "camera"
        ? `${device.name} ${device.protocol || ""} ${device.area || ""}`
        : `${device.name} ${device.protocol || ""} ${device.area || ""} ${device.device_class || ""}`;
      card.dataset.search = search.toLowerCase();
    });
  }

  function syncCardControls(summary) {
    (summary.devices || []).forEach((device) => {
      if (device.kind === "camera") return;
      const card = document.querySelector(`#deviceGrid [data-zwave-device="${CSS.escape(device.id)}"]`);
      const control = cardControl(device);
      const button = card?.querySelector("[data-card-command]");
      if (!card || !control || !button) return;
      button.classList.toggle("is-on", Boolean(control.on));
      button.classList.toggle("is-loading", Boolean(control.loading));
      button.disabled = Boolean(control.disabled);
      button.dataset.cardCommand = control.command;
      button.setAttribute("aria-label", control.aria);
      const label = card.querySelector(".device-card-action span");
      if (label) label.textContent = control.label;
    });
  }

  function renderDevices(summary) {
    const grid = document.querySelector("#deviceGrid");
    if (!grid) return;
    grid.dataset.deviceCount = String(Math.min(summary.devices.length, 4));
    const assignments = summary.area_assignments || {};
    (window.stationDeviceCatalog || []).forEach((device) => {
      const record = assignments[device.id];
      if (record?.area) device.area = record.area;
    });
    window.renderStationAreas?.(summary.areas, summary.default_area);
    const roomCatalog = window.stationDeviceCatalog || [];
    document.querySelectorAll("#view-devices .area-pill").forEach((button) => {
      const area = button.dataset.areaFilter;
      const count = area === "all"
        ? summary.devices.length + roomCatalog.length
        : summary.devices.filter((device) => device.area === area).length + roomCatalog.filter((device) => device.area === area).length;
      const badge = button.querySelector("b");
      if (badge) badge.textContent = String(count);
    });
    const catalogAreas = (window.stationDeviceCatalog || []).map((device) => `${device.id}:${device.area}`).join(",");
    const signature = `${summary.devices.map((device) => `${device.id}:${device.online}:${device.area}:${device.status_label || ""}:${device.battery ?? ""}:${cardSensorFacts(device).join("/")}:${(device.log || []).slice(-1)[0]?.time || ""}`).join(",")}|${(summary.areas || []).join("|")}|${catalogAreas}`;
    syncDeviceNames(summary);
    syncCardControls(summary);
    if (grid.dataset.signature === signature) return;
    grid.dataset.signature = signature;
    const catalogMarkup = window.stationCatalogMarkup?.() || "";
    const renderDeviceCard = (device) => {
      if (device.kind === "camera") {
        return `
          <article class="device-card poc-camera-card" data-device-id="${escapeHtml(device.id)}" data-live-camera="${escapeHtml(device.primary_entity_id)}" data-area="${escapeHtml(device.area)}" data-protocol="${escapeHtml(device.protocol)}" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area}`.toLowerCase())}">
            <img class="live-camera-thumb" src="${escapeHtml(snapshotSrc(device))}" alt="${escapeHtml(device.name)} snapshot" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" />
            <div class="device-card-top list-only"><div class="device-thumb camera-list-thumb" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 7.5 10.2 6h3.6L15 7.5h2.2A1.8 1.8 0 0 1 19 9.3v7.4a1.8 1.8 0 0 1-1.8 1.8H6.8A1.8 1.8 0 0 1 5 16.7V9.3A1.8 1.8 0 0 1 6.8 7.5H9Z"/><circle cx="12" cy="12.6" r="2.5"/></svg></div><span class="device-status ${device.online ? "online" : "standby"}"><i></i>${device.online ? "Online" : "Offline"}</span></div>
            <div class="list-only list-camera-name"><img class="list-camera-shot" src="${escapeHtml(snapshotSrc(device))}" alt="" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" /><h3>${escapeHtml(device.name)}</h3></div>
            <p class="list-only">${escapeHtml(device.area)} · Camera</p>
             <strong class="list-only list-camera-resolution">${escapeHtml(device.resolution || device.transport || "Stream")}</strong>
            <div class="list-only list-camera-live"><button class="mini-button" data-camera-live type="button">Live</button></div>
            <div class="device-card-actions list-only list-camera-action"><button class="control-panel-button" data-live-camera="${escapeHtml(device.primary_entity_id)}" type="button">Control panel</button></div>
            <div class="camera-surface-footer">
              <span class="device-status ${device.online ? "online" : "standby"}"><i></i>${device.online ? "Live" : "Offline"}</span>
            </div>
          </article>`;
      }
      const batteryValue = batteryPercent(device.battery);
      const batteryTone = batteryValue === null ? "" : batteryValue <= 20 ? "low" : batteryValue <= 50 ? "mid" : "high";
      const battery = batteryValue === null ? "" : `<span class="device-battery ${batteryTone}">${batteryIcon(batteryValue)}${batteryValue}%</span>`;
      const facts = cardSensorFacts(device);
      const alert = facts.some((item) => /^(leak|impact|motion|glass break)$/i.test(item));
      const factLine = facts.length ? `<p class="device-facts${alert ? " is-alert" : ""}">${escapeHtml(facts.join(" · "))}</p>` : "";
      const control = cardControl(device);
      const action = control
        ? `<div class="device-card-action"><span>${escapeHtml(control.label)}</span><button class="card-switch${control.on ? " is-on" : ""}${control.loading ? " is-loading" : ""}" type="button" data-card-command="${escapeHtml(control.command)}" aria-label="${escapeHtml(control.aria)}" ${control.disabled ? "disabled" : ""}><i></i></button></div>`
        : factLine;
      return `
        <article class="device-card device-card-plain" data-zwave-device="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="Z-Wave" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area} ${device.device_class}`.toLowerCase())}">
          <div class="device-card-top"><span class="device-icon" aria-hidden="true"><i data-lucide="${deviceLucideIcon(device)}"></i></span><div class="device-card-identity"><h3>${escapeHtml(device.name)}</h3><p class="device-meta">${escapeHtml(lockDeviceType(device.device_class) || "Z-Wave")} · Node ${escapeHtml(String(device.node_id))}</p></div>${battery}</div>
          ${action}
        </article>`;
    };
    const deviceMarkup = summary.devices.filter((device) => device.kind !== "camera").map(renderDeviceCard).join("");
    const cameraMarkup = summary.devices.filter((device) => device.kind === "camera").map(renderDeviceCard).join("");
    grid.innerHTML = deviceMarkup + catalogMarkup + (cameraMarkup ? `<div class="device-camera-row">${cameraMarkup}</div>` : "");
    const catalog = window.stationDeviceCatalog || [];
    window.filterStationDevices?.();
    window.lucide?.createIcons({
      attrs: { width: "20", height: "20", "stroke-width": "1.75" },
    });
  }

  function attachStream(video, camera) {
    if (!camera || !video.isConnected) return;
    const attempt = Number(video.dataset.streamAttempt || "0");
    api(camera.control_panel_url).then((detail) => api(detail.hls_api_url)).then(({ url }) => {
      if (!video.isConnected) return;
      const showFallback = () => {
        const fallback = video.closest(".poc-video-frame")?.querySelector(".video-stream-fallback");
        if (fallback) fallback.hidden = false;
      };
      if (window.Hls?.isSupported()) {
        video._stationHls?.destroy();
        const hls = new window.Hls({
          lowLatencyMode: true,
          liveSyncDuration: 0.5,
          liveMaxLatencyDuration: 1.2,
          liveSyncOnStallIncrease: 0.25,
          maxLiveSyncPlaybackRate: 1.2,
          liveDurationInfinity: true,
        });
        video._stationHls = hls;
        hls.on(window.Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || !video.isConnected) return;
          hls.destroy();
          if (video._stationHls === hls) video._stationHls = null;
          if (attempt >= 4) {
            showFallback();
            return;
          }
          video.dataset.streamAttempt = String(attempt + 1);
          window.setTimeout(() => attachStream(video, camera), 800);
        });
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          video.dataset.streamAttempt = "0";
          video.play().catch(() => {});
        });
        hls.loadSource(url);
        hls.attachMedia(video);
        return;
      }
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = url;
        video.play().catch(() => {});
      } else {
        throw new Error("HLS is not supported");
      }
    }).catch(() => {
      if (!video.isConnected) return;
      if (attempt >= 4) {
        const fallback = video.closest(".poc-video-frame")?.querySelector(".video-stream-fallback");
        if (fallback) fallback.hidden = false;
        return;
      }
      video.dataset.streamAttempt = String(attempt + 1);
      window.setTimeout(() => attachStream(video, camera), 800);
    });
  }

  function renderLive(summary) {
    const grid = document.querySelector("#view-live .video-grid");
    if (!grid) return;
    const cameras = camerasOnly(summary.devices);
    const signature = cameras.map((camera) => camera.id).join(",");
    if (grid.dataset.signature === signature) return;
    grid.dataset.signature = signature;
    grid.innerHTML = cameras.map((camera) => `
      <article class="poc-video-card" data-review-camera="${escapeHtml(camera.id)}" data-review-name="${escapeHtml(camera.name)}">
        <div class="poc-video-frame">
          <video muted playsinline autoplay data-camera-entity="${escapeHtml(camera.primary_entity_id)}"></video>
          <div class="video-stream-fallback" hidden>${escapeHtml(camera.name)} · live stream connecting</div>
          <div class="poc-video-overlay"><span>● LIVE · ${escapeHtml(camera.profile)}</span><span data-live-clock>--:--:--</span></div>
        </div>
        <div class="poc-video-bottom"><span>${escapeHtml(camera.name)}</span><small>${escapeHtml(camera.area)} · ${escapeHtml(camera.transport)}</small></div>
      </article>
    `).join("");
    grid.querySelectorAll("video[data-camera-entity]").forEach((video) => {
      const camera = cameras.find((item) => item.primary_entity_id === video.dataset.cameraEntity);
      attachStream(video, camera);
    });
    setText("#view-live .live-session", `${summary.connectors.onvif.online} cameras online`);
    const tabs = document.querySelector("#view-live .camera-tabs");
    if (tabs) tabs.innerHTML = `<button class="selected">All cameras</button>${cameras.map((camera) => `<button>${escapeHtml(camera.name)}</button>`).join("")}`;
  }

  function renderSettings(summary) {
    const list = document.querySelector("#view-settings .integration-list");
    if (!list) return;
    const connectors = summary.connectors;
    const zwaveStatus = connectors.zwave_js.adapter_available ? connectors.zwave_js.status : "waiting";
    const rows = [
      ["matter", "Matter.js", connectors.matter_js.status === "ready" ? "Controller ready · waiting for pairing code" : "Controller unavailable", connectors.matter_js.status],
      ["zwave", "Z-Wave JS", zwaveDetail(connectors.zwave_js), zwaveStatus],
      ["ip", "ONVIF cameras", `${connectors.onvif.online}/${connectors.onvif.total} online · HA Core ${connectors.home_assistant.version}`, connectors.onvif.status],
    ];
    list.innerHTML = rows.map(([kind, title, detail, status]) => `
      <div class="poc-integration-row ${status === "ready" || status === "connected" ? "" : "waiting"}">
        <span class="integration-logo ${kind}">${kind === "matter" ? "M" : kind === "zwave" ? "Z" : "IP"}</span>
        <div><strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small></div>
        <span>${status === "ready" || status === "connected" ? "Ready" : "Waiting"}</span>
      </div>
    `).join("");
    const identityFields = document.querySelectorAll("#view-settings .settings-fields strong");
    if (identityFields.length >= 4) {
      identityFields[0].textContent = summary.station.name;
      identityFields[1].textContent = `STATION-${summary.station.host.toUpperCase()}`;
      identityFields[2].textContent = "RK3588 · Local POC";
      identityFields[3].textContent = "Asia/Shanghai";
    }
  }



  function alignActivitySidebar() {
    const sidebar = document.querySelector("#view-activity .activity-sidebar");
    const day = document.querySelector("#activityStream .stream-day");
    if (!sidebar) return;
    const stacked = window.matchMedia("(max-width: 1100px)").matches;
    if (!day || stacked) {
      sidebar.style.marginTop = "";
      return;
    }
    const gap = parseFloat(getComputedStyle(day).marginBottom) || 0;
    sidebar.style.marginTop = `${day.offsetHeight + gap}px`;
  }



  function activityAgeLabel(created) {
    if (Number.isNaN(created.getTime())) return "";
    const minutes = Math.max(0, Math.round((Date.now() - created.getTime()) / 60000));
    if (minutes < 1) return "Just now";
    if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
    const days = Math.round(hours / 24);
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }

  function activityPresentation(event) {
    const message = String(event.message || "");
    const control = event.control_type || "";
    const cleared = /cleared|restored/i.test(message);
    const alertLike = event.kind === "alert" || (!cleared && /fail|失败|tamper|invalid code|impact detected|leak detected/i.test(`${event.kind || ""} ${message}`));
    let type = "Devices";
    let badge = "devices";
    let label = control === "switch" ? "Switch" : control === "thermostat" ? "Climate" : control === "lock" ? (event.kind === "unlock" ? "Unlock" : "Lock") : "Device";
    if (control === "sensor") {
      type = "Sensors";
      badge = "sensors";
      label = "Sensor";
    } else if (alertLike || event.kind === "fingerprint_add" || event.kind === "fingerprint_delete") {
      type = "Security";
      badge = "security";
      label = event.kind === "alert" ? "Alert" : "Security";
    }
    const severity = !alertLike ? "none" : (event.kind === "alert" || /fail|失败|tamper/i.test(message)) ? "high" : "low";
    const title = lockEventTitle(event);
    const detail = [event.area, event.user_name].filter(Boolean).join(" · ");
    return {
      created_at: event.time,
      type,
      badge,
      label,
      risk: alertLike,
      severity,
      source: event.device_name || "Device",
      title,
      detail,
      search: [event.device_name, event.area, title, message, event.operation_method, event.user_name, control].filter(Boolean).join(" "),
    };
  }

  function vlmAnalysisView(event) {
    const raw = String(event.behavior || "").replace(/\s+/g, " ").trim();
    const riskInText = raw.match(/Risk level:\s*(High|Medium|Low)\b/i);
    const behaviorMatch = raw.match(/Human behavior:\s*(.*?)(?:\s+\d+\.\s*Risk level:|$)/i);
    let body = behaviorMatch ? behaviorMatch[1].trim() : raw
      .replace(/^\d+\.\s*Confirmed number of people:\s*\d+\s*/i, "")
      .replace(/\s*\d+\.\s*Risk level:\s*(High|Medium|Low)\s*$/i, "")
      .replace(/^\d+\.\s*Human behavior:\s*/i, "")
      .trim();
    if (!body) body = "Analyzed";
    const reason = String(event.risk_reason || "").trim();
    const stored = String(event.risk_level || "none").toLowerCase();
    const named = riskInText?.[1] || (/^(High|Medium|Low)$/i.test(reason) ? reason : "");
    const riskLabel = named
      ? named.charAt(0).toUpperCase() + named.slice(1).toLowerCase()
      : stored === "high" ? "High" : stored === "low" ? "Medium" : "Low";
    const people = Number(event.people);
    return { body, people: Number.isFinite(people) ? people : 0, riskLabel };
  }

  function activityFeedItems(summary) {
    const deviceItems = (summary.activity_events || []).map(activityPresentation);
    const vlmItems = (summary.vlm_events || []).map((event) => {
      const level = event.risk_level || "none";
      const analysis = vlmAnalysisView(event);
      return {
        created_at: event.created_at,
        type: "Cameras",
        badge: "vlm",
        label: "Camera",
        risk: level === "high" || level === "low",
        severity: level,
        source: event.camera || "Camera",
        cameraId: event.camera_id || "",
        id: event.id,
        title: analysis.body,
        detail: "",
        analysis,
        search: [event.camera, analysis.body, analysis.riskLabel, String(analysis.people)].filter(Boolean).join(" "),
        snapshotUrl: event.snapshot_url,
      };
    });
    return [...deviceItems, ...vlmItems].sort((a, b) => eventTime(b.created_at) - eventTime(a.created_at));
  }

  function renderPocOnlyPages(summary) {
    const activity = document.querySelector("#activityStream");
    if (activity) {
      const events = activityFeedItems(summary);
      const today = zoneText(new Date(), { year: "numeric", month: "long", day: "numeric" });
      let lastDay = "";
      const rows = events.map((event) => {
        const createdMs = eventTime(event.created_at);
        const created = new Date(createdMs || NaN);
        const day = Number.isNaN(created.getTime()) ? "" : zoneText(created, { year: "numeric", month: "long", day: "numeric" });
        const level = event.severity || "none";
        const heading = day && day !== lastDay
          ? `<div class="stream-day"><span>${day === today ? "Today" : escapeHtml(day)}</span>${day === today ? `<b>${escapeHtml(day)}</b>` : ""}</div>`
          : "";
        lastDay = day || lastDay;
        if (event.cameraId) {
          const people = event.analysis?.people;
          const riskLabel = event.analysis?.riskLabel || "";
          return `${heading}
            <article class="stream-event is-camera-event ${event.risk ? "risk-event" : ""}" data-review-camera="${escapeHtml(event.cameraId)}" data-review-name="${escapeHtml(event.source)}" data-review-event="${escapeHtml(event.id)}" data-review-start="${escapeHtml(event.created_at)}" data-event-id="${event.id ?? ""}" data-event-type="${escapeHtml(event.type)}" data-event-severity="${escapeHtml(event.severity || "none")}" data-event-risk="${event.risk ? "true" : "false"}" data-event-search="${escapeHtml(event.search)}">
              <span class="stream-time">${Number.isNaN(created.getTime()) ? "--:--" : zoneText(created, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })}<small>${activityAgeLabel(created)}</small></span>
              <span class="stream-line"><i class="stream-dot ${level === "high" ? "critical" : level === "low" ? "warning" : "success"}"></i></span>
              <div class="stream-event-body activity-camera-card">
                ${event.snapshotUrl ? `<img class="activity-camera-frame" src="${escapeHtml(event.snapshotUrl)}" alt="" />` : `<span class="activity-camera-frame"></span>`}
                <div class="activity-camera-copy">
                  <div class="stream-event-heading"><span class="event-type-badge ${escapeHtml(event.badge)}">${escapeHtml(event.label)}</span><span class="event-source">${escapeHtml(event.source)}</span></div>
                  <h3><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="3"/><path d="M6.5 20v-1.2A3.8 3.8 0 0 1 10.3 15h3.4a3.8 3.8 0 0 1 3.8 3.8V20"/></svg>${escapeHtml(event.title || "Person detected")}</h3>
                  ${event.analysis ? `<div class="analysis-meta"><span class="analysis-count">${people} ${people === 1 ? "person" : "people"}</span>${riskLabel ? `<span class="analysis-risk is-${escapeHtml(riskLabel.toLowerCase())}">${escapeHtml(riskLabel)}</span>` : ""}</div>` : ""}
                </div>
              </div>
            </article>`;
        }
        return `${heading}
          <article class="stream-event ${event.risk ? "risk-event" : ""}" data-event-id="${event.id ?? ""}" data-event-type="${escapeHtml(event.type)}" data-event-severity="${escapeHtml(event.severity || "none")}" data-event-risk="${event.risk ? "true" : "false"}" data-event-search="${escapeHtml(event.search)}">
            <span class="stream-time">${Number.isNaN(created.getTime()) ? "--:--" : zoneText(created, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })}<small>${activityAgeLabel(created)}</small></span>
            <span class="stream-line"><i class="stream-dot ${level === "high" ? "critical" : level === "low" ? "warning" : "success"}"></i></span>
            <div class="stream-event-body">
              <div class="stream-event-heading"><span class="event-type-badge ${escapeHtml(event.badge)}">${escapeHtml(event.label)}</span><span class="event-source">${escapeHtml(event.source)}</span></div>
              <h3>${escapeHtml(event.title)}</h3>
              ${event.analysis ? `<div class="analysis-meta"><span class="analysis-count">${event.analysis.people} ${event.analysis.people === 1 ? "person" : "people"}</span><span class="analysis-risk is-${escapeHtml(event.analysis.riskLabel.toLowerCase())}">${escapeHtml(event.analysis.riskLabel)}</span></div>` : (event.detail ? `<p>${escapeHtml(event.detail)}</p>` : "")}
              ${event.snapshotUrl ? `<button type="button" class="stream-event-shot-button" data-activity-shot="${escapeHtml(event.snapshotUrl)}" aria-label="Enlarge camera frame"><img class="stream-event-shot" src="${escapeHtml(event.snapshotUrl)}" alt="Analyzed camera frame" /></button>` : ""}
            </div>
          </article>`;
      }).join("");
      activity.innerHTML = `${rows}<p class="activity-empty" ${events.length ? "hidden" : ""}>No device activity yet.</p>`;
      alignActivitySidebar();
      const attentionCount = events.filter((event) => event.risk).length;
      document.querySelectorAll(".activity-filter").forEach((button) => {
        const count = button.querySelector("b");
        if (!count) return;
        if (button.dataset.activityFilter === "all") count.textContent = String(events.length);
        if (button.dataset.activityFilter === "needs-attention") count.textContent = String(attentionCount);
      });
      const counts = {
        high: events.filter((event) => event.severity === "high").length,
        low: events.filter((event) => event.severity === "low").length,
        none: events.filter((event) => (event.severity || "none") === "none").length,
      };
      const total = Math.max(events.length, 1);
      const sidebar = document.querySelector("#view-activity .attention-bars");
      if (sidebar) {
        const rows = sidebar.querySelectorAll("div");
        [["high", "Critical"], ["low", "Warning"], ["none", "Info"]].forEach(([key], index) => {
          const row = rows[index];
          if (!row) return;
          const number = row.querySelector("em");
          const bar = row.querySelector("i b");
          if (number) number.textContent = String(counts[key]);
          if (bar) bar.style.width = `${Math.round((counts[key] / total) * 100)}%`;
        });
      }
      const sourceRows = document.querySelectorAll("#view-activity .event-sources .source-row small");
      if (sourceRows[1]) sourceRows[1].textContent = `${events.length} events · ${attentionCount} need attention`;
      if (typeof applyActivityFilters === "function") applyActivityFilters();
    }

    const playback = document.querySelector("#view-playback .playback-layout");
    if (playback && !playback.dataset.pocRendered) {
      playback.dataset.pocRendered = "true";
      playback.innerHTML = `
        <section class="panel poc-empty-panel">
          <span class="poc-empty-icon">◉</span>
          <h2>No playback source configured</h2>
          <p>Live streams come from camera entities reported by Home Assistant Core. Event recording and retention are part of the next phase.</p>
          <button class="button button-secondary" data-poc-open-live type="button">Open live view</button>
        </section>`;
      playback.querySelector("[data-poc-open-live]")?.addEventListener("click", () => document.querySelector("[data-view='live']")?.click());
    }

    const accountHero = document.querySelector("#view-account .account-hero");
    if (accountHero) {
      accountHero.querySelector("h2").textContent = "Xthings Station POC Owner";
      accountHero.querySelector("p").textContent = "Dedicated local HA administrator for this integration test.";
    }
  }

  function controlModal() {
    let modal = document.getElementById("pocCameraControl");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "pocCameraControl";
      modal.className = "poc-control-backdrop";
      modal.innerHTML = `<section class="poc-control-panel" role="dialog" aria-modal="true"></section>`;
      document.body.append(modal);
      modal.addEventListener("click", (event) => {
        if (event.target === modal || event.target.closest("[data-poc-close]")) modal.hidden = true;
      });
    }
    return modal;
  }

  async function openCameraControl(entityId) {
    const detail = await api(`/api/station/camera/${encodeURIComponent(entityId)}`);
    const modal = controlModal();
    modal.querySelector(".poc-control-panel").innerHTML = `
      <div class="poc-control-head">
        <button class="poc-control-close" type="button" data-poc-close aria-label="Close">×</button>
      </div>
      <div class="poc-video-frame">
        <video muted playsinline autoplay data-control-video></video>
        <img data-control-snapshot src="${escapeHtml(detail.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(detail.name)} snapshot" hidden />
        <div class="video-stream-fallback" hidden>Live stream connecting · snapshot remains available</div>
      </div>
      <div class="poc-control-facts">
        <div><span>Room</span><strong>${escapeHtml(detail.area)}</strong></div>
         <div><span>Protocol</span><strong>${escapeHtml(detail.protocol)} / ${escapeHtml(detail.transport)}</strong></div>
         <div><span>Capabilities</span><strong>${detail.capabilities.length} available</strong></div>
      </div>`;
    modal.hidden = false;
    const video = modal.querySelector("[data-control-video]");
    video.dataset.cameraEntity = entityId;
    const camera = camerasOnly(state.summary?.devices).find((item) => item.primary_entity_id === entityId);
    attachStream(video, camera);
  }

  function openZwaveControl(deviceId) {
    const detail = state.summary?.devices.find((item) => item.id === deviceId && item.kind === "zwave");
    if (!detail) {
      showPocNotice("Z-Wave node is no longer present in the current Station inventory.");
      return;
    }
    if (detail.control_type === "lock") {
      openLiveLockControl(detail);
      return;
    }
    if (detail.control_type === "sensor") {
      openLiveSensorControl(detail);
      return;
    }
    if (detail.control_type === "switch") {
      openLiveSwitchControl(detail);
      return;
    }
    if (detail.control_type === "thermostat") {
      openLiveThermostatControl(detail);
      return;
    }
    const modal = controlModal();
    const statusTone = detail.online ? "ready" : "offline";
    const controlMarkup = detail.control_type === "thermostat"
      ? `<div class="poc-disabled-climate"><button type="button" disabled>−</button><strong>-- °C</strong><button type="button" disabled>+</button></div>`
        : detail.control_type === "switch"
        ? `<div class="poc-disabled-switch"><span><i></i></span><strong>Power state unavailable</strong></div>`
        : `<div class="poc-disabled-switch"><span class="unknown-node">Z</span><strong>Device type pending</strong></div>`;
    modal.querySelector(".poc-control-panel").innerHTML = `
      <div class="poc-control-head">
        <div><p class="eyebrow">UNIFIED Z-WAVE CONTROL</p><h2>${escapeHtml(detail.name)}</h2></div>
        <button class="poc-control-close" type="button" data-poc-close aria-label="Close">×</button>
      </div>
      <div class="poc-control-alert ${statusTone}">
        <span>${escapeHtml(detail.icon || "Z")}</span>
        <div><strong>${escapeHtml(detail.access_note)}</strong><small>${detail.security_missing ? "The device is paired to this controller, but Station must not send unauthenticated controls to secure nodes." : "Station reads live readiness from Z-Wave JS."}</small></div>
      </div>
      <section class="poc-zwave-control-surface">
        <div class="poc-control-section-head"><div><span>Primary control</span><h3>${escapeHtml(detail.device_class || "Paired node")}</h3></div><span class="control-profile-badge">${detail.security_missing ? "S2 restricted" : escapeHtml(detail.status_label || "Unknown")}</span></div>
        ${controlMarkup}
        <p>${detail.control_available ? "Controls are normalized from reported Z-Wave command classes." : detail.security_missing ? "Add the original S2 network key in Z-Wave JS, then refresh this device to generate its real controls." : "Wake the device to finish capability discovery."}</p>
      </section>
      <div class="poc-control-facts">
        <div><span>Node ID</span><strong>${escapeHtml(String(detail.node_id).padStart(3, "0"))}</strong></div>
        <div><span>Transport</span><strong>${escapeHtml(detail.transport)}</strong></div>
        <div><span>Security</span><strong>${detail.secure ? "Security S2" : "Not reported"}</strong></div>
      </div>
      <div class="poc-control-links"><a href="http://10.10.10.251:8091/" target="_blank" rel="noreferrer">Open Z-Wave JS settings ↗</a></div>`;
    modal.hidden = false;
  }

  window.openStationDeviceControl = openZwaveControl;

  function lockStateLabel(value) {
    if (value === "locked") return "Locked";
    if (value === "unlocked") return "Unlocked";
    return "Unknown";
  }

  function lockEventTitle(item) {
    const message = String(item?.message || "").trim();
    const quoted = message.match(/:\s*'([^']+)'\s*$/);
    if (quoted) return quoted[1];
    const tail = message.split(":").pop().trim().replace(/^'+|'+$/g, "");
    return tail || message || "Lock event";
  }

  function lockEventTime(value) {
    const created = new Date(String(value || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    if (Number.isNaN(created.getTime())) return "";
    const parts = zoneParts(created);
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
  }

  function eventClock(value) {
    const created = new Date(String(value || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(created.getTime())
      ? ""
      : zoneText(created, { hour12: false, hour: "2-digit", minute: "2-digit" });
  }

  let pendingLock = null;
  let lockPanelView = "control";
  let fingerprintCapture = null;
  let fingerprintSeenKey = "";
  let fingerprintCancelUntil = 0;
  const revealedPins = new Set();
  const pendingUserState = new Set();
  const pendingUserDelete = new Set();
  let openFingerprintMenu = "";
  const lockDetailCache = new Map();

  function batteryPercent(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
    return null;
  }

  function batteryIcon(level) {
    const known = Number.isFinite(Number(level));
    const value = known ? Math.max(0, Math.min(100, Math.round(Number(level)))) : 0;
    const width = !known || value === 0 ? 0 : Math.max(2, Math.round(value / 100 * 14));
    const tone = !known ? "unknown" : value <= 20 ? "low" : value <= 50 ? "mid" : "high";
    return `<svg class="battery-icon ${tone}" viewBox="0 0 24 24" aria-hidden="true"><rect x="1.5" y="7" width="18" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"></rect><path d="M20.5 10h1.2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H20.5" fill="currentColor"></path>${width ? `<rect x="3.5" y="9" width="${width}" height="6" rx="1" fill="currentColor"></rect>` : ""}</svg>`;
  }

  function sensorReadingValue(reading) {
    const state = reading.state !== null && reading.state !== undefined && String(reading.state).trim() ? reading.state : reading.value;
    if (state === null || state === undefined || state === "") return "";
    if (/battery/i.test(String(reading.label || "")) && Number.isFinite(Number(state))) return `${state}%`;
    return String(state);
  }

  function sensorEvents(detail) {
    return (detail.log || []).filter((item) => ["notice", "alert", "lock", "unlock"].includes(item.kind)).slice().reverse();
  }

  function sensorKind(detail) {
    const page = detail.sensor_page;
    if (["climate", "vibration", "motion", "glass", "water", "notification"].includes(page)) return page;
    return "notification";
  }

  function sensorAlarmActive(readings) {
    return readings.some((item) => {
      if (!/alarm type|alarm level|home security|^sensor status$/i.test(item.label)) return false;
      const text = String(item.value).trim();
      if (/idle|none|clear|^0$/i.test(text)) return false;
      if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text) !== 0;
      return true;
    });
  }

  function sensorEventAge(value) {
    const created = new Date(String(value || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(created.getTime()) ? Number.POSITIVE_INFINITY : Date.now() - created.getTime();
  }

  function sensorDisplayActive(detail, kind, readings, events) {
    if (kind === "water") {
      const latest = events.find((item) => /water leak (detected|cleared)/i.test(String(item.message || "")));
      if (latest && /cleared/i.test(String(latest.message || ""))) return false;
      if (latest && /detected/i.test(String(latest.message || ""))) return true;
      return sensorAlarmActive(readings);
    }
    return sensorAlarmActive(readings) || recentSensorNotice(detail) === "recent";
  }

  function recentSensorNotice(detail) {
    const notices = (detail.log || []).filter((item) => item.kind === "notice" || item.kind === "alert");
    const latest = notices[notices.length - 1];
    if (!latest) return "";
    return sensorEventAge(latest.time) <= 60000 ? "recent" : "idle";
  }

  function sensorControlMarkup(detail) {
    const readings = [];
    (detail.features || []).forEach((feature) => {
      if (["Configuration", "Identity", "Version", "Firmware update"].includes(feature.title)) return;
      (feature.readings || []).forEach((reading) => {
        const value = sensorReadingValue(reading);
        if (value) readings.push({ label: reading.label || feature.title, value, unit: typeof reading.unit === "string" ? reading.unit : "" });
      });
    });
    const kind = sensorKind(detail);
    const events = sensorEvents(detail);
    const active = sensorDisplayActive(detail, kind, readings, events);
    const battery = readings.find((item) => /battery level/i.test(item.label));
    const temperature = readings.find((item) => /temperature/i.test(item.label));
    const humidity = readings.find((item) => /humidity/i.test(item.label));
    const latest = events[0];
    const withUnit = (item) => {
      if (!item) return "";
      const unit = String(item.unit || "");
      const value = String(item.value);
      if (!unit || value.includes(unit)) return value;
      return unit.startsWith("°") || unit === "%" ? `${value}${unit}` : `${value} ${unit}`;
    };
    if (temperature) temperature.value = withUnit(temperature);
    if (humidity) humidity.value = withUnit(humidity);
    const profiles = {
      climate: ["Temperature", temperature?.value || humidity?.value || detail.status_label || "—", temperature ? "Temperature" : "Humidity"],
      vibration: ["Vibration", active ? "Impact" : "Clear", "Vibration"],
      motion: ["Motion", active ? "Motion" : "Clear", "Motion"],
      glass: ["Glass break", active ? "Glass break" : "Clear", "Glass break"],
      water: ["Water", active ? "Leak" : "Clear", "Water"],
      notification: ["Sensor", detail.status_label || (detail.online ? "Online" : "Offline"), "Status"],
    };
    const [title, primaryValue, primaryLabel] = profiles[kind];
    const metrics = kind === "climate"
      ? [humidity, battery].filter((item) => item && item !== temperature)
      : [battery, latest ? { label: "Last event", value: latest.message || latest.kind } : null].filter(Boolean);
    const activity = events.length
      ? events.map((item) => `<div class="control-activity-row"><span class="activity-marker ${active && item === latest ? "orange" : "green"}"></span><div><strong>${escapeHtml(item.message || item.kind)}</strong><small>${escapeHtml(title)}</small></div><time>${escapeHtml(lockEventTime(item.time))}</time></div>`).join("")
      : `<p class="control-note">No activity yet</p>`;
    return `<div class="control-capability-grid sensor-control-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>${escapeHtml(title)}</h3></div></div><div class="climate-reading"><strong>${escapeHtml(primaryValue)}</strong><span>${escapeHtml(primaryLabel)}</span></div>${metrics.length ? `<div class="metric-pair">${metrics.map((item) => `<div><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong></div>`).join("")}</div>` : ""}</section><section class="control-card"><div class="control-card-heading"><div><h3>Recent activity</h3></div></div><div class="control-event-scroll">${activity}</div></section></div>`;
  }

  function controlLinkLabel(detail) {
    if (detail.status_label === "Asleep") return "Asleep";
    return detail.online ? "Online" : "Offline";
  }

  function controlLinkClass(detail) {
    if (detail.status_label === "Asleep") return "control-asleep";
    return detail.online ? "control-online" : "control-offline";
  }

  function paintDeviceChrome(detail) {
    const modal = document.getElementById("deviceControlModal");
    if (!modal) return;
    modal.dataset.lockDevice = detail.id;
    modal.dataset.lockNode = String(detail.node_id);
    modal.dataset.lockSignature = lockViewSignature(detail);
    const percent = batteryPercent(detail.battery);
    const title = document.getElementById("controlDeviceTitle");
    const subtitle = document.getElementById("controlDeviceSubtitle");
    const status = document.getElementById("controlStatusBar");
    if (title) title.textContent = detail.name || "Z-Wave device";
    if (subtitle) {
      subtitle.textContent = "";
      subtitle.hidden = true;
    }
    if (status) {
      const batteryMarkup = percent === null ? "" : `<span class="control-battery">${batteryIcon(percent)}${escapeHtml(`Battery ${percent}%`)}</span>`;
      status.innerHTML = `<span class="${controlLinkClass(detail)}"><i></i>${escapeHtml(controlLinkLabel(detail))}</span>${batteryMarkup}<small>${escapeHtml(detail.area || "Unassigned")}</small>`;
    }
    document.querySelectorAll("#deviceControlModal [data-control-tab]").forEach((button) => {
      button.hidden = button.dataset.controlTab === "user" && detail.control_type !== "lock";
      button.classList.toggle("selected", button.dataset.controlTab === lockPanelView);
    });
  }

  function retainDeviceDetail(detail) {
    const cached = lockDetailCache.get(detail.id);
    if (cached) {
      if ((!Array.isArray(detail.log) || detail.log.length === 0) && cached.log?.length) detail = { ...detail, log: cached.log };
      if (!detail.sensor_page && cached.sensor_page) detail = { ...detail, sensor_page: cached.sensor_page };
      if (!Array.isArray(detail.features) && Array.isArray(cached.features)) detail = { ...detail, features: cached.features };
    }
    if ((Array.isArray(detail.log) && detail.log.length) || Array.isArray(detail.users) || Array.isArray(detail.features)) {
      lockDetailCache.set(detail.id, detail);
    }
    return detail;
  }

  function paintLiveSensorControl(detail) {
    const content = document.getElementById("controlPanelContent");
    if (!content) return;
    detail = retainDeviceDetail(detail);
    if (lockPanelView === "user") lockPanelView = "control";
    paintDeviceChrome(detail);
    if (lockPanelView === "activity") {
      content.innerHTML = lockActivityMarkup(detail);
      return;
    }
    if (lockPanelView === "info") {
      content.innerHTML = lockInfoMarkup(detail);
      bindLockInfo(detail);
      return;
    }
    if (lockPanelView === "settings") {
      content.innerHTML = lockSettingsMarkup(detail);
      bindLockSettings(detail);
      return;
    }
    content.innerHTML = sensorControlMarkup(detail);
  }

  function paintLiveDeviceControl(detail) {
    if (detail.control_type === "sensor") paintLiveSensorControl(detail);
    else if (detail.control_type === "switch") paintLiveSwitchControl(detail);
    else if (detail.control_type === "thermostat") paintLiveThermostatControl(detail);
    else paintLiveLockControl(detail);
  }

  function openLiveSensorControl(detail) {
    if (typeof openControlForDevice !== "function") {
      showPocNotice("The sensor page is not available");
      return;
    }
    allowOpenLockMemory();
    lockPanelView = "control";
    ensureLockTabs();
    openControlForDevice(detail.id);
    ensureLockPolling();
    refreshLiveLockDetail(detail.id, detail.node_id).catch((error) => console.error(error));
  }

  let pendingSwitch = null;

  function switchPhase(detail) {
    const pending = pendingSwitch && pendingSwitch.id === detail.id && detail.switch_state !== pendingSwitch.state;
    if (pending) return pendingSwitch.state === "on" ? "turning-on" : "turning-off";
    if (detail.switch_state === "on") return "on";
    if (detail.switch_state === "off") return "off";
    return "unknown";
  }

  function switchPhaseLabel(phase) {
    return { on: "On", off: "Off", "turning-on": "Turning on", "turning-off": "Turning off" }[phase] || "Unknown";
  }

  function switchPhaseHint(phase) {
    if (phase === "on") return "Tap to turn off";
    if (phase === "off") return "Tap to turn on";
    if (phase === "turning-on" || phase === "turning-off") return "Waiting for the device";
    return "Switch state unavailable";
  }

  function switchControlMarkup(detail) {
    const phase = switchPhase(detail);
    const events = (detail.log || []).filter((item) => ["notice", "alert"].includes(item.kind)).slice().reverse();
    const activity = events.length
      ? events.map((item) => `<div class="control-activity-row"><span class="activity-marker ${/off/i.test(item.message || "") ? "blue" : "green"}"></span><div><strong>${escapeHtml(item.message || item.kind)}</strong><small>Switch</small></div><time>${escapeHtml(lockEventTime(item.time))}</time></div>`).join("")
      : `<p class="control-note">No activity yet</p>`;
    const command = phase === "on" || phase === "turning-off" ? "off" : "on";
    const disabled = detail.control_available && phase !== "turning-on" && phase !== "turning-off" ? "" : "disabled";
    return `<div class="control-capability-grid sensor-control-grid"><section class="control-card primary-control lock-panel switch-panel"><button class="switch-orb is-${phase}" type="button" data-switch-command="${command}" ${disabled}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v10"></path><path d="M18.4 6.6a9 9 0 1 1-12.8 0"></path></svg><strong>${escapeHtml(switchPhaseLabel(phase))}</strong><small>${escapeHtml(switchPhaseHint(phase))}</small></button></section><section class="control-card"><div class="control-card-heading"><div><h3>Recent activity</h3></div><button class="text-button" data-view-target="activity" type="button">View all</button></div><div class="control-event-scroll">${activity}</div></section></div>`;
  }

  function paintLiveSwitchControl(detail) {
    const content = document.getElementById("controlPanelContent");
    if (!content) return;
    detail = retainDeviceDetail(detail);
    if (lockPanelView === "user") lockPanelView = "control";
    paintDeviceChrome(detail);
    if (lockPanelView === "activity") {
      content.innerHTML = lockActivityMarkup(detail);
      return;
    }
    if (lockPanelView === "info") {
      content.innerHTML = lockInfoMarkup(detail);
      bindLockInfo(detail);
      return;
    }
    if (lockPanelView === "settings") {
      content.innerHTML = lockSettingsMarkup(detail);
      bindLockSettings(detail);
      return;
    }
    content.innerHTML = switchControlMarkup(detail);
    content.querySelector("[data-view-target]")?.addEventListener("click", () => {
      lockPanelView = "activity";
      paintLiveSwitchControl(detail);
    });
    content.querySelectorAll("[data-switch-command]").forEach((button) => {
      button.addEventListener("click", () => sendLiveSwitchCommand(detail, button.dataset.switchCommand));
    });
  }

  function openLiveSwitchControl(detail) {
    if (typeof openControlForDevice !== "function") {
      showPocNotice("The switch page is not available");
      return;
    }
    if (pendingSwitch && pendingSwitch.id !== detail.id) pendingSwitch = null;
    allowOpenLockMemory();
    lockPanelView = "control";
    ensureLockTabs();
    openControlForDevice(detail.id);
    ensureLockPolling();
    refreshLiveLockDetail(detail.id, detail.node_id).catch((error) => console.error(error));
  }

  async function sendLiveSwitchCommand(detail, action) {
    document.querySelectorAll("#controlPanelContent [data-switch-command]").forEach((button) => { button.disabled = true; });
    const previous = detail.switch_state;
    pendingSwitch = { id: detail.id, state: action };
    paintLiveSwitchControl(detail);
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/switch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ action }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.accepted === false) throw new Error(payload.error || payload.message || "The switch did not accept the command");
      ensureLockPolling();
      showPocNotice(action === "on" ? "Turn on command sent" : "Turn off command sent");
    } catch (error) {
      if (pendingSwitch && pendingSwitch.id === detail.id && pendingSwitch.state === action) pendingSwitch = null;
      paintLiveSwitchControl({ ...detail, switch_state: previous });
      showPocNotice(error.message || "Switch command failed");
    }
  }

  let pendingThermostat = null;

  function shownThermostat(detail) {
    const base = detail.thermostat;
    if (!base || !pendingThermostat || pendingThermostat.id !== detail.id) return base;
    const next = JSON.parse(JSON.stringify(base));
    if (pendingThermostat.mode != null && next.mode) {
      const option = (next.mode.options || []).find((item) => item.value === pendingThermostat.mode);
      next.mode = { ...next.mode, value: pendingThermostat.mode, label: option ? option.label : next.mode.label };
    }
    if (pendingThermostat.fan_mode != null && next.fan_mode) {
      const option = (next.fan_mode.options || []).find((item) => item.value === pendingThermostat.fan_mode);
      next.fan_mode = { ...next.fan_mode, value: pendingThermostat.fan_mode, label: option ? option.label : next.fan_mode.label };
    }
    if (pendingThermostat.setpoint) {
      next.setpoints = (next.setpoints || []).map((item) => item.key === pendingThermostat.setpoint.key ? { ...item, value: pendingThermostat.setpoint.value } : item);
    }
    return next;
  }

  function thermostatSetpoints(state) {
    const points = state?.setpoints || [];
    const mode = String(state?.mode?.label || "");
    if (/^heat$/i.test(mode)) return points.filter((item) => /heat/i.test(item.label));
    if (/^cool$/i.test(mode)) return points.filter((item) => /cool/i.test(item.label));
    return points;
  }

  function thermostatValue(item) {
    if (!item || item.value === null || item.value === undefined || item.value === "") return "—";
    const unit = String(item.unit || "");
    const value = String(item.value);
    if (!unit || value.includes(unit)) return value;
    return unit.startsWith("°") || unit === "%" ? `${value}${unit}` : `${value} ${unit}`;
  }

  function thermostatControlMarkup(detail) {
    const state = shownThermostat(detail);
    const events = (detail.log || []).filter((item) => ["notice", "alert"].includes(item.kind)).slice().reverse();
    const activity = events.length
      ? events.map((item) => `<div class="control-activity-row"><span class="activity-marker green"></span><div><strong>${escapeHtml(item.message || item.kind)}</strong><small>Thermostat</small></div><time>${escapeHtml(lockEventTime(item.time))}</time></div>`).join("")
      : `<p class="control-note">No activity yet</p>`;
    if (!state) {
      return `<div class="control-capability-grid sensor-control-grid"><section class="control-card primary-control thermostat-panel"><p class="control-note">Thermostat state is unavailable</p></section><section class="control-card"><div class="control-card-heading"><div><h3>Recent activity</h3></div></div><div class="control-event-scroll">${activity}</div></section></div>`;
    }
    const disabled = detail.control_available ? "" : "disabled";
    const modes = (state.mode?.options || []).map((item) => `<button type="button" data-thermostat-mode="${item.value}" class="${item.value === state.mode?.value ? "selected" : ""}" ${disabled}>${escapeHtml(item.label)}</button>`).join("");
    const points = thermostatSetpoints(state).map((item) => `<div class="thermostat-setpoint"><span>${escapeHtml(item.label)}</span><b>${escapeHtml(thermostatValue(item))}</b><div class="thermostat-stepper"><button type="button" data-thermostat-setpoint="${item.key}" data-step="-1" ${disabled}>−</button><button type="button" data-thermostat-setpoint="${item.key}" data-step="1" ${disabled}>+</button></div></div>`).join("");
    const fans = (state.fan_mode?.options || []).map((item) => `<button type="button" data-thermostat-fan="${item.value}" class="${item.value === state.fan_mode?.value ? "selected" : ""}" ${disabled}>${escapeHtml(item.label)}</button>`).join("");
    const metrics = [
      state.humidity ? { label: "Humidity", value: thermostatValue(state.humidity) } : null,
      batteryPercent(detail.battery) === null ? null : { label: "Battery level", value: `${batteryPercent(detail.battery)}%` },
    ].filter(Boolean);
    return `<div class="control-capability-grid sensor-control-grid"><section class="control-card primary-control thermostat-panel"><div class="climate-reading"><strong>${escapeHtml(thermostatValue(state.temperature))}</strong><span>${escapeHtml(state.operating_state?.label || "Thermostat")}</span></div>${modes ? `<div class="thermostat-block"><span>Mode</span><div class="thermostat-choices">${modes}</div></div>` : ""}${points ? `<div class="thermostat-block"><span>Setpoint</span>${points}</div>` : ""}${fans ? `<div class="thermostat-block"><span>Fan</span><div class="thermostat-choices">${fans}</div></div>` : ""}${metrics.length ? `<div class="metric-pair">${metrics.map((item) => `<div><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong></div>`).join("")}</div>` : ""}</section><section class="control-card"><div class="control-card-heading"><div><h3>Recent activity</h3></div><button class="text-button" data-view-target="activity" type="button">View all</button></div><div class="control-event-scroll">${activity}</div></section></div>`;
  }

  function paintLiveThermostatControl(detail) {
    const content = document.getElementById("controlPanelContent");
    if (!content) return;
    detail = retainDeviceDetail(detail);
    if (lockPanelView === "user") lockPanelView = "control";
    paintDeviceChrome(detail);
    if (lockPanelView === "activity") {
      content.innerHTML = lockActivityMarkup(detail);
      return;
    }
    if (lockPanelView === "info") {
      content.innerHTML = lockInfoMarkup(detail);
      bindLockInfo(detail);
      return;
    }
    if (lockPanelView === "settings") {
      content.innerHTML = lockSettingsMarkup(detail);
      bindLockSettings(detail);
      return;
    }
    content.innerHTML = thermostatControlMarkup(detail);
    content.querySelector("[data-view-target]")?.addEventListener("click", () => {
      lockPanelView = "activity";
      paintLiveThermostatControl(detail);
    });
    content.querySelectorAll("[data-thermostat-mode]").forEach((button) => {
      button.addEventListener("click", () => sendLiveThermostatCommand(detail, { action: "mode", value: Number(button.dataset.thermostatMode) }));
    });
    content.querySelectorAll("[data-thermostat-fan]").forEach((button) => {
      button.addEventListener("click", () => sendLiveThermostatCommand(detail, { action: "fan_mode", value: Number(button.dataset.thermostatFan) }));
    });
    content.querySelectorAll("[data-thermostat-setpoint]").forEach((button) => {
      button.addEventListener("click", () => {
        const key = Number(button.dataset.thermostatSetpoint);
        const current = (shownThermostat(detail)?.setpoints || []).find((item) => item.key === key);
        if (!current) return;
        sendLiveThermostatCommand(detail, { action: "setpoint", property_key: key, value: Number(current.value) + Number(button.dataset.step) });
      });
    });
  }

  function openLiveThermostatControl(detail) {
    if (typeof openControlForDevice !== "function") {
      showPocNotice("The thermostat page is not available");
      return;
    }
    if (pendingThermostat && pendingThermostat.id !== detail.id) pendingThermostat = null;
    allowOpenLockMemory();
    lockPanelView = "control";
    ensureLockTabs();
    openControlForDevice(detail.id);
    ensureLockPolling();
    refreshLiveLockDetail(detail.id, detail.node_id).catch((error) => console.error(error));
  }

  async function sendLiveThermostatCommand(detail, body) {
    document.querySelectorAll("#controlPanelContent [data-thermostat-mode], #controlPanelContent [data-thermostat-fan], #controlPanelContent [data-thermostat-setpoint]").forEach((button) => { button.disabled = true; });
    pendingThermostat = {
      id: detail.id,
      mode: body.action === "mode" ? body.value : null,
      fan_mode: body.action === "fan_mode" ? body.value : null,
      setpoint: body.action === "setpoint" ? { key: body.property_key, value: body.value } : null,
    };
    paintLiveThermostatControl(detail);
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/thermostat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.accepted === false) throw new Error(payload.error || payload.message || "The thermostat did not accept the command");
      ensureLockPolling();
      showPocNotice("Thermostat command sent");
    } catch (error) {
      if (pendingThermostat && pendingThermostat.id === detail.id) pendingThermostat = null;
      paintLiveThermostatControl(detail);
      showPocNotice(error.message || "Thermostat command failed");
    }
  }

  function paintLiveLockControl(detail) {
    const modal = document.getElementById("deviceControlModal");
    const content = document.getElementById("controlPanelContent");
    if (!modal || !content) return;
    const cached = lockDetailCache.get(detail.id);
    if (cached) {
      if ((!Array.isArray(detail.log) || detail.log.length === 0) && cached.log?.length) detail = { ...detail, log: cached.log };
      if (!Array.isArray(detail.users) && Array.isArray(cached.users)) detail = { ...detail, users: cached.users };
      if (!Array.isArray(detail.fingerprints) && Array.isArray(cached.fingerprints)) detail = { ...detail, fingerprints: cached.fingerprints };
    }
    if ((Array.isArray(detail.log) && detail.log.length) || Array.isArray(detail.users)) lockDetailCache.set(detail.id, detail);
    modal.dataset.lockDevice = detail.id;
    modal.dataset.lockNode = String(detail.node_id);
    modal.dataset.lockSignature = lockViewSignature(detail);
    const locked = detail.lock_state === "locked";
    const unlocked = detail.lock_state === "unlocked";
    const phase = lockPhase(detail);
    const batteryPercentValue = batteryPercent(detail.battery);
    const battery = batteryPercentValue === null ? "" : `Battery ${batteryPercentValue}%`;
    const title = document.getElementById("controlDeviceTitle");
    const subtitle = document.getElementById("controlDeviceSubtitle");
    const status = document.getElementById("controlStatusBar");
    if (title) title.textContent = detail.name || "Z-Wave lock";
    if (subtitle) {
      subtitle.textContent = "";
      subtitle.hidden = true;
    }
    if (status) {
      const batteryMarkup = battery ? `<span class="control-battery">${batteryIcon(batteryPercentValue)}${escapeHtml(battery)}</span>` : "";
      status.innerHTML = `<span class="${controlLinkClass(detail)}"><i></i>${escapeHtml(controlLinkLabel(detail))}</span>${batteryMarkup}<small>${escapeHtml(detail.area || "Unassigned")}</small>`;
    }
    document.querySelectorAll("#deviceControlModal [data-control-tab]").forEach((button) => {
      button.hidden = false;
      button.classList.toggle("selected", button.dataset.controlTab === lockPanelView);
    });
    syncFingerprintCapture(detail);
    if (lockPanelView === "activity") {
      content.innerHTML = lockActivityMarkup(detail);
      return;
    }
    if (lockPanelView === "user") {
      content.innerHTML = lockUserMarkup(detail);
      bindLockUserForm(detail);
      return;
    }
    if (lockPanelView === "info") {
      content.innerHTML = lockInfoMarkup(detail);
      bindLockInfo(detail);
      return;
    }
    if (lockPanelView === "settings") {
      content.innerHTML = lockSettingsMarkup(detail);
      bindLockSettings(detail);
      return;
    }
    const operations = (detail.log || []).filter((item) => ["lock", "unlock", "alert", "notice", "fingerprint_add", "fingerprint_delete"].includes(item.kind));
    const latestOperation = operations.find((item) => item.time);
    const activity = (operations.length ? operations : (detail.log || [])).slice().reverse();
    const activityMarkup = activity.length
      ? activity.map((item) => `<div class="control-activity-row lock-event-row"><span class="activity-marker ${item.kind === "alert" ? "orange" : item.kind === "unlock" ? "blue" : "green"}"></span><strong>${escapeHtml(lockEventTitle(item))}</strong><time>${escapeHtml(lockEventTime(item.time))}</time></div>`).join("")
      : `<div class="control-activity-row"><span class="activity-marker blue"></span><div><strong>No lock activity yet</strong><small>Commands sent from Station will appear here</small></div><time></time></div>`;
    const doorNote = detail.door_status === "closed"
      ? "Door reports closed"
      : detail.door_status === "open"
        ? "Door reports open"
        : "Door status has not been reported";
    content.innerHTML = `<div class="control-capability-grid lock-control-grid"><section class="control-card primary-control lock-panel"><button class="lock-orb is-${phase}" type="button" data-lock-command="${detail.lock_state === "locked" ? "unlock" : "lock"}" ${detail.control_available && phase !== "locking" && phase !== "unlocking" ? "" : "disabled"}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="16" r="1"></circle><rect x="3" y="10" width="18" height="12" rx="2"></rect><path d="${phase === "unlocked" || phase === "locking" ? "M7 10V7a5 5 0 0 1 9.33-2.5" : "M7 10V7a5 5 0 0 1 10 0v3"}"></path></svg><strong>${escapeHtml(lockPhaseLabel(phase))}</strong><small>${escapeHtml(lockPhaseHint(phase))}</small></button></section><section class="control-card"><div class="control-card-heading"><div><h3>Recent activity</h3></div><button class="text-button" data-view-target="activity" type="button">View all</button></div><div class="control-event-scroll">${activityMarkup}</div></section></div>`;
    content.querySelector("[data-view-target]")?.addEventListener("click", () => {
      lockPanelView = "activity";
      paintLiveLockControl(detail);
    });
    content.querySelectorAll("[data-lock-command]").forEach((button) => {
      button.addEventListener("click", () => sendLiveLockCommand(detail, button.dataset.lockCommand));
    });
  }

  function lockModalIsCurrent(deviceId) {
    const modal = document.getElementById("deviceControlModal");
    return Boolean(modal && !modal.hidden && modal.dataset.lockDevice === deviceId);
  }

  function lockPhase(detail) {
    const pending = pendingLock && pendingLock.id === detail.id && detail.lock_state !== pendingLock.state;
    if (pending) return pendingLock.state === "locked" ? "locking" : "unlocking";
    if (detail.lock_state === "locked") return "locked";
    if (detail.lock_state === "unlocked") return "unlocked";
    return "unknown";
  }

  function lockPhaseLabel(phase) {
    return { locked: "Locked", unlocked: "Unlocked", locking: "Locking", unlocking: "Unlocking" }[phase] || "Unknown";
  }

  function lockPhaseHint(phase) {
    if (phase === "locked") return "Tap to unlock";
    if (phase === "unlocked") return "Tap to lock";
    if (phase === "locking" || phase === "unlocking") return "Waiting for the device";
    return "Lock state unavailable";
  }

  function lockEventActor(item) {
    const name = String(item.user_name || "").trim();
    if (name) return name;
    if (item.user_id === 0 || item.user_id) return `User ${item.user_id}`;
    return "Not reported";
  }

  function lockActivityMarkup(detail) {
    const events = (detail.log || []).filter((item) => ["lock", "unlock", "alert", "notice", "fingerprint_add", "fingerprint_delete"].includes(item.kind)).slice().reverse();
    const rows = events.length
      ? `<div class="lock-activity-head"><span></span><span>Operation</span><span>User</span><span>Method</span><span>Time</span></div>${events.map((item) => {
          const name = String(item.user_name || "").trim();
          const method = String(item.operation_method || "").trim();
          const marker = item.kind === "alert" || item.kind === "fingerprint_delete" || (item.kind === "notice" && /tamper/i.test(item.message || "")) ? "orange" : item.kind === "unlock" || item.kind === "fingerprint_add" || item.kind === "notice" ? "blue" : "green";
          return `<div class="lock-activity-row"><span class="activity-marker ${marker}"></span><strong>${escapeHtml(lockEventTitle(item))}</strong><span>${escapeHtml(name || "-")}</span><span>${escapeHtml(method || "-")}</span><time>${escapeHtml(lockEventTime(item.time))}</time></div>`;
        }).join("")}`
      : `<div class="lock-user-empty">${detail.control_type === "sensor" || detail.control_type === "switch" || detail.control_type === "thermostat" ? "No activity yet" : "No lock activity yet"}</div>`;
    return `<section class="control-card lock-user-card"><div class="control-card-heading"><div><h3>Activity</h3></div></div><div class="lock-activity-list">${rows}</div></section>`;
  }

  function fingerprintIcon() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"></path><path d="M14 13.12c0 2.38 0 6.38-1 8.88"></path><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"></path><path d="M2 12a10 10 0 0 1 18-6"></path><path d="M2 16h.01"></path><path d="M21.8 16c.2-2 .131-5.354 0-6"></path><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"></path><path d="M8.65 22c.21-.66.45-1.32.57-2"></path><path d="M9 6.8a6 6 0 0 1 9 5.2v2"></path></svg>`;
  }

  function pinEyeIcon(visible) {
    return visible
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 3l18 18"></path><path d="M10.6 6.2A10.7 10.7 0 0 1 12 6c6.5 0 10 6 10 6a18 18 0 0 1-4.1 4.6"></path><path d="M6.1 6.1C3.7 7.8 2 12 2 12s3.5 6 10 6c1.3 0 2.5-.2 3.6-.7"></path></svg>`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
  }

  function userActionIcon(kind) {
    if (kind === "edit") return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>`;
    if (kind === "enable") return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="m9 12 2 2 4-4"></path></svg>`;
    if (kind === "delete") return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>`;
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="m4.9 4.9 14.2 14.2"></path></svg>`;
  }

  function lockUserMarkup(detail) {
    const users = (Array.isArray(detail.users) ? detail.users : []).slice().sort((a, b) => Number(a.user_id) - Number(b.user_id));
    const fingerprints = Array.isArray(detail.fingerprints) ? detail.fingerprints : [];
    const captureBusy = fingerprintCapture && fingerprintCapture.phase !== "failed" && fingerprintCapture.phase !== "completed";
    const rows = users.length
      ? `<div class="lock-user-head"><span>Slot ID</span><span>User name</span><span>PIN code</span><span>Fingerprints</span><span>Actions</span></div>${users.map((user) => {
          const prints = fingerprints.filter((item) => item.user_id === user.user_id).sort((a, b) => a.slot - b.slot);
          const name = String(user.name || "").trim() || "User";
          const pin = String(user.pin || "");
          const visible = Boolean(pin) && revealedPins.has(user.user_id);
          const pinCell = pin
            ? `<span class="lock-pin"><b>${visible ? escapeHtml(pin) : "•".repeat(pin.length)}</b><button class="lock-pin-toggle" type="button" data-toggle-pin="${user.user_id}" aria-label="${visible ? "Hide PIN" : "Show PIN"}">${pinEyeIcon(visible)}</button></span>`
            : `<span class="lock-pin-missing">Unavailable</span>`;
          const chips = prints.map((item) => {
            const key = `${user.user_id}:${item.slot}`;
            const open = openFingerprintMenu === key;
            return `<span class="lock-print-item"><button class="lock-print-icon${open ? " selected" : ""}" type="button" data-fingerprint-menu="${key}" aria-label="Fingerprint ${item.slot}" aria-expanded="${open ? "true" : "false"}">${fingerprintIcon()}</button>${open ? `<span class="lock-print-menu"><button type="button" data-edit-fingerprint="${key}">Edit</button><button class="danger" type="button" data-delete-fingerprint="${key}">Delete</button></span>` : ""}</span>`;
          }).join("");
          return `<div class="lock-user-row"><span>${escapeHtml(String(user.user_id))}</span><strong>${escapeHtml(name)}</strong>${pinCell}<div class="lock-print-line">${chips}<button class="lock-print-icon lock-print-add" type="button" data-add-fingerprint="${user.user_id}" aria-label="Add fingerprint" ${captureBusy ? "disabled" : ""}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg></button></div><div class="lock-user-actions"><button class="lock-user-action" type="button" data-edit-user="${user.user_id}" aria-label="Edit user">${userActionIcon("edit")}</button><button class="lock-user-action${user.active ? "" : " off"}" type="button" data-user-state="${user.user_id}" data-active="${user.active ? "1" : "0"}" aria-label="${user.active ? "Disable user" : "Enable user"}">${userActionIcon(user.active ? "disable" : "enable")}</button><button class="lock-user-action danger" type="button" data-delete-user="${user.user_id}" aria-label="Delete user">${userActionIcon("delete")}</button></div></div>`;
        }).join("")}`
      : `<div class="lock-user-empty">No users on this lock yet</div>`;
    return `<section class="control-card lock-user-card"><div class="lock-user-list">${rows}</div><div class="lock-user-footer"><button class="lock-add-user" type="button" data-add-user>Add user</button></div></section>`;
  }

  function openLockUserEditDialog(detail, user) {
    closeLockUserDialog();
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop lock-user-dialog";
    const name = String(user.name || "").trim();
    const pin = String(user.pin || "");
    dialog.innerHTML = `<form class="lock-user-dialog-card"><button class="modal-close" type="button" data-close-user-dialog>×</button><h2>Edit user</h2><p>Slot ${escapeHtml(String(user.user_id))}. The name and PIN stay on this lock.</p><label>Name<input name="name" maxlength="32" required value="${escapeHtml(name)}"></label><label>PIN<input name="pin" type="password" inputmode="numeric" autocomplete="off" minlength="4" maxlength="10" required value="${escapeHtml(pin)}"></label><div class="lock-user-form-actions"><button type="button" data-close-user-dialog>Cancel</button><button type="submit">Save</button></div></form>`;
    const form = dialog.querySelector("form");
    const close = () => dialog.remove();
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close();
    });
    dialog.querySelectorAll("[data-close-user-dialog]").forEach((button) => button.addEventListener("click", close));
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const nextName = String(data.get("name") || "").trim();
      const nextPin = String(data.get("pin") || "");
      const submit = form.querySelector("[type='submit']");
      if (submit) submit.disabled = true;
      try {
        const response = await fetch(`/api/station/zwave/node/${detail.node_id}/users/${user.user_id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ name: nextName, pin: nextPin, active: Boolean(user.active) }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || payload.message || "Unable to update user");
        close();
        showPocNotice("User updated");
        const modal = document.getElementById("deviceControlModal");
        if (modal) modal.dataset.lockSignature = "";
        await refreshLiveLockDetail(detail.id, detail.node_id);
      } catch (error) {
        if (submit) submit.disabled = false;
        showPocNotice(error.message || "Unable to update user");
      }
    });
    document.body.appendChild(dialog);
  }

  function confirmLockUserDelete(detail, userId) {
    if (!Number.isInteger(userId) || pendingUserDelete.has(userId)) return;
    document.querySelector(".lock-user-delete-dialog")?.remove();
    const user = (detail.users || []).find((item) => item.user_id === userId);
    const name = String(user?.name || "").trim() || `User ${userId}`;
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop lock-user-dialog lock-user-delete-dialog";
    dialog.innerHTML = `<div class="lock-user-dialog-card"><h2>Delete user</h2><p>${escapeHtml(name)} and the PIN and fingerprints stored for this slot will be removed from the lock.</p><div class="lock-user-form-actions"><button type="button" data-cancel-delete>Cancel</button><button class="primary" type="button" data-confirm-delete>Delete</button></div></div>`;
    const close = () => dialog.remove();
    dialog.querySelector("[data-cancel-delete]").addEventListener("click", close);
    dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });
    dialog.querySelector("[data-confirm-delete]").addEventListener("click", () => {
      close();
      deleteLockUser(detail, userId);
    });
    document.body.appendChild(dialog);
  }

  async function deleteLockUser(detail, userId) {
    if (!Number.isInteger(userId) || pendingUserDelete.has(userId)) return;
    pendingUserDelete.add(userId);
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/users/${userId}/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: "{}",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || payload.message || "Unable to delete user");
      showPocNotice("User deleted");
      const modal = document.getElementById("deviceControlModal");
      if (modal) modal.dataset.lockSignature = "";
      await refreshLiveLockDetail(detail.id, detail.node_id);
    } catch (error) {
      showPocNotice(error.message || "Unable to delete user");
    } finally {
      pendingUserDelete.delete(userId);
    }
  }

  function closeLockUserDialog() {
    document.querySelector(".lock-user-dialog")?.remove();
  }

  function openLockUserDialog(detail) {
    closeLockUserDialog();
    const users = Array.isArray(detail.users) ? detail.users : [];
    const used = new Set(users.map((user) => Number(user.user_id)));
    let slot = 1;
    while (used.has(slot) && slot < 250) slot += 1;
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop lock-user-dialog";
    dialog.innerHTML = `<form class="lock-user-dialog-card"><button class="modal-close" type="button" data-close-user-dialog>×</button><h2>Add user</h2><p>The name and PIN are stored on this lock.</p><label>Name<input name="name" maxlength="32" required></label><label>PIN<input name="pin" type="password" inputmode="numeric" autocomplete="off" minlength="4" maxlength="10" required></label><label>Slot ID<input name="user_id" type="number" min="1" max="250" step="1" value="${slot}" required></label><div class="lock-user-form-actions"><button type="button" data-close-user-dialog>Cancel</button><button type="submit">Save</button></div></form>`;
    const form = dialog.querySelector("form");
    const close = () => dialog.remove();
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close();
    });
    dialog.querySelectorAll("[data-close-user-dialog]").forEach((button) => button.addEventListener("click", close));
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const name = String(data.get("name") || "").trim();
      const pin = String(data.get("pin") || "");
      const userId = Number(data.get("user_id"));
      if (!Number.isInteger(userId) || userId < 1 || userId > 250) {
        showPocNotice("Slot ID must be between 1 and 250");
        return;
      }
      form.querySelector("input[name='pin']").value = "";
      const submit = form.querySelector("[type='submit']");
      if (submit) submit.disabled = true;
      try {
        const response = await fetch(`/api/station/zwave/node/${detail.node_id}/users`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ name, pin, user_id: userId }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || payload.message || "Unable to add user");
        close();
        showPocNotice("User added");
        const modal = document.getElementById("deviceControlModal");
        if (modal) modal.dataset.lockSignature = "";
        await refreshLiveLockDetail(detail.id, detail.node_id);
      } catch (error) {
        if (submit) submit.disabled = false;
        showPocNotice(error.message || "Unable to add user");
      }
    });
    document.body.appendChild(dialog);
    form.querySelector("input[name='name']")?.focus();
  }

  function bindLockUserForm(detail) {
    const content = document.getElementById("controlPanelContent");
    content?.querySelector("[data-add-user]")?.addEventListener("click", () => openLockUserDialog(detail));
    content?.querySelectorAll("[data-toggle-pin]").forEach((button) => {
      button.addEventListener("click", () => {
        const userId = Number(button.dataset.togglePin);
        if (revealedPins.has(userId)) revealedPins.delete(userId);
        else revealedPins.add(userId);
        paintLiveLockControl(detail);
      });
    });
    content?.querySelectorAll("[data-fingerprint-menu]").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const key = button.dataset.fingerprintMenu;
        openFingerprintMenu = openFingerprintMenu === key ? "" : key;
        paintLiveLockControl(detail);
      });
    });
    content?.querySelectorAll("[data-add-fingerprint]").forEach((button) => {
      button.addEventListener("click", () => {
        const userId = Number(button.dataset.addFingerprint);
        const user = (detail.users || []).find((item) => item.user_id === userId);
        if (user) startFingerprintCapture(detail, user);
      });
    });
    content?.querySelectorAll("[data-edit-fingerprint]").forEach((button) => {
      button.addEventListener("click", () => {
        const [userId, slot] = String(button.dataset.editFingerprint || "").split(":").map(Number);
        const user = (detail.users || []).find((item) => item.user_id === userId);
        if (user) startFingerprintCapture(detail, user, slot);
      });
    });
    content?.querySelectorAll("[data-delete-fingerprint]").forEach((button) => {
      button.addEventListener("click", () => {
        const [userId, slot] = String(button.dataset.deleteFingerprint || "").split(":").map(Number);
        openFingerprintMenu = "";
        deleteLockFingerprint(detail, userId, slot);
      });
    });
    content?.querySelectorAll("[data-user-state]").forEach((button) => {
      button.addEventListener("click", () => {
        const userId = Number(button.dataset.userState);
        confirmLockUserState(detail, userId, button.dataset.active !== "1");
      });
    });
    content?.querySelectorAll("[data-edit-user]").forEach((button) => {
      button.addEventListener("click", () => {
        const userId = Number(button.dataset.editUser);
        const user = (detail.users || []).find((item) => item.user_id === userId);
        if (user) openLockUserEditDialog(detail, user);
      });
    });
    content?.querySelectorAll("[data-delete-user]").forEach((button) => {
      button.addEventListener("click", () => {
        confirmLockUserDelete(detail, Number(button.dataset.deleteUser));
      });
    });
  }

  function confirmLockUserState(detail, userId, active) {
    if (!Number.isInteger(userId) || pendingUserState.has(userId)) return;
    document.querySelector(".lock-user-state-dialog")?.remove();
    const user = (detail.users || []).find((item) => item.user_id === userId);
    const name = String(user?.name || "").trim() || `User ${userId}`;
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop lock-user-dialog lock-user-state-dialog";
    dialog.innerHTML = `<div class="lock-user-dialog-card"><h2>${active ? "Enable user" : "Disable user"}</h2><p>${escapeHtml(name)} ${active ? "will be able to unlock this lock again." : "will no longer be able to unlock this lock."}</p><div class="lock-user-form-actions"><button type="button" data-cancel-state>Cancel</button><button class="primary" type="button" data-confirm-state>${active ? "Enable" : "Disable"}</button></div></div>`;
    const close = () => dialog.remove();
    dialog.querySelector("[data-cancel-state]").addEventListener("click", close);
    dialog.addEventListener("click", (event) => { if (event.target === dialog) close(); });
    dialog.querySelector("[data-confirm-state]").addEventListener("click", () => {
      close();
      setLockUserActive(detail, userId, active);
    });
    document.body.appendChild(dialog);
  }

  async function setLockUserActive(detail, userId, active) {
    if (!Number.isInteger(userId) || pendingUserState.has(userId)) return;
    pendingUserState.add(userId);
    paintLiveLockControl(detail);
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/users/${userId}/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ active }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || payload.message || "Unable to update user");
      showPocNotice(active ? "User enabled" : "User disabled");
      pendingUserState.delete(userId);
      const modal = document.getElementById("deviceControlModal");
      if (modal) modal.dataset.lockSignature = "";
      await refreshLiveLockDetail(detail.id, detail.node_id);
    } catch (error) {
      pendingUserState.delete(userId);
      showPocNotice(error.message || "Unable to update user");
      paintLiveLockControl(detail);
    }
  }

  async function deleteLockFingerprint(detail, userId, slot) {
    if (!Number.isInteger(userId) || !Number.isInteger(slot)) return;
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/users/${userId}/fingerprints/${slot}/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: "{}",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || payload.message || "Unable to remove fingerprint");
      showPocNotice("Fingerprint removed");
      const modal = document.getElementById("deviceControlModal");
      if (modal) modal.dataset.lockSignature = "";
      await refreshLiveLockDetail(detail.id, detail.node_id);
    } catch (error) {
      showPocNotice(error.message || "Unable to remove fingerprint");
    }
  }

  function fingerprintIdentity(detail) {
    const learning = detail?.fingerprint_learning || {};
    return `${detail?.node_id}|${learning.status || "idle"}|${learning.user_id ?? ""}|${learning.slot ?? ""}`;
  }

  const fingerprintRidges = [
    "M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4",
    "M14 13.12c0 2.38 0 6.38-1 8.88",
    "M8.65 22c.21-.66.45-1.32.57-2",
    "M9 6.8a6 6 0 0 1 9 5.2v2",
    "M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2",
    "M17.29 21.02c.12-.6.43-2.3.5-3.02",
    "M21.8 16c.2-2 .131-5.354 0-6",
    "M2 12a10 10 0 0 1 18-6",
    "M2 16h.01",
  ];

  function noteFingerprintSteps(remaining) {
    if (!fingerprintCapture || !Number.isInteger(remaining)) return;
    fingerprintCapture.stepsRemaining = remaining;
    if (!Number.isInteger(fingerprintCapture.totalSteps) || remaining > fingerprintCapture.totalSteps) fingerprintCapture.totalSteps = remaining;
  }

  function fingerprintProgress(capture) {
    const total = Number.isInteger(capture.totalSteps) ? capture.totalSteps : 0;
    const remaining = Number.isInteger(capture.stepsRemaining) ? capture.stepsRemaining : total;
    if (capture.phase === "completed") return { done: Math.max(total, 1), total: Math.max(total, 1) };
    return { done: total > 0 ? Math.max(0, total - remaining) : 0, total };
  }

  function fingerprintProgressMarkup(done, total) {
    const lit = total > 0 ? Math.round((done / total) * fingerprintRidges.length) : 0;
    const paths = fingerprintRidges.map((d, index) => `<path d="${d}" class="${index < lit ? "on" : ""}"></path>`).join("");
    return `<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  }

  function fingerprintMarkup() {
    return `<div class="lock-user-dialog-card fingerprint-capture"><h2>Add fingerprint</h2><p class="fp-user"></p><div class="fingerprint-progress" aria-hidden="true"></div><p class="fp-status"></p><p class="fp-steps"></p><div class="lock-user-form-actions"><button type="button" data-cancel-fingerprint>Cancel</button></div></div>`;
  }

  function updateFingerprintCaptureView() {
    if (!fingerprintCapture) {
      document.querySelector(".lock-fingerprint-dialog")?.remove();
      return;
    }
    let dialog = document.querySelector(".lock-fingerprint-dialog");
    if (!dialog) {
      dialog = document.createElement("div");
      dialog.className = "modal-backdrop lock-fingerprint-dialog";
      dialog.innerHTML = fingerprintMarkup();
      dialog.querySelector("[data-cancel-fingerprint]").addEventListener("click", () => cancelFingerprintCapture());
      document.body.appendChild(dialog);
    }
    dialog.classList.toggle("is-failed", fingerprintCapture.phase === "failed");
    dialog.classList.toggle("is-done", fingerprintCapture.phase === "completed");
    dialog.querySelector("h2").textContent = fingerprintCapture.slot ? "Replace fingerprint" : "Add fingerprint";
    dialog.querySelector(".fp-user").textContent = fingerprintCapture.userName;
    const status = dialog.querySelector(".fp-status");
    const steps = dialog.querySelector(".fp-steps");
    const cancel = dialog.querySelector("[data-cancel-fingerprint]");
    const progress = fingerprintProgress(fingerprintCapture);
    dialog.querySelector(".fingerprint-progress").innerHTML = fingerprintProgressMarkup(progress.done, progress.total);
    const count = progress.total > 0 ? `${progress.done} of ${progress.total}` : "";
    if (fingerprintCapture.phase === "completed") {
      status.textContent = "Fingerprint saved";
      steps.textContent = count;
      cancel.textContent = "Close";
    } else if (fingerprintCapture.phase === "failed") {
      status.textContent = fingerprintCapture.message || "Fingerprint was not captured";
      steps.textContent = count;
      cancel.textContent = "Close";
    } else {
      status.textContent = "Place a finger on the reader";
      steps.textContent = count || "Waiting for the reader";
      cancel.textContent = "Cancel";
    }
  }

  async function startFingerprintCapture(detail, user, slot = null) {
    if (fingerprintCapture && fingerprintCapture.phase !== "failed" && fingerprintCapture.phase !== "completed") return;
    const name = String(user.name || "").trim() || `User ${user.user_id}`;
    fingerprintSeenKey = "";
    fingerprintCancelUntil = 0;
    openFingerprintMenu = "";
    fingerprintCapture = { nodeId: detail.node_id, deviceId: detail.id, userId: user.user_id, userName: name, slot, phase: "starting", stepsRemaining: null, totalSteps: null, message: "" };
    updateFingerprintCaptureView();
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/users/${user.user_id}/fingerprints`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(Number.isInteger(slot) ? { timeout: 60, slot } : { timeout: 60 }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || payload.message || "Unable to start fingerprint capture");
      if (!fingerprintCapture || fingerprintCapture.userId !== user.user_id) return;
      fingerprintCapture.phase = "learning";
      updateFingerprintCaptureView();
      const modal = document.getElementById("deviceControlModal");
      if (modal) modal.dataset.lockSignature = "";
      await refreshLiveLockDetail(detail.id, detail.node_id);
    } catch (error) {
      if (!fingerprintCapture || fingerprintCapture.userId !== user.user_id) return;
      fingerprintCapture.phase = "failed";
      fingerprintCapture.message = error.message || "Unable to start fingerprint capture";
      updateFingerprintCaptureView();
    }
  }

  async function cancelFingerprintCapture() {
    const capture = fingerprintCapture;
    const closing = !capture || capture.phase === "failed" || capture.phase === "completed";
    fingerprintCapture = null;
    updateFingerprintCaptureView();
    if (closing || !capture) return;
    fingerprintCancelUntil = Date.now() + 5000;
    try {
      await fetch(`/api/station/zwave/node/${capture.nodeId}/fingerprints/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: "{}",
      });
    } catch (error) {
      showPocNotice(error.message || "Unable to cancel fingerprint capture");
    }
  }

  function syncFingerprintCapture(detail) {
    const learning = detail.fingerprint_learning || {};
    const identity = fingerprintIdentity(detail);
    if (learning.status === "learning") fingerprintSeenKey = "";
    if (["completed", "failed", "cancelled"].includes(learning.status) && fingerprintSeenKey === identity) {
      updateFingerprintCaptureView();
      return;
    }
    if (Date.now() < fingerprintCancelUntil && learning.status === "learning") return;
    if (!fingerprintCapture || fingerprintCapture.nodeId !== detail.node_id) {
      if (learning.status === "learning") {
        const user = (detail.users || []).find((item) => item.user_id === learning.user_id);
        fingerprintCapture = {
          nodeId: detail.node_id,
          deviceId: detail.id,
          userId: learning.user_id,
          userName: String(user?.name || "").trim() || (learning.user_id ? `User ${learning.user_id}` : "User"),
          phase: "learning",
          stepsRemaining: null,
          totalSteps: null,
          message: "",
        };
        noteFingerprintSteps(learning.steps_remaining);
      }
    } else if (learning.status === "learning") {
      fingerprintCapture.phase = "learning";
      noteFingerprintSteps(learning.steps_remaining);
    } else if (learning.status === "completed" && fingerprintCapture.phase !== "completed") {
      fingerprintCapture.phase = "completed";
      fingerprintSeenKey = identity;
      window.setTimeout(() => {
        if (fingerprintCapture?.phase === "completed") {
          fingerprintCapture = null;
          updateFingerprintCaptureView();
        }
      }, 1400);
    } else if ((learning.status === "failed" || learning.status === "cancelled") && fingerprintCapture.phase !== "failed") {
      fingerprintCapture.phase = "failed";
      fingerprintCapture.message = "Fingerprint was not captured";
      fingerprintSeenKey = identity;
    }
    updateFingerprintCaptureView();
  }

  function ensureLockTabs() {
    if (ensureLockTabs.bound) return;
    ensureLockTabs.bound = true;
    document.querySelectorAll("#deviceControlModal [data-control-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        const modal = document.getElementById("deviceControlModal");
        if (!modal || modal.hidden || !modal.dataset.lockDevice) return;
        const view = button.dataset.controlTab;
        if (!["control", "activity", "user", "info", "settings"].includes(view)) return;
        if (lockPanelView === view) return;
        lockPanelView = view;
        modal.dataset.lockSignature = "";
        rememberOpenLock();
        const cached = lockDetailCache.get(modal.dataset.lockDevice);
        if (cached) paintLiveDeviceControl(cached);
      });
    });
    const modal = document.getElementById("deviceControlModal");
    if (modal) {
      new MutationObserver(() => rememberOpenLock()).observe(modal, { attributes: true, attributeFilter: ["hidden"] });
    }
  }

  let lockExplicitlyClosed = false;

  function lockWasDismissed() {
    if (lockExplicitlyClosed) return true;
    try {
      return sessionStorage.getItem("station-lock-dismissed") === "1";
    } catch {
      return false;
    }
  }

  function allowOpenLockMemory() {
    lockExplicitlyClosed = false;
    try {
      sessionStorage.removeItem("station-lock-dismissed");
    } catch {
      /* Private browsing can block session storage. */
    }
  }

  function dismissOpenLock() {
    lockExplicitlyClosed = true;
    const modal = document.getElementById("deviceControlModal");
    if (modal) {
      delete modal.dataset.lockDevice;
      delete modal.dataset.lockNode;
      delete modal.dataset.lockSignature;
    }
    try {
      sessionStorage.setItem("station-lock-dismissed", "1");
      sessionStorage.removeItem("station-open-lock");
    } catch {
      /* Private browsing can block session storage. */
    }
  }

  window.dismissStationLock = dismissOpenLock;

  function rememberOpenLock() {
    if (lockWasDismissed()) {
      try {
        sessionStorage.removeItem("station-open-lock");
      } catch {
        /* Private browsing can block session storage. */
      }
      return;
    }
    const modal = document.getElementById("deviceControlModal");
    try {
      if (!modal || modal.hidden || !modal.dataset.lockDevice) {
        sessionStorage.removeItem("station-open-lock");
        return;
      }
      sessionStorage.setItem("station-open-lock", JSON.stringify({ id: modal.dataset.lockDevice, tab: lockPanelView }));
    } catch {
      /* Private browsing can block session storage. */
    }
  }

  function restoreOpenLock() {
    if (restoreOpenLock.done) return;
    const modal = document.getElementById("deviceControlModal");
    if (!modal || !modal.hidden) {
      restoreOpenLock.done = true;
      return;
    }
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem("station-open-lock") || "null");
    } catch {
      saved = null;
    }
    if (!saved?.id || lockWasDismissed()) {
      try { sessionStorage.removeItem("station-open-lock"); } catch { /* ignore */ }
      restoreOpenLock.done = true;
      return;
    }
    const device = state.summary?.devices.find((item) => item.id === saved.id && (item.control_type === "lock" || item.control_type === "sensor" || item.control_type === "switch" || item.control_type === "thermostat"));
    if (!device) {
      try { sessionStorage.removeItem("station-open-lock"); } catch { /* ignore */ }
      restoreOpenLock.done = true;
      return;
    }
    if (["control", "activity", "user", "info", "settings"].includes(saved.tab)) lockPanelView = saved.tab;
    restoreOpenLock.done = true;
    allowOpenLockMemory();
    ensureLockTabs();
    if (window.renderStationDeviceControl(device.id)) openModal("#deviceControlModal");
    ensureLockPolling();
    refreshLiveLockDetail(device.id, device.node_id).catch((error) => console.error(error));
  }


  function lockFeatureReadings(detail, title) {
    const feature = (detail.features || []).find((item) => item.title === title);
    return feature && Array.isArray(feature.readings) ? feature.readings : [];
  }

  function lockReadingText(readings, label) {
    const item = readings.find((reading) => reading.label === label);
    if (!item) return "";
    if (item.state !== null && item.state !== undefined && String(item.state).trim()) return String(item.state);
    if (item.value === null || item.value === undefined || item.value === "") return "";
    return String(item.value);
  }

  function lockInfoChevron() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>`;
  }

  function lockDeviceType(value) {
    const parts = String(value || "").split("/").map((part) => part.trim()).filter(Boolean);
    const generic = parts[0] || "";
    const specific = parts.length > 1 ? parts[parts.length - 1] : "";
    if (!specific || /^(unused|unknown|not used|n\/a)$/i.test(specific)) return generic;
    return specific;
  }

  function lockInfoMarkup(detail) {
    const identity = lockFeatureReadings(detail, "Identity");
    const version = lockFeatureReadings(detail, "Version");
    const editable = [
      ["Device Name", "name", detail.name || ""],
      ["Device Room", "area", detail.area || "Unassigned"],
    ].map(([label, field, value]) => `<button class="control-fact-row lock-info-edit" type="button" data-edit-info="${field}" data-info-value="${escapeHtml(value)}"><span>${escapeHtml(label)}</span><span class="lock-info-value"><b>${escapeHtml(value || "-")}</b>${lockInfoChevron()}</span></button>`).join("");
    const facts = [
      ["Node ID", detail.node_id],
      ["Device Type", lockDeviceType(detail.device_class)],
      ["Battery", detail.battery === null || detail.battery === undefined || detail.battery === "" ? "" : `${detail.battery}%`],
      ["Manufacturer ID", lockReadingText(identity, "Manufacturer ID")],
      ["Product Type", lockReadingText(identity, "Product type")],
      ["Product ID", lockReadingText(identity, "Product ID")],
      ["Application Version", lockReadingText(version, "Application version")],
      ["Z-Wave Protocol", lockReadingText(version, "Z-Wave protocol version")],
    ].filter(([, value]) => value !== null && value !== undefined && String(value).trim());
    const rows = facts.map(([label, value]) => `<div class="control-fact-row"><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b></div>`).join("");
    return `<section class="control-card lock-user-card"><div class="lock-detail-scroll">${editable}${rows}</div><div class="lock-delete-device"><button type="button" data-delete-device>Delete device</button></div></section>`;
  }

  function stationAreaNames() {
    const names = window.stationAreaNames;
    return Array.isArray(names) && names.length ? names : ["Living Room", "Main Entrance", "Bedroom Wing", "Back Garden", "Laundry", "Unassigned"];
  }

  function openLockInfoDialog(detail, field, current) {
    document.querySelector(".lock-info-dialog")?.remove();
    const title = field === "name" ? "Device Name" : "Device Room";
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop lock-user-dialog lock-info-dialog";
    const control = field === "area"
      ? `<p>Choose an existing room.</p><select name="value" aria-label="Device Room">${stationAreaNames().map((area) => `<option${area === current ? " selected" : ""}>${escapeHtml(area)}</option>`).join("")}</select>`
      : `<label>${title}<input name="value" maxlength="80" required value="${escapeHtml(current)}"></label>`;
    dialog.innerHTML = `<form class="lock-user-dialog-card"><button class="modal-close" type="button" data-close-info>×</button><h2>${title}</h2>${control}<div class="lock-user-form-actions"><button type="button" data-close-info>Cancel</button><button type="submit">Save</button></div></form>`;
    const form = dialog.querySelector("form");
    const close = () => dialog.remove();
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close();
    });
    dialog.querySelectorAll("[data-close-info]").forEach((button) => button.addEventListener("click", close));
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const value = String(new FormData(form).get("value") || "").trim();
      if (field === "name" && !value) {
        showPocNotice("Device name is required");
        return;
      }
      const submit = form.querySelector("[type='submit']");
      if (submit) submit.disabled = true;
      try {
        const response = await fetch(field === "area" ? `/api/station/devices/${encodeURIComponent(detail.id)}/area` : `/api/station/zwave/node/${detail.node_id}/info`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify(field === "area" ? { area: value } : { name: value }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || payload.message || "Unable to save device info");
        close();
        showPocNotice(field === "name" ? "Device name saved" : "Device area saved");
        const modal = document.getElementById("deviceControlModal");
        if (modal) modal.dataset.lockSignature = "";
        window.dispatchEvent(new Event("station:refresh"));
      } catch (error) {
        if (submit) submit.disabled = false;
        showPocNotice(error.message || "Unable to save device info");
      }
    });
    document.body.appendChild(dialog);
    form.querySelector("input")?.focus();
  }

  let lockDeletePoll = 0;

  function stopDeviceExclusionPoll() {
    window.clearTimeout(lockDeletePoll);
    lockDeletePoll = 0;
  }

  async function pollDeviceExclusion(detail, dialog) {
    try {
      const job = await api("/api/station/zwave/inclusion");
      if (!dialog.isConnected || job.operation !== "exclusion") return;
      const status = dialog.querySelector("[data-delete-status]");
      if (status && job.message) status.textContent = job.message;
      if (job.status === "completed") {
        stopDeviceExclusionPoll();
        if (Number(job.node_id) !== Number(detail.node_id)) {
          if (status) status.textContent = "A different device was removed. This device is still paired.";
          const confirm = dialog.querySelector("[data-confirm-delete]");
          if (confirm) confirm.disabled = false;
          window.dispatchEvent(new Event("station:refresh"));
          return;
        }
        dialog.remove();
        closeModal(document.getElementById("deviceControlModal"));
        showPocNotice("Device removed");
        window.dispatchEvent(new Event("station:refresh"));
        return;
      }
      if (job.status === "failed" || job.status === "cancelled") {
        stopDeviceExclusionPoll();
        if (status) status.textContent = job.error || job.message || "The device was not removed.";
        const confirm = dialog.querySelector("[data-confirm-delete]");
        if (confirm) confirm.disabled = false;
        return;
      }
      lockDeletePoll = window.setTimeout(() => pollDeviceExclusion(detail, dialog), 1000);
    } catch (error) {
      stopDeviceExclusionPoll();
      const status = dialog.querySelector("[data-delete-status]");
      if (status) status.textContent = error.message || "Unable to check exclusion.";
    }
  }

  function openDeleteDeviceDialog(detail) {
    document.querySelector(".lock-delete-dialog")?.remove();
    stopDeviceExclusionPoll();
    const name = String(detail.name || "This device").trim();
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop lock-user-dialog lock-info-dialog lock-delete-dialog";
    dialog.innerHTML = `<div class="lock-user-dialog-card"><h2>Delete device</h2><p>${escapeHtml(name)} will be removed only after the controller reports that it left the Z-Wave network.</p><p data-delete-status>Put the lock into exclusion mode when deletion starts. This is often the same button sequence used for pairing.</p><div class="lock-user-form-actions"><button type="button" data-cancel-delete>Cancel</button><button class="danger" type="button" data-confirm-delete>Delete</button></div></div>`;
    let exclusionStarted = false;
    const close = async (cancelJob) => {
      stopDeviceExclusionPoll();
      dialog.remove();
      if (!cancelJob || !exclusionStarted) return;
      try {
        await fetch("/api/station/zwave/inclusion/cancel", { method: "POST", cache: "no-store" });
      } catch {
        /* The controller may already be idle. */
      }
    };
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) close(true);
    });
    dialog.querySelector("[data-cancel-delete]").addEventListener("click", () => close(true));
    dialog.querySelector("[data-confirm-delete]").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      exclusionStarted = true;
      const status = dialog.querySelector("[data-delete-status]");
      if (status) status.textContent = "Starting exclusion. Put this lock into exclusion mode.";
      try {
        const response = await fetch("/api/station/zwave/exclusion/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: "{}",
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || payload.message || "Unable to start exclusion");
        pollDeviceExclusion(detail, dialog);
      } catch (error) {
        button.disabled = false;
        if (status) status.textContent = error.message || "Unable to start exclusion";
      }
    });
    document.body.appendChild(dialog);
  }

  function bindLockInfo(detail) {
    document.getElementById("controlPanelContent")?.querySelectorAll("[data-edit-info]").forEach((button) => {
      button.addEventListener("click", () => {
        const field = button.dataset.editInfo;
        if (field !== "name" && field !== "area") return;
        openLockInfoDialog(detail, field, button.dataset.infoValue || "");
      });
    });
    document.getElementById("controlPanelContent")?.querySelector("[data-delete-device]")?.addEventListener("click", () => openDeleteDeviceDialog(detail));
  }

  function lockSettingHelp(item) {
    const notes = [];
    if (item.default !== null && item.default !== undefined && item.default !== "") {
      const match = Array.isArray(item.options) ? item.options.find((option) => Number(option.value) === Number(item.default)) : null;
      notes.push(`Default ${match ? match.label : item.default}`);
    }
    if (Array.isArray(item.options) && item.options.length) {
      notes.push(`Allowed ${item.options.map((option) => `${option.value} ${option.label}`).join(", ")}`);
    } else if (Number.isFinite(Number(item.min)) && Number.isFinite(Number(item.max))) {
      notes.push(`Allowed ${Number(item.min)}–${Number(item.max)}`);
    }
    return notes.join(" · ");
  }

  function lockSettingControl(item) {
    const value = Number(item.value);
    const min = Number(item.min);
    const max = Number(item.max);
    if (min === 0 && max === 1) {
      return `<label class="control-switch lock-setting-switch"><input data-setting-value type="checkbox" value="1"${value === 1 ? " checked" : ""}><span></span></label>`;
    }
    if (Array.isArray(item.options) && item.options.length) {
      return `<select data-setting-value>${item.options.map((option) => `<option value="${Number(option.value)}"${Number(option.value) === value ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select>`;
    }
    if (Number.isInteger(min) && Number.isInteger(max) && max >= min && max - min <= 5) {
      const options = [];
      for (let option = min; option <= max; option += 1) options.push(`<option value="${option}"${option === value ? " selected" : ""}>${option}</option>`);
      return `<select data-setting-value>${options.join("")}</select>`;
    }
    const minAttr = Number.isFinite(min) ? ` min="${min}"` : "";
    const maxAttr = Number.isFinite(max) ? ` max="${max}"` : "";
    return `<input data-setting-value type="number" inputmode="numeric" value="${Number.isFinite(value) ? value : ""}"${minAttr}${maxAttr}>`;
  }

  const pendingConfig = new Map();

  function lockSettingsMarkup(detail) {
    const readings = lockFeatureReadings(detail, "Configuration").filter((item) => item.writeable && Number.isInteger(item.parameter)).map((item) => {
      const key = `${detail.node_id}:${item.parameter}`;
      if (!pendingConfig.has(key)) return item;
      if (Number(item.value) === pendingConfig.get(key)) {
        pendingConfig.delete(key);
        return item;
      }
      return { ...item, value: pendingConfig.get(key) };
    });
    const rows = readings.length
      ? readings.map((item) => {
          const help = lockSettingHelp(item);
          const binary = Number(item.min) === 0 && Number(item.max) === 1;
          return `<article class="lock-setting-item" data-setting="${item.parameter}"><b class="lock-setting-id">${item.parameter}</b><div class="lock-setting-copy"><strong>${escapeHtml(item.label || `Parameter ${item.parameter}`)}</strong>${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}${help ? `<small>${escapeHtml(help)}</small>` : ""}</div><div class="lock-setting-control">${lockSettingControl(item)}${binary ? "" : `<button type="button" data-save-setting>Save</button>`}</div></article>`;
        }).join("")
      : `<div class="lock-user-empty">This device does not expose configuration settings</div>`;
    return `<section class="control-card lock-user-card"><div class="control-card-heading"><div><h3>Configuration</h3></div></div><div class="lock-detail-scroll">${rows}</div></section>`;
  }

  async function saveLockSetting(detail, row, field) {
    const parameter = Number(row?.dataset.setting);
    const value = field?.type === "checkbox" ? (field.checked ? 1 : 0) : Number(field?.value);
    if (!Number.isInteger(parameter) || !Number.isInteger(value)) throw new Error("Enter a whole number");
    const response = await fetch(`/api/station/zwave/node/${detail.node_id}/configuration`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ parameter, value }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || payload.message || "Unable to save setting");
    if (payload.queued) pendingConfig.set(`${detail.node_id}:${parameter}`, value);
    else pendingConfig.delete(`${detail.node_id}:${parameter}`);
    showPocNotice(payload.queued ? "Device is asleep. This setting will be sent the next time it wakes." : "Setting saved");
    const modal = document.getElementById("deviceControlModal");
    if (modal) modal.dataset.lockSignature = "";
    await refreshLiveLockDetail(detail.id, detail.node_id);
  }

  function bindLockSettings(detail) {
    const content = document.getElementById("controlPanelContent");
    content?.querySelectorAll("[data-save-setting]").forEach((button) => {
      button.addEventListener("click", async () => {
        const row = button.closest("[data-setting]");
        const field = row?.querySelector("[data-setting-value]");
        button.disabled = true;
        try {
          await saveLockSetting(detail, row, field);
        } catch (error) {
          button.disabled = false;
          showPocNotice(error.message || "Unable to save setting");
        }
      });
    });
    content?.querySelectorAll(".lock-setting-switch input").forEach((field) => {
      field.addEventListener("change", async () => {
        const previous = !field.checked;
        field.disabled = true;
        try {
          await saveLockSetting(detail, field.closest("[data-setting]"), field);
        } catch (error) {
          field.checked = previous;
          showPocNotice(error.message || "Unable to save setting");
        } finally {
          if (field.isConnected) field.disabled = false;
        }
      });
    });
  }

  function lockViewSignature(detail) {
    const state = lockPhase(detail);
    const events = (detail.log || [])
      .filter((item) => ["lock", "unlock", "alert", "notice", "fingerprint_add", "fingerprint_delete"].includes(item.kind))
      .map((item) => `${item.time}|${item.kind}|${item.message}`)
      .join(";");
    const users = (detail.users || []).map((user) => `${user.user_id}|${user.name}|${user.active}|${user.pin ? String(user.pin).length : 0}`).join(",");
    const prints = (detail.fingerprints || []).map((item) => `${item.user_id}:${item.slot}`).join(",");
    const learning = detail.fingerprint_learning || {};
    const settings = lockFeatureReadings(detail, "Configuration").map((item) => `${item.parameter}:${item.value}`).join(",");
    const readings = (detail.features || []).flatMap((feature) => (feature.readings || []).map((item) => `${feature.title}:${item.label}:${item.value}:${item.state}:${item.unit}`)).join(",");
    return `${detail.id}|${detail.name || ""}|${detail.area || ""}|${detail.sensor_page || ""}|${lockPanelView}|${state}|${detail.switch_state || ""}|${JSON.stringify(detail.thermostat || null)}|${detail.online}|${detail.status_label || ""}|${detail.battery}|${users}|${prints}|${learning.status || ""}|${learning.user_id ?? ""}|${learning.steps_remaining ?? ""}|${settings}|${readings}|${events}|${recentSensorNotice(detail)}`;
  }

  async function refreshLiveLockDetail(deviceId, nodeId) {
    const detail = await api(`/api/station/zwave/node/${nodeId}`);
    const modal = document.getElementById("deviceControlModal");
    if (!modal || modal.hidden || modal.dataset.lockDevice !== deviceId) return null;
    if (pendingLock && pendingLock.id === detail.id && detail.lock_state === pendingLock.state) pendingLock = null;
    if (pendingSwitch && pendingSwitch.id === detail.id && detail.switch_state === pendingSwitch.state) pendingSwitch = null;
    if (pendingThermostat && pendingThermostat.id === detail.id && detail.thermostat) {
      const state = detail.thermostat;
      const modeOk = pendingThermostat.mode == null || state.mode?.value === pendingThermostat.mode;
      const fanOk = pendingThermostat.fan_mode == null || state.fan_mode?.value === pendingThermostat.fan_mode;
      const point = pendingThermostat.setpoint;
      const pointOk = !point || (state.setpoints || []).some((item) => item.key === point.key && Number(item.value) === Number(point.value));
      if (modeOk && fanOk && pointOk) pendingThermostat = null;
    }
    if (modal.dataset.lockSignature === lockViewSignature(detail)) return detail;
    paintLiveDeviceControl(detail);
    return detail;
  }

  let lockPollTimer = null;
  let lockPollInFlight = false;

  function ensureLockPolling() {
    if (lockPollTimer) return;
    lockPollTimer = window.setInterval(() => {
      const modal = document.getElementById("deviceControlModal");
      const deviceId = modal && !modal.hidden ? modal.dataset.lockDevice : "";
      const nodeId = modal?.dataset.lockNode || "";
      if (!deviceId || !nodeId) {
        window.clearInterval(lockPollTimer);
        lockPollTimer = null;
        return;
      }
      if (state.liveSocket && state.liveSocket.readyState === WebSocket.OPEN) return;
      if (lockPollInFlight) return;
      lockPollInFlight = true;
      refreshLiveLockDetail(deviceId, nodeId).catch((error) => console.error(error)).finally(() => { lockPollInFlight = false; });
    }, 1000);
  }

  function openLiveLockControl(detail) {
    if (typeof openControlForDevice !== "function") {
      showPocNotice("The lock control page is not available");
      return;
    }
    if (pendingLock && pendingLock.id !== detail.id) pendingLock = null;
    allowOpenLockMemory();
    lockPanelView = "control";
    ensureLockTabs();
    openControlForDevice(detail.id);
    ensureLockPolling();
    refreshLiveLockDetail(detail.id, detail.node_id).catch((error) => console.error(error));
  }

  async function sendLiveLockCommand(detail, action) {
    const buttons = document.querySelectorAll("#controlPanelContent [data-lock-command]");
    buttons.forEach((button) => { button.disabled = true; });
    const expected = action === "lock" ? "locked" : "unlocked";
    const previousState = detail.lock_state;
    const previousBolt = detail.bolt_status;
    pendingLock = { id: detail.id, state: expected };
    paintLiveLockControl(detail);
    try {
      const response = await fetch(`/api/station/zwave/node/${detail.node_id}/lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ action }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.accepted === false) {
        throw new Error(payload.error || payload.message || "The lock did not accept the command");
      }
      ensureLockPolling();
      showPocNotice(action === "lock" ? "Lock command sent" : "Unlock command sent");
    } catch (error) {
      if (pendingLock && pendingLock.id === detail.id && pendingLock.state === expected) pendingLock = null;
      paintLiveLockControl({ ...detail, lock_state: previousState, bolt_status: previousBolt });
      showPocNotice(error.message || "Lock command failed");
    }
  }

  window.renderStationDeviceControl = (deviceId) => {
    const detail = state.summary?.devices.find((item) => item.id === deviceId && item.kind === "zwave" && (item.control_type === "lock" || item.control_type === "sensor" || item.control_type === "switch" || item.control_type === "thermostat"));
    if (!detail) {
      const modal = document.getElementById("deviceControlModal");
      if (modal) delete modal.dataset.lockDevice;
      return false;
    }
    paintLiveDeviceControl(detail);
    return true;
  };

  function refreshSnapshots() {
    document.querySelectorAll("[data-live-snapshot]").forEach((image) => {
      const base = image.src.split("?")[0];
      image.src = `${base}?t=${Date.now()}`;
    });
  }

  function showPocNotice(message) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(showPocNotice.timer);
    showPocNotice.timer = window.setTimeout(() => toast.classList.remove("show"), 3200);
  }

  document.addEventListener("click", (event) => {
    const review = event.target.closest("[data-review-camera]");
    if (review) {
      event.preventDefault();
      event.stopPropagation();
      window.openStationReview?.({ id: review.dataset.reviewCamera, name: review.dataset.reviewName, eventId: review.dataset.reviewEvent || "", eventStart: review.dataset.reviewStart || "" });
      return;
    }
    const liveView = event.target.closest("[data-camera-live]");
    if (liveView) {
      document.querySelector("[data-view='live']")?.click();
      return;
    }
    const button = event.target.closest("[data-live-camera]");
    if (button) {
      event.stopImmediatePropagation();
      openCameraControl(button.dataset.liveCamera).catch((error) => console.error(error));
      return;
    }
    const commandButton = event.target.closest("[data-card-command]");
    if (commandButton) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (commandButton.disabled) return;
      const deviceId = commandButton.closest("[data-zwave-device]")?.dataset.zwaveDevice;
      const command = commandButton.dataset.cardCommand;
      const startCardCommand = (detail) => {
        if (!detail) return;
        if (detail.control_type === "switch") pendingSwitch = { id: detail.id, state: command };
        if (detail.control_type === "lock") pendingLock = { id: detail.id, state: command === "lock" ? "locked" : "unlocked" };
        if (state.summary) renderDevices(state.summary);
        syncDashboard();
        if (detail.control_type === "switch") sendLiveSwitchCommand(detail, command);
        if (detail.control_type === "lock") sendLiveLockCommand(detail, command);
        watchCardState();
      };
      const detail = state.summary?.devices?.find((item) => item.id === deviceId && item.kind === "zwave");
      if (detail) {
        startCardCommand(detail);
        return;
      }
      commandButton.classList.add("is-loading");
      api("/api/station/devices").then((payload) => {
        const summary = mergePage("devices", payload);
        startCardCommand((summary.devices || []).find((item) => item.id === deviceId && item.kind === "zwave"));
      }).catch((error) => console.error(error));
      return;
    }
    const zwaveButton = event.target.closest("[data-zwave-device]");
    if (zwaveButton) {
      event.stopImmediatePropagation();
      openZwaveControl(zwaveButton.dataset.zwaveDevice);
    }
  }, true);

  let cardWatchTimer = null;

  function watchCardState() {
    if (cardWatchTimer) return;
    let tries = 0;
    cardWatchTimer = window.setInterval(() => {
      tries += 1;
      if ((!pendingSwitch && !pendingLock) || tries > 8) {
        window.clearInterval(cardWatchTimer);
        cardWatchTimer = null;
        return;
      }
      refresh();
    }, 1000);
  }

  function applySummary(summary) {
    state.summary = summary;
    const devices = state.summary.devices || [];
      if (pendingSwitch) {
        const match = devices.find((item) => item.id === pendingSwitch.id);
        if (match && match.switch_state === pendingSwitch.state) pendingSwitch = null;
      }
      if (pendingLock) {
        const match = devices.find((item) => item.id === pendingLock.id);
        if (match && match.lock_state === pendingLock.state) pendingLock = null;
      }
      renderStatus(state.summary);
      renderOverview(state.summary);
      renderDevices(state.summary);
      renderLive(state.summary);
      renderSettings(state.summary);
      renderPocOnlyPages(state.summary);
      window.refreshAutomationSources?.();
      restoreOpenLock();
      const modal = document.getElementById("deviceControlModal");
      const lockId = modal && !modal.hidden ? modal.dataset.lockDevice : "";
      const openLock = lockId && state.summary.devices.find((item) => item.id === lockId && (item.control_type === "lock" || item.control_type === "sensor" || item.control_type === "switch" || item.control_type === "thermostat"));
      if (openLock) refreshLiveLockDetail(openLock.id, openLock.node_id).catch((error) => console.error(error));
  }

  function activityKey(item) {
    return `${item.time}|${item.node_id}|${item.kind}|${item.message}`;
  }

  function mergeLiveReadings(device, readings) {
    if (!Array.isArray(readings) || !Array.isArray(device.features)) return;
    readings.forEach((reading) => {
      device.features.forEach((feature) => {
        if (reading.feature && feature.id !== reading.feature) return;
        (feature.readings || []).forEach((item) => {
          const sameLabel = item.label === reading.label;
          const sameKey = (item.property_key || "") === (reading.property_key || "");
          if (!sameLabel || !sameKey) return;
          item.value = reading.value;
          item.state = reading.state;
          if ("unit" in reading) item.unit = reading.unit;
        });
      });
    });
  }

  function mergeThermostatState(current, patch) {
    // Live summaries only carry the current reading. Keep the control model
    // loaded with the device detail, otherwise mode, setpoint, and fan buttons disappear.
    if (!patch || typeof patch !== "object") return current;
    if (!current || typeof current !== "object") return patch;
    const next = { ...current };
    ["temperature", "humidity", "temperature_unit"].forEach((key) => {
      if (patch[key] !== undefined) next[key] = patch[key];
    });
    ["mode", "operating_state", "fan_mode", "fan_state"].forEach((key) => {
      const incoming = patch[key];
      if (!incoming || typeof incoming !== "object") return;
      const previous = current[key] && typeof current[key] === "object" ? current[key] : {};
      const merged = { ...previous, ...incoming };
      if (!incoming.options && Array.isArray(previous.options)) merged.options = previous.options;
      next[key] = merged;
    });
    if (Array.isArray(patch.setpoints)) {
      const previous = Array.isArray(current.setpoints) ? current.setpoints : [];
      next.setpoints = patch.setpoints.map((item) => {
        const match = previous.find((point) => point.key === item.key);
        return match ? { ...match, ...item } : item;
      });
    }
    return next;
  }

  function mergeLiveDevice(device, patch) {
    const readings = patch.readings;
    const previousThermostat = device.thermostat;
    Object.keys(patch).forEach((key) => {
      if (key !== "readings" && key !== "thermostat") device[key] = patch[key];
    });
    if ("thermostat" in patch) device.thermostat = mergeThermostatState(previousThermostat, patch.thermostat);
    if (Array.isArray(readings)) device.readings = readings;
    mergeLiveReadings(device, readings);
  }

  function applyLiveUpdate(update) {
    if (!state.summary) return;
    (update.devices || []).forEach((patch) => {
      const device = (state.summary.devices || []).find((item) => item.id === patch.id);
      if (device) mergeLiveDevice(device, patch);
      const cached = typeof lockDetailCache !== "undefined" ? lockDetailCache.get(patch.id) : null;
      if (cached) mergeLiveDevice(cached, patch);
    });
    const activityDevices = new Set();
    if (Array.isArray(update.activity) && update.activity.length) {
      const seen = new Set((state.summary.activity_events || []).map(activityKey));
      const added = update.activity.filter((item) => !seen.has(activityKey(item)));
      if (added.length) state.summary.activity_events = [...added, ...(state.summary.activity_events || [])];
      added.forEach((item) => {
        activityDevices.add(item.device_id);
        const row = {
          time: item.time,
          kind: item.kind,
          message: item.message,
          operation_method: item.operation_method || "",
          user_id: null,
          user_name: item.user_name || "",
        };
        const targets = [
          (state.summary.devices || []).find((device) => device.id === item.device_id),
          typeof lockDetailCache !== "undefined" ? lockDetailCache.get(item.device_id) : null,
        ];
        targets.forEach((device) => {
          if (!device) return;
          const log = Array.isArray(device.log) ? device.log : [];
          const key = `${row.time}|${row.kind}|${row.message}`;
          if (log.some((entry) => `${entry.time}|${entry.kind}|${entry.message}` === key)) return;
          device.log = [...log, row].slice(-40);
        });
      });
    }
    if (Array.isArray(update.vlm_events) && update.vlm_events.length) {
      const seen = new Set((state.summary.vlm_events || []).map((item) => item.id));
      const added = update.vlm_events.filter((item) => !seen.has(item.id));
      if (added.length) {
        state.summary.vlm_events = [...added, ...(state.summary.vlm_events || [])].slice(0, 100);
        syncDashboard();
      }
    }
    const pendingIds = new Set([pendingSwitch?.id, pendingLock?.id].filter(Boolean));
    if ((update.devices || []).some((patch) => pendingIds.has(patch.id))) {
      if (pendingSwitch) {
        const match = (state.summary.devices || []).find((item) => item.id === pendingSwitch.id);
        if (match && match.switch_state === pendingSwitch.state) pendingSwitch = null;
      }
      if (pendingLock) {
        const match = (state.summary.devices || []).find((item) => item.id === pendingLock.id);
        if (match && match.lock_state === pendingLock.state) pendingLock = null;
      }
      syncDashboard();
    }
    renderPage(activeView());
    const modal = document.getElementById("deviceControlModal");
    const openId = modal && !modal.hidden ? modal.dataset.lockDevice : "";
    const cached = openId && typeof lockDetailCache !== "undefined" ? lockDetailCache.get(openId) : null;
    if (cached && ((update.devices || []).some((patch) => patch.id === openId) || activityDevices.has(openId))) {
      if (modal.dataset.lockSignature !== lockViewSignature(cached)) paintLiveDeviceControl(cached);
    }
  }

  const pageRoutes = {
    overview: "/api/station/home",
    devices: "/api/station/devices",
    activity: "/api/station/activity",
    live: "/api/station/cameras",
    settings: "/api/station/connectors",
  };

  function activeView() {
    const hash = location.hash.replace(/^#/, "");
    if (hash === "overview" || hash === "home") return "dashboard";
    if (pageRoutes[hash] || ["automations", "playback", "account"].includes(hash)) return hash;
    const active = document.querySelector(".view.active");
    return active ? active.id.replace(/^view-/, "") : "overview";
  }

  function mergePage(view, payload) {
    const summary = state.summary || {};
    if (view === "overview" || view === "devices") {
      summary.devices = payload.devices || [];
      summary.counts = payload.counts || summary.counts;
      if (payload.areas) summary.areas = payload.areas;
      if (payload.default_area) summary.default_area = payload.default_area;
      if (payload.connectors) summary.connectors = payload.connectors;
      if (payload.station) summary.station = payload.station;
    } else if (view === "activity") {
      summary.activity_events = payload.activity_events || [];
      summary.vlm_events = payload.vlm_events || [];
    } else if (view === "live") {
      summary.cameras = payload.cameras || [];
      summary.connectors = { ...(summary.connectors || {}), ...(payload.connectors || {}) };
    } else if (view === "settings") {
      summary.connectors = payload.connectors || summary.connectors;
      if (payload.station) summary.station = payload.station;
    }
    state.summary = summary;
    return summary;
  }

  function renderPage(view) {
    const summary = state.summary;
    if (!summary) return;
    if (view === "overview" && summary.devices && summary.connectors) renderOverview(summary);
    if (view === "devices" && summary.devices) renderDevices(summary);
    if (view === "live" && Array.isArray(summary.cameras)) renderLive({ ...summary, devices: summary.cameras });
    if (view === "settings" && summary.connectors?.zwave_js) renderSettings(summary);
    if (view === "activity" || view === "automations" || view === "playback" || view === "account") renderPocOnlyPages(summary);
    if (summary.counts || summary.connectors) renderStatus(summary);
    renderNotifications();
  }

  let pageLoad = 0;

  function syncDashboard() {
    window.refreshHomeFrame?.(state.summary);
  }

  async function loadPage(view) {
    const routed = pageRoutes[view];
    const path = routed || (view === "dashboard" || view === "automations" || pendingSwitch || pendingLock ? pageRoutes.devices : "");
    const token = ++pageLoad;
    if (!path) {
      renderPage(view);
      return;
    }
    try {
      const payload = await api(path);
      if (token !== pageLoad) return;
      const summary = mergePage(routed ? view : "devices", payload);
      const devices = summary.devices || [];
      if (pendingSwitch) {
        const match = devices.find((item) => item.id === pendingSwitch.id);
        if (match && match.switch_state === pendingSwitch.state) pendingSwitch = null;
      }
      if (pendingLock) {
        const match = devices.find((item) => item.id === pendingLock.id);
        if (match && match.lock_state === pendingLock.state) pendingLock = null;
      }
      renderPage(view);
      if (!routed || view === "devices" || view === "overview") syncDashboard();
      if (view === "overview" || view === "devices") {
        restoreOpenLock();
        const modal = document.getElementById("deviceControlModal");
        const lockId = modal && !modal.hidden ? modal.dataset.lockDevice : "";
        const openLock = lockId && devices.find((item) => item.id === lockId);
        if (openLock) refreshLiveLockDetail(openLock.id, openLock.node_id).catch((error) => console.error(error));
      }
      document.body.dataset.stationApi = "online";
      if (!Array.isArray(state.summary?.activity_events)) ensureNotificationActivity();
    } catch (error) {
      if (token !== pageLoad) return;
      document.body.dataset.stationApi = "offline";
      console.error("Station page failed", error);
    }
  }

  async function refresh() {
    await loadPage(activeView());
  }

  function connectLive() {
    const current = state.liveSocket;
    if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${proto}://${location.host}/api/station/live`);
    state.liveSocket = socket;
    socket.onopen = () => {
      document.body.dataset.stationLive = "open";
    };
    socket.onmessage = (message) => {
      try {
        const payload = JSON.parse(message.data);
        if (payload.type === "update") applyLiveUpdate(payload);
      } catch (error) {
        console.error("Station live update failed", error);
      }
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (state.liveSocket === socket) state.liveSocket = null;
      document.body.dataset.stationLive = "closed";
      window.setTimeout(connectLive, 2000);
    };
  }

  function tickClock() {
    const now = new Date();
    const value = zoneText(now, { hour12: false, hour: "2-digit", minute: "2-digit" });
    document.querySelectorAll("[data-live-clock]").forEach((clock) => { clock.textContent = value; });
    document.querySelectorAll("[data-home-clock]").forEach((clock) => { clock.textContent = value; });
  }

  if (typeof showView === "function") {
    const innerShowView = showView;
    window.showView = function (view) {
      if (view === "overview" || view === "home") view = "dashboard";
      innerShowView(view);
      loadPage(view);
    };
  }

  function openActivityShot(url) {
    let box = document.getElementById("activityShotLightbox");
    if (!box) {
      box = document.createElement("div");
      box.id = "activityShotLightbox";
      box.className = "activity-shot-lightbox";
      box.hidden = true;
      box.innerHTML = `<button type="button" class="activity-shot-close" data-shot-close aria-label="Close">×</button><img alt="" />`;
      document.body.append(box);
      box.addEventListener("click", (event) => {
        if (event.target === box || event.target.closest("[data-shot-close]")) box.hidden = true;
      });
    }
    const image = box.querySelector("img");
    image.src = url;
    box.hidden = false;
  }

  async function refreshOpenActivity() {
    if (activeView() !== "activity" || !state.summary) return;
    try {
      const payload = await api("/api/station/activity");
      const next = payload.vlm_events || [];
      const previous = (state.summary.vlm_events || []).map((item) => item.id).join(",");
      if (previous === next.map((item) => item.id).join(",")) return;
      state.summary.vlm_events = next;
      if (Array.isArray(payload.activity_events)) state.summary.activity_events = payload.activity_events;
      renderPage("activity");
    } catch (error) {
      console.error("Activity refresh failed", error);
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    document.addEventListener("click", (event) => {
      const shot = event.target.closest("[data-activity-shot]");
      if (!shot) return;
      event.preventDefault();
      openActivityShot(shot.getAttribute("data-activity-shot"));
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const box = document.getElementById("activityShotLightbox");
      if (box) box.hidden = true;
    });
    window.setInterval(refreshOpenActivity, 8000);
    bindNotifications();
    bindAccountMenu();
    bindAutomationExamples();
    tickClock();
    loadPage(activeView());
    connectLive();
    window.addEventListener("station:refresh", refresh);
    state.snapshotTimer = window.setInterval(refreshSnapshots, 6000);
    window.setInterval(tickClock, 1000);
    window.addEventListener("resize", alignActivitySidebar);
  });
})();
