const state = {
  view: "dashboard",
  filter: "all",
  search: "",
  activityFilter: "all",
  activitySeverity: "",
  activitySearch: "",
  areaFilter: "all",
  selectedAreaDevice: null,
  selectedControlDevice: null,
  dashboardFilter: "all",
  dashboardEditing: false,
  wizardStep: 1,
  wizardProtocol: null,
  wizardPairingMode: "classic",
  wizardPairing: false,
  wizardProfileReady: false,
  wizardTimer: null,
  matterStatusTimer: null,
  wizardPollTimer: null,
  wizardJobId: null,
  wizardJobStatus: null,
  wizardJob: null,
  toastTimer: null,
};

const viewLabels = {
  overview: "Home",
  dashboard: "Dashboard",
  activity: "Activity",
  devices: "Devices",
  automations: "Automations",
  live: "Live view",
  playback: "Playback",
  settings: "System settings",
  account: "Account & access",
};

const themePresets = {
  living: { name: "Living" },
  minimalist: { name: "Minimalist" },
  sage: { name: "Sage" },
  night: { name: "Night" },
};
const THEME_STORAGE_KEY = "xthings-station-theme";
const CUSTOM_THEME_STORAGE_KEY = "xthings-station-custom-theme";
const riskEventCatalog = [
  {
    id: "vlm-back-gate",
    minutesAgo: 2,
    severity: "critical",
    severityLabel: "High risk",
    type: "VLM",
    icon: "◉",
    time: "12:42",
    age: "2 min ago",
    source: "Back garden camera",
    deviceName: "Anviz cam-02",
    title: "Person at back gate",
    cardDetail: "VLM perimeter risk · 92% confidence",
    aiResult: "Possible perimeter intrusion",
    aiConfidence: "92%",
    snapshotUrl: "assets/vlm-back-gate-event.jpg",
    snapshotAlt: "Camera event snapshot for the person detected near the back gate",
    summary: "The vision model classified a person near the back gate as a possible perimeter intrusion. No matching household member was recognized.",
    facts: [["Detected", "Today, 12:42"], ["Camera", "Anviz cam-02"], ["Zone", "Back gate"], ["Confidence", "92%"]],
    recommendation: "Open the live camera and confirm whether this is an expected visitor.",
  },
  {
    id: "lock-failed-attempts",
    minutesAgo: 13,
    severity: "critical",
    severityLabel: "Security",
    type: "Security",
    icon: "⌂",
    time: "12:31",
    age: "13 min ago",
    source: "Front door lock",
    deviceName: "Front door lock",
    title: "3 unlock attempts blocked",
    cardDetail: "Repeated PIN failures · access denied",
    evidenceLabel: "Attempts",
    evidenceValue: "3 in 5 min",
    summary: "Three incorrect access codes were entered within five minutes. The lock rejected every attempt and remains secure.",
    facts: [["Detected", "Today, 12:31"], ["Device", "Front door lock"], ["Attempts", "3"], ["Current state", "Locked"]],
    recommendation: "Review the door lock activity and confirm that no household member needs access.",
  },
  {
    id: "co2-high",
    minutesAgo: 24,
    severity: "warning",
    severityLabel: "Sensor",
    type: "Sensors",
    icon: "≈",
    time: "12:20",
    age: "24 min ago",
    source: "Bedroom wing · Climate Station",
    deviceName: "Climate Station",
    title: "CO₂ above threshold",
    cardDetail: "1,480 ppm · target below 1,000",
    evidenceLabel: "CO₂ reading",
    evidenceValue: "1,480 ppm",
    summary: "Carbon dioxide stayed above the configured comfort threshold. The room may need ventilation before it becomes uncomfortable.",
    facts: [["Detected", "Today, 12:20"], ["Reading", "1,480 ppm"], ["Threshold", "1,000 ppm"], ["Room", "Bedroom wing"]],
    recommendation: "Check the ventilation or open a window, then confirm that the reading falls.",
  },
  {
    id: "humidity-high",
    minutesAgo: 36,
    severity: "info",
    severityLabel: "Sensor",
    type: "Sensors",
    icon: "◌",
    time: "12:08",
    age: "36 min ago",
    source: "Laundry room sensor",
    deviceName: "Laundry sensor",
    title: "Humidity above range",
    cardDetail: "82% RH · threshold 70%",
    evidenceLabel: "Humidity",
    evidenceValue: "82% RH",
    summary: "Relative humidity has remained above the configured laundry room threshold for twelve minutes.",
    facts: [["Detected", "Today, 12:08"], ["Reading", "82% RH"], ["Threshold", "70% RH"], ["Room", "Laundry"]],
    recommendation: "Check the room for dampness and confirm that the extractor or dehumidifier is running.",
  },
  {
    id: "automation-failed",
    minutesAgo: 51,
    severity: "warning",
    severityLabel: "Automation",
    type: "Automation",
    icon: "⌘",
    time: "11:51",
    age: "51 min ago",
    source: "Garden watering",
    deviceName: "Garden watering",
    title: "Automation failed",
    cardDetail: "Valve did not confirm state",
    evidenceLabel: "Result",
    evidenceValue: "No confirmation",
    summary: "The watering automation sent the open command twice, but the Z-Wave valve did not confirm that it changed state.",
    facts: [["Detected", "Today, 11:51"], ["Automation", "Garden watering"], ["Attempts", "2"], ["Result", "No state confirmation"]],
    recommendation: "Check the valve power and radio range, then retry the automation.",
  },
  {
    id: "battery-low",
    minutesAgo: 65,
    severity: "warning",
    severityLabel: "Device health",
    type: "Devices",
    icon: "⌁",
    time: "11:37",
    age: "1 hr ago",
    source: "Laundry leak sensor",
    deviceName: "Leak sensor",
    title: "Battery nearly empty",
    cardDetail: "14% remaining · replace soon",
    evidenceLabel: "Battery",
    evidenceValue: "14%",
    summary: "The leak sensor is still reporting, but its battery is below the replacement threshold.",
    facts: [["Detected", "Today, 11:37"], ["Battery", "14%"], ["Protocol", "Z-Wave 700"], ["Status", "Reporting"]],
    recommendation: "Replace the battery soon so leak monitoring remains available.",
  },
  {
    id: "temperature-high",
    minutesAgo: 78,
    severity: "warning",
    severityLabel: "Sensor",
    type: "Sensors",
    icon: "↗",
    time: "11:24",
    age: "1 hr ago",
    source: "Utility room sensor",
    deviceName: "Utility sensor",
    title: "Temperature above range",
    cardDetail: "36.8°C · threshold 32°C",
    evidenceLabel: "Temperature",
    evidenceValue: "36.8°C",
    summary: "The utility room temperature is above its configured safe range and has continued to rise.",
    facts: [["Detected", "Today, 11:24"], ["Reading", "36.8°C"], ["Threshold", "32°C"], ["Room", "Utility room"]],
    recommendation: "Check nearby appliances and the room ventilation before the temperature rises further.",
  },
];
const riskEventStore = Object.fromEntries(riskEventCatalog.map((event) => [event.id, event]));
let activeRiskEventId = null;
let lastRiskTrigger = null;
const customThemeVariables = [
  "--page",
  "--surface",
  "--surface-muted",
  "--surface-hover",
  "--text",
  "--muted",
  "--primary",
  "--primary-soft",
  "--border",
  "--border-strong",
  "--radius",
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#039;",
})[character]);

async function stationApi(path, options = {}) {
  const response = await fetch(path, { cache: "no-store", ...options });
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok) throw new Error(payload.error || `${path} returned ${response.status}`);
  return payload;
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function riskEventMedia(event) {
  const liveMedia = window.stationRiskEventMedia?.[event.id] || {};
  const snapshotUrl = liveMedia.snapshotUrl || event.snapshotUrl || "";
  return {
    deviceName: liveMedia.deviceName || event.deviceName || event.source,
    snapshotUrl: snapshotUrl ? `${snapshotUrl.split("?")[0]}?t=${Date.now()}` : "",
    snapshotAlt: event.snapshotAlt || `Event snapshot from ${liveMedia.deviceName || event.deviceName || event.source}`,
  };
}

function riskCardMarkup(event) {
  const media = riskEventMedia(event);
  const hasSnapshot = Boolean(media.snapshotUrl);
  const aiAnalysis = event.aiResult
    ? `AI analysis: ${event.aiResult}${event.aiConfidence ? `, ${event.aiConfidence} confidence` : ""}.`
    : "";
  const evidence = hasSnapshot
    ? `<span class="risk-event-card-evidence has-image">
        <img src="${escapeHtml(media.snapshotUrl)}" alt="${escapeHtml(media.snapshotAlt)}" loading="eager" decoding="async" data-risk-snapshot />
        <span class="risk-event-card-evidence-fallback" hidden aria-hidden="true"><span>${escapeHtml(event.icon)}</span><strong>Snapshot unavailable</strong></span>
        <span class="risk-event-card-evidence-shade" aria-hidden="true"></span>
        <span class="risk-event-card-capture-label">Event capture</span>
        ${event.aiConfidence ? `<span class="risk-event-card-confidence">AI ${escapeHtml(event.aiConfidence)}</span>` : ""}
      </span>`
    : `<span class="risk-event-card-evidence">
        <span class="risk-event-card-evidence-icon" aria-hidden="true">${escapeHtml(event.icon)}</span>
        <span class="risk-event-card-evidence-copy"><small>${escapeHtml(event.evidenceLabel || "Reading")}</small><strong>${escapeHtml(event.evidenceValue || event.cardDetail)}</strong></span>
      </span>`;
  const analysis = event.aiResult
    ? `<span class="risk-event-card-ai-analysis"><span>AI ANALYSIS</span><strong>${escapeHtml(event.aiResult)}</strong></span>`
    : `<span class="risk-event-card-analysis"><span>DETAIL</span><strong>${escapeHtml(event.cardDetail)}</strong></span>`;
  return `
    <button class="risk-event-card ${escapeHtml(event.severity)} ${hasSnapshot ? "has-event-image" : ""}" data-risk-event-id="${escapeHtml(event.id)}" type="button" aria-label="${escapeHtml(`${event.title}. ${media.deviceName}. ${aiAnalysis || event.cardDetail}. ${event.age}. Open details.`)}">
      <span class="risk-event-card-top">
        <span class="risk-event-card-icon" aria-hidden="true">${escapeHtml(event.icon)}</span>
        <span class="risk-event-card-meta"><span>${escapeHtml(event.severityLabel)}</span><time>${escapeHtml(event.time)}</time></span>
      </span>
      ${evidence}
      <span class="risk-event-card-device"><span aria-hidden="true">${escapeHtml(event.icon)}</span><strong>${escapeHtml(media.deviceName)}</strong></span>
      ${analysis}
      <span class="risk-event-card-foot"><span>${escapeHtml(event.age)}</span><span>View ↗</span></span>
    </button>`;
}

