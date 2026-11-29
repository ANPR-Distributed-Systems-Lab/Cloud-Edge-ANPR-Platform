"""What the device keeps for its owner, and when it lets go of it (DETECTION.md, section 5).

Everything the device buffers belongs to the owner of the device: the plates, the track and the photos waiting to
be sent, the measurements, and the alert list in memory. Once the device is sure it no longer has that owner, it
deletes all of it at once (discard) rather than keep personal data nobody can receive: the platform could not take
it anyway, data of a device without an owner ends in the DLQ of operations-service.

  answer or event                                 meaning                                   the device
  403 DEVICE_NOT_PAIRED (GET /api/v1/alerts)      operations knows no owner of the device   discards everything
  404 DEVICE_NOT_FOUND (device-management)        the device was deleted                    discards everything
  a configuration with another deviceId           new credentials: another device           discards everything
  sign-in refused, no credentials, token refused  the owner cannot be confirmed now         forgets the alert list
  any other answer, no answer                     nothing is known about the owner          keeps everything

A device unpaired for good keeps discarding what it records until it is paired again: nothing it holds is kept
longer than one poll. One loss is accepted: a device just paired gets DEVICE_NOT_PAIRED until operations-service
has the pairing (seconds), and discards what it recorded meanwhile. The models are not personal data and stay.

The device id the buffers belong to is kept in OWNER_FILE next to the queues, so a change of identity is noticed
also across restarts.
"""
import json
import threading
from pathlib import Path

from common import fault_catalog as kinds
from common.faults import FaultKind
from common.files import write_json_atomic
from common.jsonlog import log
from detection.contract.configuration import DeviceConfiguration
from detection.delivery.photos import FrameSaver
from detection.delivery.queues import Queues
from detection.rules.alerts import AlertWatch

OWNER_FILE = "owner.json"
NO_OWNER = {kinds.NO_OWNER: "device_not_paired", kinds.DEVICE_NOT_FOUND: "device_not_found"}  # fault -> reason
OWNER_UNCONFIRMED = (kinds.SIGN_IN_REFUSED, kinds.NO_CREDENTIALS, kinds.TOKEN_REFUSED, kinds.NOT_DEVICE_TOKEN)


class Ownership:
    def __init__(self, outbox_dir: Path, queues: Queues, photos: FrameSaver, alerts: AlertWatch) -> None:
        self.owner_file = outbox_dir / OWNER_FILE
        self.queues = queues
        self.photos = photos
        self.alerts = alerts
        self._lock = threading.Lock()  # the config poller and the alert poller may both report at once

    def on_account_fault(self, fault: FaultKind) -> None:
        """Called by Api for each answer that shows a fault of the account (cloud/api.py)."""
        if fault in NO_OWNER:
            self._discard(NO_OWNER[fault])
        elif fault in OWNER_UNCONFIRMED:
            self._forget_alerts(fault.code)

    def on_configuration(self, configuration: DeviceConfiguration) -> None:
        """A ConfigurationStore subscriber: a configuration of another device means new credentials."""
        with self._lock:
            recorded = self._recorded_device()
            if recorded == configuration.device_id:
                return
            if recorded is not None:
                self._discard_locked("other_device")
            write_json_atomic(self.owner_file, {"deviceId": configuration.device_id})

    def _discard(self, reason: str) -> None:
        with self._lock:
            self._discard_locked(reason)

    def _discard_locked(self, reason: str) -> None:
        counts = {**self.queues.discard(), "photo_files": self.photos.discard()}
        forgot = self.alerts.forget()
        if any(counts.values()) or forgot:  # an unpaired device repeats this every poll: log only what it deletes
            log("outbox_discarded", level="warning", reason=reason, alert_list=forgot, **counts)

    def _forget_alerts(self, reason: str) -> None:
        if self.alerts.forget():
            log("alert_list_forgotten", level="warning", reason=reason)

    def _recorded_device(self) -> str | None:
        try:
            return json.loads(self.owner_file.read_text(encoding="utf-8"))["deviceId"]
        except (OSError, ValueError, KeyError, TypeError):  # none yet (or unreadable): the next one is recorded
            return None
