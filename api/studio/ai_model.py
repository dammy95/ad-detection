from langchain_openai import ChatOpenAI

from api.config import Config


model: ChatOpenAI = ChatOpenAI(model=Config.OPEN_AI_MODEL,temperature=Config.OPEN_AI_TEMPERATURE)