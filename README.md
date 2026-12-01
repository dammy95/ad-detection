# Ad detection

Chrome extension and API that find creator-read sponsorships inside YouTube videos and draw them on the progress bar. It looks for in-content reads ("this video is brought to you by…", affiliate codes, self-promo), not YouTube's pre-roll or mid-roll ads.

Detection needs an English caption track. A video with transcripts disabled is stored as `NO_TRANSCRIPT` and returns no segments.

## How detection works

1. The API loads the title, description, and duration from the YouTube Data API, and the English caption track from `youtube-transcript-api`.
2. The transcript is split into overlapping windows (default 8 minutes, 2 minutes of overlap) so a read that crosses a boundary is seen in full by at least one call.
3. Each window is sent to an OpenAI model through a LangGraph node. The prompt treats the window as a slice of a longer video, requires a spoken brand plus a sponsor cue or call-to-action inside that slice, and asks for timestamps in absolute seconds from the start of the video.
4. Hits from every window are merged. Two segments merge only when they overlap in time, share a label, and their brand strings fuzzy-match (`rapidfuzz` token set ratio, default threshold 92). The merged span keeps the earlier start, the later end, and the higher-confidence brand. Segments shorter than 10 seconds are dropped.
5. Segments are stored in Postgres keyed by YouTube video id. A video that already finished is returned from the database and not sent through the model again.

Labels are `sponsored_ad`, `affiliate_read`, and `self_promo_event`.

Window length, overlap, minimum duration, and the brand-match threshold are env vars (`CHUNK_WINDOW_MINUTES`, `CHUNK_OVERLAP_MINUTES`, `MIN_SPONSORED_AD_DURATION`, `BRAND_SIMILARITY_THRESHOLD`).

## Layout

```
api/          Flask API, Celery worker, LangGraph agent, Alembic migrations
extension/    Chrome extension (MV3) that paints segments on the YouTube player
```

## Run the API

From `api/`:

```bash
cp .env.example .env
```

`.env.example` does not include every variable Compose interpolates. Add these before `docker compose up`:

```bash
YOUTUBE_API_KEY=your-key
OPENAI_API_KEY=your-key
DATABASE_URL=postgresql://ad_detection_user:ad_detection_password@db:5432/ad_detection
REDIS_URL=redis://redis:6379/0
```

`DATABASE_URL` and `REDIS_URL` must use the Compose service hostnames (`db`, `redis`), not `localhost`. `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` in `.env.example` already match that URL. Transcript fetches can go through Webshare if `WEBSHARE_PROXY_USERNAME` and `WEBSHARE_PROXY_PASSWORD` are set; otherwise they go direct.

```bash
docker compose up --build
```

| Service | Port | Role |
| --- | --- | --- |
| api | 5050 | Flask via gunicorn. Runs `alembic upgrade head` on start. |
| celery-worker | — | Processes `video_processing` and `video_retry` |
| db | 5432 | Postgres 16 |
| redis | 6379 | Celery broker |
| celery-flower | 5555 | Worker monitor |
| redis-commander | 8081 | Redis UI |

`ENVIRONMENT=development` (the example default) skips the extension auth check, so curl works locally. In production, requests need a configured `EXTENSION_ID` unless they come from `https://www.youtube.com`.

## API

`GET /health`

`GET /detect-ads/<video_id>/`

11-character YouTube id. Queues a Celery task on first request.

- `202` while `processing_status` is `IN_PROGRESS`
- `200` with `segments` when `processing_status` is `SUCCESS`
- `200` with `processing_status: NO_TRANSCRIPT` when captions are missing
- `400` if the id is malformed
- `500` if a previous run failed (body includes `error`)

```bash
curl "http://localhost:5050/detect-ads/VIDEO_ID/"
```

```json
{
  "video_id": "VIDEO_ID",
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
  "processing_status": "SUCCESS",
  "error": null
}
```

`GET /status/<video_id>/`

Same video id. While a task is in progress the body includes `processed_chunks` and `total_chunks`.

`POST /retry/<video_id>/`

Re-queues a failed video. Refuses when the video is already in progress, already succeeded (returns the cached segments), has no transcript, or `retry_count` has hit `MAX_RETRIES` (default 5, HTTP 429).

## Extension

1. Open `chrome://extensions`, turn on Developer mode, Load unpacked, and select `extension/`.
2. Open a normal YouTube watch page. The content script polls the API and draws segment markers on the progress bar. Shorts are ignored.

The extension ships pointed at `https://api.youtubeaddetector.com` (`DEFAULT_API_BASE` in `extension/utils.js`). `manifest.json` only grants that host plus `https://www.youtube.com`. To use a local API, point `DEFAULT_API_BASE` at it and add that origin to `host_permissions` and `content_security_policy`.

## Evaluation

`api/scripts/evaluator.py` runs the graph over the LangSmith dataset named by `LANGSMITH_DATASET_NAME` and scores temporal overlap (default tolerance 5 seconds), precision, recall, F1, and brand accuracy on the matched segments. It needs `LANGSMITH_API_KEY`.

```bash
cd api
python scripts/evaluator.py
```
