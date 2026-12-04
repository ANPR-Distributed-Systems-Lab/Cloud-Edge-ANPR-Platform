"""Ends the run when the credentials file changes.

The tokens of a run outlive its credentials file by weeks, so a replaced or deleted file would go unnoticed. A
difference must show twice in a row: a file being copied in place is briefly empty.
"""
import threading

from common.jsonlog import log
from detection.identity.tenure import CREDENTIALS_CHANGED, Tenure

CHECK_SECONDS = 2.0
DIFFERENCES_NEEDED = 2


class RunWatch:
    def __init__(self, tenure: Tenure) -> None:
        self.tenure = tenure
        self._differences = 0

    def run(self, stop: threading.Event) -> None:
        while not stop.wait(CHECK_SECONDS):
            try:
                self.check()
            except Exception as e:  # never let the watch die: a changed file would go unnoticed
                log("run_watch_error", level="error", error=repr(e))

    def check(self) -> None:
        self._differences = 0 if self.tenure.credentials_unchanged() else self._differences + 1
        if self._differences >= DIFFERENCES_NEEDED:
            self.tenure.end(CREDENTIALS_CHANGED)