function renderRiskEventRail(serviceEvents = []) {
  serviceEvents.forEach((event) => {
    if (event?.id) riskEventStore[event.id] = event;
  });
  const events = [...serviceEvents]
    .sort((a, b) => (a.railOrder ?? 1000 + (a.minutesAgo ?? 0)) - (b.railOrder ?? 1000 + (b.minutesAgo ?? 0)));
  const rail = $("#riskEventRail");
  if (rail) rail.innerHTML = events.map(riskCardMarkup).join("");
  rail?.querySelectorAll("[data-risk-snapshot]").forEach((image) => {
    const showFallback = () => {
      image.hidden = true;
      const fallback = image.parentElement?.querySelector(".risk-event-card-evidence-fallback");
      if (fallback) fallback.hidden = false;
    };
    image.addEventListener("error", showFallback, { once: true });
    if (image.complete && image.naturalWidth === 0) showFallback();
  });
  $("#riskEventCount")?.replaceChildren(document.createTextNode(`${events.length} open event${events.length === 1 ? "" : "s"}`));
  return events;
}

function openRiskEventDetail(eventId) {
  const event = riskEventStore[eventId];
  if (!event) return;
  const media = riskEventMedia(event);
  activeRiskEventId = eventId;
  const modal = $("#riskEventModal");
  const card = $(`[data-risk-event-id="${CSS.escape(eventId)}"]`);
  modal.dataset.severity = event.severity;
  $("#riskEventModalIcon").textContent = event.icon;
  $("#riskEventModalSeverity").textContent = event.severityLabel;
  $("#riskEventModalTitle").textContent = event.title;
  $("#riskEventModalMeta").textContent = `${event.source} · ${event.age}`;
  $("#riskEventModalSummary").textContent = event.summary;
  $("#riskEventModalRecommendation").textContent = event.recommendation;
  $("#riskEventModalFacts").innerHTML = event.facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
  const mediaElement = $("#riskEventModalMedia");
  if (mediaElement) {
    mediaElement.hidden = !media.snapshotUrl;
    mediaElement.innerHTML = media.snapshotUrl
      ? `<img src="${escapeHtml(media.snapshotUrl)}" alt="${escapeHtml(media.snapshotAlt)}" decoding="async" />
         <span class="risk-event-modal-media-label">EVENT SNAPSHOT · ${escapeHtml(media.deviceName)}</span>`
      : "";
  }
  const aiElement = $("#riskEventModalAI");
  if (aiElement) {
    aiElement.hidden = !event.aiResult;
    aiElement.innerHTML = event.aiResult
      ? `<span>AI ANALYSIS</span><strong>${escapeHtml(event.aiResult)}</strong><b>${escapeHtml(event.aiConfidence || "")}</b>`
      : "";
  }
  lastRiskTrigger = card;
  openModal("#riskEventModal");
  requestAnimationFrame(() => modal.querySelector(".modal-close")?.focus());
  card?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function bindRiskEvents() {
  renderRiskEventRail(window.stationServiceRiskEvents || []);
  const rail = $("#riskEventRail");
  if (!rail) return;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startScroll = 0;
  let capturedPointer = null;

  rail.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    startScroll = rail.scrollLeft;
    rail.classList.add("is-dragging");
  });

  rail.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const distance = event.clientX - startX;
    if (Math.abs(distance) > 4) {
      moved = true;
      rail.scrollLeft = startScroll - distance;
      if (capturedPointer === null) {
        capturedPointer = event.pointerId;
        rail.setPointerCapture(event.pointerId);
      }
    }
  });

  const stopDragging = () => {
    if (!dragging) return;
    dragging = false;
    rail.classList.remove("is-dragging");
    if (capturedPointer !== null && rail.hasPointerCapture(capturedPointer)) {
      rail.releasePointerCapture(capturedPointer);
    }
    capturedPointer = null;
    if (moved) {
      rail.dataset.suppressClick = "true";
      window.setTimeout(() => { delete rail.dataset.suppressClick; }, 120);
    }
  };

  rail.addEventListener("pointerup", stopDragging);
  rail.addEventListener("pointercancel", stopDragging);

  document.addEventListener("click", (event) => {
    const card = event.target.closest("[data-risk-event-id]");
    if (!card) return;
    if (rail.dataset.suppressClick === "true") {
      event.preventDefault();
      return;
    }
    openRiskEventDetail(card.dataset.riskEventId);
  });

  $("#reviewRiskEvent")?.addEventListener("click", () => {
    const event = riskEventStore[activeRiskEventId];
    const availableFilters = $$("[data-activity-filter]").map((button) => button.dataset.activityFilter);
    closeModal($("#riskEventModal"));
    state.activityFilter = availableFilters.includes(event?.type) ? event.type : "needs-attention";
    showView("activity");
    applyActivityFilters();
    showToast(`Showing ${event?.title || "risk event"} in Activity`);
  });
}

window.renderStationRiskEvents = renderRiskEventRail;

function openTabletNav() {
  document.body.classList.add("nav-open");
  $("#openTabletNav")?.setAttribute("aria-expanded", "true");
}

function closeTabletNav() {
  document.body.classList.remove("nav-open");
  $("#openTabletNav")?.setAttribute("aria-expanded", "false");
}

function readStoredJson(key, fallback = null) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredValue(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Theme persistence is optional when storage is unavailable.
  }
}

function isSafeCssColor(value) {
  if (typeof value !== "string" || value.length > 80) return false;
  if (window.CSS?.supports) return CSS.supports("color", value);
  return /^#[0-9a-f]{3,8}$/i.test(value) || /^(rgb|hsl|oklch)\(/i.test(value);
}

function normalizeCustomTheme(value) {
  if (!value || typeof value !== "object" || !value.tokens || typeof value.tokens !== "object") return null;
  const tokens = {};
  ["page", "surface", "surfaceMuted", "text", "muted", "primary", "accent"].forEach((key) => {
    if (value.tokens[key] !== undefined) {
      if (!isSafeCssColor(value.tokens[key])) throw new Error(`${key} is not a valid color`);
      tokens[key] = value.tokens[key];
    }
  });
  ["page", "surface", "text", "primary"].forEach((key) => {
    if (!tokens[key]) throw new Error(`${key} is required`);
  });
  const radius = value.tokens.radius;
  if (radius !== undefined && (typeof radius !== "string" || !/^\d+(?:\.\d+)?(?:px|rem)$/.test(radius))) {
    throw new Error("radius must be a px or rem value");
  }
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim().slice(0, 40) : "Custom theme";
  return { name, tokens: { ...tokens, ...(radius ? { radius } : {}) } };
}

function customTheme() {
  return readStoredJson(CUSTOM_THEME_STORAGE_KEY);
}

