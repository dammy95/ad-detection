#!/usr/bin/env python3
"""
YouTube Metadata Extractor

A command-line tool that combines youtube_transcript_api for transcripts and yt_dlp for descriptions.
This script leverages the best of both packages: youtube_transcript_api for high-quality transcript extraction
and yt_dlp for comprehensive video metadata and descriptions.
"""

import argparse
import json
import sys
from typing import List, Optional

import yt_dlp
from youtube_transcript_api import YouTubeTranscriptApi


def extract_video_id(url_or_id: str) -> str:
    """Extract video ID from YouTube URL or return as-is if already an ID."""
    if 'youtube.com' in url_or_id or 'youtu.be' in url_or_id:
        if 'youtube.com/watch?v=' in url_or_id:
            return url_or_id.split('watch?v=')[1].split('&')[0]
        elif 'youtu.be/' in url_or_id:
            return url_or_id.split('youtu.be/')[1].split('?')[0]
        else:
            raise ValueError("Invalid YouTube URL format")
    return url_or_id


def get_video_metadata(video_id: str) -> dict:
    """Get video metadata using yt-dlp."""
    try:
        ydl_opts = {
            'quiet': True,
            'no_warnings': True,
            'extract_flat': False,
        }
        
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            video_url = f"https://www.youtube.com/watch?v={video_id}"
            info = ydl.extract_info(video_url, download=False)
            
            return {
                'video_id': video_id,
                'title': info.get('title', ''),
                'description': info.get('description', ''),
                'upload_date': info.get('upload_date', ''),
                'uploader': info.get('uploader', ''),
                'channel': info.get('channel', ''),
                'duration': info.get('duration', 0),
                'view_count': info.get('view_count', 0),
                'like_count': info.get('like_count', 0),
                'tags': info.get('tags', []),
                'categories': info.get('categories', []),
                'webpage_url': info.get('webpage_url', ''),
                'thumbnail': info.get('thumbnail', ''),
                'channel_id': info.get('channel_id', ''),
                'channel_url': info.get('channel_url', ''),
                'uploader_id': info.get('uploader_id', ''),
                'uploader_url': info.get('uploader_url', ''),
                'availability': info.get('availability', ''),
                'age_limit': info.get('age_limit', 0),
                'live_status': info.get('live_status', ''),
                'is_live': info.get('is_live', False),
                'was_live': info.get('was_live', False),
            }
            
    except Exception as e:
        print(f"Error getting metadata for video {video_id}: {e}", file=sys.stderr)
        return None


def get_transcript(video_id: str, languages: List[str] = None, 
                  preserve_formatting: bool = False) -> Optional[dict]:
    """Get transcript using youtube_transcript_api."""
    if languages is None:
        languages = ['en']
    
    try:
        ytt_api = YouTubeTranscriptApi()
        transcript = ytt_api.fetch(video_id, languages=languages, preserve_formatting=preserve_formatting)
        
        # Convert to raw data format
        raw_data = transcript.to_raw_data()
        
        return {
            'language': transcript.language,
            'language_code': transcript.language_code,
            'is_generated': transcript.is_generated,
            'transcript': raw_data,
        }
        
    except Exception as e:
        print(f"Error getting transcript for video {video_id}: {e}", file=sys.stderr)
        return None


def list_available_transcripts(video_id: str) -> None:
    """List all available transcripts for a video using youtube_transcript_api."""
    try:
        ytt_api = YouTubeTranscriptApi()
        transcript_list = ytt_api.list(video_id)
        
        print(f"Available transcripts for video {video_id}:")
        print("-" * 50)
        
        for transcript in transcript_list:
            print(f"Language: {transcript.language} ({transcript.language_code})")
            print(f"Generated: {transcript.is_generated}")
            print(f"Translatable: {transcript.is_translatable}")
            if transcript.translation_languages:
                print(f"Can translate to: {', '.join([lang['language'] for lang in transcript.translation_languages])}")
            print()
            
    except Exception as e:
        print(f"Error listing transcripts for video {video_id}: {e}", file=sys.stderr)


