"""One run of the detection mode as one identity: assembles the parts and starts the threads.

A confirmed session collects and sends. Everything has a thread of its own, so a camera that hangs cannot keep the
session from ending:

  frame-loop      captures and analyses frames                                      loop.py
  run-watch       ends the session when the credentials file changes                identity/watch.py
  config-poll     the device configuration of device-management                     cloud/config_poll.py
  model-updater   downloads and swaps in the model versions of the configuration    cloud/model_updater.py
  alert-poll      the alert list of the owner                                       cloud/alert_poll.py
  gps             reads the NMEA stream of the GNSS module                          gps/serial_reader.py
  locations       records the track of the device                                   gps/recorder.py
  metrics         measures the health of the device                                 metrics.py
  photos          encodes the photos of the frames of detections                    delivery/photos.py
  uploader        uploads the photos to S3                                          delivery/uploads.py
  send-<stream>   sends detections, locations and metrics in batches                delivery/sender.py
  feedback        the LCD, the LEDs and the buzzer in the car                       feedback/panel.py

An unconfirmed session has only run-watch, gps, feedback and the confirmation (identity/confirmation.py): nothing that
collects, and nothing to send. The loop of a confirmed session starts once there is a configuration and a set of models.
A short press of the run switch stops and starts the analysis (loop.Hold); the other threads go on.
"""
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from common import fault_catalog as kinds
from common.faults import FaultBoard, FaultMonitor
from common.jsonlog import log
from common.peripherals import Peripherals
from detection.cloud.alert_poll import AlertPoller
from detection.cloud.api import Api
from detection.cloud.cognito import CognitoAuth
from detection.cloud.config_poll import ConfigPoller
from detection.cloud.model_store import ModelStore
from detection.cloud.model_updater import ModelUpdater
from detection.cloud.transport import Http
from detection.config.environment import Environment
from detection.config.store import ConfigurationStore
from detection.contract.configuration import DeviceConfiguration
from detection.delivery.photos import FrameSaver
from detection.delivery.queues import Queues, streams
from detection.delivery.sender import Sender
from detection.delivery.uploads import ImageUploader
from detection.feedback.panel import Feedback, FeedbackSources
from detection.gps.recorder import LocationRecorder
from detection.gps.serial_reader import SerialGpsReader
from detection.gps.source import FixedLocationSource, LocationSource, NoLocationSource
from detection.gps.tracker import GpsTracker
from detection.identity.confirmation import Confirmation
from detection.identity.credentials import Binding, Credentials
from detection.identity.seal import Seal, SealStore
from detection.identity.tenure import Tenure
from detection.identity.watch import RunWatch
from detection.loop import FrameLoop, Hold
from detection.metrics import MetricsSampler
from detection.pipeline import Pipeline
from detection.rules.alerts import AlertWatch
from detection.throughput import FrameCounter
from detection.vision.camera import Camera
from detection.vision.models import ModelSlot
from detection.vision.replay import ReplayCamera

WORKER_JOIN_SECONDS = 20  # for all threads together: a request in flight finishes or times out
STOP_CHECK_SECONDS = 0.2

Worker = Callable[[threading.Event], None]


@dataclass
class Shared:
    """What outlives a session: nothing in here belongs to an identity."""
    peripherals: Peripherals
    monitor: FaultMonitor
    models: ModelSlot = field(default_factory=ModelSlot)
    hold: Hold = field(default_factory=Hold)


@dataclass(frozen=True)
class Ended:
    reason: str | None  # None: the mode stopped
    stuck: tuple[threading.Thread, ...]  # threads that did not stop