function updateThemeUi(themeId, theme) {
  const currentTheme = theme || customTheme();
  const resolvedId = themeId === "custom" && !currentTheme ? "living" : themeId;
  const name = resolvedId === "custom" ? currentTheme?.name || "Custom" : themePresets[resolvedId]?.name || "Living";
  const themeLabel = $("#activeThemeName");
  if (themeLabel) themeLabel.textContent = name;
  $$("[data-theme-choice]").forEach((button) => {
    const selected = button.dataset.themeChoice === resolvedId;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  const customChoice = $("#customThemeChoice");
  if (customChoice) customChoice.hidden = !currentTheme;
  const deleteButton = $("#deleteCustomTheme");
  if (deleteButton) deleteButton.hidden = !currentTheme;
  if (currentTheme) {
    $("#customThemeName").textContent = currentTheme.name;
    const preview = customChoice?.querySelector(".theme-preview-custom");
    if (preview) {
      preview.style.setProperty("--custom-page", currentTheme.tokens.page);
      preview.style.setProperty("--custom-surface", currentTheme.tokens.surface);
      preview.style.setProperty("--custom-primary", currentTheme.tokens.primary);
    }
  }
}

function applyTheme(themeId, options = {}) {
  const storedCustom = customTheme();
  const resolvedId = themeId === "custom" && !storedCustom ? "living" : themeId;
  const root = document.documentElement;
  customThemeVariables.forEach((property) => root.style.removeProperty(property));
  root.dataset.theme = resolvedId;
  if (resolvedId === "custom" && storedCustom) {
    const tokens = storedCustom.tokens;
    root.style.setProperty("--page", tokens.page);
    root.style.setProperty("--surface", tokens.surface);
    root.style.setProperty("--surface-muted", tokens.surfaceMuted || `color-mix(in srgb, ${tokens.surface} 82%, ${tokens.text} 18%)`);
    root.style.setProperty("--surface-hover", tokens.surface);
    root.style.setProperty("--text", tokens.text);
    root.style.setProperty("--muted", tokens.muted || `color-mix(in srgb, ${tokens.text} 58%, ${tokens.surface})`);
    root.style.setProperty("--primary", tokens.primary);
    root.style.setProperty("--primary-soft", `color-mix(in srgb, ${tokens.primary} 12%, transparent)`);
    root.style.setProperty("--border", `color-mix(in srgb, ${tokens.text} 12%, transparent)`);
    root.style.setProperty("--border-strong", `color-mix(in srgb, ${tokens.text} 22%, transparent)`);
    root.style.setProperty("--radius", tokens.radius || "20px");
  }
  if (options.persist !== false) writeStoredValue(THEME_STORAGE_KEY, resolvedId);
  updateThemeUi(resolvedId, storedCustom);
}

function installCustomTheme(theme, options = {}) {
  writeStoredValue(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(theme));
  updateThemeUi("custom", theme);
  if (options.activate !== false) applyTheme("custom");
}

function initTheme() {
  const storedCustom = customTheme();
  if (storedCustom) {
    try {
      installCustomTheme(normalizeCustomTheme(storedCustom), { activate: false });
    } catch {
      writeStoredValue(CUSTOM_THEME_STORAGE_KEY, null);
    }
  }
  const storedTheme = (() => {
    try { return localStorage.getItem(THEME_STORAGE_KEY); } catch { return null; }
  })();
  applyTheme(storedTheme || "living", { persist: false });
}

function bindThemeSystem() {
  $("#themeButton")?.addEventListener("click", () => openModal("#themeModal"));
  $$("[data-theme-choice]").forEach((button) => button.addEventListener("click", () => {
    applyTheme(button.dataset.themeChoice);
    showToast(`${$("#activeThemeName")?.textContent || "Theme"} theme applied`);
  }));
  $("#themeUpload")?.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      try {
        const theme = normalizeCustomTheme(JSON.parse(String(reader.result)));
        if (!theme) throw new Error("Theme file is empty");
        installCustomTheme(theme);
        showToast(`${theme.name} added and applied`);
      } catch (error) {
        showToast(`Theme file rejected: ${error.message}`);
      } finally {
        event.target.value = "";
      }
    });
    reader.addEventListener("error", () => {
      showToast("Theme file could not be read");
      event.target.value = "";
    });
    reader.readAsText(file);
  });
  $("#downloadThemeTemplate")?.addEventListener("click", () => {
    const template = {
      name: "My Home",
      tokens: {
        page: "#f3f0e9",
        surface: "#fffaf2",
        surfaceMuted: "#ebe7de",
        text: "#24231f",
        muted: "#746f65",
        primary: "#176a65",
        radius: "20px",
      },
    };
    const blob = new Blob([`${JSON.stringify(template, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "xthings-station-theme.json";
    anchor.click();
    URL.revokeObjectURL(url);
  });
  $("#deleteCustomTheme")?.addEventListener("click", () => {
    writeStoredValue(CUSTOM_THEME_STORAGE_KEY, null);
    applyTheme("living");
    showToast("Custom theme removed");
  });
}

function showView(view) {
  if (!viewLabels[view]) return;
  state.view = view;
  $$(".view").forEach((section) => section.classList.toggle("active", section.id === `view-${view}`));
  $$(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  $("#breadcrumbLabel").textContent = viewLabels[view];
  if (location.hash !== `#${view}`) history.replaceState(null, "", `#${view}`);
  closeTabletNav();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function filterDevices() {
  const search = state.search.trim().toLowerCase();
  $$(".device-card").forEach((card) => {
    const matchesProtocol = state.filter === "all" || card.dataset.protocol === state.filter;
    const matchesArea = state.areaFilter === "all" || card.dataset.area === state.areaFilter;
    const matchesSearch = !search || card.dataset.search.includes(search);
    card.classList.toggle("hidden", !(matchesProtocol && matchesArea && matchesSearch));
  });
}
window.filterStationDevices = filterDevices;

const controlProfiles = {
  "living-room-ceiling": { name: "Living room ceiling", subtitle: "Living Room · Matter Ceiling Combo", status: "Online", state: "On", power: "68% brightness", primary: "Lighting" },
  "front-door-lock": { name: "Front door lock", subtitle: "Main Entrance · RainMaker Matter Lock", status: "Online", state: "Locked", power: "Battery 92%", primary: "Access control" },
  "heat-pump": { name: "Heat pump", subtitle: "Bedroom Wing · Matter Climate Station", status: "Online", state: "Cooling", power: "1.2 kW", primary: "Climate" },
  "garden-irrigation-valve": { name: "Garden irrigation valve", subtitle: "Back Garden · ZEN17 relay", status: "Online", state: "Closed", power: "Next run tomorrow 06:30", primary: "Water" },
  "back-garden-camera": { name: "Back garden camera", subtitle: "Back Garden · RTSP / ONVIF", status: "Live", state: "Live view ready", power: "1080p · 12 fps", primary: "Video" },
  "laundry-leak-sensor": { name: "Laundry leak sensor", subtitle: "Laundry · Z-Wave 700", status: "Standby", state: "Dry", power: "Battery 76%", primary: "Sensors" },
};

function renderControlPanel(deviceId) {
  if (window.renderStationDeviceControl?.(deviceId)) return;
  const profile = controlProfiles[deviceId] || controlProfiles["living-room-ceiling"];
  $("#controlDeviceTitle").textContent = profile.name;
  $("#controlDeviceSubtitle").textContent = profile.subtitle;
  $("#controlStatusBar").innerHTML = `<span class="control-online"><i></i>${profile.status}</span><span>${profile.state}</span><span>${profile.power}</span><small>Local demo · commands stay on Station</small>`;
  const templates = {
    Lighting: `<div class="control-capability-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>Lighting</h3></div><label class="control-switch"><input type="checkbox" checked><span></span></label></div><div class="control-state-row"><strong>On</strong><span>Ceiling group</span></div><label class="control-range"><span>Brightness <b>68%</b></span><input type="range" min="0" max="100" value="68"></label><label class="control-range"><span>Color temperature <b>3,200 K</b></span><input type="range" min="2200" max="6500" value="3200"></label></section><section class="control-card"><div class="control-card-heading"><div><h3>Quick scenes</h3></div></div><div class="control-button-grid"><button class="selected">Evening</button><button>Bright</button><button>Movie</button><button>All off</button></div></section></div>`,
    "Access control": `<div class="control-capability-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>Lock state</h3></div><span class="state-badge success">Secure</span></div><div class="lock-state"><span>⌂</span><div><strong>Locked</strong><small>Last changed 10:32 · Night security</small></div></div><div class="control-button-grid"><button class="selected">Lock</button><button>Unlock</button></div></section><section class="control-card"><div class="control-card-heading"><div><h3>Door contact</h3></div></div><div class="control-metric"><strong>Closed</strong><span>Contact sensor is reporting secure</span></div><div class="control-fact-row"><span>Failed attempts today</span><b>3 blocked</b></div></section></div>`,
    Climate: `<div class="control-capability-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>Climate</h3></div><span class="state-badge blue">Cooling</span></div><div class="climate-reading"><strong>24.6°</strong><span>Current temperature</span></div><div class="control-setting-grid"><label>Target<input type="number" value="23.5" step="0.5">°C</label><label>Mode<select><option>Cool</option><option>Heat</option><option>Auto</option><option>Off</option></select></label><label>Fan speed<select><option>Auto</option><option>Low</option><option>Medium</option><option>High</option></select></label></div><button class="button button-primary control-apply">Apply settings</button></section><section class="control-card"><div class="control-card-heading"><div><h3>Room metrics</h3></div></div><div class="metric-pair"><div><span>Humidity</span><strong>48%</strong></div><div><span>CO₂</span><strong class="warning-text">1,480 ppm</strong></div><div><span>Power</span><strong>1.2 kW</strong></div><div><span>Fan</span><strong>Auto</strong></div></div></section></div>`,
    Water: `<div class="control-capability-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>Valve</h3></div><label class="control-switch"><input type="checkbox"><span></span></label></div><div class="control-state-row"><strong>Closed</strong><span>Relay 1 · Z-Wave</span></div><div class="control-button-grid"><button>Open valve</button><button class="selected">Close valve</button></div></section><section class="control-card"><div class="control-card-heading"><div><h3>Next watering</h3></div></div><div class="control-metric"><strong>Tomorrow · 06:30</strong><span>12 minute run · raised beds</span></div><button class="button button-secondary control-apply">Edit schedule</button></section></div>`,
    Video: `<div class="control-capability-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>Live preview</h3></div><span class="state-badge success">Live</span></div><div class="control-video-preview"><span>BACK GARDEN · 12:41</span><b>◉</b></div><div class="control-button-grid"><button class="selected" data-view-target="live">Open live view</button><button data-view-target="playback">Playback</button></div></section><section class="control-card"><div class="control-card-heading"><div><h3>Camera details</h3></div></div><div class="control-fact-row"><span>Resolution</span><b>1080p</b></div><div class="control-fact-row"><span>Protocol</span><b>RTSP / ONVIF</b></div><div class="control-fact-row"><span>Motion detection</span><b>Enabled</b></div></section></div>`,
    Sensors: `<div class="control-capability-grid"><section class="control-card primary-control"><div class="control-card-heading"><div><h3>Leak sensor</h3></div><span class="state-badge success">Normal</span></div><div class="sensor-reading"><span>⌁</span><div><strong>Dry</strong><small>No water detected</small></div></div><div class="control-fact-row"><span>Battery</span><b>76%</b></div><button class="button button-secondary control-apply">Run sensor test</button></section><section class="control-card"><div class="control-card-heading"><div><h3>Device health</h3></div></div><div class="metric-pair"><div><span>Last report</span><strong>2 min ago</strong></div><div><span>Signal</span><strong>Good</strong></div><div><span>Firmware</span><strong>1.4.2</strong></div><div><span>Battery</span><strong>76%</strong></div></div></section></div>`,
  };
  $("#controlPanelContent").innerHTML = `${templates[profile.primary]}<section class="control-card control-activity"><div class="control-card-heading"><div><h3>Latest events</h3></div><button class="text-button" data-view-target="activity">View all</button></div><div class="control-activity-row"><span class="activity-marker green"></span><div><strong>${profile.state}</strong><small>State synced from Station</small></div><time>Just now</time></div><div class="control-activity-row"><span class="activity-marker blue"></span><div><strong>Capability profile refreshed</strong><small>Unified control schema</small></div><time>12:38</time></div></section><section class="control-facts"><span>Basic information</span><strong>Room · ${profile.subtitle.split(" · ")[0]}</strong><strong>Protocol · ${profile.subtitle.split(" · ").slice(1).join(" · ")}</strong><strong>Commands execute locally on Station</strong></section>`;
  $$('[data-view-target]', $("#controlPanelContent")).forEach((button) => button.addEventListener("click", () => { closeModal($("#deviceControlModal")); showView(button.dataset.viewTarget); }));
  $$(".control-apply, .control-button-grid button", $("#controlPanelContent")).forEach((button) => button.addEventListener("click", () => showToast(`${profile.name} · ${button.textContent.trim()} sent to Station`)));
}

function areaChoices() {
  return window.stationAreaNames?.length ? window.stationAreaNames : ["Unassigned"];
}

function escapeArea(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
}

function fillAreaSelects(areas = areaChoices()) {
  document.querySelectorAll("#areaSelect, #wizardArea").forEach((select) => {
    const current = select.value;
    select.innerHTML = areas.map((area) => `<option>${escapeArea(area)}</option>`).join("");
    if (areas.includes(current)) select.value = current;
  });
}

function renderAreaManager() {
  const list = $("#areaManagerList");
  if (!list) return;
  list.innerHTML = areaChoices().map((area) => {
    const isDefault = area === (window.stationDefaultArea || areaChoices()[0]);
    const remove = isDefault ? "" : `<button class="area-icon-button danger" type="button" data-delete-area="${escapeArea(area)}" aria-label="Delete room"><i data-lucide="trash-2"></i></button>`;
    return `<div class="area-manager-row"><span>${escapeArea(area)}</span><button class="area-icon-button" type="button" data-rename-area="${escapeArea(area)}" aria-label="Edit room"><i data-lucide="pencil"></i></button>${remove}</div>`;
  }).join("");
  window.lucide?.createIcons({ attrs: { width: "16", height: "16", "stroke-width": "1.75" } });
}

function renderStationAreas(areas, defaultArea) {
  const names = Array.isArray(areas) && areas.length ? areas : areaChoices();
  window.stationAreaNames = names;
  window.stationDefaultArea = defaultArea || window.stationDefaultArea || names[0];
  const row = document.querySelector("#view-devices .area-filter-row");
  const manage = $("#manageAreas");
  if (row) {
    if (!names.includes(state.areaFilter) && state.areaFilter !== "all") state.areaFilter = "all";
    row.querySelectorAll(".area-pill").forEach((button) => button.remove());
    const anchor = manage && row.contains(manage) ? manage : null;
    ["all", ...names].forEach((area) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `area-pill${(area === "all" ? state.areaFilter === "all" : state.areaFilter === area) ? " active" : ""}`;
      button.dataset.areaFilter = area;
      button.innerHTML = area === "all" ? "All rooms <b>0</b>" : escapeArea(area);
      row.insertBefore(button, anchor);
    });
  }
  fillAreaSelects(names);
  if ($("#areasModal") && !$("#areasModal").hidden) renderAreaManager();
}
window.renderStationAreas = renderStationAreas;

async function retargetCatalogAreas(from, to) {
  const jobs = (window.stationDeviceCatalog || []).filter((device) => device.area === from).map((device) => {
    device.area = to;
    return stationApi(`/api/station/devices/${encodeURIComponent(device.id)}/area`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ area: to, name: device.name }),
    });
  });
  if (jobs.length) {
    await Promise.all(jobs);
    window.dispatchEvent(new CustomEvent("station:refresh"));
  }
}

