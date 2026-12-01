import json
import threading
from datetime import UTC, datetime

_lock = threading.Lock()  # many threads log, and a text stream may mix their lines


def log(event: str, level: str = "info", **fields) -> None:
    """Structured JSON log line (project convention: all edge logs are JSON)."""
    line = json.dumps({"ts": datetime.now(UTC).isoformat(), "level": level, "event": event, **fields}, default=str)
    with _lock:
        print(line, flush=True)
