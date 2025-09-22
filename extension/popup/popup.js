/**
 * Popup Script for Ad Detector Extension
 * 
 * This script runs in the extension popup and provides a summary view of
 * sponsored segments detected in the current YouTube video. It fetches data
 * from the local API server and displays brand information to the user.
 * 
 * Key features:
 * - Extracts video ID from current YouTube tab
 * - Fetches sponsored segment data from API server
 * - Displays detected brands and video information
 * - Provides refresh functionality
 * - Handles error states and loading states
 */
const DEFAULT_API_BASE = "http://localhost:5050";
const STORAGE_KEY_AD_DETECTION = "adDetectionEnabled";

/**
 * Extracts YouTube video ID from the currently active tab
 * @returns {Promise<string|null>} Video ID if found, null otherwise
 * 
 * Checks if the current tab is a YouTube video page and extracts the video ID
 * from the URL. Supports both regular videos (/watch?v=) and Shorts (/shorts/).
 */
async function getCurrentVideoId() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    
    if (!tab.url || !tab.url.includes('youtube.com')) {
      return null;
    }
    
    const url = new URL(tab.url);
    if (url.pathname.startsWith('/watch')) {
      return url.searchParams.get('v');
    }
    
    return null;
  } catch (error) {
    console.error('Error getting video ID:', error);
    return null;
  }
}

/**
 * Retrieves the API base URL from Chrome extension storage
 * @returns {Promise<string>} API base URL, falls back to default if not configured
 * 
 * Reads the stored API base URL from chrome.storage.sync. If no URL is stored
 * or an error occurs, returns the default localhost URL.
 */
async function getApiBase() {
  try {
    const result = await chrome.storage.sync.get(['apiBaseUrl']);
    return result.apiBaseUrl || DEFAULT_API_BASE;
  } catch (error) {
    console.error('Error getting API base:', error);
    return DEFAULT_API_BASE;
  }
}

/**
 * Gets the ad detection enabled state from storage
 * @returns {Promise<boolean>} True if enabled, false if disabled, defaults to true
 */
async function getAdDetectionEnabled() {
  try {
    const result = await chrome.storage.local.get([STORAGE_KEY_AD_DETECTION]);
    return result[STORAGE_KEY_AD_DETECTION] !== false; // Default to true if not set
  } catch (error) {
    console.error('Error getting ad detection state:', error);
    return true; // Default to enabled on error
  }
}

/**
 * Sets the ad detection enabled state in storage
 * @param {boolean} enabled - Whether to enable ad detection
 */
async function setAdDetectionEnabled(enabled) {
  try {
    await chrome.storage.local.set({ [STORAGE_KEY_AD_DETECTION]: enabled });
  } catch (error) {
    console.error('Error setting ad detection state:', error);
  }
}

/**
 * Initializes the toggle state and sets up event listeners
 */
async function initializeToggle() {
  const toggle = document.getElementById('ad-detection-toggle');
  if (!toggle) return;
  
  // Set initial state
  const isEnabled = await getAdDetectionEnabled();
  toggle.checked = isEnabled;
  
  // Add event listener for toggle changes
  toggle.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    await setAdDetectionEnabled(enabled);
    
    // Notify content script of the change
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.url && tab.url.includes('youtube.com')) {
        chrome.tabs.sendMessage(tab.id, { 
          type: 'TOGGLE_STATE_CHANGED', 
          enabled: enabled 
        }).catch(() => {
          // Content script might not be ready, ignore error
        });
      }
    } catch (error) {
      console.error('Error notifying content script:', error);
    }
    
    // Refresh the popup content to reflect the new state
    await refreshData();
  });
}

/**
 * Fetches sponsored segment data from the API server
 * @param {string} videoId - YouTube video ID to fetch data for
 * @returns {Promise<Object>} Segment data containing array of sponsored segments
 * @throws {Error} When API request fails or server returns error
 * 
 * Makes HTTP GET request to the ad detection API endpoint. The response
 * should contain a segments array with sponsored content information.
 * Includes security headers for API authentication.
 */
