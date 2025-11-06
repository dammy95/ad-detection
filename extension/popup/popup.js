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


// Import shared utilities
const Utils = window.AdDetectorUtils;


/**
 * Initializes the toggle state and sets up event listeners
 */
async function initializeToggle() {
  const toggle = document.getElementById('ad-detection-toggle');
  if (!toggle) {
    return;
  }

  // Set initial state
  const isEnabled = await Utils.getAdDetectionEnabled();
  toggle.checked = isEnabled;
  
  // Add event listener for toggle changes
  toggle.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    await Utils.setAdDetectionEnabled(enabled);
    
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
    }
    
    // Refresh the popup content to reflect the new state
    await refreshData();
  });
}

/**
 * Initializes the auto-skip toggle state and sets up event listeners
 */
async function initializeAutoSkipToggle() {
  const toggle = document.getElementById('auto-skip-toggle');
  if (!toggle) {
    return;
  }

  // Set initial state
  const isEnabled = await Utils.getAutoSkipEnabled();
  toggle.checked = isEnabled;
  
  // Add event listener for toggle changes
  toggle.addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    await Utils.setAutoSkipEnabled(enabled);
    
    // Notify content script of the change
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.url && tab.url.includes('youtube.com')) {
        chrome.tabs.sendMessage(tab.id, { 
          type: 'AUTO_SKIP_STATE_CHANGED', 
          enabled: enabled 
        }).catch(() => {
          // Content script might not be ready, ignore error
        });
      }
    } catch (error) {
    }
  });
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

  // Validate data structure first
  if (!data || typeof data !== 'object') {
    content.innerHTML = `
      <div class="error">
        Invalid data received from server. Please try again.
      </div>
    `;
    return;
  }
  
  // Check if segments array is empty (this is the only case for "no ads" message)
  if (data.segments && Array.isArray(data.segments) && data.segments.length === 0) {
    content.innerHTML = `
      <div class="no-ads">
        ✅ No sponsored segments detected in this video
      </div>
    `;
    return;
  }
  
  // Validate segments array exists and is an array
  if (!data.segments || !Array.isArray(data.segments)) {
    content.innerHTML = `
      <div class="error">
        No segment data available. The video may not have been processed yet.
      </div>
    `;
    return;
  }
  
  // Extract unique brands with additional safety checks
  const brands = [...new Set(data.segments
    .filter(seg => seg && typeof seg === 'object') // Filter out null/undefined segments
    .map(seg => seg.brand || seg.label || "sponsored")
    .filter(Boolean))];
  
  const brandsHtml = brands.map((brand, idx) => {
    const color = Utils.getBrandColor(brand, idx);
    return `<li class="brand-item">
      <span class="brand-dot" style="background-color: ${color}"></span>
      <span class="brand-name">${brand}</span>
    </li>`;
  }).join('');
  
  content.innerHTML = `
    <div class="brands-section">
      <div class="section-title">Found in video:</div>
      <ul class="brand-list">
        ${brandsHtml}
      </ul>
    </div>
  `;
}

/**
 * Displays a "no transcript available" message in the popup
 * @param {Object} data - Response data containing transcript info
 * @param {string} videoId - Video ID
 * 
 * Shows a specific message when a video has no transcript available.
 */
function showNoTranscript(data, videoId) {
  const content = document.getElementById('content');
  
  content.innerHTML = `
    <div class="no-transcript">
      <div class="no-transcript-icon">📝</div>
      <div class="no-transcript-message">No transcript available for this video</div>
      <div class="no-transcript-explanation">
        This video doesn't have captions or transcripts available, so we can't detect sponsored content.
      </div>
    </div>
  `;
}

/**
 * Displays a "video is being processed" message in the popup
 * @param {Object} data - Response data containing processing info
 * @param {string} videoId - Video ID
 * 
 * Shows a specific message when a video is currently being processed by the server.
 */
