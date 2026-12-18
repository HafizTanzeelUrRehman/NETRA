"""Run Packet Tracer import/export under the project's compatible Python runtime."""
# This small worker runs Packet Tracer work in its own process.

from __future__ import annotations

import json
import sys
from pathlib import Path

from backend.services.pkt_service import export_pkt, import_pkt


# Reads the worker arguments and runs the requested file task.
def main() -> int:
    if len(sys.argv) != 4 or sys.argv[1] not in {"import", "export"}:
        raise SystemExit("Usage: pkt_worker.py import|export input_path output_path")

    action = sys.argv[1]
    input_path = Path(sys.argv[2])
    output_path = Path(sys.argv[3])
    if action == "import":
        project = import_pkt(input_path.read_bytes())
        output_path.write_text(json.dumps(project), encoding="utf-8")
    else:
        project = json.loads(input_path.read_text(encoding="utf-8"))
        output_path.write_bytes(export_pkt(project))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
