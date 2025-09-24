#!/bin/bash
set -e

echo "Starting Ad Detection API..."

# Wait for database to be ready
echo "Waiting for database connection..."
python -c "
import time
import os
from sqlalchemy import create_engine
from sqlalchemy.exc import OperationalError

max_retries = 30
retry_count = 0

while retry_count < max_retries:
    try:
        engine = create_engine(os.getenv('DATABASE_URL'))
        connection = engine.connect()
        connection.close()
        print('Database connection successful!')
        break
    except OperationalError as e:
        retry_count += 1
        print(f'Database not ready, retrying... ({retry_count}/{max_retries})')
        time.sleep(2)
else:
    print('Failed to connect to database after 60 seconds')
    exit(1)
"

# Run database migrations
echo "Running database migrations..."
alembic upgrade head

# Start the application
echo "Starting Gunicorn server..."
exec gunicorn --bind 0.0.0.0:${PORT:-5050} --workers 2 --timeout 120 web.server:app