function showProcessing(data, videoId) {
  const content = document.getElementById('content');
  const processedChunks = data.processed_chunks;
  const totalChunks = data.total_chunks;
  const percentage = Math.round((processedChunks / totalChunks) * 100);
  
  content.innerHTML = `
    <div class="processing">
      <div class="loading-spinner"></div>
      <div class="processing-message">Video is being analyzed...</div>
      <div class="processing-percentage">${percentage || 0}%</div>
      <div class="processing-explanation">
        This video is currently being processed for sponsored content. This may take a few minutes.
      </div>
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
  const content = document.getElementById('content');
  
  // Check if this is a failed video error
  const isFailedVideo = message && message.includes('Previous processing failed');
  
  if (isFailedVideo && videoId) {
    content.innerHTML = `
      <div class="error">${message}</div>
      <button class="refresh-btn" id="retry-btn">Retry Processing</button>
    `;
    
    // Add event listener for retry button
    const retryBtn = document.getElementById('retry-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        retryFailedVideo(videoId);
      });
    } else {
    }
  } else {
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
    'fetching': 'Queuing video for processing...',
    'processing': 'Analyzing video content with AI...',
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
 * Checks video processing status and updates the popup accordingly
 * @param {string} videoId - Video ID to check status for
 */
async function pollVideoStatus(videoId) {
  showLoading('processing');
  const pollInterval = Utils.DEFAULT_POLL_INTERVAL;

  const poll = async () => {
    
    try {
      const videoTitle = await Utils.getVideoTitle();
      const status = await Utils.fetchVideoStatus(videoId);
      
      switch (status.processing_status) {
        case 'PENDING':
          showProcessing(status, videoId);
          break;
        case 'IN_PROGRESS':
          showProcessing(status, videoId);
          break;
        case 'SUCCESS':
          const data = await Utils.fetchAdSegments(videoId);
          renderContent(data, videoId, videoTitle, true);
          return;
        case 'FAILED':
          showError(status.error || 'Video processing failed.', videoId);
          break;
        case 'NO_TRANSCRIPT':
          showNoTranscript(status, videoId);
          break;
        default:
          showProcessing(status, videoId);
      }

      setTimeout(() => {
        poll();
      }, pollInterval);

    } catch (error) {
      showError('Failed to check processing status. Please try again.', videoId);
    }
  };

  poll();
}

/**
 * Retries processing a failed video from the popup
 * @param {string} videoId - Video ID to retry
 */
async function retryFailedVideo(videoId) {
  showLoading('initializing', true);
  
  try {
    showLoading('fetching', true);
    const videoTitle = await Utils.getVideoTitle();
    
    showLoading('processing', true);
    const data = await Utils.retryVideo(videoId);
    
    showLoading('finalizing', true);
    // Small delay to show finalizing stage
    await new Promise(resolve => setTimeout(resolve, 300));
    
    renderContent(data, videoId, videoTitle);
  } catch (error) {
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

    showLoading('fetching');
    const videoId = await Utils.getCurrentVideoId();
    
    if (!videoId) {
      showError('Please navigate to a YouTube video to detect ads');
      return;
    }
    
    const videoTitle = await Utils.getVideoTitle();
    const isEnabled = await Utils.getAdDetectionEnabled();
    
    // If detection is disabled, show disabled message
    if (!isEnabled) {
      renderContent(null, videoId, videoTitle, false);
      return;
    }

    showLoading('processing');
    
    try {
      const data = await Utils.fetchAdSegments(videoId);

      if (data.processing_status === 'SUCCESS') {
        renderContent(data, videoId, videoTitle, true);
        return;
      }

      if (data.processing_status === 'PENDING' || data.processing_status === 'IN_PROGRESS') {
        pollVideoStatus(videoId);
        return;
      }

      if (data.processing_status === 'NO_TRANSCRIPT') {
        showNoTranscript(data, videoId);
        return;
      }
      
      // Check if data indicates a failed processing state
      if (data && data.error) {
        showError(data.error, videoId);
        return;
      }
    } catch (error) {
      showError(error.message || 'Failed to detect ads. Make sure the server is running.', videoId);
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
  try {
    // Add development mode indicator
    if (Utils.IS_DEVELOPMENT) {
      const devIndicator = document.querySelector('.dev-indicator');
      devIndicator.style.display = 'block';
    }
    
    await initializeToggle();
    await initializeAutoSkipToggle();
    await loadData();
  } catch (error) {
    // Fallback: just load data without toggle
    await loadData();
  }
});

// Make functions globally accessible for debugging
window.refreshData = refreshData;
window.retryFailedVideo = retryFailedVideo;
window.pollVideoStatus = pollVideoStatus;
