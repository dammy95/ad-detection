"""
Celery tasks for async video processing
"""
import logging
from datetime import datetime, timezone
from celery import shared_task
from flask import current_app

from web.types import YoutubeTranscriptError
from web.models import db, Video, ProcessingStatus
from web.utils import get_transcript, save_video_segments
from studio.agent import graph
from studio.types import InputState

logger = logging.getLogger(__name__)


@shared_task(bind=True, name='process_video_task', ignore_result=False)
def process_video_async(self, video_id: str):
    """Process video asynchronously"""

    logger.info(f"Starting async processing for video: {video_id}")
    
    task = self

    try:
        # Get video from database
        video = Video.query.get(video_id)

        if not video:
            logger.error(f"Video {video_id} not found in database")
            raise Exception(f"Video {video_id} not found in database")
        
        # Update status to IN_PROGRESS
        video.processing_status = ProcessingStatus.IN_PROGRESS
        video.processing_started_at = datetime.now(timezone.utc)
        db.session.commit()

        task.update_state(state=ProcessingStatus.IN_PROGRESS.value, meta={'progress': 0})

        # Get transcript
        transcript, error_type = get_transcript(video_id)

        if not transcript:
            match error_type:

                case YoutubeTranscriptError.NO_TRANSCRIPT:
                    video.processing_status = ProcessingStatus.NO_TRANSCRIPT
                    video.processing_error = "No transcript available for this video"
                    video.processing_completed_at = datetime.now(timezone.utc)
                    task.update_state(state=ProcessingStatus.NO_TRANSCRIPT.value, meta={'progress': 0})

                case YoutubeTranscriptError.ERROR:
                    video.processing_status = ProcessingStatus.FAILED
                    video.processing_error = "Could not retrieve transcript"
                    video.processing_completed_at = datetime.now(timezone.utc)
                    task.update_state(state=ProcessingStatus.FAILED.value, meta={'progress': 0})
                    
                case YoutubeTranscriptError.VIDEO_NOT_FOUND:
                    video.processing_status = ProcessingStatus.FAILED
                    video.processing_error = "Video not found"
                    video.processing_completed_at = datetime.now(timezone.utc)

            db.session.commit()

            return 
        
        # Run AI processing
        input_state: InputState = {
            'transcript': transcript,
            'description': video.description,
            'youtube_link': f"https://www.youtube.com/watch?v={video_id}",
            'task': task
        }
        
        result = graph.invoke(input_state)
        
        # Save segments to database
        save_video_segments(video_id, result['segments'])
        
        # Mark as completed
        video.processing_status = ProcessingStatus.SUCCESS
        video.processing_completed_at = datetime.now(timezone.utc)
        db.session.commit()

        task.update_state(state=ProcessingStatus.SUCCESS.value, meta={'progress': 100})
        
        logger.info(f"Successfully processed video: {video_id}")
            
    except Exception as e:
        logger.error(f"Error processing video {video_id}: {e}", exc_info=True)
        
        # Update video status to failed
        video = Video.query.get(video_id)
        if video:
            video.processing_status = ProcessingStatus.FAILED
            video.processing_error = str(e)
            video.processing_completed_at = datetime.now(timezone.utc)
            db.session.commit()
        
        # Retry the task if it's a recoverable error
        if self.request.retries < 3:
            logger.info(f"Retrying video processing for {video_id}, attempt {self.request.retries + 1}")
            raise self.retry(countdown=60, max_retries=3)


@shared_task(bind=True, name='retry_video_task', ignore_result=False)
def retry_video_async(self, video_id: str):
    """
    Async retry video processing task
    
    Args:
        video_id: YouTube video ID to retry
        
    Returns:
        dict: Processing result with status and data
    """
    logger.info(f"Starting async retry for video: {video_id}")
    
    try:
        video = Video.query.get(video_id)
        if not video:
            return {'status': 'error', 'message': 'Video not found'}
        
        # Check retry limit
        if video.retry_count >= current_app.config.get('MAX_RETRIES', 5):
            return {
                'status': 'error', 
                'message': f'Maximum retry attempts exceeded ({current_app.config.get("MAX_RETRIES", 5)})'
            }
        
        # Reset video status for retry
        video.processing_status = ProcessingStatus.PENDING
        video.processing_error = None
        video.processing_completed_at = None
        video.retry_count += 1
        video.last_retry_at = datetime.now(timezone.utc)
        db.session.commit()
        
        # Process the video using the main processing task
        return process_video_async(video_id)
        
    except Exception as e:
        logger.error(f"Error in retry for video {video_id}: {e}", exc_info=True)
        return {'status': 'error', 'message': f'Retry failed: {str(e)}'}
