"""The detection mode as a sequence of sessions, against a platform with several devices: only what was collected with a
confirmed account is ever sent, and only to that account. The real mode runs in threads; the hardware, the models, the
network and the waiting times are replaced."""
import base64
import json
import re
import threading
import time
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pytest
from fakes import response
from samples import configuration_document

from common.peripherals import Peripherals
from detection import main, session
from detection.cloud import cognito
from detection.cloud.transport import NetworkError
from detection.contract.configuration import ModelVersions
from detection.contract.ingest import DetectionEvent
from detection.contract.wire import uuid7
from detection.delivery import photos, sender, uploads
from detection.feedback import panel
from detection.gps import recorder
from detection.gps.source import FixedLocationSource
from detection.identity import confirmation, credentials, watch
from detection.pipeline import FrameResult
from detection.vision.frame import Frame
from detection.vision.models import LoadedModels

TIMEOUT_SECONDS = 15.0


def device(k: int) -> str:
    return f"{k:08d}-0000-4000-8000-{k:012d}"


class Platform:
    """Cognito, device-management, operations-service and ingest; `offline` and `unpaired` change while it runs."""

    def __init__(self):
        self.offline, self.unpaired, self.accounts = False, set(), {1, 2}
        self.plates: list[tuple[int, str]] = []  # the account that sent it, the plate

    def request(self, method, url, headers=None, body=None):
        if self.offline:
            raise NetworkError("offline")
        if "cognito-idp" in url:
            return self._sign_in(body["AuthParameters"])
        token = headers["Authorization"].split(".")[1]
        k = int(json.loads(base64.urlsafe_b64decode(token + "=="))["sub"][:8])
        if url.endswith("/alerts"):
            if k in self.unpaired:
                return response(403, {"code": "DEVICE_NOT_PAIRED"})
            return response(200, {"items": [], "page": {}})
        if url.endswith("/device/config"):  # an ETag that is only the version would keep another device's configuration
            if (headers or {}).get("If-None-Match") == '"1"':
                return response(304)
            return response(200, configuration_document(
                deviceId=device(k), camera={"fps": 11.7},
                batching={"detectionsBatchSize": 5, "maxBatchDelaySeconds": 1},
                intervals={"configPollSeconds": 3, "alertsPollSeconds": 3, "locationSampleSeconds": 1}), {"ETag":
                    '"1"'})
        if url.endswith("/ingest/detections"):
            self.plates += [(k, d["plate"]) for d in body["detections"]]
        return response(202, {"accepted": 1})

    def _sign_in(self, parameters):
        name = parameters.get("REFRESH_TOKEN") or parameters["USERNAME"]
        k = int(name[3:])
        if k not in self.accounts or parameters.get("PASSWORD", f"pw{k}") != f"pw{k}":
            return response(400, {"__type": "NotAuthorizedException", "message": "Incorrect username or password."})
        payload = base64.urlsafe_b64encode(json.dumps({"sub": device(k)}).encode()).decode().rstrip("=")
        return response(200, {"AuthenticationResult": {"AccessToken": f"h.{payload}.s", "ExpiresIn": 3600,
                                                       "RefreshToken": name}})


class Device:
    def __init__(self, tmp_path: Path, platform: Platform, capsys):
        self.config, self.state, self.platform, self.capsys = tmp_path / "config", tmp_path / "state", platform, capsys
        self.config.mkdir()
        self.logged, self.restarts, self.hang = [], 0, threading.Event()

    def credentials(self, k: int, password: str | None = None) -> None:
        text = json.dumps({"username": f"dev{k}", "password": password or f"pw{k}"})
        (self.config / "device-credentials.json").write_text(text)

    def tag(self) -> str:
        """The account the file names now: every plate carries the one it was collected with."""
        try:
            data = json.loads((self.config / "device-credentials.json").read_text())
        except ValueError:
            return "bad"
        k = data["username"][3:]
        return k if data["password"] == f"pw{k}" else "bad"

    @contextmanager
    def running(self):
        stop = threading.Event()

        def restart():
            self.restarts += 1

        thread = threading.Thread(target=main.run, args=(stop, Peripherals(), restart), daemon=True)
        thread.start()
        try:
            yield thread
        finally:
            stop.set()
            self.hang.clear()
            thread.join(TIMEOUT_SECONDS)
            assert not thread.is_alive()

    def sends(self, k: int) -> None:
        before = len(self.platform.plates)
        wait(lambda: any(account == k for account, _ in self.platform.plates[before:]), f"no plates of device {k}")

    def events(self, name: str) -> list[dict]:
        self.logged += map(json.loads, self.capsys.readouterr().out.splitlines())
        return [e for e in self.logged if e["event"] == name]

    def stored(self) -> set[str]:
        files = [p for p in self.state.rglob("*") if p.is_file()]
        return {m.decode() for p in files for m in re.findall(rb"TAG(\w+?)N", p.read_bytes())}

    def leaks(self) -> list[tuple[int, str]]:
        return [(k, plate) for k, plate in self.platform.plates if not plate.startswith(f"TAG{k}N")]


