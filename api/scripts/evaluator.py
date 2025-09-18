from dotenv import load_dotenv

import os
import sys

# Ensure project root is on sys.path for direct script execution
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from langsmith import Client, traceable
from api.studio.agent import graph
from api.config import Config

load_dotenv()

TOLERANCE = Config.EVALUATION_TOLERANCE_SECONDS

ls_client = Client()
dataset = ls_client.list_examples(dataset_name=Config.LANGSMITH_DATASET_NAME)

def calculate_brand_accuracy(matches):
    """Calculate brand accuracy for temporally matched segments"""
    if not matches:
        return 0.0
    
    correct_brands = 0
    for _, _, pred_seg, gt_seg in matches:
        pred_brand = pred_seg['brand'].lower().strip()
        gt_brand = gt_seg['brand'].lower().strip()
        
        # Simple exact match (you can add fuzzy matching here if needed)
        if pred_brand == gt_brand:
            correct_brands += 1
    
    return correct_brands / len(matches)


def segments_overlap(pred_seg, gt_seg, tolerance=TOLERANCE):
    """Check if two segments overlap in time (brand agnostic)"""
    pred_start, pred_end = pred_seg['start_s'], pred_seg['end_s']
    gt_start, gt_end = gt_seg['start_s'], gt_seg['end_s']
    
    return (pred_start <= gt_end + tolerance and 
            pred_end >= gt_start - tolerance)


def find_matching_segments(pred_segments, gt_segments, tolerance=TOLERANCE):
    """Find which predicted segments match ground truth segments (time only)"""
    matches = []
    used_gt_indices = set()
    
    for i, pred_seg in enumerate(pred_segments):
        for j, gt_seg in enumerate(gt_segments):
            if j in used_gt_indices:
                continue
            if segments_overlap(pred_seg, gt_seg, tolerance):  # Only temporal matching
                matches.append((i, j, pred_seg, gt_seg))
                used_gt_indices.add(j)
                break
    
    return matches


def evaluate_ad_detection(inputs: dict, outputs: dict, reference_outputs: dict) -> dict:
    predicted_segments = outputs.get('segments', [])
    ground_truth_segments = reference_outputs.get('segments', [])
    
    # Primary metric: Segment detection
    matches = find_matching_segments(predicted_segments, ground_truth_segments, TOLERANCE)
    
    true_positives = len(matches)
    false_positives = len(predicted_segments) - true_positives
    false_negatives = len(ground_truth_segments) - true_positives
    
    # Special-case: when there are no ground-truth segments
    if len(ground_truth_segments) == 0:
        if len(predicted_segments) == 0:
            precision = 1.0
            recall = 1.0
            f1 = 1.0
        else:
            precision = 0.0
            # Nothing to miss; recall is vacuously 1.0 when GT is empty
            recall = 1.0
            f1 = 0.0
    else:
        precision = true_positives / (true_positives + false_positives) if (true_positives + false_positives) > 0 else 0
        recall = true_positives / (true_positives + false_negatives) if (true_positives + false_negatives) > 0 else 0
        f1 = 2 * (precision * recall) / (precision + recall) if (precision + recall) > 0 else 0
    
    # Secondary metric: Brand accuracy (only for temporally correct segments)
    brand_accuracy = calculate_brand_accuracy(matches)
    
    # Temporal accuracy
    temporal_errors = []
    for _, _, pred_seg, gt_seg in matches:
        start_error = abs(pred_seg['start_s'] - gt_seg['start_s'])
        end_error = abs(pred_seg['end_s'] - gt_seg['end_s'])
        temporal_errors.extend([start_error, end_error])
    
    avg_temporal_error = sum(temporal_errors) / len(temporal_errors) if temporal_errors else 0
    
    return {
        'key': 'f1_score',
        'score': f1,  # Use F1 as the primary score
        # Additional metrics
        'segment_precision': precision,
        'segment_recall': recall,
        'segment_f1_score': f1,
        'segment_true_positives': true_positives,
        'segment_false_positives': false_positives,
        'segment_false_negatives': false_negatives,
        'brand_accuracy': brand_accuracy,
        'avg_temporal_error_seconds': avg_temporal_error,
        'tolerance_seconds': TOLERANCE
    }


@traceable(name="evaluation")
def ad_detection(inputs: dict):
    graph_input = {'transcript': inputs['transcript']['transcript'], 'description': inputs['description']}
    return graph.invoke(graph_input)


if __name__ == "__main__":
    results = ls_client.evaluate(
        ad_detection,
        data=dataset,
        evaluators=[evaluate_ad_detection],
        description="Testing the ad detection system."
    )