async function fetchAdSegments(videoId) {
  try {
    const apiBase = await getApiBase();
    const url = `${apiBase.replace(/\/$/, "")}/detect-ads/${videoId}/`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'YouTubeAdDetector-Extension/1.0',
        'X-Extension-ID': chrome.runtime.id
      },
      credentials: 'omit'  // Don't send cookies
    });
    
    if (!response.ok) {
      // Try to get error details from response
      let errorMessage = `Server error: ${response.status}`;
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
    console.error('Error fetching segments:', error);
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
    const apiBase = await getApiBase();
    const url = `${apiBase.replace(/\/$/, "")}/retry/${videoId}/`;
    
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'YouTubeAdDetector-Extension/1.0',
        'X-Extension-ID': chrome.runtime.id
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
    console.error('Error retrying video:', error);
    throw error;
  }
}

/**
 * Retrieves the title of the current YouTube video from the active tab
 * @returns {Promise<string>} Video title or 'Unknown Video' if unavailable
 * 
 * Gets the tab title from the currently active tab. YouTube typically
 * includes the video title in the page title.
 */
async function getVideoTitle() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab.title || 'Unknown Video';
  } catch (error) {
    console.error('Error getting video title:', error);
    return 'Unknown Video';
  }
}

/**
 * Renders the popup content with segment data and video information
 * @param {Object} data - Segment data from API
 * @param {string} videoId - YouTube video ID
 * @param {string} videoTitle - Title of the video
 * @param {boolean} isEnabled - Whether ad detection is enabled
 * 
 * Creates HTML content for the popup based on the segment data:
 * - Shows "no ads" message if no segments found
 * - Displays video info and list of detected brands if segments exist
 * - Shows disabled message when detection is turned off
 * - Includes refresh button for manual data reload
 */
function renderContent(data, videoId, videoTitle, isEnabled = true) {
  const content = document.getElementById('content');
  
  // If detection is disabled, show disabled message
  if (!isEnabled) {
    content.innerHTML = `
      <div class="disabled-message">
        Ad detection is currently disabled. Enable to see ad segments in videos.
      </div>
    `;
    return;
  }
  
  if (!data || !data.segments || data.segments.length === 0) {
    content.innerHTML = `
      <div class="no-ads">
        ✅ No sponsored segments detected in this video
      </div>
      <button class="refresh-btn" id="refresh-btn">Refresh</button>
    `;
    
    // Add event listener for refresh button
    const refreshBtn = document.getElementById('refresh-btn');
    refreshBtn.addEventListener('click', refreshData);
    return;
  }
  
  // Extract unique brands
  const brands = [...new Set(data.segments.map(seg => seg.brand || seg.label || "sponsored").filter(Boolean))];
  
  const brandsHtml = brands.map(brand => 
    `<li class="brand-item">${brand}</li>`
  ).join('');
  
  content.innerHTML = `
    <div class="video-info">
      <div class="video-title">${videoTitle}</div>
      <div class="video-id">Video ID: ${videoId}</div>
    </div>
    
    <div class="brands-section">
      <div class="section-title">Ads found in video:</div>
      <ul class="brand-list">
        ${brandsHtml}
      </ul>
    </div>
  `;
}

/**
 * Displays an error message in the popup
 * @param {string} message - Error message to display
 * @param {string} videoId - Video ID for retry functionality
 * 
 * Replaces the popup content with an error message and a "Try Again" button
 * that allows the user to retry the operation.
 */
function showError(message, videoId = null) {
  console.log('showError called with:', { message, videoId });
  const content = document.getElementById('content');
  
  // Check if this is a failed video error
  const isFailedVideo = message && message.includes('Previous processing failed');
  console.log('isFailedVideo:', isFailedVideo);
  
  if (isFailedVideo && videoId) {
    console.log('Showing retry button for failed video');
    content.innerHTML = `
      <div class="error">${message}</div>
      <button class="refresh-btn" id="retry-btn">Retry Processing</button>
    `;
    
    // Add event listener for retry button
    const retryBtn = document.getElementById('retry-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        console.log('Retry button clicked');
        retryFailedVideo(videoId);
      });
      console.log('Event listener added to retry button');
    } else {
      console.error('Retry button not found');
    }
  } else {
    console.log('Showing regular refresh button');
    content.innerHTML = `
      <div class="error">${message}</div>
      <button class="refresh-btn" id="refresh-btn">Try Again</button>
    `;
    
    // Add event listener for refresh button
    const refreshBtn = document.getElementById('refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', refreshData);
    }
  }
}

