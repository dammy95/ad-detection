# config.py
import os
from dotenv import load_dotenv

load_dotenv()

class Config:
    # AI Model
    OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-5-mini")
    OPENAI_TEMPERATURE = float(os.getenv("OPENAI_TEMPERATURE", "0"))
    
    # Chunking
    CHUNK_WINDOW_MINUTES = int(os.getenv("CHUNK_WINDOW_MINUTES", "8"))
    CHUNK_OVERLAP_MINUTES = int(os.getenv("CHUNK_OVERLAP_MINUTES", "2"))
    
    # Evaluation
    EVALUATION_TOLERANCE_SECONDS = int(os.getenv("EVALUATION_TOLERANCE_SECONDS", "5"))
    LANGSMITH_DATASET_NAME = os.getenv("LANGSMITH_DATASET_NAME", "ad-detection")