async function mutateAreas(path, body) {
  const result = await stationApi(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  renderStationAreas(result.areas, result.default_area);
  window.dispatchEvent(new CustomEvent("station:refresh"));
  return result;
}

function bindDeviceAreas() {
  document.querySelector("#view-devices .area-filter-row")?.addEventListener("click", (event) => {
    const button = event.target.closest(".area-pill");
    if (!button) return;
    state.areaFilter = button.dataset.areaFilter;
    $$(".area-pill").forEach((pill) => pill.classList.toggle("active", pill === button));
    filterDevices();
  });
  document.addEventListener("click", (event) => {
    const areaButton = event.target.closest(".area-change");
    if (areaButton) {
      state.selectedAreaDevice = areaButton.dataset.areaDevice;
      const card = $(`[data-device-id="${state.selectedAreaDevice}"]`);
      $("#areaDeviceName").textContent = card?.querySelector("h3")?.textContent || "Device";
      $("#areaSelect").value = card?.dataset.area || "Unassigned";
      openModal("#areaModal");
    }

    const controlButton = event.target.closest("[data-control-device]");
    if (controlButton) {
      state.selectedControlDevice = controlButton.dataset.controlDevice;
      renderControlPanel(state.selectedControlDevice);
      openModal("#deviceControlModal");
    }
  });
  $("#manageAreas")?.addEventListener("click", () => {
    renderAreaManager();
    openModal("#areasModal");
  });
  let editingRoomName = null;
  const openRoomDialog = (name = null) => {
    editingRoomName = name;
    const title = $("#roomNameTitle");
    const input = $("#roomNameInput");
    const submit = $("#roomNameSubmit");
    if (title) title.textContent = name ? "Edit room" : "Add room";
    if (submit) submit.textContent = name ? "Save" : "Add";
    if (input) input.value = name || "";
    openModal("#roomNameModal");
    input?.focus();
  };
  $("#showAddRoom")?.addEventListener("click", () => openRoomDialog());
  $("#roomNameForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $("#roomNameInput");
    const name = input?.value.trim() || "";
    if (!name) return;
    try {
      if (editingRoomName) {
        await mutateAreas("/api/station/areas/rename", { from: editingRoomName, to: name });
        await retargetCatalogAreas(editingRoomName, name);
        showToast("Room renamed");
      } else {
        await mutateAreas("/api/station/areas", { name });
        showToast("Room added");
      }
      closeModal($("#roomNameModal"));
    } catch (error) {
      showToast(error.message || (editingRoomName ? "Room was not saved" : "Room was not added"));
    }
  });
  $("#areaManagerList")?.addEventListener("click", async (event) => {
    const rename = event.target.closest("[data-rename-area]");
    const remove = event.target.closest("[data-delete-area]");
    try {
      if (rename) {
        openRoomDialog(rename.dataset.renameArea || "");
        return;
      }
      if (remove) {
        const previous = remove.dataset.deleteArea;
        await mutateAreas("/api/station/areas/delete", { name: previous });
        await retargetCatalogAreas(previous, "Unassigned");
        showToast("Room removed");
      }
    } catch (error) {
      showToast(error.message || "Room was not saved");
    }
  });
  $("#saveAreaAssignment")?.addEventListener("click", async () => {
    const deviceId = state.selectedAreaDevice;
    const area = $("#areaSelect").value;
    if (!deviceId) return closeModal($("#areaModal"));
    try {
      await stationApi(`/api/station/devices/${encodeURIComponent(deviceId)}/area`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area }),
      });
      closeModal($("#areaModal"));
      window.dispatchEvent(new CustomEvent("station:refresh"));
      showToast(`Moved to ${area}`);
    } catch (error) {
      showToast(error.message || "Room was not saved");
    }
  });
}

function updateDashboardCount() {
  const count = $$(".overview-device-tile").filter((tile) => !tile.hidden).length;
  $("#dashboardCount").textContent = `${count} control${count === 1 ? "" : "s"}`;
}

function applyDashboardAreaFilter() {
  $$(".overview-device-tile").forEach((tile) => {
    const matches = state.dashboardFilter === "all" || tile.dataset.dashboardArea === state.dashboardFilter;
    tile.classList.toggle("filtered-out", !matches);
  });
  $$(".dashboard-area-tabs [data-dashboard-area]").forEach((button) => {
    button.classList.toggle("selected", button.dataset.dashboardArea === state.dashboardFilter);
  });
}

function openControlForDevice(deviceId) {
  state.selectedControlDevice = deviceId;
  renderControlPanel(deviceId);
  openModal("#deviceControlModal");
}

function bindOverviewDashboard() {
  $("#editDashboard")?.addEventListener("click", () => {
    state.dashboardEditing = !state.dashboardEditing;
    $("#overviewControlBoard").classList.toggle("editing", state.dashboardEditing);
    $("#editDashboard").textContent = state.dashboardEditing ? "Done editing" : "Edit dashboard";
    showToast(state.dashboardEditing ? "Dashboard editing enabled · remove tiles or add a control" : "Overview dashboard saved to Station");
  });

  $$(".dashboard-area-tabs [data-dashboard-area]").forEach((button) => button.addEventListener("click", () => {
    state.dashboardFilter = button.dataset.dashboardArea;
    applyDashboardAreaFilter();
  }));

  $("#addOverviewDevice")?.addEventListener("click", () => {
    $$('input[name="dashboardDevice"]').forEach((input) => { input.checked = false; });
    openModal("#dashboardPickerModal");
  });

  $("#confirmDashboardDevice")?.addEventListener("click", () => {
    const selected = $('input[name="dashboardDevice"]:checked');
    if (!selected) return showToast("Choose a device to add to Overview");
    const deviceId = selected.value;
    const tile = $(`[data-dashboard-device="${deviceId}"]`);
    if (!tile) return;
    tile.hidden = false;
    state.dashboardFilter = "all";
    applyDashboardAreaFilter();
    updateDashboardCount();
    closeModal($("#dashboardPickerModal"));
    showToast(`${tile.querySelector(".overview-tile-identity strong")?.textContent || "Device"} added to Overview`);
  });

  $("#overviewControlGrid")?.addEventListener("click", (event) => {
    const removeButton = event.target.closest("[data-remove-dashboard]");
    if (removeButton) {
      const tile = removeButton.closest(".overview-device-tile");
      tile.hidden = true;
      updateDashboardCount();
      showToast("Control removed · use Add control to restore it");
      return;
    }

    const toggle = event.target.closest("[data-overview-toggle]");
    if (toggle) {
      const isOn = toggle.classList.toggle("on");
      const tile = toggle.closest(".overview-device-tile");
      toggle.setAttribute("aria-pressed", String(isOn));
      toggle.setAttribute("aria-label", `${isOn ? "Turn off" : "Turn on"} ${toggle.dataset.overviewToggle}`);
      const reading = tile.querySelector(".overview-light-state");
      if (reading) reading.textContent = isOn ? `${tile.querySelector("[data-overview-range]")?.value || 68}%` : "Off";
      showToast(`${toggle.dataset.overviewToggle} turned ${isOn ? "on" : "off"}`);
      return;
    }

    const temperatureButton = event.target.closest("[data-temperature-step]");
    if (temperatureButton) {
      const reading = $("[data-overview-temperature]");
      const next = Math.min(30, Math.max(16, Number.parseFloat(reading.textContent) + Number(temperatureButton.dataset.temperatureStep)));
      reading.textContent = `${next.toFixed(1)}°`;
      showToast(`Heat pump target set to ${next.toFixed(1)}°C`);
      return;
    }

    const climateMode = event.target.closest("[data-climate-mode]");
    if (climateMode) {
      $$("[data-climate-mode]").forEach((button) => button.classList.toggle("selected", button === climateMode));
      const badge = climateMode.closest(".climate-tile").querySelector(".tile-state-pill");
      badge.textContent = climateMode.textContent === "Cool" ? "Cooling" : climateMode.textContent;
      showToast(`Heat pump mode changed to ${climateMode.textContent}`);
      return;
    }

    const lockButton = event.target.closest("[data-lock-action]");
    if (lockButton) {
      const tile = lockButton.closest(".lock-tile");
      const isLocked = tile.querySelector("[data-lock-state]").textContent === "Locked";
      tile.querySelector("[data-lock-state]").textContent = isLocked ? "Unlocked" : "Locked";
      lockButton.textContent = isLocked ? "Lock" : "Unlock";
      tile.querySelector("[data-lock-symbol]").textContent = isLocked ? "⌑" : "⌂";
      tile.querySelector(".tile-state-pill").textContent = isLocked ? "Open" : "Secure";
      tile.querySelector("[data-lock-symbol]").style.background = isLocked ? "#fff0dc" : "#e7f6ed";
      tile.querySelector("[data-lock-symbol]").style.color = isLocked ? "var(--orange)" : "var(--success)";
      showToast(`Front door ${isLocked ? "unlocked" : "locked"}`);
      return;
    }

    const valveButton = event.target.closest("[data-valve-toggle]");
    if (valveButton) {
      const tile = valveButton.closest(".valve-tile");
      const label = tile.querySelector(".overview-valve-visual strong");
      const opening = label.textContent !== "Open";
      label.textContent = opening ? "Open" : "Closed";
      valveButton.textContent = opening ? "Close valve now" : "Open valve for 12 min";
      tile.querySelector(".tile-state-pill").textContent = opening ? "Open" : "Closed";
      tile.querySelector(".valve-ring i").style.transform = opening ? "rotate(35deg)" : "rotate(-35deg)";
      showToast(`Garden irrigation valve ${opening ? "opened" : "closed"}`);
      return;
    }

    const openControl = event.target.closest("[data-overview-control]");
    if (openControl) openControlForDevice(openControl.dataset.overviewControl);
  });

  $("#overviewControlGrid")?.addEventListener("input", (event) => {
    const range = event.target.closest("[data-overview-range]");
    if (!range) return;
    const tile = range.closest(".overview-device-tile");
    const reading = tile.querySelector(".overview-light-state");
    const toggle = tile.querySelector("[data-overview-toggle]");
    if (toggle.classList.contains("on")) reading.textContent = `${range.value}%`;
  });

  applyDashboardAreaFilter();
  updateDashboardCount();
}