def extract_metadata(video_id: str, include_transcript: bool = True, 
                    languages: List[str] = None, preserve_formatting: bool = False,
                    output_file: Optional[str] = None) -> dict:
    """Extract both metadata and transcript using the best tool for each."""
    if languages is None:
        languages = ['en']
    
    # Get metadata using yt-dlp
    metadata = get_video_metadata(video_id)
    if metadata is None:
        return None
    
    # Get transcript using youtube_transcript_api if requested
    if include_transcript:
        transcript = get_transcript(video_id, languages, preserve_formatting)
        if transcript:
            metadata['transcript'] = transcript
        else:
            metadata['transcript'] = None
            print(f"Warning: No transcript available for video {video_id}", file=sys.stderr)
    
    final_metadata = {}
    final_metadata['input'] = metadata.copy()
    final_metadata['output'] = []
    
    # Save to file if specified
    if output_file:
        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(final_metadata, f, indent=2, ensure_ascii=False)
        print(f"Metadata saved to: {output_file}")
    
    return final_metadata


def main():
    parser = argparse.ArgumentParser(
        description="Extract YouTube video metadata and transcripts using the best tools for each",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
This script combines:
- yt-dlp: For comprehensive video metadata and descriptions
- youtube_transcript_api: For high-quality transcript extraction

Examples:
  %(prog)s dQw4w9WgXcQ
  %(prog)s https://www.youtube.com/watch?v=dQw4w9WgXcQ --no-transcript
  %(prog)s dQw4w9WgXcQ --languages en de --output video_data.json
  %(prog)s dQw4w9WgXcQ --list-transcripts
  %(prog)s dQw4w9WgXcQ --description-only
  %(prog)s dQw4w9WgXcQ --transcript-only
  %(prog)s dQw4w9WgXcQ --metadata-only
        """
    )
    
    parser.add_argument('--video', help='YouTube video ID or URL')
    parser.add_argument('--no-transcript', action='store_true',
                       help='Skip transcript extraction (metadata only)')
    parser.add_argument('--languages', '-l', nargs='+', default=['en'],
                       help='Language codes for transcript (default: en)')
    parser.add_argument('--preserve-formatting', action='store_true',
                       help='Preserve HTML formatting in transcript')
    parser.add_argument('--output', '-o', help='Output file path (default: print to stdout)')
    parser.add_argument('--list-transcripts', action='store_true',
                       help='List available transcripts instead of extracting')
    parser.add_argument('--description-only', action='store_true',
                       help='Output only the description text')
    parser.add_argument('--transcript-only', action='store_true',
                       help='Output only the transcript text')
    parser.add_argument('--metadata-only', action='store_true',
                       help='Output only metadata (no description or transcript)')
    
    args = parser.parse_args()
    
    # Extract video ID
    try:
        video_id = extract_video_id(args.video)
    except ValueError as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
    
    # List available transcripts if requested
    if args.list_transcripts:
        list_available_transcripts(video_id)
        return
    
    # Extract metadata and transcript
    result = extract_metadata(
        video_id=video_id,
        include_transcript=not args.no_transcript,
        languages=args.languages,
        preserve_formatting=args.preserve_formatting,
        output_file=args.output
    )
    
    if result is None:
        sys.exit(1)
    
    # Output to stdout if no file specified
    if not args.output:
        if args.description_only:
            print(result['description'])
        elif args.transcript_only:
            if result.get('transcript'):
                print(result['transcript']['full_text'])
            else:
                print("No transcript available", file=sys.stderr)
                sys.exit(1)
        elif args.metadata_only:
            # Remove description and transcript from output
            metadata = result.copy()
            metadata.pop('description', None)
            metadata.pop('transcript', None)
            print(json.dumps(metadata, indent=2, ensure_ascii=False))
        else:
            print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == '__main__':
    main()
