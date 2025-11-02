from typing import Annotated
from pydantic import BaseModel, BeforeValidator

from web.models import ProcessingStatus
from web.utils import validate_video_id


class ErrorResponse(BaseModel):
    error: str


class VideoStatusResponse(BaseModel):
    video_id: str
    processed_chunks: int | None = None
    total_chunks: int | None = None
    error: str | None = None
    processing_status: str


class AdSegment(BaseModel):
    start_s: float
    end_s: float
    duration_s: float
    brand: str
    label: str
    confidence: float


class DetectAdsResponse(BaseModel):
    video_id: str
    segments: list[AdSegment] = []
    processing_status: str
    error: str | None = None
