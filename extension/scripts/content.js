(function () {
  const DEFAULT_API_BASE = "http://localhost:5050";
  const STORAGE_KEYS = {
    apiBase: "apiBaseUrl",
    cache: (videoId) => `cache:${videoId}`,
    etag: (videoId) => `etag:${videoId}`,
  };

  let currentVideoId = null;
  let overlayRoot = null;
  let markersLayer = null;
  let currentRequestId = 0;

  function getVideoIdFromUrl(url) {
    try {
      const u = new URL(url);
      if (u.hostname.endsWith("youtube.com")) {
        if (u.pathname.startsWith("/watch")) {
          return u.searchParams.get("v");
        }
        if (u.pathname.startsWith("/shorts/")) {
          return u.pathname.split("/")[2] || null;
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function readStorage(keys) {
    return new Promise((resolve) => {
      chrome.storage.sync.get(keys, (items) => resolve(items || {}));
    });
  }

  function writeStorage(obj) {
    return new Promise((resolve) => {
      chrome.storage.sync.set(obj, () => resolve());
    });
  }

  function getApiBase(items) {
    return (items && items[STORAGE_KEYS.apiBase]) || DEFAULT_API_BASE;
  }

  async function fetchSegments(videoId) {
    const items = await readStorage([STORAGE_KEYS.apiBase, STORAGE_KEYS.etag(videoId), STORAGE_KEYS.cache(videoId)]);
    const apiBase = getApiBase(items);
    const etag = items[STORAGE_KEYS.etag(videoId)];

    const url = `${apiBase.replace(/\/$/, "")}/detect-ads/${videoId}/`;
    const headers = {};
    if (etag) headers["If-None-Match"] = etag;

    let resp;
    try {
      resp = await fetch(url, { headers, cache: "no-store" });
    } catch (e) {
      const cached = items[STORAGE_KEYS.cache(videoId)];
      if (cached) return { data: cached, fromCache: true };
      throw e;
    }

    if (resp.status === 304) {
      const cached = items[STORAGE_KEYS.cache(videoId)];
      if (cached) return { data: cached, fromCache: true };
    }

    if (!resp.ok) {
      const cached = items[STORAGE_KEYS.cache(videoId)];
      if (cached) return { data: cached, fromCache: true };
      throw new Error(`Server error ${resp.status}`);
    }

    const data = await resp.json();
    const newEtag = resp.headers.get("ETag");
    await writeStorage({
      [STORAGE_KEYS.cache(videoId)]: data,
      ...(newEtag ? { [STORAGE_KEYS.etag(videoId)]: newEtag } : {}),
    });
    return { data, fromCache: false };
  }

  function ensureOverlay() {
    if (overlayRoot && document.body.contains(overlayRoot)) return overlayRoot;

    overlayRoot = document.createElement("div");
    overlayRoot.id = "ad-detector-overlay-root";
    const shadow = overlayRoot.attachShadow({ mode: "open" });

    const container = document.createElement("div");
    container.className = "overlay-container";

    const header = document.createElement("div");
    header.className = "overlay-header";
    header.textContent = "Sponsored Segments";

    const list = document.createElement("div");
    list.className = "overlay-list";

    container.appendChild(header);
    container.appendChild(list);

    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = chrome.runtime.getURL("styles.css");

    shadow.appendChild(style);
    shadow.appendChild(container);

    document.body.appendChild(overlayRoot);
    return overlayRoot;
  }

  function removeOverlay() {
    if (overlayRoot && document.body.contains(overlayRoot)) {
      overlayRoot.remove();
    }
    overlayRoot = null;
  }

  function fmtTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r.toString().padStart(2, "0")}`;
  }

  function findPlayer() {
    return document.querySelector("video.html5-main-video") || document.querySelector("video");
  }

  function findProgressBar() {
    // YouTube progress bar element
    return document.querySelector('.ytp-progress-bar');
  }

  function ensureMarkersLayer() {
    const bar = findProgressBar();
    if (!bar) return null;

    // Remove a stale layer if the DOM was rebuilt
    const existing = bar.querySelector('#ad-detector-markers');
    if (existing) {
      markersLayer = existing;
      return markersLayer;
    }

    const layer = document.createElement('div');
    layer.id = 'ad-detector-markers';
    layer.style.position = 'absolute';
    layer.style.left = '0';
    layer.style.right = '0';
    layer.style.top = '0';
    layer.style.bottom = '0';
    layer.style.pointerEvents = 'none';
    layer.style.zIndex = '30';

    // The bar is position:relative; ensure it is
    const cs = window.getComputedStyle(bar);
    if (cs.position === 'static') {
      bar.style.position = 'relative';
    }

    bar.appendChild(layer);
    markersLayer = layer;
    return markersLayer;
  }

  function renderMarkers(data) {
    const player = findPlayer();
    const bar = findProgressBar();
    if (!player || !bar) return;
    const layer = ensureMarkersLayer();
    if (!layer) return;

    layer.innerHTML = '';

    const duration = Number(player.duration || 0);
    if (!duration || !isFinite(duration)) return;

    const segs = (data && data.segments) || [];
    segs.forEach((seg) => {
      const start = Math.max(0, Number(seg.start_s || 0));
      const end = Math.max(start, Number(seg.end_s || start));
      const brand = seg.brand || '';
      const label = seg.label || 'sponsored';

      const leftPct = (start / duration) * 100;
      const widthPct = (Math.max(0.25, end - start) / duration) * 100; // ensure visible minimum

      const el = document.createElement('div');
      el.className = 'ad-marker';
      el.title = `${brand || label}: ${fmtTime(start)}–${fmtTime(end)}`;
      el.style.left = leftPct + '%';
      el.style.width = widthPct + '%';
      el.style.pointerEvents = 'auto';

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        player.currentTime = start;
        player.play().catch(() => {});
      });

      layer.appendChild(el);
    });
  }

  function clearMarkers() {
    const bar = findProgressBar();
    if (!bar) return;
    const layer = bar.querySelector('#ad-detector-markers');
    if (layer) layer.innerHTML = '';
  }

  function renderLoading() {
    const root = ensureOverlay();
    const list = root.shadowRoot.querySelector('.overlay-list');
    list.innerHTML = '';
    const loading = document.createElement('div');
    loading.className = 'overlay-empty';
    loading.textContent = 'Detecting sponsored segments…';
    list.appendChild(loading);
  }

  function renderSegments(data) {
    const root = ensureOverlay();
    const list = root.shadowRoot.querySelector(".overlay-list");
    list.innerHTML = "";

    const segs = (data && data.segments) || [];
    if (!segs.length) {
      const empty = document.createElement("div");
      empty.className = "overlay-empty";
      empty.textContent = "No sponsored segments detected";
      list.appendChild(empty);
      return;
    }

    const player = findPlayer();

    segs.forEach((seg) => {
      const row = document.createElement("div");
      row.className = "overlay-row";
      const start = Number(seg.start_s || 0);
      const end = Number(seg.end_s || 0);
      const brand = seg.brand || "";
      const label = seg.label || "sponsored";

      const title = document.createElement("div");
      title.className = "row-title";
      title.textContent = brand || label;

      const times = document.createElement("div");
      times.className = "row-times";
      times.textContent = `${fmtTime(start)}–${fmtTime(end)}`;

      row.appendChild(title);
      row.appendChild(times);

      row.addEventListener("click", () => {
        if (player) {
          player.currentTime = start;
          player.play().catch(() => {});
        }
      });

      list.appendChild(row);
    });
  }

  const handleNav = debounce(async () => {
    const vid = getVideoIdFromUrl(location.href);
    if (!vid) {
      currentVideoId = null;
      clearMarkers();
      removeOverlay();
      return;
    }
    if (vid === currentVideoId) return;

    currentVideoId = vid;
    const requestId = ++currentRequestId;
    clearMarkers();
    renderLoading();

    try {
      const { data } = await fetchSegments(vid);
      if (requestId !== currentRequestId) return;
      renderSegments(data);
      renderMarkers(data);
    } catch (e) {
      if (requestId !== currentRequestId) return;
      const root = ensureOverlay();
      const list = root.shadowRoot.querySelector(".overlay-list");
      list.innerHTML = "";
      const err = document.createElement("div");
      err.className = "overlay-error";
      err.textContent = "Ad detector: failed to load";
      list.appendChild(err);
    }
  }, 300);

  // Initial
  handleNav();

  // Re-render markers when metadata is loaded (duration becomes available)
  document.addEventListener('loadedmetadata', () => {
    if (currentVideoId) {
      readStorage([STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
        const cached = items[STORAGE_KEYS.cache(currentVideoId)];
        if (cached) renderMarkers(cached);
      });
    }
  }, true);

  // Re-render on resize (progress bar width changes)
  window.addEventListener('resize', debounce(() => {
    if (currentVideoId) {
      readStorage([STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
        const cached = items[STORAGE_KEYS.cache(currentVideoId)];
        if (cached) renderMarkers(cached);
      });
    }
  }, 200));

  // Listen to YouTube SPA navigation
  window.addEventListener("yt-navigate-finish", handleNav, true);

  // Fallback: monitor URL changes
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      handleNav();
    }
  }, 1000);
})();