const wizardDeviceProfiles = {
  Light: { primary: "Lighting", thumb: "light-thumb", icon: "☼", label: "Lighting", capabilities: ["On / Off", "Level Control", "Color Temperature"] },
  Lock: { primary: "Access control", thumb: "lock-thumb", icon: "⌂", label: "Access control", capabilities: ["Lock State", "Door Contact", "Battery"] },
  Thermostat: { primary: "Climate", thumb: "climate-thumb", icon: "≈", label: "Climate", capabilities: ["Thermostat", "Temperature", "Fan Control"] },
  Sensor: { primary: "Sensors", thumb: "sensor-thumb", icon: "⌁", label: "Sensors", capabilities: ["Measurement", "Battery", "Device Health"] },
};

function setWizardStep(step) {
  state.wizardStep = step;
  $$("[data-wizard-step]").forEach((panel) => {
    panel.hidden = Number(panel.dataset.wizardStep) !== step;
  });
  $$("#wizardProgress > div").forEach((item, index) => item.classList.toggle("active", index < Math.min(step, 3)));
  $("#wizardBack").textContent = step === 1 || step === 4 ? "Cancel" : "Back";
}

function resetDeviceWizard() {
  clearTimeout(state.wizardTimer);
  clearTimeout(state.matterStatusTimer);
  clearTimeout(state.wizardPollTimer);
  state.wizardProtocol = null;
  state.wizardPairingMode = "classic";
  state.wizardPairing = false;
  state.wizardProfileReady = false;
  state.matterStatusTimer = null;
  state.wizardStep = 1;
  state.wizardPollTimer = null;
  state.wizardJobId = null;
  state.wizardJobStatus = null;
  state.wizardJob = null;
  $("#wizardTitle").textContent = "Add a device";
  $("#wizardNext").textContent = "Continue";
  $("#wizardNext").disabled = true;
  $("#wizardBack").disabled = false;
  $$(".protocol-choice").forEach((button) => button.classList.remove("selected"));
  setWizardStep(1);
}

function openDeviceWizard() {
  resetDeviceWizard();
  openModal("#addDeviceModal");
}

function protocolPairMarkup(protocol) {
  const areaOptions = areaChoices().map((area) => `<option>${escapeArea(area)}</option>`).join("");
  const deviceTypes = ["Light", "Lock", "Thermostat", "Sensor"].map((type) => `<option>${type}</option>`).join("");
  if (protocol === "Matter") {
    return `<div class="pair-workspace">
      <div class="pair-visual matter-pair"><div class="qr-preview" aria-label="Matter pairing QR code"><i></i><i></i><i></i></div><strong>Scan the Matter QR code</strong><span>Or enter the 11-digit setup code printed on the device.</span></div>
      <div class="pair-fields"><h3>Add a Matter device</h3>
        <div class="pair-status"><span>✓</span><div><strong>Matter controller ready</strong><small>Ready to commission · Home Lab Station</small></div></div>
         <label class="pair-field">Manual pairing code<input class="pair-code-field" id="wizardPairingCode" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="11-digit setup code" /></label>
        <div class="pair-field-grid"><label class="pair-field">Device name<input id="wizardDeviceName" value="New Matter light" /></label><label class="pair-field">Room<select id="wizardArea">${areaOptions}</select></label></div>
        <label class="pair-field">Device type<select id="wizardDeviceType">${deviceTypes}</select></label>
      </div></div>`;
  }
  return `<div class="pair-workspace">
    <div class="pair-visual zwave"><div class="pair-device-illustration">Z</div><strong>Add a Z-Wave device</strong><span>Use SmartStart when the product label has a QR code. Use classic inclusion when it has a pairing button.</span></div>
    <div class="pair-fields"><h3>Add a Z-Wave device</h3>
      <div class="pair-status"><span>✓</span><div><strong>Z-Wave controller ready</strong><small>S2 security available</small></div></div>
      <div class="pair-mode-switch" role="tablist" aria-label="Z-Wave pairing method">
        <button class="selected" type="button" role="tab" aria-selected="true" data-pair-mode="classic">Classic / S2</button>
        <button type="button" role="tab" aria-selected="false" data-pair-mode="smart_start">SmartStart QR</button>
      </div>
      <div data-pair-method-panel="classic">
        <label class="pair-field">Inclusion security<select id="wizardSecurity"><option value="s2">Recommended · S2 with S0 fallback</option><option value="s0">Security S0 legacy</option><option value="insecure">No security</option></select></label>
      </div>
      <div data-pair-method-panel="smart_start" hidden>
        <label class="pair-field">Full SmartStart QR payload<textarea class="pair-code-field" id="wizardSmartStartQr" rows="3" autocomplete="off" spellcheck="false" placeholder="Starts with 90…"></textarea></label>
      </div>
      <div class="pair-field-grid"><label class="pair-field">Device name<input id="wizardDeviceName" value="New Z-Wave device" /></label><label class="pair-field">Room<select id="wizardArea">${areaOptions}</select></label></div>
      <label class="pair-field">Expected device type<select id="wizardDeviceType">${deviceTypes}</select></label>
      <div class="wizard-note"><span>i</span><p id="wizardPairingHelp">Put the device into normal S2 inclusion mode after Station starts listening.</p><button class="wizard-link-button" id="wizardStartExclusion" type="button">Device came from another controller? Clear its old network pairing</button></div>
    </div></div>`;
}

function renderWizardPairStep() {
  $("#wizardPairStep").innerHTML = protocolPairMarkup(state.wizardProtocol);
  $("#wizardTitle").textContent = state.wizardProtocol === "Matter" ? "Pair a Matter device" : "Include a Z-Wave device";
  setWizardStep(2);
  $("#wizardNext").textContent = state.wizardProtocol === "Matter" ? "Commission device" : "Start inclusion";
  $("#wizardNext").disabled = false;
  $("#wizardStartExclusion")?.addEventListener("click", renderWizardExclusionPairing);
  $$("[data-pair-mode]").forEach((button) => button.addEventListener("click", () => {
    state.wizardPairingMode = button.dataset.pairMode;
    $$("[data-pair-mode]").forEach((choice) => {
      const selected = choice === button;
      choice.classList.toggle("selected", selected);
      choice.setAttribute("aria-selected", String(selected));
    });
    $$("[data-pair-method-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.pairMethodPanel !== state.wizardPairingMode;
    });
    const smartStart = state.wizardPairingMode === "smart_start";
    $("#wizardNext").textContent = smartStart ? "Register SmartStart QR" : "Start inclusion";
    $("#wizardPairingHelp").textContent = smartStart
      ? "Paste the complete QR payload, then power-cycle or activate the device. SmartStart also exposes Long Range when the QR supports it."
      : "Put the device into normal S2 inclusion mode after Station starts listening.";
  }));
}

function wizardProgressMarkup(progress, title, detail) {
  return `<div class="pairing-progress-shell">
    <div class="pairing-spinner"><b>Z</b></div>
    <strong>${escapeHtml(title)}</strong>
    <p>${escapeHtml(detail)}</p>
    <div class="pairing-progress"><i style="width:${Math.max(8, Math.min(100, progress))}%"></i></div>
  </div>`;
}

function cancelWizardJob() {
  clearTimeout(state.wizardPollTimer);
  state.wizardPollTimer = null;
  if (!state.wizardJobId || ["completed", "failed", "cancelled"].includes(state.wizardJobStatus)) return Promise.resolve();
  return stationApi("/api/station/zwave/inclusion/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }).catch((error) => console.error("Could not cancel Z-Wave inclusion", error));
}

async function renderWizardPairing() {
  setWizardStep(3);
  $("#wizardTitle").textContent = state.wizardProtocol === "Matter" ? "Commissioning over Matter" : "Listening for Z-Wave";
  $("#wizardBack").disabled = true;
  $("#wizardNext").disabled = true;
  $("#wizardNext").textContent = "Pairing…";
  if (state.wizardProtocol === "Matter") {
    renderMatterCodeStep();
    return;
  }
  const name = ($("#wizardDeviceName")?.value || "New Z-Wave device").trim();
  const area = $("#wizardArea")?.value || "Unassigned";
  const securityMode = $("#wizardSecurity")?.value || "s2";
  const pairingMode = state.wizardPairingMode || "classic";
  const qrCode = ($("#wizardSmartStartQr")?.value || "").replace(/\s+/g, "");
  if (pairingMode === "smart_start" && !/^90\d{50,510}$/.test(qrCode)) {
    showToast("Paste the complete SmartStart QR payload (at least 52 digits, starting with 90)");
    setWizardStep(2);
    $("#wizardTitle").textContent = "Include a Z-Wave device";
    $("#wizardBack").disabled = false;
    $("#wizardNext").disabled = false;
    $("#wizardNext").textContent = "Register SmartStart QR";
    return;
  }
  $("#wizardProfileStep").innerHTML = pairingMode === "smart_start"
    ? wizardProgressMarkup(14, "Preparing SmartStart", "Registering the QR and its supported radio protocols with the controller")
    : wizardProgressMarkup(14, "Connecting to the Z-Wave controller", "Checking the controller and Security S2 keys");
  try {
    const job = await stationApi("/api/station/zwave/inclusion/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, area, security_mode: securityMode, pairing_mode: pairingMode, qr_code: qrCode }),
    });
    state.wizardJobId = job.id;
    state.wizardJobStatus = job.status;
    state.wizardJob = job;
    renderWizardJob(job);
    pollWizardJob();
  } catch (error) {
    renderWizardJobError(error.message);
  }
}

