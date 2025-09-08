def create_time_chunks(transcript, window_minutes=12, overlap_minutes=3):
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