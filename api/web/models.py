"""
Database models for Ad Detector
"""
from datetime import datetime, timezone
from enum import Enum
from flask_sqlalchemy import SQLAlchemy


db = SQLAlchemy()


class ProcessingStatus(Enum):
    """Processing status options"""
    PENDING = "PENDING"
    IN_PROGRESS = "IN_PROGRESS"
    SUCCESS = "SUCCESS"
    FAILED = "FAILED"
    NO_TRANSCRIPT = "NO_TRANSCRIPT"


class Video(db.Model):
    """Video metadata and information"""
    __tablename__ = 'videos'
    
    id = db.Column(db.String(11), primary_key=True)  # YouTube video ID
    title = db.Column(db.String(500), nullable=False)
    description = db.Column(db.Text)
    duration = db.Column(db.Integer, nullable=False)  # Duration in seconds
    
    # Processing status
    processing_status = db.Column(db.Enum(ProcessingStatus), default=ProcessingStatus.PENDING, nullable=False)
    processing_error = db.Column(db.Text)  # Error message if processing failed
    processing_started_at = db.Column(db.DateTime)  # When processing started
    processing_completed_at = db.Column(db.DateTime)  # When processing finished
    
    # Celery task tracking
    celery_task_id = db.Column(db.String(255))  # Celery task ID for tracking
    
    # Retry tracking
    retry_count = db.Column(db.Integer, default=0, nullable=False)  # Number of retry attempts
    last_retry_at = db.Column(db.DateTime)  # When the last retry was attempted
    
    # Timestamps
    created_at = db.Column(db.DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = db.Column(db.DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)
    
    # Relationships
    ad_segments = db.relationship('AdSegment', backref='video', lazy=True, cascade='all, delete-orphan')
    
    def __repr__(self):
        return f'<Video {self.id}: {self.title[:50]}...>'


class AdSegment(db.Model):
    """Detected ad segments within videos"""
    __tablename__ = 'ad_segments'
    
    id = db.Column(db.Integer, primary_key=True)
    video_id = db.Column(db.String(11), db.ForeignKey('videos.id'), nullable=False)
    
    # Segment timing (matching SegmentItem structure)
    start_s = db.Column(db.Float, nullable=False)  # Start time in seconds
    end_s = db.Column(db.Float, nullable=False)    # End time in seconds
    duration_s = db.Column(db.Float, nullable=False)  # Duration in seconds
    
    # Detection details (matching SegmentItem structure)
    brand = db.Column(db.String(200), nullable=False)  # Brand name (e.g., "NordVPN")
    label = db.Column(db.String(50), nullable=False)   # Label (e.g., "sponsored")
    confidence = db.Column(db.Float, nullable=False)   # Confidence score 0-1
    
    # Timestamps
    created_at = db.Column(db.DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = db.Column(db.DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)
    
    # Indexes
    __table_args__ = (
        db.Index('idx_video_time', 'video_id', 'start_s'),
        db.Index('idx_confidence', 'confidence'),
        db.Index('idx_brand', 'brand'),
    )
    
    def __repr__(self):
        return f'<AdSegment {self.id}: {self.start_s}-{self.end_s}s ({self.brand}, {self.confidence:.2f})>'