async function renderWizardExclusionPairing() {
  setWizardStep(3);
  $("#wizardTitle").textContent = "Clear the old Z-Wave pairing";
  $("#wizardBack").disabled = true;
  $("#wizardNext").disabled = true;
  $("#wizardNext").textContent = "Excluding…";
  $("#wizardProfileStep").innerHTML = wizardProgressMarkup(
    18,
    "Connecting to the Z-Wave controller",
    "Preparing the controller to remove the device from its previous network",
  );
  try {
    const job = await stationApi("/api/station/zwave/exclusion/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    state.wizardJobId = job.id;
    state.wizardJobStatus = job.status;
    state.wizardJob = job;
    renderWizardJob(job);
    pollWizardJob();
  } catch (error) {
    renderWizardJobError(error.message, "exclusion");
  }
}

function renderWizardJobError(message, operation = state.wizardJob?.operation) {
  const offline = /connection refused|errno 111|failed to connect|controller is not connected/i.test(message || "");
  const matter = state.wizardProtocol === "Matter";
  const title = offline
    ? (matter ? "Matter controller is not connected" : "Z-Wave controller is not connected")
    : operation === "exclusion" ? "Exclusion needs attention" : "Inclusion needs attention";
  const detail = offline
    ? (matter
      ? "The Matter controller is not running. Start it, then enter the pairing code again."
      : "No Z-Wave USB stick is detected, and Z-Wave JS is not running. Plug in the controller, then search again.")
    : message;
  $("#wizardTitle").textContent = title;
  $("#wizardProfileStep").innerHTML = `<div class="wizard-success wizard-error">
    <span>!</span><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p>
  </div>`;
  $("#wizardBack").disabled = false;
  $("#wizardBack").textContent = "Back";
  $("#wizardNext").disabled = true;
  $("#wizardNext").textContent = "Not added";
}

function renderWizardJob(job) {
  state.wizardJob = job;
  state.wizardJobStatus = job.status;
  if (job.operation === "exclusion") {
    if (job.status === "completed") {
      renderWizardExclusionReady(job);
      return;
    }
    if (job.status === "failed" || job.status === "cancelled") {
      renderWizardJobError(job.error || job.message || "The controller stopped before the device was excluded.", "exclusion");
      return;
    }
    const progress = job.status === "device_found" ? 76 : job.status === "cancelling" ? 25 : 42;
    $("#wizardTitle").textContent = "Clear the old Z-Wave pairing";
    $("#wizardProfileStep").innerHTML = wizardProgressMarkup(
      progress,
      job.status === "device_found" ? "Removing the old network association" : "Listening for the device",
      job.message || "Put the device into exclusion mode. This is often the same button sequence used for pairing.",
    );
    return;
  }
  if (job.status === "completed") {
    renderWizardProfileReady(job);
    return;
  }
  if (job.status === "failed" || job.status === "cancelled") {
    renderWizardJobError(job.error || job.message || "The controller stopped before the device was ready.");
    return;
  }
  if (job.status === "pin_required") {
    $("#wizardTitle").textContent = "Enter the DSK code";
    // Polling continues while the controller waits for the PIN. Keep the
    // existing input node so each status refresh cannot erase typed digits.
    if (!$("#wizardDevicePin")) {
      $("#wizardProfileStep").innerHTML = `<div class="pairing-progress-shell pin-prompt">
        <div class="pairing-spinner"><b>Z</b></div>
        <strong>This device uses Security S2</strong>
        <p>Enter the five-digit PIN printed on the device label.</p>
        <label class="pair-field pin-field" for="wizardDevicePin">DSK PIN
          <input id="wizardDevicePin" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="5" pattern="[0-9]{5}" placeholder="00000" aria-describedby="wizardPinHint" />
          <span class="pin-helper" id="wizardPinHint">Five digits required</span>
        </label>
        <button class="button button-primary" id="wizardSubmitPin" type="button">Continue</button>
      </div>`;
      $("#wizardSubmitPin")?.addEventListener("click", (event) => submitWizardPin(event.currentTarget));
      $("#wizardDevicePin")?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") $("#wizardSubmitPin")?.click();
      });
      $("#wizardDevicePin")?.focus();
    }
    return;
  }
  const progressByStatus = {
    starting: 16,
    listening: 38,
    device_found: 58,
    interviewing: Math.max(62, job.interview_progress || 0),
    finalizing: 94,
    cancelling: 25,
  };
  const searching = job.status === "listening" || job.status === "starting";
  const title = job.status === "interviewing"
    ? "Reading device capabilities"
    : job.status === "finalizing"
      ? "Finishing setup"
      : job.status === "device_found"
        ? "Device found"
        : "Searching for a device";
  $("#wizardTitle").textContent = searching ? "Searching for a device" : "Adding the Z-Wave device";
  $("#wizardProfileStep").innerHTML = wizardProgressMarkup(
    progressByStatus[job.status] || 25,
    title,
    searching
      ? "Put the device into inclusion mode. Station is listening."
      : (job.message || "Keep the device awake until setup finishes."),
  );
}

function renderWizardExclusionReady(job) {
  clearTimeout(state.wizardPollTimer);
  state.wizardPollTimer = null;
  state.wizardPairing = false;
  state.wizardProfileReady = false;
  $("#wizardTitle").textContent = "Old pairing removed";
  $("#wizardProfileStep").innerHTML = `<div class="profile-ready">
    <div class="wizard-success"><span>✓</span><strong>The device left its previous Z-Wave network</strong><p>${escapeHtml(job.message || "It is now ready to join this Station.")}</p></div>
    <div class="wizard-note"><span>1</span><p>Put the device back into inclusion mode, then return to the previous step and select Start inclusion.</p></div>
    <button class="button button-primary button-block" id="wizardContinueInclusion" type="button">Continue to inclusion</button>
  </div>`;
  $("#wizardBack").disabled = false;
  $("#wizardNext").disabled = true;
  $("#wizardNext").textContent = "Removed";
  $("#wizardContinueInclusion")?.addEventListener("click", () => {
    state.wizardJobId = null;
    state.wizardJobStatus = null;
    state.wizardJob = null;
    renderWizardPairStep();
  });
}

async function submitWizardPin(button) {
  const pin = $("#wizardDevicePin")?.value.trim() || "";
  if (!/^\d{5}$/.test(pin)) {
    showToast("Enter the five-digit PIN shown on the device");
    return;
  }
  button.disabled = true;
  try {
    const job = await stationApi("/api/station/zwave/inclusion/pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    renderWizardJob(job);
  } catch (error) {
    button.disabled = false;
    showToast(error.message);
  }
}

async function pollWizardJob() {
  clearTimeout(state.wizardPollTimer);
  try {
    const job = await stationApi("/api/station/zwave/inclusion");
    renderWizardJob(job);
    if (!["completed", "failed", "cancelled"].includes(job.status) && state.wizardStep === 3) {
      state.wizardPollTimer = setTimeout(pollWizardJob, 1000);
    }
  } catch (error) {
    renderWizardJobError(error.message);
  }
}

function renderWizardProfileReady(job) {
  clearTimeout(state.wizardPollTimer);
  state.wizardPollTimer = null;
  state.wizardProfileReady = true;
  state.wizardPairing = false;
  const preset = job.name && job.name !== "New Z-Wave device" ? job.name : "";
  $("#wizardTitle").textContent = "Name this device";
  $("#wizardProfileStep").innerHTML = `<div class="profile-ready">
    <div class="wizard-success"><span>✓</span><strong>Device added</strong><p>${state.wizardProtocol === "Matter" ? "Matter device is ready to name" : `Node ${escapeHtml(String(job.node_id || "").padStart(3, "0"))}${job.device_class ? ` · ${escapeHtml(job.device_class)}` : ""}`}</p></div>
    <label class="pair-field">Device name<input id="wizardDeviceName" maxlength="80" value="${escapeHtml(preset)}" placeholder="Enter a device name" /></label>
    <label class="pair-field">Room<select id="wizardDeviceArea">${areaChoices().map((area) => `<option${area === (areaChoices().includes(job.area) ? job.area : "Unassigned") ? " selected" : ""}>${escapeArea(area)}</option>`).join("")}</select></label>
  </div>`;
  $("#wizardBack").disabled = false;
  $("#wizardBack").textContent = "Close";
  $("#wizardNext").disabled = false;
  $("#wizardNext").textContent = "Done";
  $("#wizardDeviceName")?.focus();
}

function matterPairingCode(value) {
  const text = String(value || "").trim();
  if (/^MT:/i.test(text)) {
    const payload = text.replace(/\s+/g, "");
    return payload.length >= 10 ? payload : "";
  }
  const digits = text.replace(/[\s-]/g, "");
  return /^\d{11}$/.test(digits) || /^\d{21}$/.test(digits) ? digits : "";
}

function renderMatterCodeStep() {
  state.wizardProtocol = "Matter";
  state.wizardPairing = false;
  state.wizardProfileReady = false;
  state.matterReady = false;
  state.matterWifiPrompt = false;
  clearTimeout(state.matterStatusTimer);
  state.matterStatusTimer = null;
  $("#wizardPairStep").innerHTML = `<div class="pair-workspace">
    <div class="pair-visual matter-pair"><div class="qr-preview" aria-label="Matter setup code"><i></i><i></i><i></i></div><strong>Enter the setup code</strong><span>Use the 11-digit code printed on the device.</span></div>
    <div class="pair-fields"><h3>Add a Matter device</h3>
      <div class="pair-status" id="matterReadyStatus"><span>…</span><div><strong>Checking Bluetooth</strong><small></small></div></div>
      <label class="pair-field">Setup code<input class="pair-code-field" id="wizardPairingCode" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="11-digit code" /></label>
    </div></div>`;
  setWizardStep(2);
  $("#wizardTitle").textContent = "Add a Matter device";
  $("#wizardBack").textContent = "Back";
  $("#wizardBack").disabled = false;
  $("#wizardNext").textContent = "Add device";
  $("#wizardNext").disabled = true;
  $("#wizardPairingCode")?.addEventListener("input", () => {
    $("#wizardNext").disabled = !state.matterReady || !matterPairingCode($("#wizardPairingCode").value);
  });
  $("#wizardPairingCode")?.focus();
  refreshMatterStatus();
}

async function refreshMatterStatus(attempt = 0) {
  const slot = $("#matterReadyStatus");
  if (!slot) return;
  try {
    const status = await stationApi("/api/station/matter/status");
    const ready = Boolean(status.bluetooth_enabled && status.thread_credentials_set);
    slot.innerHTML = ready
      ? `<span>✓</span><div><strong>Ready to add</strong><small>Bluetooth is on.</small></div>`
      : `<span>!</span><div><strong>Controller is not ready</strong><small>${status.bluetooth_enabled ? "Thread network is not configured." : "Bluetooth is not available."}</small></div>`;
    state.matterReady = ready;
    $("#wizardNext").disabled = !ready || !matterPairingCode($("#wizardPairingCode")?.value);
  } catch (error) {
    state.matterReady = false;
    if (attempt < 15) {
      slot.innerHTML = `<span>…</span><div><strong>Checking Matter controller</strong><small>Waiting for Bluetooth service…</small></div>`;
      state.matterStatusTimer = setTimeout(() => refreshMatterStatus(attempt + 1), 2000);
      return;
    }
    slot.innerHTML = `<span>!</span><div><strong>Controller is not ready</strong><small>${escapeHtml(error.message || "Matter controller is not available")}</small></div>`;
    $("#wizardNext").disabled = true;
  }
}

function renderMatterCommissioned(job) {
  state.wizardPairing = false;
  state.wizardProfileReady = true;
  state.matterWifiPrompt = false;
  state.wizardJob = job;
  const node = job.node_id == null ? "" : `Node ${job.node_id}`;
  $("#wizardTitle").textContent = "Matter device added";
  $("#wizardProfileStep").innerHTML = `<div class="wizard-success"><span>✓</span><strong>Device commissioned</strong><p>${escapeHtml(node || "The device joined this Station.")} It is on the Matter fabric.</p></div>`;
  $("#wizardBack").disabled = false;
  $("#wizardBack").textContent = "Close";
  $("#wizardNext").disabled = false;
  $("#wizardNext").textContent = "Done";
}

function renderMatterWifiPrompt() {
  if (state.matterWifiPrompt) return;
  state.matterWifiPrompt = true;
  $("#wizardTitle").textContent = "Wi-Fi network";
  $("#wizardProfileStep").innerHTML = `<div class="pair-fields"><h3>This device uses Wi-Fi</h3>
    <p>Enter the Wi-Fi network for this device. Thread devices connect automatically and do not show this step.</p>
    <label class="pair-field">Wi-Fi name<input id="wizardWifiSsid" autocomplete="off" maxlength="32" /></label>
    <label class="pair-field">Wi-Fi password<input id="wizardWifiPassword" type="password" autocomplete="new-password" maxlength="63" /></label>
  </div>`;
  $("#wizardBack").disabled = false;
  $("#wizardBack").textContent = "Cancel";
  $("#wizardNext").disabled = false;
  $("#wizardNext").textContent = "Connect";
  $("#wizardWifiSsid")?.focus();
}

async function submitMatterWifi() {
  const ssid = $("#wizardWifiSsid")?.value.trim() || "";
  const password = $("#wizardWifiPassword")?.value || "";
  if (!ssid) {
    showToast("Enter the Wi-Fi name");
    return;
  }
  $("#wizardNext").disabled = true;
  try {
    await stationApi("/api/station/matter/wifi-credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ssid, password }),
    });
    state.matterWifiPrompt = false;
    $("#wizardTitle").textContent = "Commissioning";
    $("#wizardBack").disabled = true;
    $("#wizardNext").disabled = true;
    $("#wizardNext").textContent = "Commissioning…";
    $("#wizardProfileStep").innerHTML = wizardProgressMarkup(70, "Joining the Wi-Fi network", "Keep the device powered on while it connects.");
  } catch (error) {
    $("#wizardNext").disabled = false;
    showToast(error.message || "Wi-Fi was not accepted");
  }
}

