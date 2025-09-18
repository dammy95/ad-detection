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
    OPEN_AI_MODEL = os.getenv('OPEN_AI_MODEL', 'gpt-5-mini')
    OPEN_AI_TEMPERATURE = float(os.getenv('OPEN_AI_TEMPERATURE', '0.0'))
    
    # Security Configuration
    ALLOWED_ORIGINS = os.getenv('ALLOWED_ORIGINS', 'http://localhost:3000,http://localhost:5050').split(',')
    CORS_ORIGINS = os.getenv('CORS_ORIGINS', '*').split(',')
    
    # Cache Configuration
    CACHE_DIR = os.getenv('CACHE_DIR', 'cache')

    # Agent Configuration
    MIN_SPONSORED_AD_DURATION = float(os.getenv('MIN_SPONSORED_AD_DURATION', '10.0'))
    CHUNK_WINDOW_MINUTES = int(os.getenv('CHUNK_WINDOW_MINUTES', '8'))
    CHUNK_OVERLAP_MINUTES = int(os.getenv('CHUNK_OVERLAP_MINUTES', '2'))
    
    # Rate Limiting
    RATE_LIMIT_REQUESTS = int(os.getenv('RATE_LIMIT_REQUESTS', '100'))
    RATE_LIMIT_WINDOW = int(os.getenv('RATE_LIMIT_WINDOW', '3600'))  # 1 hour
    
    # Environment
    ENVIRONMENT = os.getenv('ENVIRONMENT', 'development')
    
    # Database Configuration
    DATABASE_URL = os.getenv('DATABASE_URL', 'postgresql://ad_detection_user:ad_detection_password@localhost:5432/ad_detection')
    SQLALCHEMY_DATABASE_URI = DATABASE_URL
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    
    @classmethod
    def is_production(cls) -> bool:
        """Check if running in production environment"""
        return cls.ENVIRONMENT.lower() == 'production'
    
    @classmethod
    def is_development(cls) -> bool:
        """Check if running in development environment"""
        return cls.ENVIRONMENT.lower() == 'development'
    
    @classmethod
    def get_allowed_hosts(cls) -> List[str]:
        """Get list of allowed hosts for CORS"""
        if cls.is_production():
            return [origin.strip() for origin in cls.ALLOWED_ORIGINS if origin.strip()]
        return ['*']  # Allow all in development