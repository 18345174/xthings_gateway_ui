(() => {
  const state = { summary: null, pollTimer: null, snapshotTimer: null, deviceId: null, devicePane: "control" };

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

  function deviceIconClass(device) {
    if (device.kind === "camera") return "camera-thumb";
    if (device.control_type === "thermostat") return "climate-thumb";
    if (device.control_type === "switch") return "light-thumb";
    if (device.control_type === "lock") return "lock-thumb";
    return "sensor-thumb";
  }

  function deviceActionMarkup(device, className = "mini-button") {
    if (device.kind === "zwave") {
      return `<button class="${className}" data-zwave-device="${escapeHtml(device.id)}" type="button">${device.control_available ? "Control" : "Control panel"}</button>`;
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
        id: "zwave-controller-offline",
        minutesAgo: 0,
        severity: "warning",
        severityLabel: "Service",
        type: "Devices",
        icon: "Z",
        time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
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
    } else if (summary.connectors.zwave_js.status === "connected" && !summary.connectors.zwave_js.all_nodes_ready) {
      const zwave = summary.connectors.zwave_js;
      items.push({
        id: "zwave-network-warning",
        minutesAgo: 0,
        severity: "warning",
        severityLabel: "Service",
        type: "Devices",
        icon: "Z",
        time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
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
        minutesAgo: 0,
        severity: "critical",
        severityLabel: "Camera",
        type: "Sensors",
        icon: "◉",
        time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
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

  function ensureStatusStrip(view, id) {
    let strip = document.getElementById(id);
    if (strip) return strip;
    strip = document.createElement("div");
    strip.id = id;
    strip.className = "poc-status-strip home-status-rail";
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
    [["overview", 0], ["devices", 1], ["live", 2], ["settings", 3]].forEach(([viewId, index]) => {
      const view = document.getElementById(`view-${viewId}`);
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

  function renderDevices(summary) {
    const grid = document.querySelector("#deviceGrid");
    if (!grid) return;
    grid.dataset.deviceCount = String(Math.min(summary.devices.length, 4));
    const signature = summary.devices.map((device) => `${device.id}:${device.online}:${device.status_label || ""}`).join(",");
    if (grid.dataset.signature === signature) return;
    grid.dataset.signature = signature;
    grid.innerHTML = summary.devices.map((device) => {
      if (device.kind === "camera") {
        return `
          <article class="device-card poc-camera-card" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="ONVIF" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area}`.toLowerCase())}">
            <img class="live-camera-thumb" src="${escapeHtml(device.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(device.name)} snapshot" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" />
            <div class="camera-surface-top">
              <span class="camera-context-chip"><b>◉</b> Camera</span>
              <span class="device-status ${device.online ? "online" : "standby"}"><i></i>${device.online ? "Live" : "Offline"}</span>
              <button class="kebab" type="button" aria-label="Camera options">⋯</button>
            </div>
            <div class="camera-surface-identity">
              <span>${escapeHtml(device.area)}</span>
              <h3>${escapeHtml(device.name)}</h3>
              <p>${escapeHtml(device.profile)} · ${escapeHtml(device.transport)}</p>
            </div>
            <div class="camera-surface-footer">
              <button class="camera-area-button area-change" data-area-device="${escapeHtml(device.id)}" type="button">Area · ${escapeHtml(device.area)}</button>
              <div class="device-card-actions"><button class="mini-button" data-view-target="live" type="button">Live</button><button class="control-panel-button" data-live-camera="${escapeHtml(device.primary_entity_id)}" type="button">Open</button></div>
            </div>
          </article>`;
      }
      return `
        <article class="device-card poc-zwave-card" data-zwave-device="${escapeHtml(device.id)}" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="Z-Wave" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area} ${device.device_class}`.toLowerCase())}">
          <div class="device-card-top"><div class="device-thumb ${deviceIconClass(device)}">${escapeHtml(device.icon || "Z")}</div><span class="device-status ${device.online ? "online" : "standby"}"><i></i>${escapeHtml(deviceStateLabel(device))}</span><button class="kebab" type="button">⋮</button></div>
          <div class="poc-zwave-card-visual"><strong>${escapeHtml(device.device_class || "Paired node")}</strong><span>Node ${escapeHtml(String(device.node_id).padStart(3, "0"))} · ${escapeHtml(device.transport)}</span></div>
          <h3>${escapeHtml(device.name)}</h3>
          <p>${escapeHtml(device.area)} · Z-Wave JS</p>
          <div class="device-area"><span>Area</span><strong>${escapeHtml(device.area)}</strong><button class="area-change" data-area-device="${escapeHtml(device.id)}" type="button">Change</button></div>
          <div class="device-tags"><span>${escapeHtml(device.control_type === "unknown" ? "Node" : device.control_type)}</span><span>Z-Wave</span>${device.secure ? "<span>S2</span>" : ""}</div>
          <div class="device-card-footer"><div><strong>${device.control_available ? "Controls ready" : "Limited access"}</strong><small>${escapeHtml(device.access_note)}</small></div><div class="device-card-actions"><button class="control-panel-button" type="button" data-zwave-device="${escapeHtml(device.id)}">Control panel</button></div></div>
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
      identityFields[2].textContent = "RK3568";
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
          <p>Automations run in Core. This page does not open Home Assistant.</p>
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

  function readingText(reading) {
    if (reading.state) return reading.state;
    if (typeof reading.value === "number") return String(reading.value);
    return String(reading.value ?? "—");
  }

  function formatWhen(value) {
    if (!value) return "Not reported";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString("zh-CN", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function featureIcon(feature) {
    return {
      lock: "⌂",
      battery: "⌁",
      notification: "!",
      switch: "☼",
      level: "◐",
      thermostat: "≈",
      sensor: "◌",
      "sensor-binary": "◌",
      "user-code": "#",
      "user-credential": "#",
      configuration: "⚙",
      firmware: "⇧",
      identity: "◈",
      version: "v",
    }[feature.id] || "Z";
  }

  function primaryControlMarkup(detail) {
    const lock = (detail.features || []).find((feature) => feature.kind === "lock");
    if (!lock) return `<section class="zw-card"><p class="zw-empty">这台设备没有上报可操作的主控制。</p></section>`;
    const locked = detail.lock_state === "locked";
    const unlocked = detail.lock_state === "unlocked";
    const tone = locked ? "locked" : unlocked ? "unlocked" : "unknown";
    const action = locked ? "unlock" : "lock";
    const hint = locked ? "点击按钮开锁" : unlocked ? "点击按钮上锁" : "等待门锁状态";
    const button = detail.control_available && (locked || unlocked)
      ? `<button class="zw-orb ${tone}" type="button" data-lock-command="${action}" aria-label="${hint}"><span>${locked ? "⌂" : "⌑"}</span></button>`
      : `<div class="zw-orb unknown"><span>⌂</span></div>`;
    const statistics = detail.statistics || {};
    const battery = Number.isInteger(detail.battery) ? detail.battery : null;
    const tiles = [
      ["门磁", detail.door_status || "未知", "门状态"],
      ["电池", battery == null ? "—" : `${battery}%`, "电量"],
      ["最近活动", formatWhen(statistics.last_seen), "最后通信"],
    ];
    return `<section class="zw-card">
      <div class="zw-card-head">
        <h2>门锁状态</h2>
        <span class="zw-pill ${tone}">${locked ? "已上锁" : unlocked ? "已开锁" : "未知"}</span>
      </div>
      <div class="zw-control">
        ${button}
        <strong>${locked ? "已上锁" : unlocked ? "已开锁" : "状态未知"}</strong>
        <p>${escapeHtml(hint)} · 门${escapeHtml(detail.door_status || "未知")} · 锁舌${escapeHtml(detail.bolt_status || "未知")}</p>
      </div>
      <div class="zw-tiles">
        ${tiles.map(([title, value, note]) => `<article><small>${title}</small><strong>${escapeHtml(String(value))}</strong><span>${note}</span>${title === "电池" && battery != null ? `<i><b style="width:${Math.max(0, Math.min(100, battery))}%"></b></i>` : ""}</article>`).join("")}
      </div>
    </section>`;
  }

  function factList(readings) {
    if (!readings?.length) return `<p class="device-settings-empty">No reading reported.</p>`;
    return `<div class="device-fact-list">${readings.map((reading) => `<div><span>${escapeHtml(reading.label)}</span><b>${escapeHtml(readingText(reading))}</b></div>`).join("")}</div>`;
  }

  function settingsMarkup(detail) {
    const statistics = detail.statistics || {};
    const features = detail.features || [];
    const feature = (id) => features.find((item) => item.id === id);
    const sections = [
      {
        title: "Radio",
        body: factList([
          { label: "Signal", value: statistics.rssi == null ? "—" : `${statistics.rssi} dBm` },
          { label: "Commands sent", value: statistics.commands_tx ?? "—" },
          { label: "Commands received", value: statistics.commands_rx ?? "—" },
          { label: "Timeouts", value: statistics.timeouts ?? "—" },
          { label: "Last seen", value: formatWhen(statistics.last_seen) },
          { label: "Battery", value: Number.isInteger(detail.battery) ? `${detail.battery}%` : "—" },
        ]),
      },
      { title: "Notifications", body: factList(feature("notification")?.readings) },
      { title: "Identity", body: factList(feature("identity")?.readings) },
      { title: "Version", body: factList(feature("version")?.readings) },
    ];
    const extra = features.filter((item) => ["user-code", "user-credential", "firmware"].includes(item.id));
    const extraMarkup = extra.length
      ? `<section class="device-settings-block"><h2>Also reported</h2><div class="device-support-list">${extra.map((item) => `<span><b>${featureIcon(item)}</b>${escapeHtml(item.title)}</span>`).join("")}</div></section>`
      : "";
    return `<div class="device-settings">${sections.map((section) => `<section class="device-settings-block"><h2>${escapeHtml(section.title)}</h2>${section.body}</section>`).join("")}${configurationMarkup(detail)}${extraMarkup}<section class="device-settings-block"><h2>设备维护</h2><p class="device-settings-empty">开启 Z-Wave 移除模式后，请在传感器上执行设备规定的移除操作。</p><button type="button" class="device-remove-action" data-sensor-remove>开启 Z-Wave 移除模式</button><p class="device-remove-status" data-sensor-remove-status hidden></p></section></div>`;
  }


  function configurationMarkup(detail) {
    const feature = (detail.features || []).find((item) => item.id === "configuration");
    if (!feature) return "";
    const count = (feature.readings || []).filter((reading) => Number.isInteger(reading.parameter)).length;
    return `<section class="device-settings-block"><h2>Configuration</h2><button type="button" class="sensor-settings-nav" data-open-configuration><span><strong>Configuration</strong><small>${count ? `${count} 个参数` : "查看设备参数"}</small></span><b>›</b></button></section>`;
  }

  function configurationPageMarkup(detail) {
    const feature = (detail.features || []).find((item) => item.id === "configuration");
    const readings = (feature?.readings || []).filter((reading) => Number.isInteger(reading.parameter));
    if (!readings.length) {
      return `<div class="device-settings"><section class="device-settings-block"><h2>Configuration</h2><p class="device-settings-empty">设备支持配置，但当前还没有上报参数。唤醒设备后可以读取和修改。</p></section></div>`;
    }
    const rows = readings.map((reading) => {
      const parameter = reading.parameter;
      const propertyKey = Number.isInteger(reading.property_key) ? reading.property_key : "";
      const hint = [
        reading.min != null && reading.max != null ? `${reading.min}–${reading.max}` : "",
        reading.default != null ? `默认 ${reading.default}` : "",
      ].filter(Boolean).join(" · ");
      const disabled = reading.writeable === false ? "disabled" : "";
      const control = Array.isArray(reading.options) && reading.options.length
        ? `<select data-config-input="${parameter}" data-config-key="${propertyKey}" ${disabled}>${reading.options.map((option) => `<option value="${option.value}" ${Number(option.value) === Number(reading.value) ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select>`
        : `<input data-config-input="${parameter}" data-config-key="${propertyKey}" type="number" inputmode="numeric" value="${escapeHtml(String(reading.value))}" ${reading.min != null ? `min="${reading.min}"` : ""} ${reading.max != null ? `max="${reading.max}"` : ""} ${reading.step != null ? `step="${reading.step}"` : "step=\"1\""} ${disabled}>`;
      return `<label class="sensor-config-row"><span><strong>${escapeHtml(reading.label)}</strong><small>参数 ${parameter}${propertyKey === "" ? "" : ` · bit ${propertyKey}`}${hint ? ` · ${escapeHtml(hint)}` : ""}</small></span>${control}<button type="button" data-config-save="${parameter}" data-config-key="${propertyKey}" ${disabled}>保存</button></label>`;
    }).join("");
    return `<div class="device-settings"><section class="device-settings-block"><h2>Configuration</h2><p class="device-settings-empty">修改会写入设备的 Z-Wave Configuration 参数。休眠设备会在下一次唤醒后生效。</p><div class="sensor-config-list">${rows}</div><p class="device-remove-status" data-config-status hidden></p></section></div>`;
  }

  function bindConfigurationSaves(root, detail) {
    root.querySelectorAll("[data-config-save]").forEach((button) => {
      button.addEventListener("click", async () => {
        const parameter = Number(button.dataset.configSave);
        const propertyKey = button.dataset.configKey;
        const input = root.querySelector(`[data-config-input="${parameter}"][data-config-key="${propertyKey}"]`);
        const status = root.querySelector("[data-config-status]");
        const value = Number(input.value);
        if (!Number.isFinite(value)) {
          status.hidden = false;
          status.textContent = "请输入有效的配置值";
          return;
        }
        button.disabled = true;
        status.hidden = false;
        status.textContent = "正在写入配置…";
        try {
          await api(`/api/station/zwave/node/${detail.node_id}/configuration`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ parameter, value, ...(propertyKey === "" ? {} : { property_key: Number(propertyKey) }) }),
          });
          status.textContent = "配置已发送。休眠设备会在下一次唤醒后生效。";
        } catch (error) {
          status.textContent = error.message || "配置写入失败";
        } finally {
          button.disabled = input.disabled;
        }
      });
    });
  }

  function openSensorSettings(detail) {
    document.getElementById("deviceSettingsOverlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "deviceSettingsOverlay";
    overlay.className = "sensor-settings-overlay";
    overlay.innerHTML = `<section class="sensor-settings-sheet" role="dialog" aria-modal="true" aria-labelledby="sensorSettingsTitle"></section>`;
    document.body.appendChild(overlay);
    const sheet = overlay.querySelector(".sensor-settings-sheet");
    const close = () => overlay.remove();
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
    const bindConfiguration = () => bindConfigurationSaves(sheet, detail);
    const showSettings = () => {
      sheet.innerHTML = `<header><div><p>设备设置</p><h2 id="sensorSettingsTitle">${escapeHtml(detail.name || `Node ${detail.node_id}`)}</h2></div><button type="button" data-settings-close aria-label="关闭">×</button></header>${settingsMarkup(detail)}`;
      sheet.querySelector("[data-settings-close]").addEventListener("click", close);
      sheet.querySelector("[data-open-configuration]")?.addEventListener("click", showConfiguration);
      sheet.querySelector("[data-sensor-remove]")?.addEventListener("click", async (event) => {
        if (!window.confirm("确定进入 Z-Wave 移除模式吗？请确认设备会被移出网络。")) return;
        const button = event.currentTarget;
        const status = sheet.querySelector("[data-sensor-remove-status]");
        button.disabled = true;
        status.hidden = false;
        status.textContent = "正在开启移除模式，请在传感器上确认…";
        try {
          await api("/api/station/zwave/exclusion/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          const poll = window.setInterval(async () => {
            try {
              const job = await api("/api/station/zwave/inclusion");
              if (job.operation !== "exclusion") return;
              status.textContent = job.message || "移除模式已开启，请在传感器上确认…";
              if (["completed", "failed", "cancelled", "aborted"].includes(job.status)) {
                window.clearInterval(poll);
                if (job.status === "completed" && job.node_id === Number(detail.node_id)) {
                  close();
                  showPocNotice("设备已从 Z-Wave 网络移除");
                  state.deviceId = null;
                  state.devicePane = "control";
                  showStationView("devices");
                } else if (job.status === "completed") {
                  status.textContent = "移除流程已完成，请刷新设备列表确认结果";
                  button.disabled = false;
                } else {
                  status.textContent = job.message || "移除流程未完成";
                  button.disabled = false;
                }
              }
            } catch (_) {}
          }, 1500);
        } catch (error) {
          status.textContent = error.message || "无法开启移除模式";
          button.disabled = false;
        }
      });
    };
    const showConfiguration = () => {
      sheet.innerHTML = `<header><div><p>设备设置</p><h2 id="sensorSettingsTitle">Configuration</h2></div><button type="button" data-settings-back aria-label="返回">←</button></header>${configurationPageMarkup(detail)}`;
      sheet.querySelector("[data-settings-back]").addEventListener("click", showSettings);
      bindConfiguration();
    };
    showSettings();
  }

  function logMarkup(detail) {
    const entries = detail.log || [];
    const rows = entries.length
      ? entries.slice().reverse().map((entry) => `<li class="${escapeHtml(entry.kind || "event")}"><time>${escapeHtml(formatWhen(entry.time))}</time><span>${escapeHtml(entry.message || "")}</span></li>`).join("")
      : `<li class="empty"><time>—</time><span>No commands yet. Lock and unlock actions will appear here.</span></li>`;
    return `<section class="zw-card zw-log">
      <div class="zw-card-head"><h2>活动日志</h2><span>${entries.length} 条</span></div>
      <ol>${rows}</ol>
    </section>`;
  }

  function openDeviceSettings(detail, page) {
    document.getElementById("deviceSettingsOverlay")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "deviceSettingsOverlay";
    overlay.className = "fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/45 p-4 sm:p-8";
    overlay.innerHTML = `<section class="sensor-settings-sheet w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-auto rounded-2xl bg-white shadow-2xl" data-settings-dialog role="dialog" aria-modal="true" aria-labelledby="deviceSettingsTitle"></section>`;
    document.body.appendChild(overlay);
    const dialog = overlay.querySelector("[data-settings-dialog]");
    const close = () => overlay.remove();
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
    const identity = (detail.features || []).find((feature) => feature.id === "identity");
    const identityValue = (label) => identity?.readings?.find((reading) => reading.label === label)?.value;
    const info = [
      ["设备名称", detail.name || detail.label || `Node ${detail.node_id}`],
      ["节点 ID", `Node ${detail.node_id}`],
      ["区域", detail.area || "未分区"],
      ["制造商 ID", identityValue("Manufacturer ID") == null ? "未知" : String(identityValue("Manufacturer ID"))],
      ["产品类型 ID", identityValue("Product type") == null ? "未知" : String(identityValue("Product type"))],
      ["产品 ID", identityValue("Product ID") == null ? "未知" : String(identityValue("Product ID"))],
      ["协议", "Z-Wave"],
    ];
    const showConfiguration = () => {
      dialog.innerHTML = `<header><div><p>设备设置</p><h2 id="deviceSettingsTitle">Configuration</h2></div><button type="button" data-settings-back aria-label="返回">←</button></header>${configurationPageMarkup(detail)}`;
      dialog.querySelector("[data-settings-back]").addEventListener("click", showSettings);
      bindConfigurationSaves(dialog, detail);
    };
    const showSettings = () => {
      dialog.innerHTML = `<header><div><p>设备设置</p><h2 id="deviceSettingsTitle">${escapeHtml(detail.name || `Node ${detail.node_id}`)}</h2></div><button type="button" data-settings-close aria-label="关闭">×</button></header><div class="device-settings"><section class="device-settings-block"><h2>基本信息</h2><div class="device-fact-list">${info.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b></div>`).join("")}</div></section>${configurationMarkup(detail)}<section class="device-settings-block"><h2>删除设备</h2><p class="device-settings-empty">启动 Z-Wave 移除模式后，请在锁具上执行移除操作。设备成功退出网络后，Station 会自动确认删除。</p><button type="button" class="device-remove-action" data-device-remove>开启 Z-Wave 移除模式</button><p class="device-remove-status" data-remove-status hidden></p></section></div>`;
      dialog.querySelector("[data-settings-close]").addEventListener("click", close);
      dialog.querySelector("[data-open-configuration]")?.addEventListener("click", showConfiguration);
      dialog.querySelector("[data-device-remove]").addEventListener("click", async (event) => {
        const button = event.currentTarget;
        if (!window.confirm("确定进入 Z-Wave 移除模式吗？请确认锁具会被移出网络。")) return;
        button.disabled = true;
        const status = dialog.querySelector("[data-remove-status]");
        status.hidden = false;
        status.textContent = "正在开启移除模式，请在锁具上确认…";
        try {
          await api("/api/station/zwave/exclusion/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          const poll = window.setInterval(async () => {
            try {
              const job = await api("/api/station/zwave/inclusion");
              if (job.operation !== "exclusion") return;
              status.textContent = job.message || (job.status === "running" ? "移除模式已开启，请在锁具上确认…" : "正在处理移除结果…");
              if (["completed", "failed", "cancelled", "aborted"].includes(job.status)) {
                window.clearInterval(poll);
                if (job.status === "completed" && job.node_id === Number(detail.node_id)) {
                  close();
                  showPocNotice("设备已从 Z-Wave 网络移除");
                  state.deviceId = null;
                  state.devicePane = "control";
                  showStationView("devices");
                } else if (job.status === "completed") {
                  status.textContent = "移除流程已完成，请刷新设备列表确认结果";
                  button.disabled = false;
                } else {
                  status.textContent = job.message || "设备移除未完成";
                  button.disabled = false;
                }
              }
            } catch (_) {}
          }, 1500);
        } catch (error) {
          status.textContent = error.message || "无法开启移除模式";
          button.disabled = false;
        }
      });
    };
    showSettings();
  }

  function sensorFeatureTitle(feature) {
    return {
      notification: "事件通知",
      sensor: "传感器读数",
      "sensor-binary": "状态传感器",
      level: "数值读数",
      thermostat: "环境控制",
    }[feature.id] || feature.title || "传感器能力";
  }

  function sensorStatus(detail) {
    // Battery sensors report online=false while asleep; ready is the
    // controller's capability/readiness signal and must take precedence.
    if (detail.ready === false) return ["offline", "离线"];
    if (detail.ready === true) return ["ready", "在线"];
    return ["unknown", "等待通信"];
  }

  function sensorPageMarkup(detail) {
    const [statusClass, statusLabel] = sensorStatus(detail);
    const features = (detail.features || []).filter((feature) =>
      ["notification", "sensor", "sensor-binary", "level", "thermostat"].includes(feature.id)
      && feature.readings?.length,
    );
    const battery = Number.isInteger(detail.battery) ? detail.battery : null;
    const statistics = detail.statistics || {};
    const tiles = [];
    if (battery != null) tiles.push(["电池", `${battery}%`, "电池电量", `<i><b style="width:${Math.max(0, Math.min(100, battery))}%"></b></i>`]);
    if (statistics.last_seen) tiles.push(["最近活动", formatWhen(statistics.last_seen), "最后通信", ""]);
    const cards = features.map((feature) => `<section class="zw-card sensor-feature-card"><div class="zw-card-head"><h2>${escapeHtml(sensorFeatureTitle(feature))}</h2><span>${escapeHtml(feature.title || feature.id)}</span></div>${factList(feature.readings)}</section>`).join("");
    const empty = !cards ? `<section class="zw-card"><p class="zw-empty">设备尚未上报传感器读数，唤醒设备后将显示可用数据。</p></section>` : "";
    const capabilityText = features.length ? `${features.length} 项传感能力` : "等待传感数据";
    return `<div class="sensor-device-page"><header class="device-top"><button class="device-back" type="button" data-device-back aria-label="返回设备列表">←</button><div><p class="eyebrow">Z-WAVE SENSOR · NODE ${escapeHtml(detail.node_id)}</p><h1>${escapeHtml(detail.name || detail.label || `Node ${detail.node_id}`)}</h1><p>${escapeHtml(detail.area || "未分区")} · ${escapeHtml(detail.device_class || "通用传感器")}</p></div><button class="device-settings-button ${state.devicePane === "settings" ? "selected" : ""}" type="button" data-device-settings aria-label="设备设置">⚙</button></header><section class="zw-card sensor-summary-card"><div class="zw-card-head"><h2>传感器状态</h2><span class="zw-pill ${statusClass}">${statusLabel}</span></div><div class="zw-control"><div class="zw-orb sensor-orb ${statusClass}"><span>◌</span></div><strong>${escapeHtml(capabilityText)}</strong><p>${statusLabel} · 页面仅显示设备实际支持并上报的传感器类型</p></div>${tiles.length ? `<div class="zw-tiles">${tiles.map(([title, value, note, extra]) => `<article><small>${title}</small><strong>${escapeHtml(value)}</strong><span>${note}</span>${extra || ""}</article>`).join("")}</div>` : ""}</section><div class="zw-layout sensor-layout">${cards}${empty}${logMarkup(detail)}</div></div>`;
  }


  function switchPageMarkup(detail) {
    const open = detail.switch_state === "on";
    const closed = detail.switch_state === "off";
    const tone = open ? "on" : closed ? "off" : "unknown";
    const action = open ? "off" : "on";
    const label = open ? "已打开" : closed ? "已关闭" : "状态未知";
    const hint = open ? "点击关闭" : "点击打开";
    const button = detail.control_available
      ? `<button class="zw-orb switch-orb ${tone}" type="button" data-switch-command="${action}" aria-label="${hint}"><span>${open ? "开" : "关"}</span></button>`
      : `<div class="zw-orb switch-orb unknown"><span>关</span></div>`;
    const statistics = detail.statistics || {};
    const tiles = [["状态", label, open ? "阀门打开" : closed ? "阀门关闭" : "等待状态"]];
    if (statistics.last_seen) tiles.push(["最近活动", formatWhen(statistics.last_seen), "最后通信"]);
    return `<div class="sensor-device-page"><header class="device-top"><button class="device-back" type="button" data-device-back aria-label="返回设备列表">←</button><div><p class="eyebrow">Z-WAVE SWITCH · NODE ${escapeHtml(detail.node_id)}</p><h1>${escapeHtml(detail.name || detail.label || `Node ${detail.node_id}`)}</h1><p>${escapeHtml(detail.area || "未分区")} · ${escapeHtml(detail.device_class || "开关")}</p></div><button class="device-settings-button" type="button" data-device-settings aria-label="设备设置">⚙</button></header><section class="zw-card sensor-summary-card"><div class="zw-card-head"><h2>开关状态</h2><span class="zw-pill ${tone}">${label}</span></div><div class="zw-control">${button}<strong>${label}</strong><p>${hint} · 点击切换水阀开关</p></div><div class="zw-tiles">${tiles.map(([title, value, note]) => `<article><small>${title}</small><strong>${escapeHtml(String(value))}</strong><span>${note}</span></article>`).join("")}</div></section><div class="zw-layout sensor-layout">${logMarkup(detail)}</div></div>`;
  }

  async function renderDevicePage() {
    const page = document.querySelector("#devicePage");
    if (!page || !state.deviceId) return;
    const summaryDevice = state.summary?.devices.find((item) => item.id === state.deviceId && item.kind === "zwave");
    if (!summaryDevice) {
      page.innerHTML = `<div class="page-heading"><div><p class="eyebrow">DEVICE</p><h1>Device unavailable</h1></div></div><button class="button button-secondary" type="button" data-device-back>Back to devices</button>`;
      return;
    }
    let detail = summaryDevice;
    try {
      detail = await api(`/api/station/zwave/node/${summaryDevice.node_id}`);
    } catch (error) {
      console.error(error);
    }
    if (state.deviceId !== summaryDevice.id) return;
    const frame = page.querySelector("iframe");
    if (frame && frame.dataset.node === String(detail.node_id)) return;
    const hasLockControl = (detail.features || []).some((feature) => feature.kind === "lock");
    const hasSwitchControl = !hasLockControl && (detail.control_type === "switch" || (detail.features || []).some((feature) => feature.id === "switch"));
    if (hasSwitchControl) {
      page.className = "view active";
      page.innerHTML = switchPageMarkup(detail);
      page.querySelector("[data-device-back]")?.addEventListener("click", () => {
        state.deviceId = null;
        window.showStationView?.("devices");
      });
      page.querySelector("[data-device-settings]")?.addEventListener("click", () => openSensorSettings(detail));
      page.querySelector("[data-switch-command]")?.addEventListener("click", async (event) => {
        const button = event.currentTarget;
        const action = button.dataset.switchCommand;
        button.disabled = true;
        button.classList.add("busy");
        try {
          await api(`/api/station/zwave/node/${detail.node_id}/switch`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          });
          showPocNotice(action === "on" ? "打开命令已发送" : "关闭命令已发送");
          await refresh();
        } catch (error) {
          showPocNotice(error.message || "开关命令失败");
          button.disabled = false;
          button.classList.remove("busy");
        }
      });
      return;
    }
    if (!hasLockControl) {
      page.className = "view active";
      page.innerHTML = sensorPageMarkup(detail);
      page.querySelector("[data-device-back]")?.addEventListener("click", () => {
        state.deviceId = null;
        window.showStationView?.("devices");
      });
      page.querySelector("[data-device-settings]")?.addEventListener("click", () => openSensorSettings(detail));
      return;
    }
    if (!page.querySelector("#lockToggleBtn")) {
      const html = await fetch(`./zwave-console.html?node=${encodeURIComponent(detail.node_id)}&v=20261213-device-settings6&t=${Date.now()}`, { cache: "no-store" }).then((response) => response.text());
      const parsed = new DOMParser().parseFromString(html, "text/html");
      page.className = "view active";
      page.replaceChildren();
      ["lockCard", "quickSettings", "activityLog"].forEach((id) => {
        const node = parsed.getElementById(id);
        if (node) page.appendChild(node);
      });
      const addUserModal = parsed.getElementById("addCodeModal");
      if (addUserModal) document.body.appendChild(addUserModal);
      const runner = document.createElement("script");
      runner.textContent = [...parsed.querySelectorAll("script")].map((script) => script.textContent).find((code) => code.includes("function mountZwaveConsole")) || "";
      document.body.appendChild(runner);
      window.stationZwaveNode = detail.node_id;
      window.mountZwaveConsole?.();
    }
    if (!page.dataset.settingsBound) {
      page.dataset.settingsBound = "true";
      page.addEventListener("click", (event) => {
        const button = event.target.closest("#lockSettingsBtn");
        if (!button || !page.contains(button)) return;
        event.preventDefault();
        event.stopPropagation();
        openDeviceSettings(detail, page);
      });
    }
    if (!page.dataset.fingerprintBound) {
      page.dataset.fingerprintBound = "true";
      page.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-fingerprint-action]");
        if (!button || !page.contains(button)) return;
        event.preventDefault();
        event.stopPropagation();
        const action = button.dataset.fingerprintAction;
        const userId = Number(button.dataset.userId);
        const slot = button.dataset.fingerprintSlot ? Number(button.dataset.fingerprintSlot) : null;
        if (action === "delete" && !window.confirm(`确定删除指纹 ${slot}？`)) return;
        button.disabled = true;
        try {
          let result;
          if (action === "delete") {
            result = await api(`/api/station/zwave/node/${detail.node_id}/users/${userId}/fingerprints/${slot}/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
            showPocNotice(`指纹 ${slot} 已删除`);
          } else {
            const title = action === "edit" ? `重新录入指纹 ${slot}` : "添加指纹";
            const progress = document.createElement("div");
            progress.id = "fingerprintLearnDialog";
            progress.className = "fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-4";
            progress.innerHTML = `<div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true"><div class="flex items-start justify-between gap-4"><div><h2 class="text-lg font-semibold text-slate-900">${title}</h2><p class="mt-1 text-sm text-slate-500">请按锁具提示重复按压同一根手指</p></div><button type="button" data-fingerprint-cancel class="text-sm text-slate-500 hover:text-slate-900">取消</button></div><div class="mt-6 grid grid-cols-3 gap-2" data-fingerprint-steps><span class="h-2 rounded-full bg-indigo-600"></span><span class="h-2 rounded-full bg-slate-200"></span><span class="h-2 rounded-full bg-slate-200"></span></div><p class="mt-4 text-center text-sm font-medium text-slate-700" data-fingerprint-status>正在连接锁具…</p><p class="mt-1 text-center text-xs text-slate-400">每次按压完成后，进度会点亮一段</p></div>`;
            document.body.appendChild(progress);
            let timer = null;
            let step = 1;
            const cancel = async () => {
              if (timer) window.clearTimeout(timer);
              try { await api(`/api/station/zwave/node/${detail.node_id}/fingerprints/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch (_) {}
              progress.remove();
            };
            progress.querySelector("[data-fingerprint-cancel]").addEventListener("click", cancel, { once: true });
            try {
              result = await api(`/api/station/zwave/node/${detail.node_id}/users/${userId}/fingerprints`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(slot ? { slot, timeout: 60 } : { timeout: 60 }) });
              const learnedSlot = Number(result.slot || slot);
              const status = progress.querySelector("[data-fingerprint-status]");
              if (status) status.textContent = "采集模式已启动，请在锁具上按压指纹";
              const poll = window.setInterval(async () => {
                try {
                  const check = await api(`/api/station/zwave/node/${detail.node_id}`);
                  const learning = check.fingerprint_learning || {};
                  if (Number(learning.user_id) === userId && Number(learning.slot) === learnedSlot) {
                    const remaining = Number(learning.steps_remaining);
                    const completed = Number.isFinite(remaining) ? Math.max(0, Math.min(3, 3 - remaining)) : 0;
                    [...progress.querySelectorAll("[data-fingerprint-steps] span")].forEach((item, index) => { item.className = `h-2 rounded-full ${index < completed ? "bg-indigo-600" : "bg-slate-200"}`; });
                    const status = progress.querySelector("[data-fingerprint-status]");
                    if (learning.status === "learning") {
                      if (status) status.textContent = remaining > 0 ? `请继续按压指纹，还需 ${remaining} 次` : "正在等待锁具确认…";
                      return;
                    }
                    if (learning.status === "failed") {
                      window.clearInterval(poll);
                      if (timer) window.clearTimeout(timer);
                      progress.remove();
                      showPocNotice("设备未完成指纹采集，请重新尝试");
                      return;
                    }
                    if (learning.status === "completed" || (learning.status === "learning" && remaining === 0)) {
                      window.clearInterval(poll);
                      if (timer) window.clearTimeout(timer);
                      progress.remove();
                      showPocNotice(`指纹 ${learnedSlot} 采集完成`);
                    }
                  }
                } catch (_) {}
              }, 2000);
              window.setTimeout(() => {
                window.clearInterval(poll);
                if (progress.isConnected) {
                  const waiting = progress.querySelector("[data-fingerprint-status]");
                  if (waiting) waiting.textContent = "仍在等待锁具确认，请继续按压或点击取消";
                }
              }, 65000);
            } catch (error) {
              if (timer) window.clearTimeout(timer);
              progress.remove();
              throw error;
            }
          }
        } catch (error) {
          showPocNotice(error.message || "指纹操作失败");
        } finally {
          button.disabled = false;
        }
      });
    }
    if (!page.dataset.userStateBound) {
      page.dataset.userStateBound = "true";
      page.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-user-toggle]");
        if (!button || !page.contains(button)) return;
        event.preventDefault();
        event.stopPropagation();
        const slot = Number(button.dataset.userToggle);
        const enabled = button.classList.contains("bg-emerald-500");
        button.disabled = true;
        try {
          const result = await api(`/api/station/zwave/node/${detail.node_id}/users/${slot}/state`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ active: !enabled }),
          });
          const active = result.active === true;
          button.classList.toggle("bg-emerald-500", active);
          button.classList.toggle("bg-slate-300", !active);
          button.title = active ? "点击禁用" : "点击启用";
          const knob = button.querySelector("span");
          knob?.classList.toggle("translate-x-4", active);
          knob?.classList.toggle("translate-x-0", !active);
          showPocNotice(active ? "用户凭据已启用" : "用户凭据已禁用");
        } catch (error) {
          showPocNotice(error.message || "用户状态更新失败");
        } finally {
          button.disabled = false;
        }
      });
    }
    page.querySelector("[data-device-settings]")?.addEventListener("click", () => {
      state.devicePane = state.devicePane === "settings" ? "control" : "settings";
      renderDevicePage();
    });
    page.querySelectorAll("[data-lock-command]").forEach((button) => {
      button.addEventListener("click", async () => {
        const action = button.dataset.lockCommand;
        page.querySelectorAll("[data-lock-command]").forEach((item) => { item.disabled = true; item.classList.add("busy"); });
        try {
          await api(`/api/station/zwave/node/${detail.node_id}/lock`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          });
          showPocNotice(action === "lock" ? "Lock command sent" : "Unlock command sent");
          await refresh();
        } catch (error) {
          showPocNotice(error.message);
          page.querySelectorAll("[data-lock-command]").forEach((item) => { item.disabled = false; });
        }
      });
    });
  }

  function openDevicePage(deviceId, options = {}) {
    state.deviceId = deviceId;
    state.devicePane = "control";
    window.showStationView?.("device");
    const hash = `#device/${encodeURIComponent(deviceId)}`;
    if (window.location.hash !== hash) window.history.replaceState(null, "", hash);
    renderDevicePage();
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
    const button = event.target.closest("[data-live-camera]");
    if (button) {
      event.stopImmediatePropagation();
      openCameraControl(button.dataset.liveCamera).catch((error) => console.error(error));
      return;
    }
    const zwaveTarget = event.target.closest("[data-zwave-device]");
    if (zwaveTarget && !event.target.closest(".area-change, .kebab, [data-live-camera], [data-view-target]")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      openDevicePage(zwaveTarget.dataset.zwaveDevice);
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
      if (state.deviceId && document.querySelector("#devicePage")?.classList.contains("active")) renderDevicePage();
    } catch (error) {
      document.body.dataset.stationApi = "offline";
      console.error("Station API refresh failed", error);
    }
  }

  function tickClock() {
    const now = new Date();
    const value = now.toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit" });
    document.querySelectorAll("[data-live-clock]").forEach((clock) => { clock.textContent = value; });
    document.querySelectorAll("[data-home-clock]").forEach((clock) => { clock.textContent = value; });
  }

  window.addEventListener("DOMContentLoaded", () => {
    tickClock();
    const route = window.location.hash.replace(/^#/, "");
    const [view, encodedDeviceId] = route.split("/");
    if (view === "device" && encodedDeviceId) {
      state.deviceId = decodeURIComponent(encodedDeviceId);
      window.showStationView?.("device", { persist: false });
    }
    refresh().then(() => {
      if (state.deviceId && document.querySelector("#devicePage")?.classList.contains("active")) renderDevicePage();
    });
    window.addEventListener("station:refresh", refresh);
    state.pollTimer = window.setInterval(refresh, 20000);
    state.snapshotTimer = window.setInterval(refreshSnapshots, 6000);
    window.setInterval(tickClock, 1000);
  });
})();
