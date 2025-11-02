/**
 * Shared utilities for YouTube Ad Detector Extension
 * 
 * This file contains common functions used by both popup.js and content.js
 * to avoid code duplication and maintain consistency.
 * 
 * Key features:
 * - Video ID extraction from URLs
 * - API base URL management
 * - Ad detection state management
 * - API request functions with caching
 * - Utility functions for time formatting and debouncing
 */

/** Default API base URL for the ad detection server */
const DEFAULT_API_BASE = "https://api.youtubeaddetector.com";


const IS_DEVELOPMENT = DEFAULT_API_BASE.includes('localhost') || DEFAULT_API_BASE.includes('127.0.0.1');

const DEFAULT_POLL_INTERVAL = 5000;

/** Storage key constants for Chrome extension storage */
const STORAGE_KEYS = {
  adDetection: "adDetectionEnabled",
  cache: (videoId) => `cache:${videoId}`,
  etag: (videoId) => `etag:${videoId}`,
};

/**
 * Extracts YouTube video ID from a URL
 * @param {string} url - The URL to parse
 * @returns {string|null} The video ID if found, null otherwise
 * 
 * Supported formats:
 * - /watch?v=VIDEO_ID (standard videos)
 * - /shorts/VIDEO_ID (YouTube Shorts - currently disabled)
 */
function extractVideoId(url) {
  try {
    const u = new URL(url);
    if (u.hostname.endsWith("youtube.com")) {
      if (u.pathname.startsWith("/watch")) {
        return u.searchParams.get("v");
      }
    }
    return null;
  } catch (_) {
    return null;
  }
}

/**
 * Gets the current video ID from the active tab (for popup context)
 * @returns {Promise<string|null>} Video ID if found, null otherwise
 */
async function getCurrentVideoId() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab.url || !tab.url.includes('youtube.com')) {
      return null;
    }
    
    return extractVideoId(tab.url);
  } catch (error) {
    return null;
  }
}

/**
 * Gets the title of the current YouTube video from the active tab
 * @returns {Promise<string>} Video title or 'Unknown Video' if unavailable
 */
async function getVideoTitle() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab.title || 'Unknown Video';
  } catch (error) {
    return 'Unknown Video';
  }
}


/**
 * Reads data from Chrome extension local storage (for toggle state)
 * @param {string|string[]} keys - Storage keys to read
 * @returns {Promise<Object>} Promise resolving to storage data
 */
function readLocalStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (items) => resolve(items || {}));
  });
}

/**
 * Writes data to Chrome extension local storage (for toggle state)
 * @param {Object} obj - Object containing key-value pairs to store
 * @returns {Promise<void>} Promise that resolves when storage is complete
 */
function writeLocalStorage(obj) {
  return new Promise((resolve) => {
    chrome.storage.local.set(obj, () => resolve());
  });
}

/**
 * Gets the API base URL (always returns the default)
 * @returns {string} API base URL
 */
function getApiBase() {
  return DEFAULT_API_BASE;
}

/**
 * Gets the API base URL (async version for popup)
 * @returns {Promise<string>} API base URL
 */
async function getApiBaseAsync() {
  return DEFAULT_API_BASE;
}

/**
 * Checks if ad detection is enabled
 * @param {Object} items - Storage items object
 * @returns {boolean} True if enabled, false if disabled, defaults to true
 */
function isAdDetectionEnabled(items) {
  return items && items[STORAGE_KEYS.adDetection] !== false;
}

/**
 * Gets the ad detection enabled state from storage (async version for popup)
 * @returns {Promise<boolean>} True if enabled, false if disabled, defaults to true
 */
async function getAdDetectionEnabled() {
  try {
    const result = await readLocalStorage([STORAGE_KEYS.adDetection]);
    return result[STORAGE_KEYS.adDetection] !== false; // Default to true if not set
  } catch (error) {
    return true; // Default to enabled on error
  }
}

/**
 * Sets the ad detection enabled state in storage
 * @param {boolean} enabled - Whether to enable ad detection
 */
async function setAdDetectionEnabled(enabled) {
  try {
    await writeLocalStorage({ [STORAGE_KEYS.adDetection]: enabled });
  } catch (error) {
    // Ignore storage errors
  }
}


/**
 * Fetches video processing status and results
 * @param {string} videoId - YouTube video ID to check status for
 * @returns {Promise<Object>} Status data with processing state and results
 * @throws {Error} When API request fails or server returns error
 */
