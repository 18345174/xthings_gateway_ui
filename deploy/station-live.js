(() => {
  const state = { summary: null, pollTimer: null, snapshotTimer: null };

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

  function deviceStateLabel(device) {
    if (device.kind === "camera") return device.online ? "Live" : "Offline";
    return device.status_label || (device.online ? "Responding" : "Offline");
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

  function attentionItems(summary) {
    const items = [];
    if (!summary.connectors.zwave_js.adapter_available) {
      items.push({
        severity: "warning",
        type: "Devices",
        icon: "Z",
        title: "Z-Wave controller not connected",
        detail: "Insert a compatible USB adapter to start inclusion.",
      });
    } else if (summary.connectors.zwave_js.status === "connected" && !summary.connectors.zwave_js.all_nodes_ready) {
      const zwave = summary.connectors.zwave_js;
      items.push({
        severity: "warning",
        type: "Devices",
        icon: "Z",
        title: "Z-Wave network needs review",
        detail: `${zwave.ready_nodes}/${zwave.paired_nodes} nodes ready. Check power, range, or security keys.`,
      });
    }
    if (summary.connectors.onvif.online < summary.connectors.onvif.total) {
      items.push({
        severity: "critical",
        type: "Sensors",
        icon: "◉",
        title: "Camera stream unavailable",
        detail: `${summary.connectors.onvif.total - summary.connectors.onvif.online} ONVIF camera is offline.`,
      });
    }
    return items;
  }

  function renderAttention(summary) {
    const items = attentionItems(summary);
    const riskOverview = document.querySelector("#view-overview .risk-overview");
    if (riskOverview) {
      const heading = items.length
        ? `${items.length} open event${items.length === 1 ? "" : "s"}`
        : "All services healthy";
      const cards = items.length
        ? items.map((item) => `
          <button class="risk-card ${item.severity}" data-view-target="activity">
            <span class="risk-card-icon">${escapeHtml(item.icon)}</span>
            <span><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></span><b>1</b>
          </button>
        `).join("")
        : `<div class="risk-card" style="grid-column:1/-1"><span class="risk-card-icon">✓</span><span><strong>No active POC risks</strong><small>All configured cameras and protocol services are online.</small></span><b>0</b></div>`;
      riskOverview.innerHTML = `
        <div class="risk-overview-heading">
          <div class="risk-title-line"><span class="risk-pulse"></span><h2 id="riskOverviewTitle">Needs attention</h2><span class="risk-count">${escapeHtml(heading)}</span></div>
          <button class="text-button" data-view-target="activity">Open Activity →</button>
        </div>
        <div class="risk-grid">${cards}</div>`;
    }
    document.querySelectorAll(".nav-item[data-view='activity'] b, .attention-number").forEach((badge) => {
      badge.textContent = String(items.length);
    });
    document.querySelectorAll("#view-overview .metric-card").forEach((card) => {
      if (card.textContent.includes("Needs attention")) {
        card.querySelector("strong").textContent = String(items.length);
        card.querySelector("small").textContent = items.length ? items[0].title : "No active alerts";
      }
    });
    riskOverview?.querySelectorAll("[data-view-target]").forEach((button) => {
      button.addEventListener("click", () => document.querySelector(`[data-view='${button.dataset.viewTarget}']`)?.click());
    });
  }

  function ensureStatusStrip(view, id) {
    let strip = document.getElementById(id);
    if (strip) return strip;
    strip = document.createElement("div");
    strip.id = id;
    strip.className = "poc-status-strip";
    const heading = view.querySelector(".page-heading");
    heading.insertAdjacentElement("afterend", strip);
    return strip;
  }

  function renderStatus(summary) {
    const connectors = summary.connectors;
    const statusMarkup = [
      ["Home Assistant", `Core ${connectors.home_assistant.version}`, connectors.home_assistant.status],
      ["ONVIF cameras", `${connectors.onvif.online} of ${connectors.onvif.total} online`, connectors.onvif.status],
      ["Matter.js", connectors.matter_js.status === "ready" ? "Controller ready · 0 nodes" : "Controller offline", connectors.matter_js.status],
      ["Z-Wave JS", zwaveDetail(connectors.zwave_js), connectors.zwave_js.adapter_available ? connectors.zwave_js.status : "waiting"],
    ];
    const stripMarkup = statusMarkup.map((item) => {
      return `<div class="poc-status-chip ${statusClass(item[2])}"><i></i><span><strong>${escapeHtml(item[0])}</strong><small>${escapeHtml(item[1])}</small></span></div>`;
    }).join("");
    ["Overview", "Devices", "Live view", "System settings"].forEach((viewName, index) => {
      const view = [...document.querySelectorAll(".view")].find((item) => item.querySelector("h1")?.textContent === viewName);
      if (view) ensureStatusStrip(view, `stationStatusStrip${index}`).innerHTML = stripMarkup;
    });

    document.querySelectorAll(".nav-item[data-view='devices'] b").forEach((badge) => {
      badge.textContent = String(summary.counts.devices);
    });
    document.querySelectorAll(".nav-item[data-view='automations'] b").forEach((badge) => {
      badge.textContent = "0";
    });
    document.querySelectorAll("#notificationButton b").forEach((badge) => {
      badge.textContent = String(attentionItems(summary).length);
    });
    const userIdentity = document.querySelector("#userMenu > span:nth-child(2)");
    if (userIdentity) {
      userIdentity.querySelector("strong").textContent = "POC Owner";
      userIdentity.querySelector("small").textContent = "Local admin";
    }
    setText("#syncButton span", `${summary.counts.online} devices synced`);
    setText(".station-connection", connectors.onvif.status === "connected" ? "Station online · local POC" : "Station degraded");
  }

  function renderOverview(summary) {
    const metricCards = document.querySelectorAll("#view-overview .metric-card");
    if (metricCards[0]) {
      metricCards[0].querySelector("strong").textContent = String(summary.counts.devices);
      metricCards[0].querySelector("small").textContent = `${summary.counts.online} online · live inventory`;
      metricCards[0].querySelector(".metric-trend").textContent = "API synced";
    }
    if (metricCards[1]) {
      metricCards[1].querySelector("strong").textContent = "0";
      metricCards[1].querySelector("small").textContent = "No rules configured";
      metricCards[1].querySelector(".metric-trend").textContent = "Not configured";
    }
    if (metricCards[2]) {
      metricCards[2].querySelector("strong").textContent = `${summary.connectors.onvif.online} / ${summary.connectors.onvif.total}`;
      metricCards[2].querySelector("small").textContent = "ONVIF/H.264 streams online";
      metricCards[2].querySelector(".metric-trend").textContent = "Inventory verified";
    }
    renderAttention(summary);

    const quickHeading = [...document.querySelectorAll("#view-overview .section-row")].find((row) => row.querySelector("h2")?.textContent === "Quick actions");
    const quickGrid = document.querySelector("#view-overview .quick-grid");
    if (quickHeading && quickGrid) {
      quickHeading.querySelector("h2").textContent = "POC services";
      quickHeading.querySelector(".text-button")?.remove();
      quickGrid.innerHTML = `
        <button class="quick-card" data-view-target="devices"><span class="quick-icon blue">⌂</span><span><strong>Home Assistant</strong><small>Core ${escapeHtml(summary.connectors.home_assistant.version)}</small></span><span class="quick-arrow">→</span></button>
        <button class="quick-card" data-view-target="live"><span class="quick-icon red">◉</span><span><strong>ONVIF cameras</strong><small>${summary.connectors.onvif.online}/${summary.connectors.onvif.total} online</small></span><span class="quick-arrow">→</span></button>
        <button class="quick-card" data-view-target="settings"><span class="quick-icon purple">M</span><span><strong>Matter.js</strong><small>${summary.connectors.matter_js.status === "ready" ? "Controller ready" : "Controller unavailable"}</small></span><span class="quick-arrow">→</span></button>
        <button class="quick-card" data-view-target="settings"><span class="quick-icon yellow">Z</span><span><strong>Z-Wave JS</strong><small>${escapeHtml(zwaveDetail(summary.connectors.zwave_js))}</small></span><span class="quick-arrow">→</span></button>`;
      quickGrid.querySelectorAll("[data-view-target]").forEach((button) => {
        button.addEventListener("click", () => document.querySelector(`[data-view='${button.dataset.viewTarget}']`)?.click());
      });
    }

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
      controls.innerHTML = summary.devices.map((device) => {
        if (device.kind === "camera") {
          return `
            <article class="overview-device-tile camera-tile" data-dashboard-device="${escapeHtml(device.id)}" data-dashboard-area="${escapeHtml(device.area)}">
              <div class="overview-camera-preview ${device.online ? "garden-camera" : ""}" style="position:relative">
                <img class="live-camera-thumb" src="${escapeHtml(device.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(device.name)} snapshot" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" />
                <span style="position:absolute;left:12px;bottom:10px">${device.online ? "LIVE · ONVIF" : "OFFLINE"}</span>
              </div>
              <div class="overview-tile-head camera-head"><span class="overview-tile-identity"><strong>${escapeHtml(device.name)}</strong><small>${device.online ? "Live" : "Offline"} · ${escapeHtml(device.transport)}</small></span><span class="tile-state-pill ${device.online ? "live" : ""}">${device.online ? "Live" : "Offline"}</span></div>
              ${deviceActionMarkup(device, "overview-wide-action")}
            </article>`;
        }
        return `
          <article class="overview-device-tile poc-zwave-tile ${escapeHtml(device.control_type)}" data-dashboard-device="${escapeHtml(device.id)}" data-dashboard-area="${escapeHtml(device.area)}">
            <div class="poc-zwave-preview">
              <span class="device-thumb ${deviceIconClass(device)}">${escapeHtml(device.icon || "Z")}</span>
              <span><b>${escapeHtml(device.status_label || "Unknown")}</b><small>Node ${escapeHtml(String(device.node_id).padStart(3, "0"))} · ${escapeHtml(device.transport)}</small></span>
              <em class="${device.security_missing ? "restricted" : ""}">${device.security_missing ? "S2 key required" : "Ready"}</em>
            </div>
            <div class="overview-tile-head"><span class="overview-tile-identity"><strong>${escapeHtml(device.name)}</strong><small>${escapeHtml(device.device_class || "Paired Z-Wave node")}</small></span></div>
            ${deviceActionMarkup(device, "overview-wide-action")}
          </article>`;
      }).join("");
      setText("#dashboardCount", `${summary.devices.length} controls`);
    }
    const dashboardSave = document.querySelector("#view-overview .dashboard-save-state");
    if (dashboardSave) {
      dashboardSave.querySelector("strong").textContent = "Live HA inventory";
      dashboardSave.querySelector("small").textContent = "Updates from Station API";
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

  function renderDevices(summary) {
    const grid = document.querySelector("#deviceGrid");
    if (!grid) return;
    const signature = summary.devices.map((device) => `${device.id}:${device.online}:${device.status_label || ""}`).join(",");
    if (grid.dataset.signature === signature) return;
    grid.dataset.signature = signature;
    grid.innerHTML = summary.devices.map((device) => {
      if (device.kind === "camera") {
        return `
          <article class="device-card poc-camera-card" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="ONVIF" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area}`.toLowerCase())}">
            <div class="device-card-top"><div class="device-thumb camera-thumb">◉</div><span class="device-status ${device.online ? "online" : "standby"}"><i></i>${device.online ? "Live" : "Offline"}</span><button class="kebab" type="button">⋮</button></div>
            <img class="live-camera-thumb" src="${escapeHtml(device.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(device.name)} snapshot" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" />
            <h3>${escapeHtml(device.name)}</h3>
            <p>${escapeHtml(device.area)} · ONVIF / RTSP</p>
            <div class="device-area"><span>Area</span><strong>${escapeHtml(device.area)}</strong><button class="area-change" data-area-device="${escapeHtml(device.id)}" type="button">Change</button></div>
            <div class="device-tags"><span>Camera</span><span>ONVIF</span><span>${escapeHtml(device.profile)}</span></div>
            <div class="device-card-footer"><div><strong>${device.online ? "Stream ready" : "Unavailable"}</strong><small>${escapeHtml(device.transport)}</small></div><div class="device-card-actions"><button class="mini-button" data-view-target="live">Live</button><button class="control-panel-button" data-live-camera="${escapeHtml(device.primary_entity_id)}">Control panel</button></div></div>
          </article>`;
      }
      return `
        <article class="device-card poc-zwave-card" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="Z-Wave" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area} ${device.device_class}`.toLowerCase())}">
          <div class="device-card-top"><div class="device-thumb ${deviceIconClass(device)}">${escapeHtml(device.icon || "Z")}</div><span class="device-status ${device.online ? "online" : "standby"}"><i></i>${escapeHtml(deviceStateLabel(device))}</span><button class="kebab" type="button">⋮</button></div>
          <div class="poc-zwave-card-visual"><strong>${escapeHtml(device.device_class || "Paired node")}</strong><span>Node ${escapeHtml(String(device.node_id).padStart(3, "0"))} · ${escapeHtml(device.transport)}</span></div>
          <h3>${escapeHtml(device.name)}</h3>
          <p>${escapeHtml(device.area)} · Z-Wave JS</p>
          <div class="device-area"><span>Area</span><strong>${escapeHtml(device.area)}</strong><button class="area-change" data-area-device="${escapeHtml(device.id)}" type="button">Change</button></div>
          <div class="device-tags"><span>${escapeHtml(device.control_type === "unknown" ? "Node" : device.control_type)}</span><span>Z-Wave</span>${device.secure ? "<span>S2</span>" : ""}</div>
          <div class="device-card-footer"><div><strong>${device.control_available ? "Controls ready" : "Limited access"}</strong><small>${escapeHtml(device.access_note)}</small></div><div class="device-card-actions"><button class="control-panel-button" data-zwave-device="${escapeHtml(device.id)}">Control panel</button></div></div>
        </article>`;
    }).join("");

    document.querySelectorAll("#view-devices .area-pill").forEach((button) => {
      const area = button.dataset.areaFilter;
      const count = area === "all"
        ? summary.counts.devices
        : summary.devices.filter((device) => device.area === area).length;
      const badge = button.querySelector("b");
      if (badge) badge.textContent = String(count);
    });
    document.querySelectorAll("#view-devices .area-pill").forEach((button) => {
      button.addEventListener("click", () => {
        const area = button.dataset.areaFilter;
        document.querySelectorAll("#view-devices .area-pill").forEach((item) => item.classList.toggle("active", item === button));
        grid.querySelectorAll(".device-card").forEach((card) => {
          card.classList.toggle("hidden", area !== "all" && card.dataset.area !== area);
        });
      });
    });
  }

  function attachStream(video, camera) {
    if (!camera) return;
    api(camera.control_panel_url).then((detail) => api(detail.hls_api_url)).then(({ url }) => {
      if (window.Hls?.isSupported()) {
        const hls = new window.Hls({ lowLatencyMode: true });
        hls.loadSource(url);
        hls.attachMedia(video);
        video.play().catch(() => {});
        return;
      }
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = url;
        video.play().catch(() => {});
      } else {
        throw new Error("HLS is not supported");
      }
    }).catch(() => {
      const fallback = video.closest(".poc-video-frame")?.querySelector(".video-stream-fallback");
      if (fallback) fallback.hidden = false;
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
      <article class="poc-video-card">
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

  function renderPocOnlyPages(summary) {
    const activity = document.querySelector("#activityStream");
    if (activity) {
      const items = attentionItems(summary);
      const adapter = items.find((item) => item.title.includes("Z-Wave"));
      activity.innerHTML = `
        <div class="stream-day"><span>Now</span><b>Live POC service state</b></div>
        ${adapter ? `<article class="stream-event risk-event" data-event-type="Devices" data-event-risk="true" data-event-search="zwave controller network"><span class="stream-time">${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}<small>current</small></span><span class="stream-line"><i class="stream-dot warning"></i></span><div class="stream-event-body"><div class="stream-event-heading"><span class="event-type-badge devices">Device health</span><span class="event-source">Z-Wave JS</span></div><h3>${escapeHtml(adapter.title)}</h3><p>${escapeHtml(adapter.detail)}</p></div></article>` : ""}
        <article class="stream-event" data-event-type="Devices"><span class="stream-time">Now<small>current</small></span><span class="stream-line"><i class="stream-dot success"></i></span><div class="stream-event-body"><div class="stream-event-heading"><span class="event-type-badge devices">Camera</span><span class="event-source">ONVIF</span></div><h3>${summary.connectors.onvif.online} camera streams are online</h3><p>Home Assistant is receiving H.264 video and serving HLS to the Station control UI.</p></div></article>
        <article class="stream-event" data-event-type="Automation"><span class="stream-time">Now<small>current</small></span><span class="stream-line"><i class="stream-dot success"></i></span><div class="stream-event-body"><div class="stream-event-heading"><span class="event-type-badge automation">Protocol</span><span class="event-source">Matter.js</span></div><h3>Matter controller is ready</h3><p>The controller is available on loopback. Pairing is waiting for a Matter onboarding code.</p></div></article>`;
    }

    const automationLayout = document.querySelector("#view-automations .automation-layout");
    if (automationLayout && !automationLayout.dataset.pocRendered) {
      automationLayout.dataset.pocRendered = "true";
      automationLayout.innerHTML = `
        <section class="panel poc-empty-panel">
          <span class="poc-empty-icon">⌘</span>
          <h2>Home Assistant automation engine is ready</h2>
          <p>No automations exist in the POC yet. Create them in HA Core and their state will appear here through the Station API.</p>
          <a class="button button-primary" href="http://10.10.10.251:8123/config/automation" target="_blank" rel="noreferrer">Open HA automations</a>
        </section>`;
    }

    const playback = document.querySelector("#view-playback .playback-layout");
    if (playback && !playback.dataset.pocRendered) {
      playback.dataset.pocRendered = "true";
      playback.innerHTML = `
        <section class="panel poc-empty-panel">
          <span class="poc-empty-icon">◉</span>
          <h2>No playback source configured</h2>
          <p>The two ONVIF cameras are streaming live. Event recording and retention are part of the next phase.</p>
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
        <div><p class="eyebrow">UNIFIED CAMERA CONTROL</p><h2>${escapeHtml(detail.name)}</h2></div>
        <button class="poc-control-close" type="button" data-poc-close aria-label="Close">×</button>
      </div>
      <div class="poc-video-frame">
        <video muted playsinline autoplay data-control-video></video>
        <img data-control-snapshot src="${escapeHtml(detail.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(detail.name)} snapshot" hidden />
        <div class="poc-video-overlay"><span>● LIVE · ONVIF</span><span>${escapeHtml(detail.state)}</span></div>
        <div class="video-stream-fallback" hidden>Live stream connecting · snapshot remains available</div>
      </div>
      <div class="poc-control-facts">
        <div><span>Area</span><strong>${escapeHtml(detail.area)}</strong></div>
        <div><span>Protocol</span><strong>${escapeHtml(detail.protocol)} / RTSP</strong></div>
        <div><span>Capabilities</span><strong>${detail.capabilities.length} normalized controls</strong></div>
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
    const modal = controlModal();
    const statusTone = detail.online ? "ready" : "offline";
    const controlMarkup = detail.control_type === "thermostat"
      ? `<div class="poc-disabled-climate"><button type="button" disabled>−</button><strong>-- °C</strong><button type="button" disabled>+</button></div>`
      : detail.control_type === "switch"
        ? `<div class="poc-disabled-switch"><span><i></i></span><strong>Power state unavailable</strong></div>`
        : detail.control_type === "lock"
          ? `<div class="poc-disabled-switch"><span class="unknown-node">⌂</span><strong>Lock state unavailable</strong></div>`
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
    const onboarding = event.target.closest("#discoverDevices, [data-action='Add device']");
    if (onboarding) {
      event.stopImmediatePropagation();
      showPocNotice("Matter pairing still requires a device setup code. Z-Wave controller configuration is available in Z-Wave JS UI.");
      return;
    }
    const button = event.target.closest("[data-live-camera]");
    if (button) {
      event.stopImmediatePropagation();
      openCameraControl(button.dataset.liveCamera).catch((error) => console.error(error));
      return;
    }
    const zwaveButton = event.target.closest("[data-zwave-device]");
    if (zwaveButton) {
      event.stopImmediatePropagation();
      openZwaveControl(zwaveButton.dataset.zwaveDevice);
    }
  }, true);

  async function refresh() {
    try {
      state.summary = await api("/api/station/summary");
      renderStatus(state.summary);
      renderOverview(state.summary);
      renderDevices(state.summary);
      renderLive(state.summary);
      renderSettings(state.summary);
      renderPocOnlyPages(state.summary);
    } catch (error) {
      document.body.dataset.stationApi = "offline";
      console.error("Station API refresh failed", error);
    }
  }

  function tickClock() {
    const value = new Date().toLocaleTimeString("en-GB", { hour12: false });
    document.querySelectorAll("[data-live-clock]").forEach((clock) => { clock.textContent = value; });
  }

  window.addEventListener("DOMContentLoaded", () => {
    refresh();
    state.pollTimer = window.setInterval(refresh, 20000);
    state.snapshotTimer = window.setInterval(refreshSnapshots, 6000);
    window.setInterval(tickClock, 1000);
  });
})();