/**
 * Displays a loading state in the popup
 * @param {string} stage - Current loading stage (optional)
 * @param {boolean} isRetry - Whether this is a retry attempt
 * 
 * Shows a loading message while data is being fetched from the API.
 * This provides user feedback during the detection process.
 */
function showLoading(stage = 'initializing', isRetry = false) {
  const content = document.getElementById('content');
  
  const stageTexts = {
    'initializing': 'Initializing detection...',
    'fetching': 'Fetching video data...',
    'processing': 'Analyzing content...',
    'finalizing': 'Finalizing results...'
  };
  
  const baseText = isRetry ? 'Retrying detection...' : 'Detecting sponsored segments...';
  const stageText = stageTexts[stage] || baseText;
  
  content.innerHTML = `
    <div class="loading">
      <div class="loading-spinner"></div>
      <div class="loading-text">${stageText}</div>
    </div>
  `;
}

/**
 * Retries processing a failed video from the popup
 * @param {string} videoId - Video ID to retry
 */
async function retryFailedVideo(videoId) {
  console.log('retryFailedVideo called with videoId:', videoId);
  showLoading('initializing', true);
  
  try {
    showLoading('fetching', true);
    const videoTitle = await getVideoTitle();
    
    showLoading('processing', true);
    const data = await retryVideo(videoId);
    
    showLoading('finalizing', true);
    // Small delay to show finalizing stage
    await new Promise(resolve => setTimeout(resolve, 300));
    
    renderContent(data, videoId, videoTitle);
  } catch (error) {
    console.error('Error retrying video:', error);
    showError(error.message || 'Retry failed. Please try again.', videoId);
  }
}

/**
 * Main function that orchestrates the data loading process
 * 
 * This is the primary entry point that:
 * 1. Shows loading state
 * 2. Gets current video ID from active tab
 * 3. Validates that we're on a YouTube video page
 * 4. Checks if ad detection is enabled
 * 5. Fetches video title and segment data (if enabled)
 * 6. Renders the content or shows appropriate error messages
 * 
 * Handles all error cases gracefully with user-friendly messages.
 */
async function loadData() {
  const isEnabled = await getAdDetectionEnabled();
    
  // If detection is disabled, show disabled message
  if (!isEnabled) {
    console.log('Detection is disabled, showing disabled message');
    renderContent(null, videoId, videoTitle, false);
    return;
  }
  
  showLoading('initializing');
  
  // Set up timeout
  const timeoutId = setTimeout(() => {
    showError('Request timed out. Please try again.');
  }, 30000); // 30 second timeout
  
  try {
    showLoading('fetching');
    const videoId = await getCurrentVideoId();
    
    if (!videoId) {
      showError('Please navigate to a YouTube video to detect ads');
      return;
    }
    
    const videoTitle = await getVideoTitle();

    
    showLoading('processing');
    const data = await fetchAdSegments(videoId);
    
    showLoading('finalizing');
    // Small delay to show finalizing stage
    await new Promise(resolve => setTimeout(resolve, 300));
    
    renderContent(data, videoId, videoTitle, true);
  } catch (error) {
    console.error('Error loading data:', error);
    const videoId = await getCurrentVideoId();
    showError(error.message || 'Failed to detect ads. Make sure the server is running.', videoId);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Refreshes the popup data by reloading all information
 * 
 * This function is called when the user clicks the refresh button.
 * It simply calls the main loadData function to fetch fresh data.
 */
async function refreshData() {
  await loadData();
}

/**
 * Initialize popup when DOM is loaded
 * 
 * Sets up the popup by:
 * 1. Initializing the toggle state and event listeners
 * 2. Automatically loading data when the popup opens
 * This ensures the user sees relevant information immediately.
 */
document.addEventListener('DOMContentLoaded', async () => {
  await initializeToggle();
  await loadData();
});

// Make functions globally accessible for debugging
window.refreshData = refreshData;
window.retryFailedVideo = retryFailedVideo;
