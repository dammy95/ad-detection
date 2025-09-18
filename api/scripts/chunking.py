from api.config import Config
import re
from rapidfuzz.fuzz import token_set_ratio


def filter_segments_by_duration(segments, min_duration=Config.MIN_SPONSORED_AD_DURATION):
    """Filter segments by minimum duration threshold."""
    filtered_segments = []
    for seg in segments:
        if seg.get('duration_s', 0) >= min_duration:
            filtered_segments.append(seg)
    return filtered_segments


def canonicalize_brand(brand: str) -> str:
    """
    Lightweight normalization for brand comparison:
    - Lowercase, trim
    - Remove quotes/apostrophes
    - Replace non-alphanumeric with spaces
    - Collapse whitespace
    """

    if not brand:
        return ""

    # Remove quotes/apostrophes
    text = brand.strip().lower()

    # Replace non-alphanumeric with spaces
    text = re.sub(r"[’'`]+", "", text)

    # Replace non-alphanumeric with spaces
    text = re.sub(r"[^a-z0-9]+", " ", text)

    # Collapse whitespace
    text = re.sub(r"\s+", " ", text).strip()
    
    return text


def create_time_chunks(transcript, window_minutes=Config.CHUNK_WINDOW_MINUTES, overlap_minutes=Config.CHUNK_OVERLAP_MINUTES):
    """
    Split transcript into overlapping time windows
    Returns: List of chunks with timing info
    """
    window_sec = window_minutes * 60
    overlap_sec = overlap_minutes * 60
    total_duration = transcript[-1]['start'] + transcript[-1]['duration']
    
    chunks = []
    current_time = 0
    
    while current_time < total_duration:
        end_time = min(current_time + window_sec, total_duration)
        
        # Get segments in this time range
        chunk_segments = [
            seg for seg in transcript 
            if current_time <= seg['start'] < end_time
        ]
        
        if chunk_segments:
            chunks.append({
                'segments': chunk_segments,
                'start_time': current_time,
                'end_time': end_time,
                'chunk_id': len(chunks)
            })
        
        # If this chunk covers the entire video, we're done
        if end_time >= total_duration:
            break
            
        # Move to next window with overlap
        current_time = end_time - overlap_sec
    
    return chunks


def should_merge_segments(seg1: dict, seg2: dict) -> bool:
    """
    Check if two segments overlap in time.
    
    Args:
        seg1: First segment with start_s and end_s
        seg2: Second segment with start_s and end_s
        
    Returns:
        True if segments overlap, False otherwise
    """

    # Don't merge if different brands (use canonical + strict token similarity)
    brand_1 = canonicalize_brand(seg1['brand'])
    brand_2 = canonicalize_brand(seg2['brand'])

    if brand_1 != brand_2:
        if token_set_ratio(brand_1, brand_2) < Config.BRAND_SIMILARITY_THRESHOLD:
            return False

    # Don't merge if different labels
    if seg1['label'] != seg2['label']:
        return False
    
    # Two segments overlap if one starts before the other ends
    # and the other starts before the first ends
    return seg1['start_s'] < seg2['end_s'] and seg2['start_s'] < seg1['end_s']


def resolve_brand_conflict(seg1: dict, seg2: dict) -> str:
    """
    Resolve conflicts when segments have different brands.
    
    Args:
        seg1: First segment
        seg2: Second segment
        
    Returns:
        Resolved brand name
    """
    # If brands are the same, use it
    if seg1['brand'] == seg2['brand']:
        return seg1['brand']
    
    # If one is "unknown", use the other
    if seg1['brand'] == "unknown":
        return seg2['brand']
    if seg2['brand'] == "unknown":
        return seg1['brand']
    
    # If both have specific brands, prefer the one with higher confidence
    if seg2['confidence'] > seg1['confidence']:
        return seg2['brand']
    else:
        return seg1['brand']


def merge_two_segments(seg1: dict, seg2: dict) -> dict:
    """
    Merge two overlapping segments into one.
    
    Args:
        seg1: First segment
        seg2: Second segment
        
    Returns:
        Merged segment with combined timing and best quality
    """
    # Take the earlier start and later end
    merged_start = min(seg1['start_s'], seg2['start_s'])
    merged_end = max(seg1['end_s'], seg2['end_s'])
    merged_duration = merged_end - merged_start
    
    # Choose the segment with higher confidence, or seg1 if equal
    if seg2['confidence'] > seg1['confidence']:
        base_segment = seg2
    else:
        base_segment = seg1
    
    # Handle brand conflicts
    brand = resolve_brand_conflict(seg1, seg2)
    
    return {
        'start_s': merged_start,
        'end_s': merged_end,
        'duration_s': merged_duration,
        'brand': brand,
        'label': base_segment['label'],
        'confidence': base_segment['confidence']
    }


def merge_segments(segments):
    if not segments:
        return []
    
    # Sort segments by start time
    sorted_segments = sorted(segments, key=lambda x: x['start_s'])
    
    merged = []
    current = sorted_segments[0]
    
    for next_seg in sorted_segments[1:]:
        # Check for overlap (segments overlap if one starts before the other ends)
        if should_merge_segments(current, next_seg):
            current = merge_two_segments(current, next_seg)
        else:
            # No overlap, add current segment and move to next
            merged.append(current)
            current = next_seg
    
    # Add the last segment
    merged.append(current)

    return merged