class Session:
    def __init__(self, env: Environment, shared: Shared, binding: Binding, seals: SealStore, seal: Seal | None,
                 delay: float = 0.0, owner_required: bool = False) -> None:
        """`seal`: the confirmed identity, None for an unconfirmed session, which waits `delay` before it asks."""
        self.env = env
        self.shared = shared
        self.binding = binding
        self.seals = seals
        self.seal = seal
        self.delay = delay
        self.owner_required = owner_required
        self.stop = threading.Event()
        self.tenure = Tenure(seals, self.stop, seal is not None, self._credentials_unchanged)
        self.faults = FaultBoard()
        self.http = Http()
        self.auth = CognitoAuth(binding, self.http, seal.device_id if seal else None) if binding.signs_in else None
        self.api = Api(self.http, self.auth, env.api_base_url, self.faults, self.tenure)
        self.configuration = ConfigurationStore(env.config_dir, self._accepts)

    def _credentials_unchanged(self) -> bool:
        return not self.binding.signs_in or Credentials.load(self.env.credentials_file) == self.binding.credentials

    def _accepts(self, configuration: DeviceConfiguration) -> bool:
        """The configuration must be that of the confirmed device, or of the device the account has signed in as."""
        if self.seal is not None:
            return configuration.device_id == self.seal.device_id
        return self.auth is None or configuration.device_id == self.auth.device_id

    def run(self, mode_stop: threading.Event) -> Ended:
        queues = Queues.open(self.env.outbox_dir, self.tenure.open)
        try:
            return self._run(mode_stop, queues)
        finally:
            queues.close()

    def _run(self, mode_stop: threading.Event, queues: Queues) -> Ended:
        env, alerts, frames = self.env, AlertWatch(), FrameCounter()
        gps, gps_workers = _gnss(env)
        feedback = Feedback(FeedbackSources(self.configuration, self.shared.models, queues, gps, self.api.health,
                                            alerts, self.faults, self.shared.hold, env.state_dir, _gps_kind(env),
                                            self.tenure.confirmed), self.shared.peripherals, self.shared.monitor)
        config_poll = ConfigPoller(self.api, env.config_url, self.configuration, self.faults,
                                   lambda: self._end_if_confirmed("other_device"))
        alert_poll = AlertPoller(self.api, env.alerts_url, alerts, self.configuration, self.faults)
        common: dict[str, Worker] = {
            "run-watch": RunWatch(self.tenure).run,
            "feedback": feedback.run,
            **gps_workers,
        }
        log("session_starting", confirmed=self.tenure.confirmed, cloud=env.api_base_url,
            authenticated=self.auth is not None, gps=_gps_kind(env), pending=queues.detections.pending())
        if self.seal is None:
            workers = _start({**common, "confirmation": Confirmation(
                self.tenure, self.seals, self.binding, config_poll, alert_poll, self.faults, self.delay,
                self.owner_required).run}, self.stop)
        else:
            photos = FrameSaver(env.frames_dir, queues.images, self.configuration)
            senders = {s.name: Sender(s, self.api, self.configuration, self.faults) for s in streams(queues, env)}

            def frame_loop(stop: threading.Event) -> None:
                if not (self.configuration.wait_until_configured(stop) and self.shared.models.wait(stop)):
                    return
                try:
                    camera = ReplayCamera(env.replay_dir) if env.replay_dir else Camera()
                    FrameLoop(camera, Pipeline(), self.configuration, self.shared.models, gps, queues.detections,
                              observers=(feedback.on_frame, photos.submit, lambda frame, result: frames.tick()),
                              hold=self.shared.hold, faults=self.faults).run(stop)
                except Exception as e:  # e.g. no frames to replay: the loop handles its own errors
                    log("frame_loop_not_running", level="error", error=repr(e))
                    self.faults.report(kinds.FRAME_LOOP_FAILED)

            workers = _start({
                **common,
                "frame-loop": frame_loop,
                "config-poll": config_poll.run,
                "alert-poll": alert_poll.run,
                "model-updater": ModelUpdater(ModelStore(env.state_dir / "models", self.api, self.http, env.models_url),
                                              self.configuration, self.shared.models, self.faults).run,
                "locations": LocationRecorder(gps, queues.locations, self.configuration,
                                              lambda: self.shared.hold.held).run,
                "metrics": MetricsSampler(queues, gps, frames, self.configuration, env.state_dir).run,
                "photos": photos.run,
                "uploader": ImageUploader(queues.images, self.api, self.http, env.image_urls_url, self.configuration,
                                          self.faults,
                                          link_busy=lambda: any(s.is_active() for s in senders.values())).run,
                **{f"send-{name}": sender.run for name, sender in senders.items()},
            }, self.stop)
        while not self.stop.wait(STOP_CHECK_SECONDS):
            if mode_stop.is_set():
                self.stop.set()
        log("session_stopping", reason=self.tenure.ended)
        return Ended(self.tenure.ended, _join(workers))

    def _end_if_confirmed(self, reason: str) -> None:
        if self.tenure.confirmed:
            self.tenure.end(reason)


def _gnss(env: Environment) -> tuple[LocationSource, dict[str, Worker]]:
    """Where the position comes from (the GNSS module, a fixed position for development, or nothing), and the thread
    that reads the module, if there is one."""
    if env.gps_device:
        tracker = GpsTracker()
        return tracker, {"gps": SerialGpsReader(tracker, env.gps_device, env.gps_baud).run}
    if env.gps_fixed_location:
        return FixedLocationSource(*env.gps_fixed_location), {}
    log("gps_not_configured", level="warning",
        hint="set GPS_DEVICE (or GPS_FIXED_LOCATION for development): without a position no plate is read")
    return NoLocationSource(), {}


def _gps_kind(env: Environment) -> str:
    return "module" if env.gps_device else "fixed" if env.gps_fixed_location else "none"


def _start(targets: dict[str, Worker], stop: threading.Event) -> list[threading.Thread]:
    workers = [threading.Thread(target=target, args=(stop,), name=name, daemon=True)
               for name, target in targets.items()]
    for worker in workers:
        worker.start()
    return workers


def _join(workers: list[threading.Thread]) -> tuple[threading.Thread, ...]:
    """Waits for the threads; returns those that did not stop in time."""
    deadline = time.monotonic() + WORKER_JOIN_SECONDS
    for worker in workers:
        worker.join(timeout=max(0.0, deadline - time.monotonic()))
    return tuple(worker for worker in workers if worker.is_alive())
