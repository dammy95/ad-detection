# YouTube Transcript Downloader

A command-line tool to download transcripts from YouTube videos using the [youtube-transcript-api](https://pypi.org/project/youtube-transcript-api/) package.

## Installation

1. Install dependencies:
```bash
pip install -r requirements.py
```

## Usage

### Basic Usage

Download transcript for a video by ID:
```bash
python youtube-transcript-downloader.py dQw4w9WgXcQ
```

Download transcript for a video by URL:
```bash
python youtube-transcript-downloader.py https://www.youtube.com/watch?v=dQw4w9WgXcQ
```

### Advanced Options

**Specify languages** (tries multiple languages in order):
```bash
python youtube-transcript-downloader.py dQw4w9WgXcQ --languages en de es
```

**Save to file**:
```bash
python youtube-transcript-downloader.py dQw4w9WgXcQ --output transcript.json
```

**List available transcripts**:
```bash
python youtube-transcript-downloader.py dQw4w9WgXcQ --list
```

**Preserve HTML formatting**:
```bash
python youtube-transcript-downloader.py dQw4w9WgXcQ --preserve-formatting
```

**Output only full text** (no metadata):
```bash
python youtube-transcript-downloader.py dQw4w9WgXcQ --full-text-only
```

### Output Format

By default, the script outputs JSON with the following structure:
```json
{
  "video_id": "dQw4w9WgXcQ",
  "language": "English",
  "language_code": "en",
  "is_generated": false,
  "transcript": [
    {
      "text": "Hey there",
      "start": 0.0,
      "duration": 1.54
    }
  ],
  "full_text": "Hey there how are you..."
}
```

## Command Line Options

- `video`: YouTube video ID or URL (required)
- `--languages, -l`: Language codes to try (default: en)
- `--output, -o`: Output file path (default: print to stdout)
- `--list`: List available transcripts instead of downloading
- `--preserve-formatting`: Preserve HTML formatting in transcript
- `--full-text-only`: Output only the full text (no metadata)

## Examples

```bash
# Basic download
python youtube-transcript-downloader.py dQw4w9WgXcQ

# Download with multiple language fallback
python youtube-transcript-downloader.py dQw4w9WgXcQ --languages en de --output transcript.json

# List available transcripts
python youtube-transcript-downloader.py dQw4w9WgXcQ --list

# Get only the text content
python youtube-transcript-downloader.py dQw4w9WgXcQ --full-text-only > transcript.txt
```
