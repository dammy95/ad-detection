"""
Make Celery file for running Celery commands
Following Flask's official pattern for application factory
"""
import os
import sys

# Add the current directory to Python path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from flask import Flask
from flask_migrate import Migrate
from config import Config
from celery_app import celery_init_app
from web.models import db

# Create Flask app with full configuration
app = Flask(__name__)
app.config.from_object(Config)
app.config['CELERY'] = Config.get_celery_config()

# Initialize database
db.init_app(app)
migrate = Migrate(app, db)

# Initialize Celery
celery_app = celery_init_app(app)
