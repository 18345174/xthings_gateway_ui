(() => {
  const stage = document.querySelector("#stage");
  const sheet = document.querySelector("#sheet");
  const presence = document.querySelector("#presence");
  const presenceText = document.querySelector("#presenceText");
  const state = { view: "cameras", summary: null, hls: null, sheetEntity: null };

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character]);

  async function api(path) {
    const response = await fetch(path, { cache: "no-store" });
    if (!response.ok) throw new Error(`${path} ${response.status}`);
    return response.json();
  }

  function cameras() {
    return (state.summary?.devices || []).filter((device) => device.kind === "camera");
  }

  function shortName(name) {
    return String(name).replace(/^Anviz iCam-B25W\s+/, "");
  }

  function stamp(url) {
    return `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`;
  }

  function setPresence(online, text) {
    presence.parentElement.classList.toggle("online", online);
    presenceText.textContent = text;
  }

  function render() {
    const items = cameras();
    const online = items.filter((camera) => camera.online).length;
    if (state.view === "devices") {
      stage.innerHTML = `
        <div class="page-head">
          <div><h1>设备</h1><p>${online} 路在线 · 共 ${items.length} 路 ONVIF 相机</p></div>
          <button class="ghost" type="button" id="addCamera">添加相机</button>
        </div>
        <div class="device-grid">
          ${items.map((camera) => `
            <button class="device-card" type="button" data-entity="${escapeHtml(camera.primary_entity_id)}">
              <img src="${escapeHtml(stamp(camera.snapshot_url))}" alt="" />
              <span>
                <span class="pill ${camera.online ? "online" : ""}"><i></i>${camera.online ? "在线" : "离线"}</span>
                <h2>${escapeHtml(shortName(camera.name))}</h2>
                <p>${escapeHtml(camera.profile)} · ${escapeHtml(camera.transport)}</p>
                <span class="meta"><span>ONVIF</span><span>${escapeHtml(camera.area)}</span></span>
              </span>
            </button>`).join("") || `<section class="empty">还没有 ONVIF 相机。</section>`}
        </div>`;
      return;
    }
    stage.innerHTML = `
      <div class="page-head"><div><h1>相机</h1><p>实时画面来自 Home Assistant 里的 ONVIF 相机</p></div></div>
      <div class="camera-grid">
        ${items.map((camera) => `
          <button class="tile" type="button" data-entity="${escapeHtml(camera.primary_entity_id)}">
            <img src="${escapeHtml(stamp(camera.snapshot_url))}" alt="" />
            <video muted playsinline autoplay data-entity="${escapeHtml(camera.primary_entity_id)}"></video>
            <span class="tile-shade"></span>
            <span class="tile-tools"><span class="pill ${camera.online ? "online" : ""}"><i></i>${camera.online ? "LIVE" : "OFFLINE"}</span></span>
            <span class="tile-copy"><h2>${escapeHtml(shortName(camera.name))}</h2><p>${escapeHtml(camera.profile)} · ${escapeHtml(camera.transport)}</p></span>
          </button>`).join("") || `<section class="empty">还没有 ONVIF 相机。</section>`}
      </div>`;
    stage.querySelectorAll("video[data-entity]").forEach((video) => startStream(video, video.dataset.entity, false));
  }

  function stopSheetStream() {
    state.hls?.destroy();
    state.hls = null;
  }

  async function startStream(video, entityId, own) {
    try {
      const detail = await api(`/api/station/camera/${encodeURIComponent(entityId)}`);
      const stream = await api(detail.hls_api_url);
      if (own) stopSheetStream();
      if (window.Hls?.isSupported()) {
        const player = new window.Hls({
          lowLatencyMode: true,
          liveSyncDuration: 0.5,
          liveMaxLatencyDuration: 1.2,
          liveSyncOnStallIncrease: 0.25,
          maxLiveSyncPlaybackRate: 1.2,
          liveDurationInfinity: true,
        });
        player.on(window.Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          player.destroy();
          if (own && state.hls === player) state.hls = null;
          const attempt = Number(video.dataset.streamAttempt || "0");
          if (attempt >= 4) return;
          video.dataset.streamAttempt = String(attempt + 1);
          window.setTimeout(() => startStream(video, entityId, own), 800);
        });
        if (own) state.hls = player;
        player.loadSource(stream.url);
        player.attachMedia(video);
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = stream.url;
      }
      video.play().catch(() => {});
    } catch {
      video.removeAttribute("src");
    }
  }

  async function openSheet(entityId, adding = false) {
    state.sheetEntity = entityId;
    const panel = sheet.querySelector(".sheet");
    if (adding) {
      const homeAssistant = `http://${location.hostname}:8123/config/integrations`;
      panel.innerHTML = `
        <div class="sheet-body">
          <div class="sheet-head"><div><h2 id="sheetTitle">添加相机</h2><p>ONVIF 相机从 Home Assistant 接入，接入后会自动出现在这里。</p></div><button class="ghost" type="button" data-close>关闭</button></div>
          <div class="sheet-actions"><a href="${homeAssistant}" target="_blank" rel="noreferrer">打开 Home Assistant</a></div>
        </div>`;
      sheet.hidden = false;
      return;
    }
    const detail = await api(`/api/station/camera/${encodeURIComponent(entityId)}`);
    const online = detail.state !== "unavailable" && detail.state !== "unknown";
    panel.innerHTML = `
      <div class="sheet-media">
        <img src="${escapeHtml(stamp(detail.snapshot_url))}" alt="" />
        <video muted playsinline autoplay></video>
      </div>
      <div class="sheet-body">
        <div class="sheet-head">
          <div><span class="pill ${online ? "online" : ""}"><i></i>${online ? "在线" : "离线"}</span><h2 id="sheetTitle">${escapeHtml(shortName(detail.name))}</h2><p>${escapeHtml(detail.protocol)} · ${escapeHtml(detail.entity_id)}</p></div>
          <button class="ghost" type="button" data-close>关闭</button>
        </div>
        <div class="facts">
          <div class="fact">码流<b>${escapeHtml((detail.ha_entities || []).length)} 个配置</b></div>
          <div class="fact">协议<b>ONVIF / RTSP</b></div>
          <div class="fact">区域<b>${escapeHtml(detail.area)}</b></div>
        </div>
      </div>`;
    sheet.hidden = false;
    startStream(panel.querySelector("video"), entityId, true);
  }

  function closeSheet() {
    sheet.hidden = true;
    stopSheetStream();
    state.sheetEntity = null;
  }

  document.querySelectorAll(".dock-item").forEach((button) => {
    button.addEventListener("click", () => {
      state.view = button.dataset.view;
      document.querySelectorAll(".dock-item").forEach((item) => item.classList.toggle("selected", item === button));
      closeSheet();
      render();
    });
  });

  stage.addEventListener("click", (event) => {
    const add = event.target.closest("#addCamera");
    if (add) {
      openSheet(null, true);
      return;
    }
    const card = event.target.closest("[data-entity]");
    if (card) openSheet(card.dataset.entity);
  });
  sheet.addEventListener("click", (event) => {
    if (event.target === sheet || event.target.closest("[data-close]")) closeSheet();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSheet();
  });

  function tickClock() {
    document.querySelector("#clock").textContent = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  }

  async function refresh() {
    try {
      const summary = await api("/api/station/summary");
      const next = (summary.devices || []).filter((device) => device.kind === "camera");
      const signature = next.map((camera) => `${camera.id}:${camera.online}`).join("|");
      const previous = cameras().map((camera) => `${camera.id}:${camera.online}`).join("|");
      state.summary = summary;
      const online = next.filter((camera) => camera.online).length;
      setPresence(online === next.length && next.length > 0, next.length ? `${online}/${next.length} 路在线` : "没有相机");
      if (signature !== previous || !stage.children.length) render();
    } catch {
      setPresence(false, "Station 未连接");
    }
  }

  tickClock();
  setInterval(tickClock, 30000);
  refresh();
  setInterval(refresh, 15000);
  setInterval(() => {
    document.querySelectorAll("img").forEach((image) => {
      const source = image.getAttribute("src");
      if (!source) return;
      image.src = stamp(source.replace(/([?&])t=\d+/, "").replace(/[?&]$/, ""));
    });
  }, 8000);
})();
