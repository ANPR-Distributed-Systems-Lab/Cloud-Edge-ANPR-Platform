"""The identity of the device: the binding and its seal, the wipe, what ends a run, and how one gets confirmed."""
import json
import threading

import pytest
from fakes import FakeApi, response
from samples import DEVICE_ID, configuration_document, detection_event

from common import fault_catalog as kinds
from common.faults import FaultBoard
from detection.cloud.alert_poll import AlertPoller
from detection.cloud.config_poll import ConfigPoller
from detection.config.store import ConfigurationStore
from detection.delivery.queues import Queues
from detection.identity.confirmation import LASTING_SECONDS, PACE_MAX_SECONDS, Confirmation, Pace
from detection.identity.credentials import Binding, Credentials
from detection.identity.seal import SealStore
from detection.identity.tenure import CONFIRMED, CREDENTIALS_CHANGED, Tenure
from detection.identity.watch import RunWatch
from detection.identity.wipe import CollectedData
from detection.rules.alerts import AlertWatch

ACCOUNT = Credentials("rpi-01", "secret-pw")
BINDING = Binding("https://api", "eu-central-1", "client", ACCOUNT)
NO_OWNER = response(403, {"code": "DEVICE_NOT_PAIRED"})
ALERTS = response(200, {"items": [], "page": {}}, {"ETag": '"1"'})


# --- credentials -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("content", ["", "{", "[]", "null", '{"username": "rpi-01"}', '{"username": 1, "password": 2}',
                                     '{"username": "", "password": "x"}', '{"username": "x", "password": null}'])
def test_an_unusable_file_gives_no_credentials(tmp_path, content):
    (tmp_path / "c.json").write_text(content)
    assert Credentials.load(tmp_path / "c.json") is None


def test_the_file_is_read_and_the_password_stays_out_of_every_text(tmp_path):
    assert Credentials.load(tmp_path / "missing.json") is None
    (tmp_path / "c.json").write_text(json.dumps({"username": "rpi-01", "password": "secret-pw"}))
    assert Credentials.load(tmp_path / "c.json") == ACCOUNT
    assert "secret-pw" not in repr(ACCOUNT) + str(BINDING)


@pytest.mark.parametrize("other", [
    Binding("https://other", "eu-central-1", "client", ACCOUNT), Binding("https://api", "us-east-1", "client", ACCOUNT),
    Binding("https://api", "eu-central-1", "other", ACCOUNT), Binding("https://api", "eu-central-1", "client", None),
    Binding("https://api", "eu-central-1", "client", Credentials("rpi-02", "secret-pw")),
    Binding("https://api", "eu-central-1", "client", Credentials("rpi-01", "other"))])
def test_every_part_of_the_binding_counts(tmp_path, other):
    seals = SealStore(tmp_path)
    seals.confirm(DEVICE_ID, BINDING)
    assert SealStore(tmp_path).matching(BINDING).device_id == DEVICE_ID
    assert SealStore(tmp_path).matching(other) is None


# --- seal --------------------------------------------------------------------------------------------------------

def test_the_seal_holds_neither_the_password_nor_the_same_text_twice(tmp_path):
    SealStore(tmp_path / "a").confirm(DEVICE_ID, BINDING)
    SealStore(tmp_path / "b").confirm(DEVICE_ID, BINDING)
    a, b = ((tmp_path / d / "seal.json").read_text() for d in "ab")
    assert "secret-pw" not in a and json.loads(a)["fingerprint"] != json.loads(b)["fingerprint"]


@pytest.mark.parametrize("content", ["", "{", "[]", "null", "7", '{"device_id": 1, "salt": "zz", "fingerprint": null}',
                                     '{"device_id": "x", "salt": 5, "fingerprint": "00"}',
                                     '{"device_id": "x", "salt": "00", "fingerprint": "00"}'])
def test_a_damaged_seal_is_no_seal(tmp_path, content):
    (tmp_path / "seal.json").write_text(content)
    assert SealStore(tmp_path).matching(BINDING) is None


