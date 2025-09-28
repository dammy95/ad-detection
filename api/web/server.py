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

from web.utils import get_or_create_video, return_cached_results, process_video, validate_video_id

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

# Initialize database
db.init_app(app)
migrate = Migrate(app, db)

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
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Extension-Id, User-Agent'
    response.headers['Access-Control-Allow-Credentials'] = 'false'
    
    return response


@app.route('/health', methods=['GET'])
def health_check():
    """Health check endpoint"""
    return jsonify({'status': 'healthy'})


@app.route('/detect-ads/<video_id>/', methods=['OPTIONS'])
def detect_ads_options(video_id: str):
    """Handle CORS preflight requests for detect-ads endpoint"""
    response = make_response('', 200)
    response.headers['Access-Control-Allow-Origin'] = request.headers.get('Origin', '')
    response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Extension-Id, User-Agent'
    response.headers['Access-Control-Allow-Credentials'] = 'false'
    return response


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
        
        # Process the video
        return process_video(video)
        
    except Exception as e:
        logger.error(f"Error in detect_ads for video {video_id}: {e}", exc_info=True)
        return make_response(jsonify({'message': 'Internal server error'}), 500)


@app.route('/retry/<video_id>/', methods=['OPTIONS'])
def retry_video_options(video_id: str):
    """Handle CORS preflight requests for retry endpoint"""
    response = make_response('', 200)
    response.headers['Access-Control-Allow-Origin'] = request.headers.get('Origin', '')
    response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Extension-Id, User-Agent'
    response.headers['Access-Control-Allow-Credentials'] = 'false'
    return response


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
        
        # Reset video status for retry and increment retry count
        video.processing_status = ProcessingStatus.PENDING
        video.processing_error = None
        video.processing_completed_at = None
        video.retry_count += 1
        video.last_retry_at = datetime.now(timezone.utc)
        db.session.commit()
        
        logger.info(f"Retrying processing for video: {video_id}")
        
        # Process the video
        return process_video(video)
        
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
