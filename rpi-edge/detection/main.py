"""Detection mode: camera -> detector -> send rule -> OCR -> queues -> batches to the cloud. See DETECTION.md.

The mode is a sequence of sessions (session.py), each bound to one identity. Between two sessions nothing runs, so this
is where the data of an identity that is no longer confirmed is wiped (identity/):

  seal matches the credentials file      confirmed session: collects and sends, until something casts doubt on it
  no seal, or another file               wipe, then an unconfirmed session that only gets the identity confirmed

A wipe that fails is a fault and is repeated; detection does not start on data it could not delete. A thread that does
not stop could still write after the wipe: when an identity has ended, the process then ends too, and the container
starts again without the seal. A thread left behind by a switch of the mode is waited for before anything is wiped.
"""
import os
import threading
from collections.abc import Callable

from common import fault_catalog as kinds
from common.faults import FaultMonitor
from common.jsonlog import log
from common.peripherals import LightState, Peripherals
from detection.config.environment import Environment, EnvironmentIncomplete
from detection.config.store import CACHE_FILE
from detection.identity.confirmation import Pace
from detection.identity.credentials import Binding, Credentials
from detection.identity.seal import SealStore
from detection.identity.wipe import CollectedData
from detection.session import Session, Shared

WIPE_RETRY_SECONDS = 5.0

_leftover: list[threading.Thread] = []  # threads that outlived their session


def run(stop: threading.Event, peripherals: Peripherals, restart: Callable[[], None] = lambda: os._exit(1)) -> None:
    """Runs until `stop`, then closes the camera and waits for the workers, so the collection mode can take over."""
    try:
        env = Environment.from_env()
    except EnvironmentIncomplete as e:
        log("detection_not_configured", level="error", error=str(e))
        return
    shared = Shared(peripherals, FaultMonitor(peripherals.beep_later))
    seals, pace = SealStore(env.state_dir), Pace()
    data = CollectedData(env.outbox_dir, env.frames_dir, env.config_dir / CACHE_FILE)
    reason, owner_required = "not_confirmed", False  # why the data, if any, is not that of a confirmed identity
    while not stop.is_set():
        binding = _binding(env)
        seal = seals.matching(binding)
        if seal is None and not _wiped(data, reason, shared, stop):
            continue
        pace.started()
        ended = Session(env, shared, binding, seals, seal, pace.delay, owner_required).run(stop)
        pace.ended(ended.reason, confirmed=seal is not None)
        _leftover.extend(ended.stuck)
        if ended.stuck:
            log("threads_stuck", level="error", threads=[t.name for t in ended.stuck], reason=ended.reason)
            if ended.reason is not None:
                restart()
                return
        if ended.reason is not None:
            reason = ended.reason
            owner_required = owner_required if seal is None else ended.reason == kinds.NO_OWNER.code


def _binding(env: Environment) -> Binding:
    credentials = Credentials.load(env.credentials_file) if env.signs_in else None
    if env.signs_in and credentials is None:
        log("credentials_unusable", level="warning", file=str(env.credentials_file))
    return Binding(env.api_base_url, env.cognito_region, env.cognito_client_id, credentials)


def _wiped(data: CollectedData, reason: str, shared: Shared, stop: threading.Event) -> bool:
    busy = [t.name for t in _leftover if t.is_alive()]
    if busy:
        log("wipe_waits", level="warning", threads=busy)
    elif data.wipe(reason):
        shared.monitor.check([])
        return True
    shared.monitor.check([kinds.WIPE_FAILED.fault()])
    shared.peripherals.lights.show(fault=LightState.ON)
    shared.peripherals.show(["WIPE FAILED", "detection stopped", "see the log", "trying again"])
    stop.wait(WIPE_RETRY_SECONDS)
    return False
