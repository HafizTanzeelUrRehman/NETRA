"""Entry point for the packaged NETRA desktop backend."""

import os
import sys
from pathlib import Path

import uvicorn

# The entry script lives under backend/ both in source and in the frozen bundle.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.main import app


if __name__ == "__main__":
    uvicorn.run(
        app,
        host=os.getenv("NETRA_HOST", "127.0.0.1"),
        port=int(os.environ["NETRA_PORT"]),
        log_level="info",
        access_log=False,
    )