def test_a_seal_that_cannot_be_deleted_is_not_trusted_until_the_next_confirmation(tmp_path, monkeypatch):
    seals = SealStore(tmp_path)
    seals.confirm(DEVICE_ID, BINDING)

    def read_only(*args, **kwargs):
        raise OSError("read-only file system")

    monkeypatch.setattr("pathlib.Path.unlink", read_only)
    seals.remove()
    assert seals.path.exists() and seals.matching(BINDING) is None
    seals.confirm(DEVICE_ID, BINDING)
    assert seals.matching(BINDING) is not None


# --- wipe --------------------------------------------------------------------------------------------------------

def collected(tmp_path):
    data = CollectedData(tmp_path / "outbox", tmp_path / "frames", tmp_path / "device-config.json")
    queues = Queues.open(data.outbox)
    queues.detections.add([detection_event(n, 1_800_000_000.0, plate="WX98765") for n in range(50)])
    queues.detections.quarantine([queues.detections.oldest(1)[0].row_id], 400, "X")
    queues.close()
    data.frames.mkdir()
    (data.frames / "f1.jpg").write_bytes(b"jpeg")
    (data.frames / "f2.jpg.part").write_bytes(b"jpeg")
    data.configuration.write_text("{}")
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "model.onnx").write_bytes(b"onnx")
    (tmp_path / "device-credentials.json").write_text("{}")
    return data


def test_a_wipe_leaves_no_trace_of_a_plate_and_keeps_the_models_and_the_credentials(tmp_path, capsys):
    data = collected(tmp_path)
    assert data.wipe("other_device") and not data.exists()
    left = sorted(p.name for p in tmp_path.rglob("*") if p.is_file())
    assert left == ["device-credentials.json", "model.onnx"]
    event = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert (event["event"], event["detections"], event["photo_files"]) == ("data_wiped", 50, 2)


def test_a_wipe_with_nothing_to_delete_says_nothing(tmp_path, capsys):
    data = CollectedData(tmp_path / "outbox", tmp_path / "frames", tmp_path / "device-config.json")
    assert data.wipe("not_confirmed")
    Queues.open(data.outbox).close()
    assert data.wipe("not_confirmed") and not data.exists() and "data_wiped" not in capsys.readouterr().out


def test_a_damaged_database_is_deleted_all_the_same(tmp_path):
    data = collected(tmp_path)
    (data.outbox / "detections.sqlite3").write_bytes(b"not a database")
    assert data.wipe("other_device") and not data.exists()


def test_a_wipe_that_fails_says_so_and_can_be_repeated(tmp_path, monkeypatch):
    data = collected(tmp_path)
    with monkeypatch.context() as m:
        m.setattr("shutil.rmtree", lambda path: (_ for _ in ()).throw(OSError("busy")))
        assert data.wipe("other_device") is False
    assert data.exists() and data.wipe("other_device") and not data.exists()


# --- what ends a run ---------------------------------------------------------------------------------------------

def tenure(tmp_path, confirmed=True, unchanged=lambda: True):
    seals = SealStore(tmp_path)
    seals.confirm(DEVICE_ID, BINDING)
    return Tenure(seals, threading.Event(), confirmed, unchanged)


@pytest.mark.parametrize("fault", [kinds.NO_OWNER, kinds.DEVICE_NOT_FOUND, kinds.NOT_DEVICE_TOKEN,
                                   kinds.SIGN_IN_REFUSED, kinds.NO_CREDENTIALS, kinds.OTHER_DEVICE])
def test_what_proves_the_identity_wrong_ends_the_run_and_takes_the_seal_first(tmp_path, fault):
    t = tenure(tmp_path)
    t.on_account_fault(fault)
    assert t.ended == fault.code and t.stop.is_set() and not t.open() and not t.seals.path.exists()


@pytest.mark.parametrize("fault", [kinds.TOKEN_REFUSED, kinds.ACCESS_DENIED])
def test_what_proves_nothing_keeps_the_run(tmp_path, fault):
    t = tenure(tmp_path)
    t.on_account_fault(fault)
    assert t.ended is None and t.open() and t.seals.path.exists()


def test_an_unconfirmed_run_ends_only_by_being_confirmed_or_replaced(tmp_path):
    t = tenure(tmp_path, confirmed=False)
    t.on_account_fault(kinds.NO_OWNER)
    assert t.ended is None
    t.end(CONFIRMED)
    assert t.stop.is_set() and t.seals.path.exists()  # the seal was just written


