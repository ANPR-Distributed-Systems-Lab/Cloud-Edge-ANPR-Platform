"""The configuration the detection mode runs with: the device configuration of device-management, nothing else.

Every setting (contract/configuration.py) is kept and edited in the cloud, which also holds the defaults. The device
keeps the last configuration it received in /config/device-config.json, so after a restart without network it runs
on that copy. A device that never received one waits for it (cloud/config_poll.py fetches it). The ETag is not kept:
each run fetches its first configuration whole, so a 304 can never keep the configuration of another device.
"""
import json
import threading
from collections.abc import Callable
from pathlib import Path

from common.files import write_json_atomic
from common.jsonlog import log
from detection.contract.configuration import DeviceConfiguration
from detection.contract.parsing import ContractError

CACHE_FILE = "device-config.json"


class OtherDeviceConfiguration(Exception):
    """The configuration of a device other than the one this run belongs to."""


class ConfigurationStore:
    """`current` is replaced as a whole, and only when it changes: readers never see half an update, and a reader
    that keeps the object it read knows a change by `current is not kept`. A configuration that `accepts` refuses is
    never stored, shown or used, be it from the cloud or from the copy on the device."""

    def __init__(self, config_dir: Path, accepts: Callable[[DeviceConfiguration], bool] = lambda c: True) -> None:
        self.cache_file = config_dir / CACHE_FILE
        self.accepts = accepts
        self.current: DeviceConfiguration | None = None
        self.etag: str | None = None
        self._configured = threading.Event()
        self._lock = threading.Lock()
        self._load_cached()

    def apply(self, document: dict, etag: str | None) -> bool:
        """Takes a configuration from the cloud and keeps a copy. Returns True when it differs from the current one.

        Raises ContractError for a document outside the contract and OtherDeviceConfiguration for one of another device;
        the current configuration then stays.
        """
        configuration = DeviceConfiguration.from_document(document)
        if not self.accepts(configuration):
            raise OtherDeviceConfiguration
        with self._lock:
            write_json_atomic(self.cache_file, {"configuration": document})
            self.etag = etag
            if configuration == self.current:
                return False
            self.current = configuration
            self._configured.set()
            return True

    def wait_until_configured(self, stop: threading.Event) -> DeviceConfiguration | None:
        """Blocks until there is a configuration (None if stopped first)."""
        while not stop.is_set():
            if self._configured.wait(timeout=1.0):
                return self.current
        return None

    def _load_cached(self) -> None:
        try:
            with open(self.cache_file, encoding="utf-8") as f:
                cached = json.load(f)
            configuration = DeviceConfiguration.from_document(cached["configuration"])
        except FileNotFoundError:
            log("configuration_missing", level="warning", hint="waiting for GET /api/v1/device/config")
            return
        except (OSError, ValueError, KeyError, TypeError) as e:
            problems = e.problems if isinstance(e, ContractError) else [str(e)]
            log("configuration_cache_unusable", level="error", file=str(self.cache_file), problems=problems)
            return
        if not self.accepts(configuration):
            log("configuration_of_another_device", level="error", source="cache")
            return
        self.current = configuration
        self._configured.set()
        log("configuration_from_cache", configVersion=self.current.version)
