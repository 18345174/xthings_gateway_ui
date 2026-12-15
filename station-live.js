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
        type: "Sensors",
        icon: "◉",
        time: Number.isNaN(created.getTime()) ? "" : created.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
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
    if (!summary.connectors.zwave_js.adapter_available) {
      items.push({
        id: "zwave-controller-offline",
        railOrder: 1000,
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
        railOrder: 1001,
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
        railOrder: 1002,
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

  function renderStatus(summary) {
    const connectors = summary.connectors;
    document.querySelectorAll(".poc-status-strip").forEach((strip) => strip.remove());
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
    const assignments = summary.area_assignments || {};
    (window.stationDeviceCatalog || []).forEach((device) => {
      const record = assignments[device.id];
      if (record?.area) device.area = record.area;
    });
    window.renderStationAreas?.(summary.areas);
    const catalogAreas = (window.stationDeviceCatalog || []).map((device) => `${device.id}:${device.area}`).join(",");
    const signature = `${summary.devices.map((device) => `${device.id}:${device.online}:${device.area}:${device.status_label || ""}`).join(",")}|${(summary.areas || []).join("|")}|${catalogAreas}`;
    if (grid.dataset.signature === signature) return;
    grid.dataset.signature = signature;
    const catalogMarkup = window.stationCatalogMarkup?.() || "";
    grid.innerHTML = summary.devices.map((device) => {
      if (device.kind === "camera") {
        return `
          <article class="device-card poc-camera-card" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="ONVIF" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area}`.toLowerCase())}">
            <img class="live-camera-thumb" src="${escapeHtml(device.snapshot_url)}?t=${Date.now()}" alt="${escapeHtml(device.name)} snapshot" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" />
            <div class="device-card-top list-only"><div class="device-thumb camera-list-thumb" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 7.5 10.2 6h3.6L15 7.5h2.2A1.8 1.8 0 0 1 19 9.3v7.4a1.8 1.8 0 0 1-1.8 1.8H6.8A1.8 1.8 0 0 1 5 16.7V9.3A1.8 1.8 0 0 1 6.8 7.5H9Z"/><circle cx="12" cy="12.6" r="2.5"/></svg></div><span class="device-status ${device.online ? "online" : "standby"}"><i></i>${device.online ? "Online" : "Offline"}</span></div>
            <div class="list-only list-camera-name"><img class="list-camera-shot" src="${escapeHtml(device.snapshot_url)}?t=${Date.now()}" alt="" data-live-snapshot="${escapeHtml(device.primary_entity_id)}" /><h3>${escapeHtml(device.name)}</h3></div>
            <p class="list-only">${escapeHtml(device.area)} · Camera</p>
            <strong class="list-only list-camera-resolution">1080P</strong>
            <div class="list-only list-camera-live"><button class="mini-button" data-camera-live type="button">Live</button></div>
            <div class="device-card-actions list-only list-camera-action"><button class="control-panel-button" data-live-camera="${escapeHtml(device.primary_entity_id)}" type="button">Control panel</button></div>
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
        <article class="device-card poc-zwave-card" data-device-id="${escapeHtml(device.id)}" data-area="${escapeHtml(device.area)}" data-protocol="Z-Wave" data-search="${escapeHtml(`${device.name} ${device.protocol} ${device.area} ${device.device_class}`.toLowerCase())}">
          <div class="device-card-top"><div class="device-thumb ${deviceIconClass(device)}">${escapeHtml(device.icon || "Z")}</div><span class="device-status ${device.online ? "online" : "standby"}"><i></i>${escapeHtml(deviceStateLabel(device))}</span><button class="kebab" type="button">⋮</button></div>
          <div class="poc-zwave-card-visual"><strong>${escapeHtml(device.device_class || "Paired node")}</strong><span>Node ${escapeHtml(String(device.node_id).padStart(3, "0"))} · ${escapeHtml(device.transport)}</span></div>
          <h3>${escapeHtml(device.name)}</h3>
          <p>${escapeHtml(device.area)} · Z-Wave JS</p>
          <div class="device-area"><span>Area</span><strong>${escapeHtml(device.area)}</strong><button class="area-change" data-area-device="${escapeHtml(device.id)}" type="button">Change</button></div>
          <div class="device-tags"><span>${escapeHtml(device.control_type === "unknown" ? "Node" : device.control_type)}</span><span>Z-Wave</span>${device.secure ? "<span>S2</span>" : ""}</div>
          <div class="device-card-footer"><div><strong>${device.control_available ? "Controls ready" : "Limited access"}</strong><small>${escapeHtml(device.access_note)}</small></div><div class="device-card-actions"><button class="control-panel-button" data-zwave-device="${escapeHtml(device.id)}">Control panel</button></div></div>
        </article>`;
    }).join("") + catalogMarkup;
    const catalog = window.stationDeviceCatalog || [];

    document.querySelectorAll("#view-devices .area-pill").forEach((button) => {
      const area = button.dataset.areaFilter;
      const count = area === "all"
        ? summary.devices.length + catalog.length
        : summary.devices.filter((device) => device.area === area).length + catalog.filter((device) => device.area === area).length;
      const badge = button.querySelector("b");
      if (badge) badge.textContent = String(count);
    });
    window.filterStationDevices?.();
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
      const events = [...(summary.vlm_events || [])].sort((a, b) => eventTime(b.created_at) - eventTime(a.created_at));
      const today = new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" });
      let lastDay = "";
      const rows = events.map((event) => {
        const createdMs = eventTime(event.created_at);
        const created = new Date(createdMs || NaN);
        const day = Number.isNaN(created.getTime()) ? "" : created.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" });
        const minutesAgo = Number.isNaN(created.getTime()) ? 0 : Math.max(0, Math.round((Date.now() - created.getTime()) / 60000));
        const level = event.risk_level || "none";
        const attention = level === "high" || level === "low";
        const heading = day && day !== lastDay
          ? `<div class="stream-day"><span>${day === today ? "今天" : day}</span><b>${escapeHtml(day)}</b></div>`
          : "";
        lastDay = day || lastDay;
        return `${heading}
          <article class="stream-event ${attention ? "risk-event" : ""}" data-event-type="Sensors" data-event-risk="${attention ? "true" : "false"}" data-event-search="${escapeHtml(`${event.camera} ${event.behavior} ${event.risk_reason} ${level}`)}">
            <span class="stream-time">${Number.isNaN(created.getTime()) ? "--:--" : created.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}<small>${minutesAgo === 0 ? "刚刚" : `${minutesAgo} 分钟前`}</small></span>
            <span class="stream-line"><i class="stream-dot ${level === "high" ? "critical" : level === "low" ? "warning" : "success"}"></i></span>
            <div class="stream-event-body">
              <div class="stream-event-heading"><span class="event-type-badge sensors">VLM</span><span class="event-source">${escapeHtml(event.camera)}</span></div>
              <h3>${escapeHtml(event.behavior || "已分析")}</h3>
              <p>${escapeHtml(`${event.people ?? 0} people · ${event.risk_reason || level}`)}</p>
              ${event.snapshot_url ? `<img class="stream-event-shot" src="${escapeHtml(event.snapshot_url)}" alt="" />` : ""}
            </div>
          </article>`;
      }).join("");
      activity.innerHTML = `${rows}<p class="activity-empty" ${events.length ? "hidden" : ""}>还没有推理事件。</p>`;
      const attentionCount = events.filter((event) => event.risk_level === "high" || event.risk_level === "low").length;
      document.querySelectorAll(".activity-filter").forEach((button) => {
        const count = button.querySelector("b");
        if (!count) return;
        if (button.dataset.activityFilter === "all") count.textContent = String(events.length);
        if (button.dataset.activityFilter === "needs-attention") count.textContent = String(attentionCount);
      });
      const counts = {
        high: events.filter((event) => event.risk_level === "high").length,
        low: events.filter((event) => event.risk_level === "low").length,
        none: events.filter((event) => (event.risk_level || "none") === "none").length,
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
      const source = document.querySelector("#view-activity .event-sources .source-row small");
      if (source) source.textContent = `${events.length} events · ${attentionCount} need attention`;
      if (typeof applyActivityFilters === "function") applyActivityFilters();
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
    if (detail.control_type === "lock") {
      openLiveLockControl(detail);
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
    const pad = (part) => String(part).padStart(2, "0");
    return `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())} ${pad(created.getHours())}:${pad(created.getMinutes())}:${pad(created.getSeconds())}`;
  }

  function eventClock(value) {
    const created = new Date(String(value || "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    return Number.isNaN(created.getTime())
      ? ""
      : created.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
  }

  let pendingLock = null;
  let lockPanelView = "control";
  const lockDetailCache = new Map();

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
    const battery = Number.isFinite(Number(detail.battery)) ? `Battery ${detail.battery}%` : "Battery unavailable";
    const nodeLabel = `Node ${String(detail.node_id).padStart(3, "0")}`;
    const title = document.getElementById("controlDeviceTitle");
    const subtitle = document.getElementById("controlDeviceSubtitle");
    const status = document.getElementById("controlStatusBar");
    const badge = modal.querySelector(".control-profile-badge");
    if (title) title.textContent = detail.name || "Z-Wave lock";
    if (subtitle) subtitle.textContent = `${detail.area || "Unassigned"} · ${nodeLabel}`;
    if (badge) badge.textContent = detail.secure ? "Security S2" : "Z-Wave";
    if (status) {
      status.innerHTML = `<span class="${detail.online ? "control-online" : ""}"><i></i>${escapeHtml(detail.online ? "Online" : "Offline")}</span><span>${escapeHtml(lockStateLabel(detail.lock_state))}</span><span>${escapeHtml(battery)}</span><small>${escapeHtml(nodeLabel)} · ${escapeHtml(detail.transport || "Z-Wave")}</small>`;
    }
    document.querySelectorAll("#deviceControlModal [data-control-tab]").forEach((button) => {
      button.classList.toggle("selected", button.dataset.controlTab === lockPanelView);
    });
    if (lockPanelView === "user") {
      content.innerHTML = lockUserMarkup(detail);
      return;
    }
    const operations = (detail.log || []).filter((item) => ["lock", "unlock", "alert"].includes(item.kind));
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
    content.innerHTML = `<div class="control-capability-grid lock-control-grid"><section class="control-card primary-control lock-panel"><button class="lock-orb is-${phase}" type="button" data-lock-command="${detail.lock_state === "locked" ? "unlock" : "lock"}" ${detail.control_available && phase !== "locking" && phase !== "unlocking" ? "" : "disabled"}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="16" r="1"></circle><rect x="3" y="10" width="18" height="12" rx="2"></rect><path d="${phase === "unlocked" || phase === "locking" ? "M7 10V7a5 5 0 0 1 9.33-2.5" : "M7 10V7a5 5 0 0 1 10 0v3"}"></path></svg><strong>${escapeHtml(lockPhaseLabel(phase))}</strong><small>${escapeHtml(lockPhaseHint(phase))}</small></button></section><section class="control-card"><div class="control-card-heading"><div><h3>Latest events</h3></div><button class="text-button" data-view-target="activity" type="button">View all</button></div><div class="control-event-scroll">${activityMarkup}</div></section></div>`;
    content.querySelector("[data-view-target]")?.addEventListener("click", () => {
      closeModal(modal);
      document.querySelector("[data-view='activity']")?.click();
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

  function lockUserMarkup(detail) {
    const users = Array.isArray(detail.users) ? detail.users : [];
    const fingerprints = Array.isArray(detail.fingerprints) ? detail.fingerprints : [];
    const rows = users.length
      ? users.map((user) => {
          const prints = fingerprints.filter((item) => item.user_id === user.user_id).length;
          const meta = [prints ? (prints === 1 ? "Fingerprint" : `${prints} fingerprints`) : "", typeof user.type === "string" ? user.type : ""].filter(Boolean).join(" · ") || "Lock user";
          const name = String(user.name || "").trim() || (user.user_id === 0 || user.user_id ? `User ${user.user_id}` : "User");
          return `<div class="lock-user-row"><div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(meta)}</small></div><b class="${user.active ? "" : "off"}">${user.active ? "Active" : "Inactive"}</b></div>`;
        }).join("")
      : `<div class="lock-user-empty">No users on this lock yet</div>`;
    return `<section class="control-card lock-user-card"><div class="control-card-heading"><div><h3>Users</h3></div><span>${users.length}</span></div><div class="lock-user-list">${rows}</div></section>`;
  }

  function ensureLockTabs() {
    if (ensureLockTabs.bound) return;
    ensureLockTabs.bound = true;
    document.querySelectorAll("#deviceControlModal [data-control-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        const modal = document.getElementById("deviceControlModal");
        if (!modal || modal.hidden || !modal.dataset.lockDevice) return;
        const view = button.dataset.controlTab;
        if (view !== "control" && view !== "user") return;
        if (lockPanelView === view) return;
        lockPanelView = view;
        modal.dataset.lockSignature = "";
        const cached = lockDetailCache.get(modal.dataset.lockDevice);
        if (cached) paintLiveLockControl(cached);
      });
    });
  }

  function lockViewSignature(detail) {
    const state = lockPhase(detail);
    const events = (detail.log || [])
      .filter((item) => ["lock", "unlock", "alert"].includes(item.kind))
      .map((item) => `${item.time}|${item.kind}|${item.message}`)
      .join(";");
    const users = (detail.users || []).map((user) => `${user.user_id}|${user.name}|${user.active}`).join(",");
    return `${detail.id}|${lockPanelView}|${state}|${detail.online}|${detail.battery}|${users}|${events}`;
  }

  async function refreshLiveLockDetail(deviceId, nodeId) {
    const detail = await api(`/api/station/zwave/node/${nodeId}`);
    const modal = document.getElementById("deviceControlModal");
    if (!modal || modal.hidden || modal.dataset.lockDevice !== deviceId) return null;
    if (pendingLock && pendingLock.id === detail.id && detail.lock_state === pendingLock.state) pendingLock = null;
    if (modal.dataset.lockSignature === lockViewSignature(detail)) return detail;
    paintLiveLockControl(detail);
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
    const detail = state.summary?.devices.find((item) => item.id === deviceId && item.kind === "zwave" && item.control_type === "lock");
    if (!detail) {
      const modal = document.getElementById("deviceControlModal");
      if (modal) delete modal.dataset.lockDevice;
      return false;
    }
    paintLiveLockControl(detail);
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
      const modal = document.getElementById("deviceControlModal");
      const lockId = modal && !modal.hidden ? modal.dataset.lockDevice : "";
      const openLock = lockId && state.summary.devices.find((item) => item.id === lockId && item.control_type === "lock");
      if (openLock) refreshLiveLockDetail(openLock.id, openLock.node_id).catch((error) => console.error(error));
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
    refresh();
    window.addEventListener("station:refresh", refresh);
    state.pollTimer = window.setInterval(refresh, 20000);
    state.snapshotTimer = window.setInterval(refreshSnapshots, 6000);
    window.setInterval(tickClock, 1000);
  });
})();
