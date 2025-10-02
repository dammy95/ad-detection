import os
import json
import logging
from datetime import datetime, timezone
from flask import Flask, jsonify, make_response, request
from flask_cors import CORS
from flask_migrate import Migrate

from config import Config
from web.models import db, Video, ProcessingStatus
from web.security import security_middleware, log_security_event
from celery_app import celery_init_app

from web.utils import get_or_create_video, return_cached_results, validate_video_id
from web.tasks import process_video_async, retry_video_async

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    handlers=[
        logging.StreamHandler(),  # Console output
        logging.FileHandler('app.log')  # File output
    ]
)
logger = logging.getLogger(__name__)

app = Flask(__name__)
app.config.from_object(Config)

# Add Celery configuration to Flask config
app.config['CELERY'] = Config.get_celery_config()

# Initialize database
db.init_app(app)
migrate = Migrate(app, db)

# Initialize Celery
celery_app = celery_init_app(app)

CORS(app, origins=Config.get_allowed_hosts())  # Enable CORS with configurable origins


# Security middleware - validate extension requests
@app.before_request
def validate_extension_access():
    """Validate that requests are coming from authorized Chrome extension"""
    security_response = security_middleware()
    if security_response:
        return security_response


# Security headers middleware
@app.after_request
def add_security_headers(response):
    """Add security headers to all responses"""
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['X-XSS-Protection'] = '1; mode=block'
    response.headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    
    # Add CORS headers for extension
    response.headers['Access-Control-Allow-Origin'] = request.headers.get('Origin', '')
    response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Extension-Id'
    response.headers['Access-Control-Allow-Credentials'] = 'false'
    
    return response


@app.route('/health', methods=['GET'])
def health_check():
    """Health check endpoint"""
    return jsonify({'status': 'healthy'})


@app.route('/status/<video_id>/', methods=['GET'])
def get_video_status(video_id: str):
    """Get processing status for a video"""
    logger.info(f"Status check for video: {video_id}")
    
    # Log successful security validation
    log_security_event("API_ACCESS", {"video_id": video_id, "endpoint": "get_video_status"})
    
    try:
        # Validate video ID format
        if not validate_video_id(video_id):
            logger.warning(f"Invalid video ID format: {video_id}")
            return make_response(jsonify({'message': 'Invalid video ID format'}), 400)

        video = Video.query.get(video_id)
        if not video:
            return make_response(jsonify({'message': 'Video not found'}), 404)
        
        # Build status response
        status_response = {
            'video_id': video_id,
            'status': video.processing_status.value,
            'created_at': video.created_at.isoformat(),
            'updated_at': video.updated_at.isoformat(),
        }
        
        # Add processing-specific fields
        if video.processing_started_at:
            status_response['processing_started_at'] = video.processing_started_at.isoformat()
        
        if video.processing_completed_at:
            status_response['processing_completed_at'] = video.processing_completed_at.isoformat()
        
        if video.celery_task_id:
            status_response['task_id'] = video.celery_task_id
        
        # Add retry information
        if video.retry_count > 0:
            status_response['retry_count'] = video.retry_count
            if video.last_retry_at:
                status_response['last_retry_at'] = video.last_retry_at.isoformat()
        
        # Add error information if failed
        if video.processing_status == ProcessingStatus.FAILED and video.processing_error:
            status_response['error'] = video.processing_error
        
        # Add results if successful
        if video.processing_status == ProcessingStatus.SUCCESS:
            from web.utils import get_video_segments
            segments = get_video_segments(video_id)
            status_response['segments'] = segments
            status_response['description'] = video.description
        
        return jsonify(status_response)
        
    except Exception as e:
        logger.error(f"Error in get_video_status for video {video_id}: {e}", exc_info=True)
        return make_response(jsonify({'message': 'Internal server error'}), 500)


