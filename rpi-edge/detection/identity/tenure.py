"""One run of the detection mode as one identity.

A confirmed tenure collects and sends; an unconfirmed one only gets itself confirmed (confirmation.py). Whatever casts
doubt on a confirmed identity ends the tenure: the seal goes first, then every thread stops, and the data is wiped
before the next tenure starts. Nothing in memory, such as a batch already taken from a queue, outlives it.

  ends the tenure (data deleted)            403 DEVICE_NOT_PAIRED, 403 FORBIDDEN, 404 DEVICE_NOT_FOUND,
                                            sign-in refused, no credentials, a token or a configuration of another
                                            device, a changed credentials file
  keeps it (data waits)                     no network, 429, 5xx, a locked account, 401 after a renewal, a 403 that
                                            does not come from our services
"""
import threading
from collections.abc import Callable

from common import fault_catalog as kinds
from common.faults import FaultKind
from common.jsonlog import log
from detection.identity.seal import SealStore

ENDING = (kinds.NO_OWNER, kinds.DEVICE_NOT_FOUND, kinds.NOT_DEVICE_TOKEN, kinds.SIGN_IN_REFUSED, kinds.NO_CREDENTIALS,
          kinds.OTHER_DEVICE)
CONFIRMED, CREDENTIALS_CHANGED = "confirmed", "credentials_changed"


class Tenure:
    def __init__(self, seals: SealStore, stop: threading.Event, confirmed: bool,
                 credentials_unchanged: Callable[[], bool] = lambda: True) -> None:
        self.seals = seals
        self.stop = stop  # stops every thread of this run
        self.confirmed = confirmed
        self.credentials_unchanged = credentials_unchanged
        self.ended: str | None = None  # why
        self._lock = threading.Lock()

    def end(self, reason: str) -> None:
        with self._lock:
            if self.ended is not None:
                return
            if self.confirmed:
                self.seals.remove()
            self.ended = reason
        log("tenure_ended", level="warning" if self.confirmed else "info", reason=reason, confirmed=self.confirmed)
        self.stop.set()

    def on_account_fault(self, fault: FaultKind) -> None:
        """Called by Api for every answer that shows a fault of the account (cloud/api.py)."""
        if self.confirmed and fault in ENDING:
            self.end(fault.code)

    def open(self) -> bool:
        """Whether requests may leave (cloud/api.py) and items be stored (delivery/queue.py). A changed credentials file
        closes the run at once, even before the watch ends it: what is collected with it is never kept."""
        return self.ended is None and self.credentials_unchanged()
