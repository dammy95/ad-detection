from typing import Enum
from pydantic import BaseModel


class YoutubeTranscriptError(Enum):
    NO_TRANSCRIPT = "NO_TRANSCRIPT"
    ERROR = "ERROR"
    VIDEO_NOT_FOUND = "VIDEO_NOT_FOUND"


class VideoMetadata(BaseModel):
    title: str
    description: str
    duration: int   