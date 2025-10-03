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

    // Brand → color cache for consistent coloring per video render
    const brandToColor = new Map();
    const colorForBrand = createColorForBrand(brandToColor);

    segs.forEach((seg, idx) => {
      const start = Math.max(0, Number(seg.start_s || 0));
      const end = Math.max(start, Number(seg.end_s || start));
      const brand = seg.brand || '';

      const leftPct = (start / duration) * 100;
      const widthPct = (Math.max(MARKER_MIN_WIDTH_SECONDS, end - start) / duration) * 100; // ensure visible minimum

      const el = document.createElement('div');
      el.className = 'ad-marker';
      const base = colorForBrand(brand, idx);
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

  /**
   * Converts a string to a hue value for consistent color generation
   * @param {string} str - Input string to hash
   * @returns {number} Hue value between 0-359
   * 
   * Uses a simple 31-bit hash algorithm to convert strings to hue values.
   * This ensures the same string always produces the same color.
   */
  function hashHue(str) {
    // Simple string hash → 0..359 hue
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = (h * 31 + str.charCodeAt(i)) >>> 0;
    }
    return h % 360;
  }

  /**
   * Creates a color function for brands with a shared color cache
   * @param {Map} brandToColor - Map to store brand-to-color mappings
   * @returns {Function} Function that takes (brand, fallbackIndex) and returns HSL color
   * 
   * Generates consistent colors for brands using hash-based hue assignment.
   * The returned function maintains the color cache across calls.
   */
  function createColorForBrand(brandToColor) {
    return function colorForBrand(brand, fallbackIndex) {
      const key = (brand || '').trim().toLowerCase();
      if (brandToColor.has(key)) return brandToColor.get(key);
      const hue = hashHue(key || String(fallbackIndex));
      const color = `hsl(${hue}, 85%, 50%)`;
      brandToColor.set(key, color);
      return color;
    };
  }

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
   * Shows loading state in the overlay while fetching segment data
   * @param {string} stage - Current loading stage (optional)
   * @param {boolean} isRetry - Whether this is a retry attempt
   */
  function renderLoading(stage = 'initializing', isRetry = false) {
    const root = ensureOverlay();
    const list = root.shadowRoot.querySelector('.overlay-list');
    list.innerHTML = '';
    
    const loading = document.createElement('div');
    loading.className = 'overlay-loading';
    
    // Create spinner
    const spinner = document.createElement('div');
    spinner.className = 'loading-spinner';
    
    // Create loading text
    const text = document.createElement('div');
    text.className = 'loading-text';
    
    const stageTexts = {
      'initializing': 'Initializing detection...',
      'fetching': 'Queuing video for processing...',
      'processing': 'Analyzing video content...',
      'finalizing': 'Finalizing results...'
    };
    
    const baseText = isRetry ? 'Retrying detection...' : 'Detecting sponsored segments...';
    const stageText = stageTexts[stage] || baseText;
    
    text.textContent = stageText;
    
    loading.appendChild(spinner);
    loading.appendChild(text);
    list.appendChild(loading);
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
    clearMarkers();
    removeOverlay();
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
    renderLoading('initializing');
    return requestId;
  }

  /**
   * Renders error state in the overlay with retry button
   */
  function renderError(errorMessage = "Ad detector: failed to load") {
    const root = ensureOverlay();
    const list = root.shadowRoot.querySelector(".overlay-list");
    list.innerHTML = "";
    
    const err = document.createElement("div");
    err.className = "overlay-error";
    err.textContent = errorMessage;
    list.appendChild(err);
    
    // Add retry button
    const retryBtn = document.createElement("button");
    retryBtn.className = "retry-btn";
    retryBtn.textContent = "Try Again";
    retryBtn.addEventListener("click", () => {
      if (currentVideoId) {
        retryVideo(currentVideoId);
      }
    });
    list.appendChild(retryBtn);
  }

  /**
   * Retries processing a failed video using async processing
   * @param {string} videoId - The video ID to retry
   */
  async function retryVideo(videoId) {
    const requestId = ++currentRequestId;
    renderLoading('initializing', true);
    
    try {
      const items = await Utils.readSyncStorage([Utils.STORAGE_KEYS.apiBase]);
      const apiBase = Utils.getApiBase(items);
      const url = `${apiBase.replace(/\/$/, "")}/retry/${videoId}/`;
      
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'User-Agent': 'YouTubeAdDetector-Extension/1.0',
          'X-Extension-Id': chrome.runtime.id || 'unknown',
          'Content-Type': 'application/json',
        },
        credentials: 'omit'
      });
      
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || `Server error ${response.status}`);
      }
      
      const data = await response.json();
      
      // Check if retry was queued (202 response)
      if (response.status === 202) {
        if (requestId !== currentRequestId) return;
        renderLoading('fetching', true);
        
        // Start polling for the retry
        await pollVideoStatus(videoId, requestId);
        return;
      }
      
      // If we get here, we have immediate results (shouldn't happen with async)
      if (requestId !== currentRequestId) return;
      renderSegments(data);
      renderMarkers(data);
      
    } catch (e) {
      if (requestId !== currentRequestId) return;
      renderError(e.message || "Retry failed");
    }
  }

  /**
   * Loads segment data and renders UI components using async polling
   * @param {string} videoId - The video ID to fetch data for
   * @param {number} requestId - Request ID for race condition handling
   */
  async function loadAndRenderSegments(videoId, requestId) {
    // Check if ad detection is still enabled before showing results
    const items = await Utils.readLocalStorage([Utils.STORAGE_KEYS.adDetection]);
    if (!Utils.isAdDetectionEnabled(items)) {
      clearCurrentVideo();
      return;
    }
    
    // Set up timeout for the entire process
    const timeoutId = setTimeout(() => {
      if (requestId === currentRequestId) {
        renderError('Processing timed out. Please try again.');
      }
    }, 300000); // 5 minute timeout for async processing
    
    try {
      // Step 1: Try to get segments (this will either return cached data or queue processing)
      if (requestId === currentRequestId) {
        renderLoading('fetching');
      }
      
      let data;
      try {
        const result = await Utils.fetchSegments(videoId);
        data = result.data;
        
        // If we got cached data, render it immediately
        if (result.fromCache) {
          if (requestId !== currentRequestId) return;
          renderSegments(data);
          renderMarkers(data);
          return;
        }
      } catch (e) {
        // Check if this is a processing error (202 response)
        if (e.message === 'PROCESSING' && e.status === 202) {
          // Video is being processed, start polling
          await pollVideoStatus(videoId, requestId);
          return;
        }
        
        // Check if this is a "no transcript" response
        if (e.message === 'NO_TRANSCRIPT') {
          if (requestId !== currentRequestId) return;
          renderError('This video has no transcript available for analysis.');
          return;
        }
        
        // Other errors
        throw e;
      }
      
      // If we reach here, we have fresh data
      if (requestId !== currentRequestId) return;
      renderSegments(data);
      renderMarkers(data);
      
    } catch (e) {
      if (requestId !== currentRequestId) return;
      
      // Check if this is a failed video response
      if (e.message && e.message.includes('Previous processing failed')) {
        renderError(e.message);
      } else {
        renderError();
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Polls video status until processing is complete
   * @param {string} videoId - The video ID to poll status for
   * @param {number} requestId - Request ID for race condition handling
   */
  async function pollVideoStatus(videoId, requestId) {
    const pollInterval = 3000; // Poll every 3 seconds
    const maxPolls = 100; // Maximum 100 polls (5 minutes)
    let pollCount = 0;
    
    const poll = async () => {
      if (requestId !== currentRequestId) return;
      
      try {
        const status = await Utils.fetchVideoStatus(videoId);
        
        // Update loading stage based on status
        if (requestId === currentRequestId) {
          switch (status.status) {
            case 'PENDING':
              renderLoading('fetching');
              break;
            case 'IN_PROGRESS':
              renderLoading('processing');
              break;
            case 'SUCCESS':
              // Processing complete, render results
              if (status.segments) {
                renderSegments(status);
                renderMarkers(status);
              } else {
                renderError('No segments found in results.');
              }
              return; // Stop polling
            case 'FAILED':
              renderError(status.error || 'Video processing failed.');
              return; // Stop polling
            case 'NO_TRANSCRIPT':
              renderError('This video has no transcript available for analysis.');
              return; // Stop polling
            default:
              renderLoading('processing');
          }
        }
        
        // Continue polling if not complete
        pollCount++;
        if (pollCount < maxPolls && requestId === currentRequestId) {
          setTimeout(poll, pollInterval);
        } else if (pollCount >= maxPolls) {
          renderError('Processing is taking longer than expected. Please try again later.');
        }
        
      } catch (e) {
        if (requestId !== currentRequestId) return;
        renderError('Failed to check processing status. Please try again.');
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
    const items = await Utils.readLocalStorage([Utils.STORAGE_KEYS.adDetection]);
    if (!Utils.isAdDetectionEnabled(items)) {
      clearCurrentVideo();
      return;
    }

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
          renderMarkers(cached);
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
          renderMarkers(cached);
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
          renderMarkers(cached);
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
            renderMarkers(cached);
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
    }
  });

  /**
   * Listen for storage changes to handle toggle state changes
   */
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local' && changes[Utils.STORAGE_KEYS.adDetection]) {
      const enabled = changes[Utils.STORAGE_KEYS.adDetection].newValue;
      
      if (!enabled) {
        // Clear all UI elements when disabled
        clearCurrentVideo();
      } else {
        // Re-run navigation handler when enabled
        handleNav();
      }
    }
  });
})();

