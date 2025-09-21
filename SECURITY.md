# API Security Implementation

This document outlines the security measures implemented to protect the YouTube Ad Detector API from unauthorized access.

## Security Layers

### 1. Extension ID Validation
- **Purpose**: Ensures requests only come from the authorized Chrome extension
- **Implementation**: Validates the `Origin` header contains the correct Chrome extension ID
- **Location**: `api/web/security.py` - `validate_extension_request()`

### 2. Custom User-Agent Validation
- **Purpose**: Prevents requests from standard browsers or other tools
- **Implementation**: Requires `User-Agent: YouTubeAdDetector-Extension/1.0`
- **Location**: Extension scripts include this header in all API requests

### 3. CORS Policy Enforcement
- **Purpose**: Restricts cross-origin requests to authorized sources only
- **Implementation**: 
  - Production: Only allows specific extension origins
  - Development: Allows any extension origin (configurable)
- **Location**: `api/config.py` - `get_extension_origins()`

## Configuration

### Environment Variables

```bash
# Extension Security
EXTENSION_ID=your-actual-extension-id-here
ALLOW_EXTENSION_DEVELOPMENT=false  # Set to true for development

# Environment
ENVIRONMENT=production
```

### Extension Configuration

The extension automatically includes security headers:
- `User-Agent: YouTubeAdDetector-Extension/1.0`
- `X-Extension-ID: {chrome.runtime.id}`
- `Origin: chrome-extension://{extension-id}`

## Security Flow

1. **Request arrives** at API endpoint
2. **Security middleware** validates:
   - Origin header is from Chrome extension
   - Extension ID is authorized
   - User-Agent matches expected value
   - No suspicious headers present
3. **If valid**: Request proceeds to business logic
4. **If invalid**: Returns 403 Forbidden with error message

## Development vs Production

### Development Mode
- Allows any Chrome extension ID
- More permissive CORS settings
- Can skip security with `X-Skip-Security: true` header

### Production Mode
- Strict extension ID validation
- Limited CORS origins
- All security checks enforced

## Monitoring

Security events are logged with:
- Extension ID
- User-Agent
- Origin
- IP address
- Request details

## Deployment Checklist

1. Set `EXTENSION_ID` to your actual extension ID
2. Set `ENVIRONMENT=production`
3. Set `ALLOW_EXTENSION_DEVELOPMENT=false`
4. Update `ALLOWED_ORIGINS` with your domain
5. Test with extension to ensure requests work
6. Verify non-extension requests are blocked

## Testing Security

### Valid Request (from extension)
```bash
curl -H "Origin: chrome-extension://your-extension-id" \
     -H "User-Agent: YouTubeAdDetector-Extension/1.0" \
     -H "X-Extension-ID: your-extension-id" \
     https://api.youtubeaddetector.com/detect-ads/VIDEO_ID/
```

### Invalid Request (should be blocked)
```bash
curl https://api.youtubeaddetector.com/detect-ads/VIDEO_ID/
# Should return 403 Forbidden
```
