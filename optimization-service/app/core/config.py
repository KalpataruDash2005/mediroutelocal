"""Environment configuration."""

import os
from dataclasses import dataclass


class ConfigError(RuntimeError):
    pass


@dataclass(frozen=True)
class Settings:
    token: str

    def __repr__(self) -> str:
        return "Settings(token=<redacted>)"


def load_settings() -> Settings:
    token = os.environ.get("OPTIMIZATION_TOKEN", "").strip()
    if not token:
        raise ConfigError("OPTIMIZATION_TOKEN must be set; refusing to start")
    return Settings(token=token)
