FROM python:3.13-slim

# Set working directory
WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y \
    gcc \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy requirements first for better caching
COPY requirements.txt .

# Install Python dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY . .

# Create non-root user
RUN useradd --create-home --shell /bin/bash app && chown -R app:app /app
USER app

# Expose port (Railway will override with PORT env var)
EXPOSE 5050

# Set environment variables
ENV FLASK_APP=web.server:app
ENV FLASK_ENV=production
ENV PYTHONPATH=/app

# Health check
HEALTHCHECK --interval=30s --timeout=30s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:5050/health || exit 1

# Run the application with automated migrations
CMD ["sh", "-c", "cd migrations && PYTHONPATH=/app alembic upgrade head && cd .. && gunicorn --bind 0.0.0.0:${PORT:-5050} --workers 2 --timeout 120 web.server:app"]
