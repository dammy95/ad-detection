from celery import Task
from typing_extensions import TypedDict


class Transcript(TypedDict):
    text: str
    start: float
    duration: float


class SegmentItem(TypedDict):
    start_s: float
    end_s: float
    duration_s: float
    brand: str
    label: str
    confidence: float


class SponsoredAds(TypedDict):
    segments: list[SegmentItem]
    has_ads: bool  # Optional field to indicate if any ads were found


class InputState(TypedDict):
    transcript: list[Transcript]
    description: str
    youtube_link: str
    task: Task


class OutputState(TypedDict):
    segments: list[SegmentItem]


class OverallState(TypedDict):
    transcript: str
    description: str
    segments: SponsoredAds
