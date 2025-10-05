
import json
import logging
from datetime import datetime, timezone
from typing import Any, Optional
from flask import jsonify, make_response
import re
import yt_dlp
from youtube_transcript_api import YouTubeTranscriptApi, NoTranscriptFound, TranscriptsDisabled, VideoUnavailable
from youtube_transcript_api.proxies import WebshareProxyConfig
from sqlalchemy.exc import IntegrityError

from studio.agent import graph
from studio.types import InputState
from web.models import db, Video, AdSegment, ProcessingStatus
from config import Config

logger = logging.getLogger(__name__)


def get_ytt_api():
    """Get YouTube Transcript API instance with proxy configuration"""
    # Check if proxy credentials are available
    if Config.WEBSHARE_PROXY_USERNAME and Config.WEBSHARE_PROXY_PASSWORD:
        try:
            proxy_config = WebshareProxyConfig(
                proxy_username=Config.WEBSHARE_PROXY_USERNAME,
                proxy_password=Config.WEBSHARE_PROXY_PASSWORD,
            )
            return YouTubeTranscriptApi(proxy_config=proxy_config)
        except Exception as e:
            logger.warning(f"Failed to configure proxy, falling back to direct connection: {e}")
    
    # Fallback to direct connection
    return YouTubeTranscriptApi()


def get_video_metadata(video_id: str) -> dict[str, Any]:
    """Get video metadata including title and description"""

    try:
        ydl_opts = {
            'quiet': True,
            'no_warnings': True,
            'extract_flat': False,
            'user_agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            'referer': 'https://www.youtube.com/',
            'sleep_interval': 1,
            'max_sleep_interval': 3,
        }
        
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
            return {
                'title': info.get('title', ''),
                'description': info.get('description', ''),
                'duration': info.get('duration', 0)
            }
    except Exception as e:
        logger.error(f"Error getting metadata for video {video_id}: {e}")
        return {'title': '', 'description': '', 'duration': 0}


def get_transcript(video_id: str) -> tuple[list, Optional[str]]:
    """Get transcript for YouTube video
    
    Returns:
        tuple: (transcript_data, error_type)
        - transcript_data: list of transcript segments if successful, empty list if no transcript
        - error_type: None if successful, "no_transcript" if no transcript available, "error" for other issues
    """

    try:
        ytt_api = get_ytt_api()
        transcript = ytt_api \
            .fetch(video_id, languages=['en'], preserve_formatting=False) \
            .to_raw_data()

        return transcript, None
    except (NoTranscriptFound, TranscriptsDisabled) as e:
        logger.info(f"No transcript available for video {video_id}: {e}")
        return [], "no_transcript"
    except VideoUnavailable as e:
        logger.warning(f"Video unavailable for transcript {video_id}: {e}")
        return [], "error"
    except Exception as e:
        logger.error(f"Error getting transcript for video {video_id}: {e}")
        return [], "error"


def validate_video_id(video_id: str) -> bool:
    """Validate YouTube video ID format"""

    if not video_id or not isinstance(video_id, str):
        return False
    # YouTube video IDs are 11 characters long and contain alphanumeric characters, hyphens, and underscores
    return bool(re.match(r'^[a-zA-Z0-9_-]{11}$', video_id))


def get_or_create_video(video_id: str) -> Video:
    """Get existing video or create new one"""

    video = Video.query.get(video_id)
    if not video:
        metadata = get_video_metadata(video_id)

        video = Video(
            id=video_id,
            title=metadata.get('title', ''),
            description=metadata.get('description', ''),
            duration=metadata.get('duration', 0),
            processing_status=ProcessingStatus.PENDING
        )
        db.session.add(video)
        
        try:
            db.session.commit()
        except IntegrityError:
            # Handle race condition - another request may have created the video
            db.session.rollback()
            # Try to get the existing video
            video = Video.query.get(video_id)
            if not video:
                # If still not found, this is unexpected - re-raise
                raise
    return video


def get_video_segments(video_id: str) -> list:
    """Get ad segments for a video from database"""

    segments = AdSegment.query.filter_by(video_id=video_id).all()
    return [
        {
            'start_s': segment.start_s,
            'end_s': segment.end_s,
            'duration_s': segment.duration_s,
            'brand': segment.brand,
            'label': segment.label,
            'confidence': segment.confidence
        }
        for segment in segments
    ]


def save_video_segments(video_id: str, segments: list) -> None:
    """Save ad segments to database"""

    # Clear existing segments
    AdSegment.query.filter_by(video_id=video_id).delete()
    
    # Add new segments
    for segment_data in segments:
        segment = AdSegment(
            video_id=video_id,
            start_s=segment_data['start_s'],
            end_s=segment_data['end_s'],
            duration_s=segment_data['duration_s'],
            brand=segment_data['brand'],
            label=segment_data['label'],
            confidence=segment_data['confidence']
        )
        db.session.add(segment)

    db.session.commit()


def return_cached_results(video: Video) -> dict:
    """Return cached results for successfully processed video"""

    segments = get_video_segments(video.id)
    return make_response(jsonify({
        'video_id': video.id,
        'segments': segments,
    }), 200)


def process_video(video: Video) -> dict:
    """Process video and return results"""

    # Get transcript
    transcript, error_type = get_transcript(video.id)

    if not transcript and error_type == "no_transcript":
        video.processing_status = ProcessingStatus.NO_TRANSCRIPT
        video.processing_error = "No transcript available for this video"
        db.session.commit()
        return make_response(jsonify({
            'status': 'no_transcript',
            'message': 'This video has no transcript available',
        }), 200)

    if not transcript and error_type == "error":
        video.processing_status = ProcessingStatus.FAILED
        video.processing_error = "Could not retrieve transcript"
        db.session.commit()
        return make_response(jsonify({'error': 'Could not retrieve transcript'}), 400)
    
    # Mark as processing
    video.processing_status = ProcessingStatus.IN_PROGRESS
    db.session.commit()
    
    try:
        # Run agent
        input_state: InputState = {
            'transcript': transcript,
            'description': video.description
        }
        
        result = graph.invoke(input_state)
        
        # Save segments to database
        save_video_segments(video.id, result['segments'])
        
        # Mark as completed
        video.processing_status = ProcessingStatus.SUCCESS
        video.processing_completed_at = datetime.now(timezone.utc)
        db.session.commit()
        
        # Return response
        return make_response(jsonify({
            'video_id': video.id,
            'segments': result['segments'],
            'description': video.description,
        }), 200)
        
    except Exception as e:
        # Mark as failed
        video.processing_status = ProcessingStatus.FAILED
        video.processing_error = str(e)
        db.session.commit()
        return make_response(jsonify({'error': 'Processing failed'}), 500)
    except BaseException as e:
        # Catch system-level exceptions like SystemExit, KeyboardInterrupt, etc.
        logger.error(f"System-level exception in agent processing for video {video.id}: {e}")
        video.processing_status = ProcessingStatus.FAILED
        video.processing_error = f"System error: {str(e)}"
        db.session.commit()
        return make_response(jsonify({'error': 'System processing failed'}), 500)