async function cancelMatterWifi() {
  state.matterWifiPrompt = false;
  await stationApi("/api/station/matter/wifi-credentials", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cancel: true }),
  }).catch(() => {});
}

async function watchMatterCommission() {
  while (state.wizardPairing) {
    try {
      const status = await stationApi("/api/station/matter/commission-status");
      if (status.phase === "needs_wifi") renderMatterWifiPrompt();
    } catch {
      // The commission request reports the final error.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function startMatterCommission() {
  const code = matterPairingCode($("#wizardPairingCode")?.value);
  if (!code) {
    showToast("Enter the 11-digit setup code");
    return;
  }
  if (state.matterReady === false) {
    showToast("The Matter controller is not ready");
    return;
  }
  state.wizardPairing = true;
  state.wizardProfileReady = false;
  state.matterWifiPrompt = false;
  setWizardStep(3);
  $("#wizardTitle").textContent = "Commissioning";
  $("#wizardBack").disabled = true;
  $("#wizardBack").textContent = "Cancel";
  $("#wizardNext").disabled = true;
  $("#wizardNext").textContent = "Commissioning…";
  $("#wizardProfileStep").innerHTML = wizardProgressMarkup(28, "Connecting over Bluetooth", "Keep the device powered on and nearby.");
  watchMatterCommission();
  try {
    const job = await stationApi("/api/station/matter/commission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    state.wizardPairing = false;
    renderMatterCommissioned(job);
  } catch (error) {
    state.wizardPairing = false;
    state.matterWifiPrompt = false;
    renderWizardJobError(error.message);
  }
}

async function startZwaveSearch() {
  state.wizardProtocol = "Z-Wave";
  state.wizardPairingMode = "classic";
  state.wizardPairing = true;
  state.wizardProfileReady = false;
  setWizardStep(3);
  $("#wizardTitle").textContent = "Searching for a device";
  $("#wizardBack").disabled = false;
  $("#wizardBack").textContent = "Cancel";
  $("#wizardNext").disabled = true;
  $("#wizardNext").textContent = "Searching…";
  $("#wizardProfileStep").innerHTML = wizardProgressMarkup(16, "Searching for a Z-Wave device", "Put the device into inclusion mode. Station is listening.");
  try {
    const job = await stationApi("/api/station/zwave/inclusion/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "New Z-Wave device", area: "Unassigned", security_mode: "s2", pairing_mode: "classic", qr_code: "" }),
    });
    state.wizardJobId = job.id;
    state.wizardJobStatus = job.status;
    state.wizardJob = job;
    renderWizardJob(job);
    pollWizardJob();
  } catch (error) {
    renderWizardJobError(error.message);
  }
}

async function saveWizardDeviceName() {
  const name = $("#wizardDeviceName")?.value.trim() || "";
  const area = $("#wizardDeviceArea")?.value.trim() || "Unassigned";
  const nodeId = state.wizardJob?.node_id;
  if (!name) {
    showToast("Enter a device name");
    return;
  }
  $("#wizardNext").disabled = true;
  try {
    if (nodeId) {
      await stationApi(`/api/station/zwave/node/${encodeURIComponent(nodeId)}/info`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      await stationApi(`/api/station/devices/${encodeURIComponent(`zwave-node-${nodeId}`)}/area`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area }),
      });
    }
    if (state.wizardJob) {
      state.wizardJob.name = name;
      state.wizardJob.area = area;
    }
    closeModal($("#addDeviceModal"));
    window.dispatchEvent(new CustomEvent("station:refresh"));
    showToast(`${name} added`);
  } catch (error) {
    $("#wizardNext").disabled = false;
    showToast(error.message || "The device was not saved");
  }
}

function finishDeviceWizard() {
  const name = state.wizardJob?.name || "Device";
  state.wizardProfileReady = false;
  state.wizardStep = 4;
  $("#wizardTitle").textContent = "Device added to Station";
  $("#wizardProfileStep").innerHTML = `<div class="wizard-success"><span>✓</span><strong>${escapeHtml(name)} is ready</strong><p>The Z-Wave node and its normalized profile are now in the Station inventory.</p></div>`;
  $("#wizardBack").textContent = "Close";
  $("#wizardNext").textContent = "View device";
  $("#wizardNext").disabled = false;
  window.dispatchEvent(new CustomEvent("station:refresh"));
  showToast(`${name} added through Z-Wave`);
}

function bindDeviceWizard() {
  $$("[data-add-protocol]").forEach((button) => button.addEventListener("click", () => {
    state.wizardProtocol = button.dataset.addProtocol;
    $$("[data-add-protocol]").forEach((choice) => choice.classList.toggle("selected", choice === button));
    if (button.dataset.addProtocol === "Z-Wave") {
      startZwaveSearch();
      return;
    }
    if (button.dataset.addProtocol === "Matter") {
      renderMatterCodeStep();
      return;
    }
    $("#wizardNext").disabled = false;
  }));

  $("#wizardNext")?.addEventListener("click", () => {
    if (state.wizardStep === 1 && state.wizardProtocol === "Z-Wave") {
      startZwaveSearch();
      return;
    }
    if (state.wizardStep === 1 && state.wizardProtocol === "Matter") {
      renderMatterCodeStep();
      return;
    }
    if (state.wizardStep === 3 && state.matterWifiPrompt) {
      submitMatterWifi();
      return;
    }
    if (state.wizardStep === 2 && state.wizardProtocol === "Matter") {
      startMatterCommission();
      return;
    }
    if (state.wizardStep === 1 && state.wizardProtocol) {
      renderWizardPairStep();
      return;
    }
    if (state.wizardStep === 2) {
      state.wizardPairing = true;
      renderWizardPairing();
      return;
    }
    if (state.wizardStep === 3 && state.wizardProfileReady) {
      if (state.wizardProtocol === "Matter") {
        closeModal($("#addDeviceModal"));
        window.dispatchEvent(new CustomEvent("station:refresh"));
        showToast("Matter device added");
        return;
      }
      saveWizardDeviceName();
      return;
    }
    if (state.wizardStep === 4) {
      closeModal($("#addDeviceModal"));
      showView("devices");
    }
  });

  $("#wizardBack")?.addEventListener("click", async () => {
    clearTimeout(state.wizardTimer);
    if (state.wizardStep === 2) {
      setWizardStep(1);
      $("#wizardTitle").textContent = "Add a device";
      $("#wizardBack").textContent = "Cancel";
      $("#wizardNext").textContent = "Continue";
      return;
    }
    if (state.wizardStep === 3 && state.wizardProtocol === "Matter") {
      if (state.matterWifiPrompt) {
        await cancelMatterWifi();
        state.wizardPairing = false;
        renderWizardJobError("Wi-Fi setup was cancelled");
        return;
      }
      if (state.wizardPairing) return;
      if (state.wizardProfileReady) {
        closeModal($("#addDeviceModal"));
        return;
      }
      setWizardStep(2);
      $("#wizardTitle").textContent = "Add a Matter device";
      $("#wizardBack").textContent = "Back";
      $("#wizardBack").disabled = false;
      $("#wizardNext").textContent = "Commission device";
      $("#wizardNext").disabled = !matterPairingCode($("#wizardPairingCode")?.value);
      return;
    }
    if (state.wizardStep === 3 && state.wizardProfileReady) {
      closeModal($("#addDeviceModal"));
      return;
    }
    if (state.wizardStep === 3) {
      await cancelWizardJob();
      state.wizardPairing = false;
      state.wizardProfileReady = false;
      state.wizardJobId = null;
      state.wizardJobStatus = null;
      state.wizardJob = null;
      setWizardStep(1);
      $("#wizardTitle").textContent = "Add a device";
      $("#wizardBack").textContent = "Cancel";
      $("#wizardBack").disabled = false;
      $("#wizardNext").textContent = "Continue";
      $("#wizardNext").disabled = state.wizardProtocol !== "Matter";
      return;
    }
    closeModal($("#addDeviceModal"));
  });
}