@app.route('/detect-ads/<video_id>/', methods=['GET'])
def detect_ads(video_id: str):
    """Detect sponsored ads for a given YouTube video ID"""
    logger.info(f"Processing request for video: {video_id}")
    
    # Log successful security validation
    log_security_event("API_ACCESS", {"video_id": video_id, "endpoint": "detect_ads"})
    
    try:
        # Validate video ID format
        if not validate_video_id(video_id):
            logger.warning(f"Invalid video ID format: {video_id}")
            return make_response(jsonify({'message': 'Invalid video ID format'}), 400)

        video = get_or_create_video(video_id)
        
        # Check processing status and return appropriate response
        if video.processing_status == ProcessingStatus.SUCCESS:
            logger.info(f"Returning cached results for video: {video_id}")
            return return_cached_results(video)
        
        if video.processing_status == ProcessingStatus.IN_PROGRESS:
            logger.info(f"Video {video_id} is currently being processed")
            return make_response(jsonify({'message': 'Video is currently being processed'}), 202)
        
        if video.processing_status == ProcessingStatus.NO_TRANSCRIPT:
            logger.info(f"Video {video_id} has no transcript available")
            return make_response(jsonify({
                'status': 'no_transcript',
                'message': 'This video has no transcript available',
                'video_id': video_id
            }), 200)
        
        if video.processing_status == ProcessingStatus.FAILED:
            logger.warning(f"Previous processing failed for video {video_id}: {video.processing_error}")
            return make_response(jsonify({
                'message': f'Previous processing failed: {video.processing_error}',
                'error': video.processing_error,
                'retry_count': video.retry_count,
                'last_retry_at': video.last_retry_at.isoformat() if video.last_retry_at else None
            }), 500)
        
        # Queue async processing task
        task = process_video_async.delay(video_id)
        
        # Store task ID in database
        video.celery_task_id = task.id
        video.processing_status = ProcessingStatus.IN_PROGRESS
        db.session.commit()
        
        logger.info(f"Queued video processing task {task.id} for video: {video_id}")
        
        return make_response(jsonify({
            'status': 'processing',
            'message': 'Video processing has been queued',
            'video_id': video_id,
            'task_id': task.id
        }), 202)
        
    except Exception as e:
        logger.error(f"Error in detect_ads for video {video_id}: {e}", exc_info=True)
        return make_response(jsonify({'message': 'Internal server error'}), 500)


@app.route('/retry/<video_id>/', methods=['POST'])
def retry_video(video_id: str):
    """Retry processing a failed video"""
    logger.info(f"Retry request for video: {video_id}")
    
    # Log successful security validation
    log_security_event("API_ACCESS", {"video_id": video_id, "endpoint": "retry_video"})
    
    try:
        # Validate video ID format
        if not validate_video_id(video_id):
            logger.warning(f"Invalid video ID format: {video_id}")
            return make_response(jsonify({'message': 'Invalid video ID format'}), 400)

        # Get existing video record
        video = Video.query.get(video_id)

        if not video:
            logger.warning(f"Video {video_id} not found for retry")
            return make_response(jsonify({'message': 'Video not found'}), 404)
        
        # Check if video is in a retryable state
        if video.processing_status == ProcessingStatus.IN_PROGRESS:
            logger.info(f"Video {video_id} is already being processed")
            return make_response(jsonify({'message': 'Video is currently being processed'}), 202)
        
        if video.processing_status == ProcessingStatus.SUCCESS:
            logger.info(f"Video {video_id} already processed successfully")
            return return_cached_results(video)
        
        if video.processing_status == ProcessingStatus.NO_TRANSCRIPT:
            logger.info(f"Video {video_id} has no transcript available")
            return make_response(jsonify({
                'status': 'no_transcript',
                'message': 'This video has no transcript available',
            }), 200)
        
        # Check retry limit (prevent infinite retries)
        if video.retry_count >= Config.MAX_RETRIES:
            logger.warning(f"Video {video_id} has exceeded maximum retry attempts ({Config.MAX_RETRIES})")
            return make_response(jsonify({
                'message': f'Maximum retry attempts ({Config.MAX_RETRIES}) exceeded. Video processing has failed permanently.',
                'status': 'failed_permanently',
            }), 429)  # Too Many Requests
        
        # Queue async retry task
        task = retry_video_async.delay(video_id)
        
        # Store task ID in database
        video.celery_task_id = task.id
        video.processing_status = ProcessingStatus.IN_PROGRESS
        db.session.commit()
        
        logger.info(f"Queued retry task {task.id} for video: {video_id}")
        
        return make_response(jsonify({
            'status': 'retrying',
            'message': 'Video retry has been queued',
            'video_id': video_id,
            'task_id': task.id
        }), 202)
        
    except Exception as e:
        logger.error(f"Error in retry_video for video {video_id}: {e}", exc_info=True)
        return make_response(jsonify({'message': 'Internal server error'}), 500)


if __name__ == '__main__':
    # Railway provides PORT environment variable
    port = int(os.getenv('PORT', Config.API_PORT))
    app.run(
        debug=Config.DEBUG,
        host='0.0.0.0',  # Railway requires 0.0.0.0
        port=port
    )
