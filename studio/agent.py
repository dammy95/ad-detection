
from langgraph.graph import StateGraph, START, END

from studio.types import InputState, OverallState, SponsoredAds
from studio.prompts import SYSTEM_PROMPT
from studio.ai_model import model

def thinking_node(state: InputState):
    transcript = state['transcript']
    description = state['description']

    system_message = SYSTEM_PROMPT.format(transcript=transcript, description=description)

    model_with_struct = model.with_structured_output(SponsoredAds)

    structured_output = model_with_struct.invoke(system_message)

    return {"segments": structured_output['segments']}

def answer_node(state: OverallState) -> SponsoredAds:
    return {"segments": state.get('segments', [])}

graph = StateGraph(OverallState, input_schema=InputState, output_schema=SponsoredAds)
graph.add_node("answer_node", answer_node)
graph.add_node("thinking_node", thinking_node)
graph.add_edge(START, "thinking_node")
graph.add_edge("thinking_node", "answer_node")
graph.add_edge("answer_node", END)

graph = graph.compile()