"""Gets the identity of an unconfirmed run confirmed, which is what allows the device to collect.

Confirmed means all of it, in one go: the sign-in works, device-management answers with the configuration of exactly
that device (a configuration exists only for a registered device, and a registered device has an owner), and
operations-service does not say that the device has no owner. The last one also waits for a pairing that
operations-service has not received yet, so a new device loses nothing. When operations-service cannot be asked, the
configuration is enough, unless the previous run ended because it knew no owner: then it has to say so itself.

A confirmation that keeps being revoked (Pace) is repeated ever more slowly.
"""
import threading
import time
from collections.abc import Callable

from common import fault_catalog as kinds
from common.faults import FaultBoard
from common.jsonlog import log
from detection.cloud.alert_poll import AlertPoller
from detection.cloud.config_poll import ConfigPoller
from detection.identity.credentials import Binding
from detection.identity.seal import SealStore
from detection.identity.tenure import CONFIRMED, CREDENTIALS_CHANGED, Tenure

RETRY_SECONDS = 10.0
PACE_MAX_SECONDS = 600.0
LASTING_SECONDS = 600.0  # a confirmed run this long was no false start


class Pace:
    """How long to wait before confirming again: nothing at first, then 10, 20, 40 ... s while confirmed runs keep
    ending early, so an endpoint that contradicts the others cannot make the device start and wipe in a loop."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self.delay = 0.0
        self._started = clock()

    def started(self) -> None:
        self._started = self.clock()

    def ended(self, reason: str | None, confirmed: bool) -> None:
        if reason == CREDENTIALS_CHANGED:
            self.delay = 0.0
        elif confirmed and reason is not None:
            lasted = self.clock() - self._started >= LASTING_SECONDS
            self.delay = RETRY_SECONDS if lasted else min(max(self.delay * 2, RETRY_SECONDS), PACE_MAX_SECONDS)


class Confirmation:
    def __init__(self, tenure: Tenure, seals: SealStore, binding: Binding, config: ConfigPoller, alerts: AlertPoller,
                 faults: FaultBoard, delay: float, owner_required: bool) -> None:
        self.tenure = tenure
        self.seals = seals
        self.binding = binding
        self.config = config
        self.alerts = alerts
        self.faults = faults
        self.delay = delay
        self.owner_required = owner_required  # operations-service said the device has no owner: it must say it has one

    def run(self, stop: threading.Event) -> None:
        stop.wait(self.delay)
        while not stop.is_set():
            try:
                self.attempt()
            except Exception as e:  # never let the confirmation die: the device would wait for ever
                log("confirmation_error", level="error", error=repr(e))
            stop.wait(RETRY_SECONDS)

    def attempt(self) -> None:
        if not self.config.poll_once():
            if self.config.store.current is None:
                self.faults.report(kinds.NO_CONFIG)
            return
        owned = self.alerts.poll_once()
        if owned is False or (owned is None and self.owner_required):
            return
        device_id = self.config.store.current.device_id
        self.seals.confirm(device_id, self.binding)
        log("identity_confirmed", deviceId=device_id)
        self.tenure.end(CONFIRMED)
