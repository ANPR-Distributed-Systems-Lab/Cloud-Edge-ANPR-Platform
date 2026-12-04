"""The confirmed identity of the device: /state/seal.json, written only once the platform has confirmed it.

With a seal that matches the current binding the device may collect, also without network. Without one, whatever is on
the SD card was collected under another identity, or under none, and is wiped before anything starts. The seal is
removed before the wipe, so a power cut in between leaves data without a seal, which the next start deletes.

The password itself is not stored: the fingerprint is a salted scrypt hash (credentials.py).
"""
import contextlib
import hmac
import json
import os
import secrets
from dataclasses import asdict, dataclass
from pathlib import Path

from common.files import write_json_atomic
from common.jsonlog import log
from detection.identity.credentials import Binding

SEAL_FILE = "seal.json"


@dataclass(frozen=True)
class Seal:
    device_id: str
    salt: str  # hex
    fingerprint: str  # hex


class SealStore:
    def __init__(self, state_dir: Path) -> None:
        self.path = state_dir / SEAL_FILE
        self._broken = False  # a seal that could not be deleted is not trusted any more

    def matching(self, binding: Binding) -> Seal | None:
        """The seal, if there is one and it belongs to `binding`."""
        if self._broken:
            return None
        try:
            seal = Seal(**json.loads(self.path.read_text(encoding="utf-8")))
            matches = hmac.compare_digest(seal.fingerprint, binding.fingerprint(bytes.fromhex(seal.salt)))
        except FileNotFoundError:
            return None
        except (OSError, ValueError, TypeError, AttributeError) as e:
            log("seal_unusable", level="warning", error=type(e).__name__)
            return None
        return seal if matches else None

    def confirm(self, device_id: str, binding: Binding) -> None:
        salt = secrets.token_bytes(16)
        write_json_atomic(self.path, asdict(Seal(device_id, salt.hex(), binding.fingerprint(salt))))
        self._broken = False

    def remove(self) -> None:
        """Never raises: a seal that cannot be deleted is distrusted until the next confirmation."""
        self._broken = True
        try:
            self.path.unlink(missing_ok=True)
            _sync_directory(self.path.parent)
        except OSError as e:
            log("seal_not_removed", level="error", error=repr(e))


def _sync_directory(directory: Path) -> None:
    """Makes the deletion survive a power cut; only Linux can open a directory for it."""
    with contextlib.suppress(PermissionError):
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
