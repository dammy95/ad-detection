import os
import json
import logging
from flask import Flask, jsonify, make_response, request
from flask_cors import CORS
from flask_migrate import Migrate

from config import Config
from web.models import db,  ProcessingStatus
from web.security import security_middleware, log_security_event

from web.utils import get_video_metadata, get_or_create_video, return_cached_results, process_video, validate_video_id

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
    response.headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Extension-ID'
    response.headers['Access-Control-Allow-Credentials'] = 'false'
    
    return response


@app.route('/health', methods=['GET'])
def health_check():
    """Health check endpoint"""
    return jsonify({'status': 'healthy'})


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

        # Get video metadata and create/retrieve video record
        metadata = get_video_metadata(video_id)
        video = get_or_create_video(video_id, metadata)
        
        # Check processing status and return appropriate response
        if video.processing_status == ProcessingStatus.SUCCESS:
            logger.info(f"Returning cached results for video: {video_id}")
            return return_cached_results(video)
        
        if video.processing_status == ProcessingStatus.IN_PROGRESS:
            logger.info(f"Video {video_id} is currently being processed")
            return make_response(jsonify({'message': 'Video is currently being processed'}), 202)
        
        if video.processing_status == ProcessingStatus.FAILED:
            logger.warning(f"Previous processing failed for video {video_id}: {video.processing_error}")
            return make_response(jsonify({'message': f'Previous processing failed: {video.processing_error}'}), 500)
        
        # Process the video
        return process_video(video)
        
    except Exception as e:
        logger.error(f"Error in detect_ads for video {video_id}: {e}", exc_info=True)
        return make_response(jsonify({'message': 'Internal server error'}), 500)


if __name__ == '__main__':
    app.run(
        debug=Config.DEBUG,
        host=Config.API_HOST,
        port=Config.API_PORT
    )
