"""
Security utilities for Chrome Extension API protection
"""
import logging
from typing import Optional
from flask import request, jsonify, make_response

logger = logging.getLogger(__name__)

# Extension configuration - will be loaded from config
def _get_extension_config():
    """Get extension configuration from config"""
    from config import Config
    return {
        'extension_id': Config.EXTENSION_ID,
        'user_agent': Config.EXTENSION_USER_AGENT,
        'allowed_origins': Config.get_extension_origins(),
        'allow_development': Config.ALLOW_EXTENSION_DEVELOPMENT
    }


def validate_extension_request() -> tuple[bool, Optional[str]]:
    """
    Validate that the request is coming from the authorized Chrome extension.
    
    Returns:
        tuple: (is_valid, error_message)
    """
    
    config = _get_extension_config()
    
    # 1. Validate X-Extension-Id header (Extension Id)
    extension_id = request.headers.get('X-Extension-Id')
    
    # Debug: Log all headers to see what's being received
    logger.info(f"All headers: {dict(request.headers)}")
    logger.info(f"X-Extension-Id header value: {extension_id}")
    
    if not extension_id:
        return False, "Missing X-Extension-Id header"
    
    # Validate extension Id is authorized
    if not _is_extension_authorized(extension_id, config):
        return False, f"Extension Id not authorized: {extension_id}"
    
    # 2. Validate User-Agent header (more flexible for browser overrides)
    user_agent = request.headers.get('User-Agent', '')
    if not user_agent:
        return False, "Missing User-Agent header"
    
    # For Chrome extensions, the browser may override the User-Agent, so we'll be more flexible
    # Just check that it's a Chrome browser (which extensions require)
    if 'Chrome' not in user_agent:
        return False, f"Invalid User-Agent: expected Chrome browser, got {user_agent[:50]}..."
    
    # 3. Additional security checks
    if not _validate_request_headers():
        return False, "Request failed security validation"
    
    logger.info(f"Valid extension request from: {extension_id}")
    return True, None


def _validate_request_headers() -> bool:
    """
    Additional header validation for security.
    
    Returns:
        bool: True if headers are valid
    """
    
    # Check for suspicious headers that might indicate non-extension requests
    # Note: X-Forwarded-For, X-Real-IP, X-Forwarded-Proto, X-Forwarded-Host are normal from load balancers
    suspicious_headers = [
        'CF-Connecting-IP',  # Cloudflare
    ]
    
    for header in suspicious_headers:
        if request.headers.get(header):
            logger.warning(f"Suspicious header detected: {header}")
            return False
    
    # Ensure no referrer from external sites
    referer = request.headers.get('Referer', '')
    if referer and not referer.startswith('chrome-extension://'):
        logger.warning(f"External referer detected: {referer}")
        return False
    
    return True


def _is_development() -> bool:
    """Check if running in development mode"""
    from config import Config
    return Config.is_development()


def _is_extension_authorized(extension_id: str, config: dict) -> bool:
    """
    Check if the extension ID is authorized to access the API.
    
    Args:
        extension_id: The extension ID to validate
        config: Configuration dictionary with allowed origins
        
    Returns:
        bool: True if extension is authorized
    """
    # In development, allow any extension ID if configured
    if _is_development() and config.get('allow_development', True):
        return True
    
    # Check if extension ID is configured
    expected_extension_id = config['extension_id']
    if not expected_extension_id:
        logger.warning("No extension ID configured - allowing all extensions in development mode")
        return _is_development()
    
    # Allow if it matches the configured extension ID
    return extension_id == expected_extension_id


def security_middleware():
    """
    Security middleware to validate extension requests.
    Should be applied to all API endpoints.
    """
    
    # Skip security for health check
    if request.endpoint == 'health_check':
        return None
    
    # Skip security for development if configured
    if _is_development():
        logger.warning("Security validation skipped for development request")
        return None
    
    # Skip security for requests from YouTube (content script context)
    origin = request.headers.get('Origin', '')
    if origin == 'https://www.youtube.com':
        logger.info("Security validation skipped for YouTube content script request")
        return None
    
    # Validate the request
    is_valid, error_msg = validate_extension_request()
    
    if not is_valid:
        logger.warning(f"Security validation failed: {error_msg}")
        return make_response(
            jsonify({
                'error': 'Unauthorized',
                'message': 'This API is only accessible through the authorized Chrome extension'
            }), 
            403
        )
    
    return None


def get_extension_id_from_request() -> Optional[str]:
    """
    Extract the extension ID from the current request.
    
    Returns:
        str: Extension ID if valid, None otherwise
    """
    origin = request.headers.get('Origin', '')
    if origin.startswith('chrome-extension://'):
        return origin.replace('chrome-extension://', '')
    return None


def log_security_event(event_type: str, details: dict):
    """
    Log security-related events for monitoring.
    
    Args:
        event_type: Type of security event
        details: Additional details about the event
    """
    extension_id = get_extension_id_from_request()
    
    logger.info(f"Security Event: {event_type}", extra={
        'extension_id': extension_id,
        'user_agent': request.headers.get('User-Agent', ''),
        'origin': request.headers.get('Origin', ''),
        'ip': request.remote_addr,
        'details': details
    })
