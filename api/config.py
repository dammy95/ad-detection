"""
Configuration management for Ad Detector
"""
import os
from typing import List
from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()

class Config:
    """Application configuration"""
    
    # API Configuration
    API_HOST = os.getenv('API_HOST', '0.0.0.0')
    API_PORT = int(os.getenv('API_PORT', '5050'))
    DEBUG = os.getenv('DEBUG', 'False').lower() == 'true'

    # OpenAI Configuration
    OPENAI_MODEL = os.getenv('OPENAI_MODEL', 'gpt-5-mini')
    OPENAI_TEMPERATURE = float(os.getenv('OPENAI_TEMPERATURE', '0.0'))
    
    # YouTube Data API Configuration
    YOUTUBE_API_KEY = os.getenv('YOUTUBE_API_KEY', '')
    
    # Security Configuration
    ALLOWED_ORIGINS = os.getenv('ALLOWED_ORIGINS', '').split(',')
    
    # Extension Security Configuration
    EXTENSION_ID = os.getenv('EXTENSION_ID', '')
    EXTENSION_USER_AGENT = os.getenv('EXTENSION_USER_AGENT', 'YouTubeAdDetector-Extension/1.0')
    ALLOW_EXTENSION_DEVELOPMENT = os.getenv('ALLOW_EXTENSION_DEVELOPMENT', 'true').lower() == 'true'
    
    # Agent Configuration
    MIN_SPONSORED_AD_DURATION = float(os.getenv('MIN_SPONSORED_AD_DURATION', '10.0'))
    CHUNK_WINDOW_MINUTES = int(os.getenv('CHUNK_WINDOW_MINUTES', '8'))
    CHUNK_OVERLAP_MINUTES = int(os.getenv('CHUNK_OVERLAP_MINUTES', '2'))
    BRAND_SIMILARITY_THRESHOLD = int(os.getenv('BRAND_SIMILARITY_THRESHOLD', '92'))
    
    # Retry Configuration
    MAX_RETRIES = int(os.getenv('MAX_RETRIES', '5'))
    
    # Environment
    ENVIRONMENT = os.getenv('ENVIRONMENT', 'development')
    
    # Railway Configuration
    RAILWAY_STATIC_URL = os.getenv('RAILWAY_STATIC_URL', '')
    
    # Database Configuration
    DATABASE_URL = os.getenv('DATABASE_URL', 'postgresql://ad_detection_user:ad_detection_password@localhost:5432/ad_detection')
    SQLALCHEMY_DATABASE_URI = DATABASE_URL
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # Redis Configuration
    REDIS_URL = os.getenv('REDIS_URL', 'redis://localhost:6379/0')
    
    # Celery Configuration
    CELERY_TASK_TIME_LIMIT = int(os.getenv('CELERY_TASK_TIME_LIMIT', '1800'))  # 30 minutes
    CELERY_TASK_SOFT_TIME_LIMIT = int(os.getenv('CELERY_TASK_SOFT_TIME_LIMIT', '1500'))  # 25 minutes
    CELERY_WORKER_CONCURRENCY = int(os.getenv('CELERY_WORKER_CONCURRENCY', '1'))  # Single worker for memory efficiency
    
    @classmethod
    def get_celery_config(cls) -> dict:
        """Get Celery configuration dictionary"""
        return {
            'broker_url': cls.REDIS_URL,
            'result_backend': cls.REDIS_URL,
            'task_ignore_result': False,  # Enable result tracking for progress monitoring
            'task_serializer': 'json',
            'accept_content': ['json'],
            'result_serializer': 'json',
            'timezone': 'UTC',
            'enable_utc': True,
            'task_track_started': True,
            'task_time_limit': cls.CELERY_TASK_TIME_LIMIT,
            'task_soft_time_limit': cls.CELERY_TASK_SOFT_TIME_LIMIT,
            'worker_prefetch_multiplier': 1,  # Process one task at a time for memory efficiency
            'task_acks_late': True,  # Acknowledge tasks after completion
            'worker_disable_rate_limits': True,
            'task_reject_on_worker_lost': True,
            'result_expires': 7200,  # Results expire after 2 hours
            'include': ['web.tasks'],  # Tell Celery where to find tasks
            'task_routes': {
                'process_video_task': {'queue': 'video_processing'},
                'retry_video_task': {'queue': 'video_retry'},
            }
        }

    # Webshare Configuration
    WEBSHARE_PROXY_USERNAME = os.getenv('WEBSHARE_PROXY_USERNAME', '')
    WEBSHARE_PROXY_PASSWORD = os.getenv('WEBSHARE_PROXY_PASSWORD', '')
    
    @classmethod
    def is_production(cls) -> bool:
        """Check if running in production environment"""
        return cls.ENVIRONMENT.lower() == 'production'
    
    @classmethod
    def is_development(cls) -> bool:
        """Check if running in development environment"""
        return cls.ENVIRONMENT.lower() == 'development'
    
    @classmethod
    def is_extension_configured(cls) -> bool:
        """Check if extension ID is properly configured"""
        return bool(cls.EXTENSION_ID and cls.EXTENSION_ID.strip())
    
    @classmethod
    def get_allowed_hosts(cls) -> List[str]:
        """Get list of allowed hosts for CORS"""
        if cls.is_production():
            # In production, only allow specific origins and Chrome extensions
            allowed = [origin.strip() for origin in cls.ALLOWED_ORIGINS if origin.strip()]
            # Add Chrome extension origin if configured
            if cls.EXTENSION_ID:
                allowed.append(f"chrome-extension://{cls.EXTENSION_ID}")
            # Always include YouTube for content script access
            if 'https://www.youtube.com' not in allowed:
                allowed.append('https://www.youtube.com')
            return allowed
        return ['*']  # Allow all in development

    @classmethod
    def get_extension_origins(cls) -> List[str]:
        """Get list of allowed Chrome extension origins"""
        origins = []
        
        # Add configured extension ID if present
        if cls.EXTENSION_ID:
            origins.append(f"chrome-extension://{cls.EXTENSION_ID}")
        
        # Allow any extension in development
        if cls.is_development() and cls.ALLOW_EXTENSION_DEVELOPMENT:
            origins.append("chrome-extension://*")
            
        return origins