def wait(condition, message: str) -> None:
    deadline = time.monotonic() + TIMEOUT_SECONDS
    while not condition():
        assert time.monotonic() < deadline, message
        time.sleep(0.02)


@pytest.fixture
def edge(tmp_path, monkeypatch, capsys):
    platform = Platform()
    d = Device(tmp_path, platform, capsys)
    for name, value in {"API_BASE_URL": "https://api", "COGNITO_REGION": "eu-central-1", "COGNITO_CLIENT_ID": "client",
                        "CONFIG_DIR": str(d.config), "STATE_DIR": str(d.state)}.items():
        monkeypatch.setenv(name, value)
    for name in ("REPLAY_DIR", "GPS_DEVICE", "GPS_FIXED_LOCATION"):
        monkeypatch.delenv(name, raising=False)

    class Camera:
        is_open = False

        def open(self, camera):
            self.is_open = True

        def apply(self, camera):
            pass

        def capture(self):
            while d.hang.is_set():
                time.sleep(0.02)
            return Frame(np.zeros((8, 8, 3), np.uint8), datetime.now(UTC))

        def close(self):
            self.is_open = False

    class Pipeline:
        def process(self, frame, configuration, models, location):
            result = FrameResult(frame_id=uuid7())
            result.events.append(DetectionEvent.of(
                device_id=configuration.device_id, frame_id=result.frame_id, captured_at=frame.captured_at,
                plate=f"TAG{d.tag()}N", ocr_confidence=0.9, detector_confidence=0.9,
                corners_px=((0, 0), (1, 0), (1, 1), (0, 1)), frame_size=(8, 8), location=location))
            return result

    class ModelUpdater:
        def __init__(self, store, configuration, slot, faults):
            self.slot = slot

        def run(self, stop):
            self.slot.put(LoadedModels(ModelVersions("v3", "v3"), None, None))

    for target, name, value in [
        (session, "Http", lambda: platform), (session, "Camera", Camera), (session, "Pipeline", Pipeline),
        (session, "ModelUpdater", ModelUpdater), (session, "WORKER_JOIN_SECONDS", 2.0),
        (session, "_gnss", lambda env: (FixedLocationSource(52.2, 21.0), {})),
        (confirmation, "RETRY_SECONDS", 0.2), (watch, "CHECK_SECONDS", 0.1), (main, "WIPE_RETRY_SECONDS", 0.1),
        (cognito, "REFUSED_SECONDS", 0.5), (sender, "IDLE_SECONDS", 0.1), (sender, "BACKOFF_FIRST_SECONDS", 0.1),
        (uploads, "IDLE_SECONDS", 0.1), (recorder, "POLL_SECONDS", 0.1), (main, "_leftover", []),
        (session, "STOP_CHECK_SECONDS", 0.02), (panel, "REFRESH_SECONDS", 0.05), (photos, "WAIT_SECONDS", 0.05),
        (confirmation, "PACE_MAX_SECONDS", 0.2), (credentials, "SCRYPT", {"n": 2, "r": 8, "p": 1})]:
        monkeypatch.setattr(target, name, value)
    return d


def test_a_confirmed_device_sends_and_keeps_what_it_buffered_across_an_offline_restart(edge):
    edge.credentials(1)
    with edge.running():
        edge.sends(1)
    edge.platform.offline = True
    sent = len(edge.platform.plates)
    with edge.running():
        wait(lambda: len(edge.events("detection_buffered")) > sent + 10, "collects nothing without network")
    edge.platform.offline = False
    buffered = len(edge.events("detection_buffered"))
    with edge.running():
        wait(lambda: len(edge.platform.plates) >= buffered, "buffered plates were lost")
    assert not edge.events("data_wiped") and not edge.leaks()


