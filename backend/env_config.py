"""Load simple KEY=VALUE settings from the project .env without overriding OS env."""
# This file loads local settings before the application starts.

import os
from pathlib import Path


# Loads project settings without replacing system values.
def load_project_env() -> None:
    env_path = Path(os.getenv("NETRA_ENV_FILE", Path(__file__).resolve().parents[1] / ".env"))
    load_env_file(env_path)


# Reads simple settings from one environment file.
def load_env_file(env_path: Path) -> None:
    try:
        lines = env_path.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return

    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("export "):
            stripped = stripped[7:].lstrip()
        key, separator, value = stripped.partition("=")
        key = key.strip()
        if not separator or not key.replace("_", "").isalnum() or key[0].isdigit() or key in os.environ:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()
        os.environ[key] = value