def test_a_changed_file_closes_the_run_at_once_and_ends_it_when_it_shows_twice(tmp_path):
    same = [True]
    t = tenure(tmp_path, unchanged=lambda: same[0])
    watch = RunWatch(t)
    same[0] = False
    assert not t.open() and t.ended is None
    watch.check()
    same[0] = True
    watch.check()  # a copy in place: back to the same content
    same[0] = False
    watch.check()
    assert t.ended is None
    watch.check()
    assert t.ended == CREDENTIALS_CHANGED


def test_nothing_is_stored_while_the_run_is_closed(tmp_path):
    open_ = [True]
    queues = Queues.open(tmp_path / "outbox", lambda: open_[0])
    assert queues.detections.add([detection_event(1, 1_800_000_000.0)]) is True
    open_[0] = False
    assert queues.detections.add([detection_event(2, 1_800_000_000.0)]) is False
    assert queues.detections.pending() == 1


# --- getting confirmed -------------------------------------------------------------------------------------------


def confirmation(tmp_path, *answers, owner_required=False, accepts=lambda c: True):
    api, faults, seals = FakeApi(*answers), FaultBoard(), SealStore(tmp_path)
    store = ConfigurationStore(tmp_path / "config", accepts)
    t = Tenure(seals, threading.Event(), confirmed=False)
    return Confirmation(t, seals, BINDING, ConfigPoller(api, "config", store, faults),
                        AlertPoller(api, "alerts", AlertWatch(), store, faults), faults, 0.0, owner_required)


CONFIG = response(200, configuration_document(), {"ETag": '"1"'})


@pytest.mark.parametrize(("answers", "owner_required", "confirmed"), [
    ((CONFIG, ALERTS), False, True),
    ((CONFIG, response(500)), False, True),  # operations-service cannot be asked: the configuration is enough
    ((CONFIG, response(500)), True, False),  # unless it said before that the device has no owner
    ((CONFIG, ALERTS), True, True),
    ((CONFIG, NO_OWNER), False, False),
    ((response(304),), False, False),  # a 304 to a request without an ETag confirms nothing
    ((response(503),), False, False),
    ((response(404, {"code": "DEVICE_NOT_FOUND"}),), False, False),
    ((response(200, {"deviceId": "x"}),), False, False)])
def test_only_the_whole_chain_confirms(tmp_path, answers, owner_required, confirmed):
    c = confirmation(tmp_path, *answers, owner_required=owner_required)
    c.attempt()
    assert (c.tenure.ended == CONFIRMED) is confirmed
    assert (c.seals.matching(BINDING) is not None) is confirmed


def test_the_configuration_of_another_device_confirms_nothing(tmp_path):
    c = confirmation(tmp_path, CONFIG, accepts=lambda configuration: False)
    c.attempt()
    assert c.tenure.ended is None and c.seals.matching(BINDING) is None and c.config.store.current is None


def test_a_seal_that_cannot_be_written_confirms_nothing(tmp_path, monkeypatch):
    c = confirmation(tmp_path, CONFIG, ALERTS)
    monkeypatch.setattr("detection.identity.seal.write_json_atomic",
                        lambda *a: (_ for _ in ()).throw(OSError("no space left")))
    with pytest.raises(OSError):
        c.attempt()
    assert c.tenure.ended is None


def test_false_starts_are_repeated_ever_more_slowly():
    now = [0.0]
    pace = Pace(lambda: now[0])
    delays = []
    for _ in range(8):
        pace.started()
        now[0] += 5
        pace.ended("no_owner", confirmed=True)
        delays.append(pace.delay)
        pace.started()
        pace.ended(CONFIRMED, confirmed=False)  # the confirmation in between changes nothing
    assert delays == [10, 20, 40, 80, 160, 320, 600, 600] and delays[-1] == PACE_MAX_SECONDS
    pace.started()
    now[0] += LASTING_SECONDS
    pace.ended("device_not_found", confirmed=True)
    assert pace.delay == 10
    pace.ended(CREDENTIALS_CHANGED, confirmed=True)  # someone is working on it: no waiting
    assert pace.delay == 0