def test_new_credentials_delete_the_old_data_before_anything_is_sent(edge):
    edge.credentials(1)
    with edge.running():
        edge.sends(1)
        edge.platform.offline = True
        buffered = len(edge.events("detection_buffered"))
        wait(lambda: len(edge.events("detection_buffered")) > buffered + 10, "collects nothing")
    assert edge.stored() == {"1"}
    edge.credentials(2)
    edge.platform.offline = False
    with edge.running():
        edge.sends(2)
    assert edge.events("data_wiped") and edge.stored() <= {"2"} and not edge.leaks()


def test_credentials_replaced_while_running(edge):
    edge.credentials(1)
    with edge.running():
        edge.sends(1)
        edge.credentials(2)
        edge.sends(2)
    assert edge.stored() <= {"2"} and not edge.leaks()


def test_a_wrong_password_collects_nothing(edge):
    edge.credentials(1, "wrong")
    with edge.running():
        wait(lambda: edge.events("config_poll_failed"), "no attempt")
        time.sleep(0.3)
        assert not edge.platform.plates and not edge.events("detection_buffered")
        edge.credentials(1)
        edge.sends(1)
    assert not edge.leaks()


def test_a_device_without_an_owner_deletes_once_and_waits_for_one(edge):
    edge.credentials(1)
    with edge.running():
        edge.sends(1)
        edge.platform.unpaired.add(1)
        wait(lambda: edge.events("data_wiped"), "not wiped")
        sent = len(edge.platform.plates)
        time.sleep(0.8)
        assert len(edge.platform.plates) == sent and len(edge.events("data_wiped")) == 1 and not edge.stored()
        edge.platform.unpaired.clear()
        edge.sends(1)


def test_a_camera_that_hangs_restarts_the_process_instead_of_wiping_under_a_running_thread(edge):
    edge.credentials(1)
    with edge.running() as thread:
        edge.sends(1)
        edge.hang.set()
        edge.credentials(2)
        wait(lambda: edge.restarts == 1, "no restart")
        thread.join(5)
        assert not edge.events("data_wiped")  # the restarted container does it, without the seal
    assert not (edge.state / "seal.json").exists()


def test_a_wipe_that_fails_is_a_fault_and_nothing_starts(edge, monkeypatch):
    edge.credentials(1)
    with edge.running():
        edge.sends(1)
    sessions = len(edge.events("session_starting"))
    edge.credentials(2)
    with monkeypatch.context() as m:
        m.setattr("shutil.rmtree", lambda path: (_ for _ in ()).throw(OSError("busy")))
        with edge.running():
            wait(lambda: edge.events("wipe_failed"), "the wipe did not fail")
            time.sleep(0.5)
            assert len(edge.events("session_starting")) == sessions
            assert "wipe_failed" in {e["code"] for e in edge.events("fault_raised")}
            m.undo()
            wait(lambda: edge.events("data_wiped"), "not repeated")


def test_a_frame_loop_that_cannot_start_is_a_fault(edge, monkeypatch, tmp_path):
    (tmp_path / "no-frames").mkdir()
    monkeypatch.setenv("REPLAY_DIR", str(tmp_path / "no-frames"))
    edge.credentials(1)
    with edge.running():
        wait(lambda: [e for e in edge.events("fault_raised") if e["code"] == "frame_loop_failed"], "no fault")


def test_the_run_switch_stops_the_plates_and_the_track_of_the_real_session(edge, monkeypatch):
    shared = []

    def keep(*args):
        shared.append(session.Shared(*args))
        return shared[-1]

    monkeypatch.setattr(main, "Shared", keep)
    edge.credentials(1)
    tracks = []
    request = edge.platform.request

    def recording(method, url, headers=None, body=None):
        if url.endswith("/ingest/device-locations") and not edge.platform.offline:
            tracks.extend(body["locations"])
        return request(method, url, headers, body)

    edge.platform.request = recording
    with edge.running():
        edge.sends(1)
        wait(lambda: tracks, "no track")
        shared[0].hold.toggle()
        time.sleep(2.5)  # a batch leaves after 1 s: what was collected before has gone
        plates, points = len(edge.platform.plates), len(tracks)
        time.sleep(2.5)
        assert (len(edge.platform.plates), len(tracks)) == (plates, points)
        shared[0].hold.toggle()
        edge.sends(1)
        wait(lambda: len(tracks) > points, "the track does not go on")
