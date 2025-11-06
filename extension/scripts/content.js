/**
 * YouTube Ad Detection Browser Extension - Content Script
 * 
 * This content script runs on YouTube pages and detects sponsored segments in videos.
 * It overlays markers on the progress bar and provides a sidebar with segment details.
 * 
 * Key features:
 * - Fetches sponsored segment data from local API server
 * - Renders colored markers on YouTube's progress bar
 * - Provides clickable overlay with segment information
 * - Handles YouTube's SPA navigation and video loading
 * - Implements caching with ETag support for efficient data fetching
 */
(function () {
  // Import shared utilities
  const Utils = window.AdDetectorUtils;

  /** Configuration constants */
  const MARKER_MIN_WIDTH_SECONDS = 0.25;
  const MARKER_Z_INDEX = 30;
  const DEBOUNCE_NAV_MS = 300;
  const DEBOUNCE_RESIZE_MS = 200;
  const URL_CHECK_INTERVAL_MS = 1000;

  /** Current YouTube video ID being processed */
  let currentVideoId = null;
  /** Root element of the overlay UI */
  let overlayRoot = null;
  /** Layer containing progress bar markers */
  let markersLayer = null;
  /** Request ID counter for handling race conditions */
  let currentRequestId = 0;
  /** Current segment data for auto-skip */
  let currentSegments = [];
  /** Auto-skip enabled state */
  let autoSkipEnabled = false;
  /** Timeupdate listener for auto-skip */
  let timeupdateListener = null;
  /** Last skipped segment end time to prevent re-entry */
  let lastSkippedEndTime = -1;


  // ============================================================================
  // DOM & UI Management
  // ============================================================================

  /**
   * Creates and manages the main overlay UI for displaying sponsored segments
   * @returns {HTMLElement} The overlay root element
   * 
   * Creates a shadow DOM container with:
   * - Header showing "Sponsored Segments"
   * - List container for segment items
   * - Isolated styling from extension CSS
   * - Proper DOM structure for the overlay
   */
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

    // CSS is already injected by the manifest, no need to load it dynamically
    shadow.appendChild(container);

    document.body.appendChild(overlayRoot);
    return overlayRoot;
  }

  /**
   * Removes the overlay from the DOM and cleans up references
   */
  function removeOverlay() {
    if (overlayRoot && document.body.contains(overlayRoot)) {
      overlayRoot.remove();
    }
    overlayRoot = null;
  }

  // fmtTime is now provided by Utils.formatTime

  /**
   * Finds the YouTube video player element
   * @returns {HTMLVideoElement|null} The video player or null if not found
   * 
   * Tries YouTube-specific selector first, then falls back to generic video tag.
   * This handles different YouTube player implementations.
   */
  function findPlayer() {
    return document.querySelector("video.html5-main-video") || document.querySelector("video");
  }

  /**
   * Finds YouTube's progress bar element
   * @returns {HTMLElement|null} The progress bar element or null if not found
   */
  function findProgressBar() {
    // YouTube progress bar element
    return document.querySelector('.ytp-progress-bar');
  }

  /**
   * Creates and manages the markers layer on the progress bar
   * @returns {HTMLElement|null} The markers layer element or null if progress bar not found
   * 
   * Creates an absolute-positioned overlay on the progress bar for rendering markers.
   * Handles DOM changes by reusing existing layers when possible.
   * Ensures proper positioning and z-index for marker visibility.
   */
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
    layer.style.zIndex = MARKER_Z_INDEX.toString();

    // The bar is position:relative; ensure it is
    const cs = window.getComputedStyle(bar);
    if (cs.position === 'static') {
      bar.style.position = 'relative';
    }

    bar.appendChild(layer);
    markersLayer = layer;
    return markersLayer;
  }

  /**
   * Checks if current time is within an ad segment and skips if needed
   * @param {number} currentTime - Current video playback time
   * @param {Array} segments - Array of segment objects with start_s and end_s
   */
  function checkAndSkipAds(currentTime, segments) {
    if (!autoSkipEnabled || !segments || segments.length === 0) {
      return;
    }

    // Find if current time is within any segment
    for (const seg of segments) {
      const start = Number(seg.start_s || 0);
      const end = Number(seg.end_s || start);
      
      // Skip if we're within the segment (with 0.3s buffer to avoid re-entry)
      // Only skip if we haven't already skipped past this segment
      if (currentTime >= start - 0.3 && currentTime < end && end > lastSkippedEndTime) {
        const player = findPlayer();
        if (player && !player.paused) {
          // Skip to the end of the segment
          player.currentTime = end;
          lastSkippedEndTime = end;
          
          // Visual feedback: briefly highlight the skip
          const bar = findProgressBar();
          if (bar) {
            const highlight = document.createElement('div');
            highlight.style.position = 'absolute';
            highlight.style.left = '0';
            highlight.style.right = '0';
            highlight.style.top = '0';
            highlight.style.bottom = '0';
            highlight.style.background = 'rgba(25, 118, 210, 0.3)';
            highlight.style.pointerEvents = 'none';
            highlight.style.zIndex = '31';
            highlight.style.transition = 'opacity 0.5s';
            bar.appendChild(highlight);
            setTimeout(() => {
              highlight.style.opacity = '0';
              setTimeout(() => highlight.remove(), 500);
            }, 100);
          }
        }
        break; // Only skip one segment at a time
      }
    }
    
    // Reset lastSkippedEndTime if we've moved past all segments
    if (segments.length > 0) {
      const maxEnd = Math.max(...segments.map(s => Number(s.end_s || s.start_s || 0)));
      if (currentTime > maxEnd + 1) {
        lastSkippedEndTime = -1;
      }
    }
  }

  /**
   * Sets up the auto-skip timeupdate listener
   */
  function setupAutoSkipListener() {
    removeAutoSkipListener(); // Remove existing listener if any
    
    if (!autoSkipEnabled || currentSegments.length === 0) {
      return;
    }

    const player = findPlayer();
    if (!player) {
      return;
    }

    // Throttle the timeupdate listener to check every 100ms
    let lastCheckTime = 0;
    const CHECK_INTERVAL = 100; // ms

    timeupdateListener = () => {
      const now = Date.now();
      if (now - lastCheckTime < CHECK_INTERVAL) {
        return;
      }
      lastCheckTime = now;

      if (player && !player.paused && currentSegments.length > 0) {
        checkAndSkipAds(player.currentTime, currentSegments);
      }
    };

    player.addEventListener('timeupdate', timeupdateListener);
  }

  /**
   * Removes the auto-skip timeupdate listener
   */
  function removeAutoSkipListener() {
    if (timeupdateListener) {
      const player = findPlayer();
      if (player) {
        player.removeEventListener('timeupdate', timeupdateListener);
      }
      timeupdateListener = null;
    }
  }

  /**
   * Renders colored markers on the progress bar for each sponsored segment
   * @param {Object} data - Segment data containing array of segments
   * @param {number} maxRetries - Maximum number of retry attempts (default: 5)
   * 
   * Creates clickable markers that:
   * - Show position and duration of sponsored segments
   * - Use consistent colors per brand across the video
   * - Have minimum width to ensure visibility
   * - Allow clicking to seek to segment start time
   * - Handle edge cases like missing duration or invalid segments
   * - Retries rendering if video elements aren't ready yet
   */
  function renderMarkers(data, maxRetries = 5) {
    const player = findPlayer();
    const bar = findProgressBar();
    
    // If elements aren't ready, retry after a short delay
    if (!player || !bar) {
      if (maxRetries > 0) {
        setTimeout(() => renderMarkers(data, maxRetries - 1), 500);
      } else {
      }
      return;
    }
    
    const layer = ensureMarkersLayer();
    if (!layer) {
      if (maxRetries > 0) {
        setTimeout(() => renderMarkers(data, maxRetries - 1), 500);
      }
      return;
    }

    layer.innerHTML = '';

    const duration = Number(player.duration || 0);
    if (!duration || !isFinite(duration)) {
      if (maxRetries > 0) {
        setTimeout(() => renderMarkers(data, maxRetries - 1), 500);
      } else {
      }
      return;
    }

    const segs = (data && data.segments) || [];

    segs.forEach((seg, idx) => {
      const start = Math.max(0, Number(seg.start_s || 0));
      const end = Math.max(start, Number(seg.end_s || start));
      const brand = seg.brand || '';

      const leftPct = (start / duration) * 100;
      const widthPct = (Math.max(MARKER_MIN_WIDTH_SECONDS, end - start) / duration) * 100; // ensure visible minimum

      const el = document.createElement('div');
      el.className = 'ad-marker';
      const base = Utils.getBrandColor(brand, idx);
      el.style.background = `linear-gradient(180deg, ${base}, ${base})`;
      el.style.boxShadow = '0 0 0 1px rgba(0,0,0,.25)';
      el.style.left = leftPct + '%';
      el.style.width = widthPct + '%';
      el.style.pointerEvents = 'auto';

      // Click handler: seeks to segment start and plays video
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        player.currentTime = start;
        player.play().catch(() => {});
      });

      layer.appendChild(el);
    });
  }

  // ============================================================================
  // Color & Visual Rendering
  // ============================================================================
  // Color generation functions are now in Utils (hashHue, getBrandColor)

  /**
   * Removes all markers from the progress bar
   */
  function clearMarkers() {
    const bar = findProgressBar();
    if (!bar) return;
    const layer = bar.querySelector('#ad-detector-markers');
    if (layer) layer.innerHTML = '';
  }

  /**
   * Renders the list of sponsored segments in the overlay
   * @param {Object} data - Segment data containing array of segments
   * 
   * Creates clickable rows for each segment showing:
   * - Brand name or label
   * - Start and end times in MM:SS format
   * - Click handling to seek to segment start
   * - Empty state when no segments are found
   */
  function renderSegments(data) {
    const root = ensureOverlay();
    const list = root.shadowRoot.querySelector(".overlay-list");
    list.innerHTML = "";

    const segs = (data && data.segments) || [];
    
    if (!segs.length) {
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

      times.textContent = `${Utils.formatTime(start)}–${Utils.formatTime(end)}`;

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

  /**
   * Clears current video state and UI
   */
  function clearCurrentVideo() {
    currentVideoId = null;
    currentSegments = [];
    lastSkippedEndTime = -1;
    clearMarkers();
    removeOverlay();
    removeAutoSkipListener();
  }

  /**
   * Processes a new video and sets up loading state
   * @param {string} videoId - The video ID to process
   * @returns {number} Request ID for race condition handling
   */
  function processNewVideo(videoId) {
    currentVideoId = videoId;
    const requestId = ++currentRequestId;
    clearMarkers();
    return requestId;
  }

  /**
   * Loads segment data and renders UI components using async polling
   * @param {string} videoId - The video ID to fetch data for
   * @param {number} requestId - Request ID for race condition handling
   */
  async function loadAndRenderSegments(videoId, requestId) {
    // Check if ad detection is still enabled before showing results
    const items = await Utils.readLocalStorage([Utils.STORAGE_KEYS.adDetection, Utils.STORAGE_KEYS.autoSkip]);
    if (!Utils.isAdDetectionEnabled(items)) {
      clearCurrentVideo();
      return;
    }

    // Update auto-skip state
    autoSkipEnabled = Utils.isAutoSkipEnabled(items);

    try {
      const data = await Utils.fetchAdSegments(videoId);

      if (data.processing_status === 'SUCCESS') {
        currentSegments = (data.segments || []).slice(); // Store segments for auto-skip
        renderSegments(data);
        renderMarkers(data);
        setupAutoSkipListener();
        return;
      }

      if (data.processing_status === 'PENDING' || data.processing_status === 'IN_PROGRESS') {
        pollVideoStatus(videoId, requestId);
        return;
      }
      
      // If we reach here, we have fresh data
      // if (requestId !== currentRequestId) return;
      
    } catch (e) {
      if (requestId !== currentRequestId) return;
    }
  }

  /**
   * Polls video status until processing is complete
   * @param {string} videoId - The video ID to poll status for
   * @param {number} requestId - Request ID for race condition handling
   */
  async function pollVideoStatus(videoId, requestId) {
    const pollInterval = Utils.DEFAULT_POLL_INTERVAL;
    
    const poll = async () => {
      if (requestId !== currentRequestId) return;
      
      try {
        const status = await Utils.fetchVideoStatus(videoId);

        if (requestId === currentRequestId) {
          switch (status.processing_status) {
            case 'PENDING':
              break;
            case 'IN_PROGRESS':
              break;
            case 'SUCCESS':
              const data = await Utils.fetchAdSegments(videoId);
              currentSegments = (data.segments || []).slice(); // Store segments for auto-skip
              renderSegments(data);
              renderMarkers(data);
              setupAutoSkipListener();
              return;
            case 'FAILED':
              return;
            case 'NO_TRANSCRIPT':
              return;
            default:
              break;
          }
        }
        
        if (requestId === currentRequestId) {
          setTimeout(poll, pollInterval);
        }

      } catch (e) {
        if (requestId !== currentRequestId) return;
      }
    };
    
    // Start polling
    poll();
  }

  /**
   * Main navigation handler - processes video changes and fetches segment data
   * 
   * Handles:
   * - Video ID extraction from URL
   * - Clearing UI when not on YouTube videos
   * - Checking if ad detection is enabled
   * - Preventing duplicate processing for same video
   * - Race condition handling with request IDs
   * - Error handling with fallback messages
   * - Rendering both overlay and progress bar markers
   */
  let handleNav = Utils.debounce(async () => {
    const vid = Utils.extractVideoId(location.href);
    if (!vid) {
      clearCurrentVideo();
      return;
    }
    if (vid === currentVideoId) return;

    // Check if ad detection is enabled
    const items = await Utils.readLocalStorage([Utils.STORAGE_KEYS.adDetection, Utils.STORAGE_KEYS.autoSkip]);
    if (!Utils.isAdDetectionEnabled(items)) {
      clearCurrentVideo();
      return;
    }

    // Update auto-skip state
    autoSkipEnabled = Utils.isAutoSkipEnabled(items);
    lastSkippedEndTime = -1; // Reset on new video

    const requestId = processNewVideo(vid);
    await loadAndRenderSegments(vid, requestId);
  }, DEBOUNCE_NAV_MS);

  // Initial page load
  handleNav();

  /**
   * Re-render markers when video metadata loads (duration becomes available)
   * This ensures markers appear even if the video loads after the page
   */
  document.addEventListener('loadedmetadata', () => {
    if (currentVideoId) {
      Utils.readLocalStorage([Utils.STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
        const cached = items[Utils.STORAGE_KEYS.cache(currentVideoId)];
        if (cached) {
          currentSegments = (cached.segments || []).slice();
          renderMarkers(cached);
          setupAutoSkipListener();
        }
      });
    }
  }, true);

  /**
   * Re-render markers when video can play (more reliable than loadedmetadata)
   */
  document.addEventListener('canplay', () => {
    if (currentVideoId) {
      Utils.readLocalStorage([Utils.STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
        const cached = items[Utils.STORAGE_KEYS.cache(currentVideoId)];
        if (cached) {
          currentSegments = (cached.segments || []).slice();
          renderMarkers(cached);
          setupAutoSkipListener();
        }
      });
    }
  }, true);

  /**
   * Re-render markers when video duration changes (YouTube sometimes updates this)
   */
  document.addEventListener('durationchange', () => {
    if (currentVideoId) {
      Utils.readLocalStorage([Utils.STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
        const cached = items[Utils.STORAGE_KEYS.cache(currentVideoId)];
        if (cached) {
          currentSegments = (cached.segments || []).slice();
          renderMarkers(cached);
          setupAutoSkipListener();
        }
      });
    }
  }, true);

  /**
   * Re-render markers on window resize to maintain proper positioning
   * as the progress bar width changes
   */
  window.addEventListener('resize', Utils.debounce(() => {
    if (currentVideoId) {
      Utils.readLocalStorage([Utils.STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
        const cached = items[Utils.STORAGE_KEYS.cache(currentVideoId)];
        if (cached) renderMarkers(cached);
      });
    }
  }, DEBOUNCE_RESIZE_MS));

  /**
   * Watch for YouTube progress bar to become available and render markers immediately
   */
  function watchForProgressBar() {
    const observer = new MutationObserver((mutations) => {
      const progressBar = findProgressBar();
      if (progressBar && currentVideoId) {
        Utils.readLocalStorage([Utils.STORAGE_KEYS.cache(currentVideoId)]).then((items) => {
          const cached = items[Utils.STORAGE_KEYS.cache(currentVideoId)];
          if (cached) {
            currentSegments = (cached.segments || []).slice();
            renderMarkers(cached);
            setupAutoSkipListener();
            // Stop observing once we've rendered markers
            observer.disconnect();
          }
        });
      }
    });

    // Watch for changes in the document body
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: false
    });

    // Stop observing after 10 seconds to prevent memory leaks
    setTimeout(() => observer.disconnect(), 10000);
  }

  // Start watching for progress bar when navigation happens
  const originalHandleNav = handleNav;
  handleNav = Utils.debounce(async () => {
    await originalHandleNav();
    // Start watching for progress bar after navigation
    setTimeout(watchForProgressBar, 100);
  }, DEBOUNCE_NAV_MS);

  /**
   * Listen to YouTube's SPA navigation events
   * This is the primary way to detect page changes in YouTube's single-page app
   */
  window.addEventListener("yt-navigate-finish", handleNav, true);

  /**
   * Fallback URL monitoring for cases where SPA events might be missed
   * Polls location.href every second to detect navigation changes
   */
  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      handleNav();
    }
  }, URL_CHECK_INTERVAL_MS);

  /**
   * Listen for messages from the popup (toggle state changes)
   */
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'TOGGLE_STATE_CHANGED') {
      const enabled = message.enabled;
      
      if (!enabled) {
        // Clear all UI elements when disabled
        clearCurrentVideo();
      } else {
        // Re-run navigation handler when enabled
        handleNav();
      }
    } else if (message.type === 'AUTO_SKIP_STATE_CHANGED') {
      const enabled = message.enabled;
      autoSkipEnabled = enabled;
      
      if (enabled) {
        // Setup listener if we have segments
        setupAutoSkipListener();
      } else {
        // Remove listener when disabled
        removeAutoSkipListener();
        lastSkippedEndTime = -1;
      }
    }
  });

  /**
   * Listen for storage changes to handle toggle state changes
   */
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local') {
      if (changes[Utils.STORAGE_KEYS.adDetection]) {
        const enabled = changes[Utils.STORAGE_KEYS.adDetection].newValue;
        
        if (!enabled) {
          // Clear all UI elements when disabled
          clearCurrentVideo();
        } else {
          // Re-run navigation handler when enabled
          handleNav();
        }
      }
      
      if (changes[Utils.STORAGE_KEYS.autoSkip]) {
        const enabled = changes[Utils.STORAGE_KEYS.autoSkip].newValue;
        autoSkipEnabled = enabled;
        
        if (enabled) {
          // Setup listener if we have segments
          setupAutoSkipListener();
        } else {
          // Remove listener when disabled
          removeAutoSkipListener();
          lastSkippedEndTime = -1;
        }
      }
    }
  });
})();

