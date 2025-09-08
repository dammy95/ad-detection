from langchain_openai import ChatOpenAI

from config import Config


model: ChatOpenAI = ChatOpenAI(model=Config.OPENAI_MODEL,temperature=Config.OPENAI_TEMPERATURE)