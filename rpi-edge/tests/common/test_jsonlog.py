"""Log lines of threads that log at once never mix: every line is one JSON document."""
import io
import json
import sys
import threading
import time

from common.jsonlog import log


def test_lines_of_many_threads_stay_whole(monkeypatch):
    class SlowStream(io.StringIO):
        def write(self, text):
            super().write(text)
            time.sleep(0.0002)  # another thread gets its turn between the line and its end

    out = SlowStream()
    monkeypatch.setattr(sys, "stdout", out)
    threads = [threading.Thread(target=lambda n=n: [log("event", n=n, i=i) for i in range(20)]) for n in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    lines = out.getvalue().splitlines()
    assert len(lines) == 160 and {json.loads(line)["event"] for line in lines} == {"event"}