async function fetchVideoStatus(videoId) {
  try {
    const apiBase = await getApiBaseAsync();
    const url = `${apiBase.replace(/\/$/, "")}/status/${videoId}/`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'YouTubeAdDetector-Extension/1.0',
        'X-Extension-Id': chrome.runtime.id || 'unknown',
      },
      credentials: 'omit'
    });
    
    if (!response.ok) {
      let errorMessage = `Server error: ${response.status}`;
      try {
        const errorData = await response.json();
        if (errorData.message) {
          errorMessage = errorData.message;
        }
      } catch (_) {
        // Ignore JSON parsing errors
      }
      throw new Error(errorMessage);
    }
    
    const data = await response.json();
    return data;
    
  } catch (error) {
    console.error('Error fetching video status:', error);
    throw error;
  }
}

/**
 * Fetches sponsored segment data for a video (popup version without caching)
 * @param {string} videoId - YouTube video ID to fetch data for
 * @returns {Promise<Object>} Segment data containing array of sponsored segments
 * @throws {Error} When API request fails or server returns error
 */
async function fetchAdSegments(videoId) {
  try {
    const apiBase = await getApiBaseAsync();
    const url = `${apiBase.replace(/\/$/, "")}/detect-ads/${videoId}/`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'YouTubeAdDetector-Extension/1.0',
        'X-Extension-Id': chrome.runtime.id || 'unknown',
      },
      credentials: 'omit'  // Don't send cookies
    });
    
    if (!response.ok) {
      // Try to get error details from response
      let errorMessage = `Server error: ${response.status}`;
      try {
        const errorData = await response.json();
        if (errorData.error) {
          errorMessage = errorData.error;
        }
      } catch (_) {
        // Ignore JSON parsing errors
      }
      const error = new Error(errorMessage);
      error.status = response.status;
      throw error;
    }
    
    const data = await response.json();
    
    return data;
  } catch (error) {
    throw error;
  }
}

/**
 * Retries processing a failed video
 * @param {string} videoId - YouTube video ID to retry
 * @returns {Promise<Object>} Segment data from retry
 * @throws {Error} When retry request fails
 */
async function retryVideo(videoId) {
  try {
    const apiBase = await getApiBaseAsync();
    const url = `${apiBase.replace(/\/$/, "")}/retry/${videoId}/`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'YouTubeAdDetector-Extension/1.0',
        'X-Extension-Id': chrome.runtime.id || 'unknown',
      },
      credentials: 'omit'  // Don't send cookies
    });
    
    if (!response.ok) {
      let errorMessage = `Retry failed: ${response.status}`;
      try {
        const errorData = await response.json();
        if (errorData.message) {
          errorMessage = errorData.message;
        }
      } catch (_) {
        // Ignore JSON parsing errors
      }
      
      const error = new Error(errorMessage);
      error.status = response.status;
      throw error;
    }
    
    return await response.json();
  } catch (error) {
    throw error;
  }
}

/**
 * Formats seconds into MM:SS time format
 * @param {number} seconds - Time in seconds
 * @returns {string} Formatted time string (e.g., "2:05")
 * 
 * Handles edge cases:
 * - Negative values are clamped to 0
 * - Seconds are zero-padded to 2 digits
 * - Minutes can be any length
 */
function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

/**
 * Debounces a function to prevent excessive calls
 * @param {Function} fn - The function to debounce
 * @param {number} ms - Delay in milliseconds
 * @returns {Function} Debounced function
 * 
 * Used to prevent excessive API calls during rapid navigation or user interactions.
 * The function will only execute after the specified delay has passed without new calls.
 */
function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// Export functions for use in other scripts
if (typeof module !== 'undefined' && module.exports) {
  // Node.js environment
  module.exports = {
    DEFAULT_API_BASE,
    IS_DEVELOPMENT,
    STORAGE_KEYS,
    DEFAULT_POLL_INTERVAL,
    extractVideoId,
    getCurrentVideoId,
    getVideoTitle,
    readLocalStorage,
    writeLocalStorage,
    getApiBase,
    getApiBaseAsync,
    isAdDetectionEnabled,
    getAdDetectionEnabled,
    setAdDetectionEnabled,
    fetchVideoStatus,
    fetchAdSegments,
    retryVideo,
    formatTime,
    debounce
  };
} else {
  // Browser environment - make functions globally available
  window.AdDetectorUtils = {
    DEFAULT_API_BASE,
    IS_DEVELOPMENT,
    STORAGE_KEYS,
    DEFAULT_POLL_INTERVAL,
    extractVideoId,
    getCurrentVideoId,
    getVideoTitle,
    readLocalStorage,
    writeLocalStorage,
    getApiBase,
    getApiBaseAsync,
    isAdDetectionEnabled,
    getAdDetectionEnabled,
    setAdDetectionEnabled,
    fetchVideoStatus,
    fetchAdSegments,
    retryVideo,
    formatTime,
    debounce
  };
}
