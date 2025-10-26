
from celery.result import AsyncResult
from langgraph.graph import StateGraph, START, END

from web.models import ProcessingStatus
from studio.types import InputState, OverallState, SponsoredAds, OutputState
from studio.prompts import SYSTEM_PROMPT
from studio.ai_model import model
from scripts.chunking import create_time_chunks, merge_segments, filter_segments_by_duration
from config import Config


def thinking_node(state: InputState) -> OutputState:
    """
    This node is responsible for creating time chunks of the transcript and calling the AI model to detect sponsored ads in each chunk.

    Args:
        state: InputState

    Returns:
        OutputState
    """
    transcript = state['transcript']
    description = state['description']
    task = state['task']

    chunks = create_time_chunks(transcript)

    chunk_results = []

    progress = 0
    total_chunks = len(chunks)
    task.update_state(
        state=ProcessingStatus.IN_PROGRESS.value,
        meta={'processed_chunks': progress, 'total_chunks': total_chunks}
    )

    for chunk in chunks:
        duration = chunk['end_time'] - chunk['start_time']
        system_message = SYSTEM_PROMPT.format(
            chunk_start=chunk['start_time'],
            chunk_end=chunk['end_time'],
            chunk_duration=duration,
            transcript=chunk['segments'],
            min_sponsored_ad_duration=Config.MIN_SPONSORED_AD_DURATION,
            description=description
        )
        model_with_struct = model.with_structured_output(SponsoredAds)
        structured_output = model_with_struct.invoke(system_message)

        progress += 1
        task.update_state(
            state=ProcessingStatus.IN_PROGRESS.value,
            meta={'processed_chunks': progress, 'total_chunks': total_chunks}
        )

        if len(structured_output['segments']) > 0 and structured_output['has_ads']:
            chunk_results.extend(structured_output['segments'])

    merged_segments = merge_segments(chunk_results)
    filtered_segments = filter_segments_by_duration(merged_segments)

    return {"segments": filtered_segments}


def answer_node(state: OutputState) -> OutputState:
    return {"segments": state.get('segments', [])}


graph = StateGraph(OverallState, input_schema=InputState, output_schema=OutputState)
graph.add_node("answer_node", answer_node)
graph.add_node("thinking_node", thinking_node)
graph.add_edge(START, "thinking_node")
graph.add_edge("thinking_node", "answer_node")
graph.add_edge("answer_node", END)

graph = graph.compile()