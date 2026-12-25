(() => {
  const zone = "America/Los_Angeles";
  const VIEW_SPAN = 3 * 3600;
  const RANGE_SPAN = 24 * 3600;
  const clock = (seconds) => new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hour: "numeric", minute: "2-digit", second: "2-digit"
  }).format(new Date(seconds * 1000));
  const scaleClock = (seconds) => new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hour: "numeric", minute: "2-digit"
  }).format(new Date(seconds * 1000));

  const eventKind = (label) => {
    const name = String(label || "").toLowerCase();
    if (name === "person" || name === "face") return "person";
    if (["car", "truck", "bus", "vehicle", "motorcycle"].includes(name)) return "car";
    if (name === "bicycle" || name === "bike") return "bike";
    if (["dog", "cat", "bird", "horse", "animal", "pet", "sheep", "cow", "bear"].includes(name)) return "pet";
    if (name === "package" || name === "box" || name.includes("package")) return "package";
    return "other";
  };
  const eventTitle = (label) => ({
    person: "Person", car: "Vehicle", bike: "Bicycle", pet: "Pet", package: "Package", other: "Event"
  })[eventKind(label)];
  const eventIcon = (kind) => ({
    person: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="3"/><path d="M6.5 20v-1.2A3.8 3.8 0 0 1 10.3 15h3.4a3.8 3.8 0 0 1 3.8 3.8V20"/></svg>`,
    car: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14.5h16l-1.4-4.2A2 2 0 0 0 16.7 9H7.3a2 2 0 0 0-1.9 1.3L4 14.5Z"/><path d="M5 14.5v2.2h2.2V16h9.6v.7H19v-2.2"/><circle cx="7.2" cy="16.8" r=".9"/><circle cx="16.8" cy="16.8" r=".9"/></svg>`,
    bike: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6.5" cy="16" r="3"/><circle cx="17.5" cy="16" r="3"/><path d="M6.5 16 11 8h4l2.5 8M11 8 8.5 12H14"/></svg>`,
    pet: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="8" r="1.7"/><circle cx="12" cy="6.2" r="1.7"/><circle cx="17" cy="8" r="1.7"/><path d="M8.2 13.2c.2-1.8 1.6-2.8 3.8-2.8s3.6 1 3.8 2.8c.2 2.2-1.4 4.8-3.8 4.8s-4-2.6-3.8-4.8Z"/></svg>`,
    package: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 8 8-4 8 4-8 4-8-4Z"/><path d="M4 8v8l8 4 8-4V8"/><path d="M12 12v8"/></svg>`,
    other: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/></svg>`
  })[kind] || "";

  const dialog = () => {
    let box = document.getElementById("stationReview");
    if (box && (!box.querySelector("[data-review-live-badge]") || !box.querySelector("[data-review-scale]"))) {
      box.remove();
      box = null;
    }
    if (box) return box;
    box = document.createElement("div");
    box.id = "stationReview";
    box.className = "station-review";
    box.hidden = true;
    box.innerHTML = `<section class="station-review-card" role="dialog" aria-modal="true" aria-labelledby="stationReviewTitle">
      <header>
        <div><p data-review-mode>Live</p><h2 id="stationReviewTitle"></h2></div>
        <div class="station-review-actions"><button type="button" data-review-live aria-pressed="true">Live</button><button type="button" data-review-close aria-label="Close">×</button></div>
      </header>
      <div class="station-review-stage"><img data-review-image alt="" /><video data-review-video controls playsinline hidden></video><span class="station-review-live-badge" data-review-live-badge><i></i>LIVE</span></div>
      <div class="station-review-timeline" data-review-track title="Drag to move this 3-hour window"><div class="station-review-markers" data-review-markers></div><div class="station-review-segments" data-review-segments></div><i data-review-head></i></div>
      <div class="station-review-scale" data-review-scale></div>
      <p data-review-caption>Live</p>
    </section>`;
    box.addEventListener("click", (event) => {
      if (event.target === box || event.target.closest("[data-review-close]")) close();
    });
    document.body.append(box);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    return box;
  };

  let review = null;
  let currentId = "";
  let mode = "live";
  let liveUrl = "";

  const parts = () => {
    const box = dialog();
    return {
      box,
      video: box.querySelector("[data-review-video]"),
      image: box.querySelector("[data-review-image]"),
      caption: box.querySelector("[data-review-caption]"),
      liveButton: box.querySelector("[data-review-live]"),
      modeLabel: box.querySelector("[data-review-mode]")
    };
  };

  const close = () => {
    const box = document.getElementById("stationReview");
    if (!box || box.hidden) return;
    box.hidden = true;
    const video = box.querySelector("[data-review-video]");
    const image = box.querySelector("[data-review-image]");
    video.pause();
    video.removeAttribute("src");
    video.load();
    image.removeAttribute("src");
    window.syncPageScrollLock?.();
  };

  const KIND_RANK = { person: 0, car: 1, bike: 2, pet: 3, package: 4, other: 5 };
  const clips = () => review?.groups || [];
  const mergeGroups = (events, cameraId) => {
    const sorted = [...events].sort((left, right) => left.start - right.start || left.end - right.end);
    const groups = [];
    sorted.forEach((item) => {
      const last = groups[groups.length - 1];
      if (last && item.start <= last.end) {
        last.end = Math.max(last.end, item.end);
        last.items.push(item);
        return;
      }
      groups.push({ start: item.start, end: item.end, items: [item] });
    });
    return groups.map((group) => {
      const labels = [...new Set(group.items.map((item) => item.label).filter(Boolean))];
      const label = labels.slice().sort((left, right) => (KIND_RANK[eventKind(left)] ?? 9) - (KIND_RANK[eventKind(right)] ?? 9))[0] || "event";
      const score = group.items.reduce((best, item) => (typeof item.score === "number" && (best == null || item.score > best) ? item.score : best), null);
      const single = group.items.length === 1;
      return {
        id: single ? String(group.items[0].id) : `span:${group.items[0].id}`,
        start: group.start,
        end: group.end,
        label,
        labels,
        score,
        count: group.items.length,
        items: group.items,
        clip: single
          ? group.items[0].clip
          : `/api/station/camera/${encodeURIComponent(cameraId)}/clip.mp4?start=${group.start.toFixed(3)}&end=${group.end.toFixed(3)}`
      };
    });
  };
  const eventAt = (time) => clips().find((item) => time >= item.start && time <= item.end) || null;

  const clampView = (start) => {
    if (!review) return start;
    const min = review.rangeStart;
    const max = Math.max(min, review.rangeEnd - VIEW_SPAN);
    return Math.min(max, Math.max(min, start));
  };
  const placeHead = (time) => {
    if (!review) return;
    const head = parts().box.querySelector("[data-review-head]");
    const ratio = (time - review.viewStart) / VIEW_SPAN;
    if (ratio < 0 || ratio > 1) {
      head.hidden = true;
      return;
    }
    head.hidden = false;
    head.style.left = `${ratio * 100}%`;
  };
  const playbackTime = () => {
    if (!review || mode === "live") return review?.now;
    const item = clips().find((entry) => entry.id === currentId);
    if (!item) return null;
    return item.start + (parts().video.currentTime || 0);
  };

  const setMode = (live) => {
    const { liveButton, modeLabel } = parts();
    mode = live ? "live" : "playback";
    modeLabel.textContent = live ? "Live" : "Event recording";
    liveButton.textContent = live ? "Live" : "Back to live";
    liveButton.setAttribute("aria-pressed", live ? "true" : "false");
    const badge = parts().box.querySelector("[data-review-live-badge]");
    if (badge) badge.hidden = !live;
  };

  const showLive = () => {
    const { video, image, caption } = parts();
    currentId = "";
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    image.hidden = false;
    if (liveUrl && image.getAttribute("src") !== liveUrl) image.src = liveUrl;
    setMode(true);
    if (review) placeHead(review.now);
    caption.textContent = "Live";
  };

  const playEvent = (item, time = item?.start) => {
    if (!review || !item) return;
    const { video, image, caption } = parts();
    image.hidden = true;
    image.removeAttribute("src");
    video.hidden = false;
    setMode(false);
    placeHead(time);
    const span = Math.max(0.2, item.end - item.start);
    const offset = Math.min(Math.max(0, time - item.start), span - 0.05);
    const names = [...new Set((item.labels || [item.label]).map((label) => eventTitle(label)))];
    const score = item.count > 1 || typeof item.score !== "number" ? "" : ` · ${Math.round(item.score * 100)}%`;
    const summary = item.count > 1 ? `${item.count} events · ${names.join(", ")}` : `${eventTitle(item.label)}${score}`;
    caption.textContent = `${clock(item.start)} – ${clock(item.end)} · ${summary}`;
    const seekAndPlay = () => {
      if (currentId !== item.id) return;
      const duration = Number.isFinite(video.duration) ? video.duration : offset + 0.2;
      const next = Math.min(offset, Math.max(0, duration - 0.1));
      if (Math.abs((video.currentTime || 0) - next) > 0.3) video.currentTime = next;
      video.play().catch(() => {});
    };
    if (currentId === item.id && video.src) {
      seekAndPlay();
      return;
    }
    currentId = item.id;
    video.onerror = () => {
      if (currentId !== item.id) return;
      caption.textContent = `${clock(item.start)} · Recording unavailable`;
    };
    video.onloadedmetadata = seekAndPlay;
    video.src = item.clip;
    video.play().catch(() => {});
  };
  const playAt = (time) => {
    if (!review) return;
    const item = eventAt(time);
    if (!item) {
      const { video, image, caption } = parts();
      image.hidden = true;
      image.removeAttribute("src");
      video.hidden = false;
      video.pause();
      setMode(false);
      placeHead(time);
      caption.textContent = `${clock(time)} · No event recording here`;
      return;
    }
    playEvent(item, time);
  };

  const paint = () => {
    const box = dialog();
    const start = review.viewStart;
    const end = start + VIEW_SPAN;
    const scale = box.querySelector("[data-review-scale]");
    if (scale) {
      const ticks = [
        { time: start, align: "start" },
        { time: end, align: "end" }
      ];
      const firstHour = Math.ceil(start / 3600) * 3600;
      for (let time = firstHour; time < end - 90; time += 3600) {
        if (time - start > 90) ticks.push({ time, align: "mid" });
      }
      scale.innerHTML = ticks.map((tick) => `<span data-align="${tick.align}" style="left:${((tick.time - start) / VIEW_SPAN) * 100}%">${scaleClock(tick.time)}</span>`).join("");
    }
    const visible = clips().filter((item) => item.end >= start && item.start <= end);
    const track = box.querySelector("[data-review-track]");
    if (track) track.style.height = "";
    box.querySelector("[data-review-segments]").innerHTML = visible.map((item) => {
      const left = ((Math.max(item.start, start) - start) / VIEW_SPAN) * 100;
      const width = Math.max(0.6, ((Math.min(item.end, end) - Math.max(item.start, start)) / VIEW_SPAN) * 100);
      const kind = eventKind(item.label);
      const title = item.count > 1 ? `${item.count} events` : eventTitle(item.label);
      return `<button type="button" class="is-${kind}" data-review-event="${item.id}" style="left:${left}%;width:${width}%" title="${title}"></button>`;
    }).join("");
    let markers = box.querySelector("[data-review-markers]");
    if (!markers) {
      markers = document.createElement("div");
      markers.className = "station-review-markers";
      markers.setAttribute("data-review-markers", "");
      box.querySelector("[data-review-track]")?.prepend(markers);
    }
    markers.innerHTML = visible.map((item) => {
      const centerTime = (Math.max(item.start, start) + Math.min(item.end, end)) / 2;
      const center = (centerTime - start) / VIEW_SPAN * 100;
      const kind = eventKind(item.label);
      return `<span class="is-${kind}" style="left:${center}%" title="${item.count > 1 ? `${item.count} events` : eventTitle(item.label)}">${eventIcon(kind)}</span>`;
    }).join("");
    const time = playbackTime();
    if (time != null) placeHead(time);
  };

  const bind = () => {
    const { box, video } = parts();
    const track = box.querySelector("[data-review-track]");
    if (track.dataset.bound) return;
    track.dataset.bound = "true";
    let pan = null;
    const timeAt = (event) => {
      const bounds = track.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
      return review.viewStart + ratio * VIEW_SPAN;
    };
    track.addEventListener("pointerdown", (event) => {
      if (!review || event.button !== 0) return;
      pan = {
        id: event.pointerId,
        x: event.clientX,
        viewStart: review.viewStart,
        moved: false,
        eventId: event.target.closest("[data-review-event]")?.getAttribute("data-review-event") || ""
      };
      track.setPointerCapture(event.pointerId);
    });
    track.addEventListener("pointermove", (event) => {
      if (!pan || pan.id !== event.pointerId || !review) return;
      const dx = event.clientX - pan.x;
      if (Math.abs(dx) < 12) return;
      pan.moved = true;
      track.classList.add("is-panning");
      const width = Math.max(1, track.getBoundingClientRect().width);
      review.viewStart = clampView(pan.viewStart - (dx / width) * VIEW_SPAN);
      paint();
    });
    const finishPan = (event) => {
      if (!pan || pan.id !== event.pointerId) return;
      const moved = pan.moved;
      const eventId = pan.eventId;
      pan = null;
      track.classList.remove("is-panning");
      if (moved || !review) return;
      if (eventId) {
        const item = clips().find((entry) => String(entry.id) === eventId);
        if (item) playEvent(item, item.start);
        return;
      }
      playAt(timeAt(event));
    };
    track.addEventListener("pointerup", finishPan);
    track.addEventListener("pointercancel", (event) => {
      if (!pan || pan.id !== event.pointerId) return;
      pan = null;
      track.classList.remove("is-panning");
    });
    box.querySelector("[data-review-live]").addEventListener("click", () => showLive());
    video.addEventListener("timeupdate", () => {
      if (mode !== "playback") return;
      const item = clips().find((entry) => entry.id === currentId);
      if (item) placeHead(item.start + video.currentTime);
    });
  };

  window.openStationReview = async (camera) => {
    const box = dialog();
    bind();
    review = null;
    currentId = "";
    liveUrl = `/api/station/camera/${encodeURIComponent(camera.id)}/live.mjpeg`;
    box.querySelector("#stationReviewTitle").textContent = camera.name || "Camera";
    box.querySelector("[data-review-segments]").innerHTML = "";
    box.querySelector("[data-review-image]").removeAttribute("src");
    const jumpId = String(camera.eventId || "");
    if (jumpId) {
      const { video, image, caption } = parts();
      image.hidden = true;
      video.hidden = false;
      setMode(false);
      caption.textContent = "Loading recording…";
    } else showLive();
    const wasHidden = box.hidden;
    box.hidden = false;
    if (wasHidden) window.syncPageScrollLock?.();
    try {
      const response = await fetch(`/api/station/camera/${encodeURIComponent(camera.id)}/review`, { cache: "no-store" });
      const payload = await response.json();
      const events = Array.isArray(payload.events) ? payload.events : [];
      const now = Number(payload.now) || Date.now() / 1000;
      const match = jumpId ? events.find((item) => String(item.id) === jumpId) : null;
      let focus = match ? match.start : null;
      if (jumpId && !match) {
        const parsed = Date.parse(camera.eventStart || "");
        const eventStart = Number.isFinite(parsed) ? parsed / 1000 : now - 15;
        events.push({ id: jumpId, label: "person", start: eventStart, end: eventStart + 15, score: null, clip: `/api/station/event/${jumpId}/clip.mp4` });
        events.sort((left, right) => left.start - right.start);
        focus = eventStart;
      }
      review = {
        ...payload,
        events,
        now,
        rangeStart: Math.min(now - RANGE_SPAN, focus == null ? now - RANGE_SPAN : focus - 30),
        rangeEnd: now,
        viewStart: now - VIEW_SPAN,
        cameraId: camera.id
      };
      review.groups = mergeGroups(events, camera.id);
      review.viewStart = clampView(focus == null ? now - VIEW_SPAN : focus - VIEW_SPAN / 2);
      paint();
      if (jumpId) {
        const chosen = review.groups.find((group) => group.items.some((entry) => String(entry.id) === jumpId));
        if (chosen) playEvent(chosen, focus ?? chosen.start);
      }
      else if (!events.length && mode === "live") box.querySelector("[data-review-caption]").textContent = "Live · No person recordings yet";
    } catch (error) {
      if (mode === "live") box.querySelector("[data-review-caption]").textContent = "Live · Could not load recordings";
    }
  };
})();
