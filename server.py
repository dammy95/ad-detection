import os
import json
import hashlib
from typing import Dict, Any, Optional
from flask import Flask, request, jsonify, make_response
from flask_cors import CORS
import yt_dlp
from youtube_transcript_api import YouTubeTranscriptApi

from studio.agent import graph
from studio.types import InputState
from config import Config

app = Flask(__name__)
CORS(app)  # Enable CORS for Chrome extension

# Cache directory
CACHE_DIR = "cache"
os.makedirs(CACHE_DIR, exist_ok=True)

def get_video_metadata(video_id: str) -> Dict[str, Any]:
    """Get video metadata including title and description"""
    try:
        with yt_dlp.YoutubeDL() as ydl:
            info = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
            return {
                'title': info.get('title', ''),
                'description': info.get('description', ''),
                'duration': info.get('duration', 0)
            }
    except Exception as e:
        print(f"Error getting metadata: {e}")
        return {'title': '', 'description': '', 'duration': 0}


def get_transcript(video_id: str) -> list:
    """Get transcript for YouTube video"""
    try:
        transcript = YouTubeTranscriptApi() \
            .fetch(video_id, languages=['en'], preserve_formatting=False) \
            .to_raw_data()

        return transcript
    except Exception as e:
        print(f"Error getting transcript: {e}")
        return []


def get_cache_key(video_id: str, transcript: list) -> str:
    """Generate cache key based on video ID and transcript hash"""
    transcript_str = json.dumps(transcript, sort_keys=True, separators=(",", ":"))
    transcript_hash = hashlib.md5(transcript_str.encode('utf-8')).hexdigest()
    return f"{video_id}_{transcript_hash[:8]}"


def get_cached_result(cache_key: str) -> Optional[Dict[str, Any]]:
    """Get cached result if exists"""
    cache_file = os.path.join(CACHE_DIR, f"{cache_key}.json")
    if os.path.exists(cache_file):
        try:
            with open(cache_file, 'r') as f:
                return json.load(f)
        except Exception as e:
            print(f"Error reading cache: {e}")
    return None


def cache_result(cache_key: str, result: Dict[str, Any]) -> None:
    """Cache the result"""
    cache_file = os.path.join(CACHE_DIR, f"{cache_key}.json")
    try:
        with open(cache_file, 'w') as f:
            json.dump(result, f, indent=2)
    except Exception as e:
        print(f"Error caching result: {e}")


@app.route('/health', methods=['GET'])
def health_check():
    """Health check endpoint"""
    return jsonify({'status': 'healthy'})


@app.route('/detect-ads/<video_id>/', methods=['GET'])
def detect_ads(video_id: str):
    """Detect sponsored ads for a given YouTube video ID"""
    try:
        # Get transcript
        transcript = get_transcript(video_id)
        if not transcript:
            return jsonify({'error': 'Could not retrieve transcript'}), 400
        
        # Check cache
        cache_key = get_cache_key(video_id, transcript)
        cached_result = get_cached_result(cache_key)
        
        etag = cache_key
        cache_control = "public, max-age=86400"

        # Conditional request support for cached path
        if request.headers.get("If-None-Match") == etag and cached_result:
            resp = make_response("", 304)
            resp.headers["ETag"] = etag
            resp.headers["Cache-Control"] = cache_control
            return resp

        if cached_result:
            resp = make_response(jsonify({
                'video_id': video_id,
                'cached': True,
                'segments': cached_result['segments'],
                'metadata': cached_result.get('metadata', {})
            }), 200)
            resp.headers["ETag"] = etag
            resp.headers["Cache-Control"] = cache_control
            return resp
        
        # Get video metadata
        metadata = get_video_metadata(video_id)
        
        # Run agent
        input_state: InputState = {
            'transcript': transcript,
            'description': metadata['description']
        }
        
        result = graph.invoke(input_state)
        
        # Prepare response
        response_data = {
            'video_id': video_id,
            'cached': False,
            'segments': result['segments'],
            'metadata': metadata
        }
        
        # Cache the result
        cache_result(cache_key, response_data)
        
        resp = make_response(jsonify(response_data), 200)
        resp.headers["ETag"] = etag
        resp.headers["Cache-Control"] = cache_control
        return resp
        
    except Exception as e:
        print(f"Error in detect_ads: {e}")
        return jsonify({'error': 'Internal server error'}), 500


@app.route('/video/<video_id>', methods=['GET'])
def get_video_info(video_id: str):
    """Get cached results for a specific video ID"""
    try:
        # Try to find cached results for this video
        cache_files = [f for f in os.listdir(CACHE_DIR) if f.startswith(video_id)]

        if not cache_files:
            return jsonify({'error': 'No cached results found'}), 404
        
        # Get the most recent cache file
        latest_cache = max(cache_files, key=lambda x: os.path.getctime(os.path.join(CACHE_DIR, x)))
        
        with open(os.path.join(CACHE_DIR, latest_cache), 'r') as f:
            result = json.load(f)

        # Use the filename (sans .json) as ETag for this cached artifact
        etag = os.path.splitext(latest_cache)[0]
        cache_control = "public, max-age=86400"

        if request.headers.get("If-None-Match") == etag:
            resp = make_response("", 304)
            resp.headers["ETag"] = etag
            resp.headers["Cache-Control"] = cache_control
            return resp

        payload = {
            'video_id': video_id,
            'cached': True,
            'segments': result['segments'],
            'metadata': result.get('metadata', {})
        }

        resp = make_response(jsonify(payload), 200)
        resp.headers["ETag"] = etag
        resp.headers["Cache-Control"] = cache_control
        return resp
        
    except Exception as e:
        print(f"Error in get_video_info: {e}")
        return jsonify({'error': 'Internal server error'}), 500


if __name__ == '__main__':
    port = int(os.getenv('PORT', '5050'))
    app.run(debug=True, host='0.0.0.0', port=port)