function syncPageScrollLock() {
  const locked = Boolean(document.querySelector(".modal-backdrop:not([hidden]), #hfAnalysisDialog:not([hidden]), #hfSceneDialog:not([hidden])"));
  const root = document.documentElement;
  if (locked) {
    if (!root.classList.contains("hf-scroll-lock")) {
      root.dataset.scrollY = String(window.scrollY || root.scrollTop || 0);
      document.body.style.top = `-${root.dataset.scrollY}px`;
      root.classList.add("hf-scroll-lock");
    }
    document.body.style.overflow = "hidden";
    return;
  }
  if (!root.classList.contains("hf-scroll-lock")) {
    document.body.style.overflow = "";
    return;
  }
  const y = Number(root.dataset.scrollY || 0);
  root.classList.remove("hf-scroll-lock");
  document.body.style.top = "";
  document.body.style.overflow = "";
  delete root.dataset.scrollY;
  window.scrollTo(0, y);
}
window.syncPageScrollLock = syncPageScrollLock;

function openModal(id) {
  const modal = $(id);
  if (!modal) return;
  modal.hidden = false;
  syncPageScrollLock();
}

function closeModal(modal) {
  if (modal?.id === "addDeviceModal") {
    cancelWizardJob();
    clearTimeout(state.wizardPollTimer);
    state.wizardPollTimer = null;
  }
  if (modal?.id === "deviceControlModal") window.dismissStationLock?.();
  modal.hidden = true;
  syncPageScrollLock();
  if (modal?.id === "riskEventModal") {
    requestAnimationFrame(() => {
      if ($("#view-overview")?.classList.contains("active")) lastRiskTrigger?.focus();
      lastRiskTrigger = null;
    });
  }
}

function setAuthTab(tab) {
  $$("[data-auth-tab]").forEach((button) => button.classList.toggle("selected", button.dataset.authTab === tab));
  $$("[data-auth-panel]").forEach((panel) => { panel.hidden = panel.dataset.authPanel !== tab; });
}

function bindNavigation() {
  $$("[data-view]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
  $$("[data-view-target]").forEach((button) => button.addEventListener("click", () => showView(button.dataset.viewTarget)));
  $$("[data-risk-filter]").forEach((button) => button.addEventListener("click", () => {
    state.activityFilter = button.dataset.riskFilter;
    showView("activity");
    applyActivityFilters();
  }));
}

function bindQuickActions() {
  $$("[data-action]").forEach((button) => button.addEventListener("click", () => {
    const action = button.dataset.action;
    if (action === "Add device" || action === "Discover devices") {
      openDeviceWizard();
      return;
    }
    if (action === "Create automation") {
      showToast("Automation builder opened · choose a trigger to begin");
      return;
    }
    if (action === "Sign in") {
      closeModal($("#authModal"));
      showToast("Signed in · Station access restored");
      return;
    }
    if (action === "Create account") {
      closeModal($("#authModal"));
      showToast("Account created · welcome to Xthings");
      return;
    }
    showToast(`${action} · demo action sent to Station`);
  }));

  $$(".mini-toggle").forEach((toggle) => toggle.addEventListener("click", () => {
    toggle.classList.toggle("on");
    const name = toggle.dataset.device || "Device";
    const isOn = toggle.classList.contains("on");
    const nearbyState = toggle.closest(".device-card, .spotlight-row")?.querySelector(".device-state strong, .device-card-footer strong");
    if (nearbyState && (nearbyState.textContent === "On" || nearbyState.textContent === "Off")) nearbyState.textContent = isOn ? "On" : "Off";
    showToast(`${name} turned ${isOn ? "on" : "off"}`);
  }));

  $$(".switch input").forEach((input) => input.addEventListener("change", () => {
    const name = input.closest(".automation-card")?.querySelector("h3")?.textContent || "Automation";
    showToast(`${name} ${input.checked ? "enabled" : "paused"}`);
  }));
}

function bindDevices() {
  $$(".filter-pill").forEach((button) => button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    $$(".filter-pill").forEach((pill) => pill.classList.toggle("active", pill === button));
    filterDevices();
  }));
  $("#deviceSearch")?.addEventListener("input", (event) => {
    state.search = event.target.value.toLowerCase();
    filterDevices();
  });
  $("#deviceSearchToggle")?.addEventListener("click", () => {
    const wrapper = $("#deviceSearchWrap");
    wrapper.classList.toggle("expanded");
    if (wrapper.classList.contains("expanded")) $("#deviceSearch")?.focus();
  });
  $("#discoverDevices")?.addEventListener("click", openDeviceWizard);
  const savedLayout = sessionStorage.getItem("station-device-layout") === "list" ? "list" : "cards";
  const applyDeviceLayout = (layout) => {
    $$("[data-device-layout]").forEach((item) => item.classList.toggle("active", item.dataset.deviceLayout === layout));
    $("#deviceGrid")?.classList.toggle("is-list", layout === "list");
    sessionStorage.setItem("station-device-layout", layout);
  };
  $$("[data-device-layout]").forEach((button) => button.addEventListener("click", () => applyDeviceLayout(button.dataset.deviceLayout)));
  applyDeviceLayout(savedLayout);
}

function applyActivityFilters() {
  const search = state.activitySearch.trim().toLowerCase();
  const filter = state.activityFilter;
  let visibleCount = 0;
  $$(".stream-event").forEach((event) => {
    const type = event.dataset.eventType;
    const isRisk = event.dataset.eventRisk === "true";
    const severity = state.activitySeverity || "";
    const matchesFilter = severity
      ? event.dataset.eventSeverity === severity
      : filter === "all"
        || (filter === "needs-attention" && isRisk)
        || type === filter;
    const matchesSearch = !search || (event.dataset.eventSearch || "").includes(search);
    const visible = matchesFilter && matchesSearch;
    event.hidden = !visible;
    if (visible) visibleCount += 1;
  });
  $$(".stream-day").forEach((day) => {
    const nextEvents = [];
    let node = day.nextElementSibling;
    while (node && !node.classList.contains("stream-day")) {
      if (node.classList.contains("stream-event")) nextEvents.push(node);
      node = node.nextElementSibling;
    }
    day.hidden = nextEvents.length > 0 && !nextEvents.some((event) => !event.hidden);
  });
  const empty = $(".activity-empty");
  if (empty) empty.hidden = visibleCount > 0;
  $$(".activity-filter").forEach((button) => button.classList.toggle("active", !state.activitySeverity && button.dataset.activityFilter === filter));
  $$("#view-activity .attention-bars > [data-severity]").forEach((row) => row.classList.toggle("active", row.dataset.severity === state.activitySeverity));
}

function bindActivity() {
  $$(".activity-filter").forEach((button) => button.addEventListener("click", () => {
    state.activitySeverity = "";
    state.activityFilter = button.dataset.activityFilter;
    applyActivityFilters();
    const stream = document.querySelector("#activityStream");
    if (stream) stream.scrollTop = 0;
  }));
  document.querySelector("#view-activity .attention-bars")?.addEventListener("click", (event) => {
    const row = event.target.closest("[data-severity]");
    if (!row) return;
    const severity = row.dataset.severity;
    state.activitySeverity = state.activitySeverity === severity ? "" : severity;
    if (state.activitySeverity) state.activityFilter = "all";
    applyActivityFilters();
    const stream = document.querySelector("#activityStream");
    if (stream) stream.scrollTop = 0;
  });
  $("#activitySearch").addEventListener("input", (event) => {
    state.activitySearch = event.target.value.toLowerCase();
    applyActivityFilters();
  });
  $("#reviewAllRisk")?.addEventListener("click", () => {
    state.activitySeverity = "";
    state.activityFilter = "needs-attention";
    applyActivityFilters();
    const stream = document.querySelector("#activityStream");
    if (stream) stream.scrollTop = 0;
    const attention = Array.from(document.querySelectorAll("#activityStream .stream-event")).filter((event) => !event.hidden).length;
    showToast(attention ? "Showing " + attention + " events that need attention" : "No events need attention");
  });
  applyActivityFilters();
}

function bindModals() {
  $("#openHelp")?.addEventListener("click", () => openModal("#helpModal"));
  $("#openLogin").addEventListener("click", () => openModal("#authModal"));
  $$("[data-close-modal]").forEach((button) => button.addEventListener("click", () => closeModal(button.closest(".modal-backdrop"))));
  $$(".modal-backdrop").forEach((backdrop) => backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeModal(backdrop); }));
  $$("[data-auth-tab]").forEach((button) => button.addEventListener("click", () => setAuthTab(button.dataset.authTab)));
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const openModalElement = $$(".modal-backdrop:not([hidden])").at(-1);
    if (openModalElement) closeModal(openModalElement);
  });
}

function bindTabletNavigation() {
  $("#openTabletNav")?.addEventListener("click", openTabletNav);
  $("#closeTabletNav")?.addEventListener("click", closeTabletNav);
  $("#sidebarScrim")?.addEventListener("click", closeTabletNav);
  $("#openTabletNav")?.setAttribute("aria-expanded", "false");
}

function bindSync() {
  $("#syncButton")?.addEventListener("click", () => {
    const button = $("#syncButton");
    button.classList.add("syncing");
    button.querySelector("span").textContent = "Syncing Station…";
    setTimeout(() => {
      button.classList.remove("syncing");
      button.querySelector("span").textContent = "Synced just now";
      showToast("Station status synced");
    }, 900);
  });
  $("#refreshOverview").addEventListener("click", () => showToast("Overview refreshed · Station heartbeat received"));
}

function init() {
  initTheme();
  bindRiskEvents();
  bindTabletNavigation();
  bindNavigation();
  bindQuickActions();
  bindDevices();
  bindDeviceAreas();
  bindOverviewDashboard();
  bindDeviceWizard();
  bindActivity();
  bindModals();
  bindThemeSystem();
  bindSync();
  setAuthTab("login");
  const savedView = location.hash.replace(/^#/, "");
  const openingView = savedView === "overview" || savedView === "home" || !viewLabels[savedView] ? "dashboard" : savedView;
  showView(openingView);
}

init();
