"""
Stand-in for assay.core.config: the settings pdfextract reads from it, and nothing else.

In the BauZirkular repository these come from core/.env and also configure the database and the
analysis stages. The Lambda only extracts, so this keeps the provider and model fields, with the
same names and the same defaults as the measured setup (gemini-3.5-flash-lite for extraction,
docs in extractors/pdf/README.md). Each can be overridden by an environment variable of the same
name in upper case (BACKEND, GEMINI_MODEL_ADVANCED, ...).

Not copied by sync_pdfextract.py: keep it in step by hand when pdfextract reads a new field.
"""
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore")

    backend: str = "gemini"  # gemini | claude | openai | ollama

    gemini_model: str = "gemini-3.1-flash-lite"            # document classification
    gemini_model_advanced: str = "gemini-3.5-flash-lite"   # extraction
    gemini_model_compare: str = "gemini-3.5-flash-lite"

    anthropic_api_key: SecretStr | None = None
    claude_model: str = "claude-haiku-5-5"
    claude_model_advanced: str = "claude-haiku-5-5"

    openai_model: str = "gpt-4o-mini"
    openai_model_compare: str = "gpt-4o-mini"
    ollama_model: str = "gemma4:latest"
    ollama_model_compare: str = "gemma4:latest"


settings = Settings()
