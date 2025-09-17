# Flask Server for Ad Detection

## Overview
A Flask server that wraps the LangGraph agent to detect sponsored ads in YouTube videos.

## Features
- **YouTube Integration**: Extracts video metadata and transcripts
- **Caching**: Stores results to avoid re-processing videos
- **CORS Support**: Ready for Chrome extension integration
- **Error Handling**: Robust error handling and validation

## API Endpoints

### GET /detect-ads/{video_id}/
Detect sponsored ads in a YouTube video by ID.

**Response:**
```json
{
  "video_id": "VIDEO_ID",
  "cached": false,
  "segments": [
    {
      "start_s": 120.5,
      "end_s": 180.2,
      "duration_s": 59.7,
      "brand": "NordVPN",
      "label": "sponsored_ad",
      "confidence": 0.95
    }
  ],
  "metadata": {
    "title": "Video Title",
    "description": "Video description...",
    "duration": 1800
  }
}
```

### GET /video/{video_id}
Get cached results for a specific video.

### GET /health
Health check endpoint.

## Usage

1. Install dependencies:
```bash
pip install -r requirements.txt
```

2. Run the server:
```bash
python server.py
```

3. Test with curl:
```bash
curl "http://localhost:5000/detect-ads/VIDEO_ID/"
```

## Caching
- Results are cached in the `cache/` directory
- Cache key includes video ID and transcript hash
- Prevents re-processing of identical videos
- Automatic cache invalidation if transcript changes

## Error Handling
- Invalid YouTube URLs
- Missing transcripts
- Processing errors
- Network timeouts
