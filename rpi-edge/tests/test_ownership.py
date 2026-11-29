"""The device deletes what it keeps for its owner once it is sure it has none, and only then."""
from datetime import UTC, datetime

import pytest
from fakes import FakeHttp, response
from samples import DEVICE_ID, configuration, configuration_document, detection_event

from common import fault_catalog as kinds
from common.faults import FaultBoard
from detection.cloud.api import Api
from detection.config.store import ConfigurationStore
from detection.contract.alerts import Alert, AlertList
from detection.delivery.photos import FrameSaver
from detection.delivery.queues import Queues
from detection.delivery.uploads import ImageJob
from detection.ownership import Ownership
from detection.rules.alerts import AlertWatch

BASE = "https://abc.execute-api.eu-central-1.amazonaws.com"
OTHER_DEVICE = "0b6f2a9c-0000-4000-8000-000000000001"
ALERT = Alert("0192f3a4-7c1e-7000-b5c3-1d2e3f4a5b6c", "WA12345", None)


class FixedConfiguration:
    current = configuration()


class Device:
    """The outbox, the photos and the alert list of a device with something in each."""

    def __init__(self, tmp_path):
        self.queues = Queues.open(tmp_path / "outbox")
        self.photos = FrameSaver(tmp_path / "frames", self.queues.images, FixedConfiguration())
        self.alerts = AlertWatch()
        self.ownership = Ownership(tmp_path / "outbox", self.queues, self.photos, self.alerts)
        self.fill()

    def fill(self):
        self.queues.detections.add([detection_event(1), detection_event(2)])
        photo = self.photos.directory / "f1.jpg"
        photo.write_bytes(b"jpeg")
        self.queues.images.add([ImageJob("f1", datetime(2026, 11, 28, tzinfo=UTC), photo)])
        self.alerts.replace(AlertList((ALERT,)), '"1"')

    def kept(self) -> bool:
        return self.queues.detections.pending() > 0

    def empty(self) -> bool:
        return (all(q.pending() == 0 and q.quarantined() == 0 for q in self.queues.all())
                and not any(self.photos.directory.iterdir()) and not self.alerts.loaded)


@pytest.fixture
def device(tmp_path):
    return Device(tmp_path)


@pytest.mark.parametrize("fault", [kinds.NO_OWNER, kinds.DEVICE_NOT_FOUND])
def test_no_owner_deletes_everything_kept_for_one(device, fault, capsys):
    device.queues.detections.quarantine([q.row_id for q in device.queues.detections.oldest(1)], 400, "X")
    device.ownership.on_account_fault(fault)
    assert device.empty()
    assert '"outbox_discarded"' in capsys.readouterr().out


@pytest.mark.parametrize("fault", [kinds.SIGN_IN_REFUSED, kinds.NO_CREDENTIALS, kinds.TOKEN_REFUSED,
                                   kinds.NOT_DEVICE_TOKEN])
def test_an_owner_that_cannot_be_confirmed_only_costs_the_alert_list(device, fault):
    device.ownership.on_account_fault(fault)
    assert device.kept() and any(device.photos.directory.iterdir()) and not device.alerts.loaded


def test_a_device_unpaired_for_good_logs_only_what_it_deletes(device, capsys):
    device.ownership.on_account_fault(kinds.NO_OWNER)
    device.ownership.on_account_fault(kinds.NO_OWNER)  # the next poll finds nothing new
    assert capsys.readouterr().out.count('"outbox_discarded"') == 1
    device.fill()
    device.ownership.on_account_fault(kinds.NO_OWNER)
    assert device.empty()


def test_the_first_configuration_records_the_device_and_the_same_one_keeps_everything(device, tmp_path):
    store = ConfigurationStore(tmp_path / "config")
    store.subscribe(device.ownership.on_configuration)
    store.apply(configuration_document(), '"1"')
    store.apply(configuration_document(plateCooldownSeconds=7), '"2"')  # a change, same device
    assert device.kept() and device.alerts.loaded


def test_a_configuration_of_another_device_deletes_everything_once(device, tmp_path):
    device.ownership.on_configuration(configuration())
    device.ownership.on_configuration(configuration(deviceId=OTHER_DEVICE))
    assert device.empty()
    device.fill()
    device.ownership.on_configuration(configuration(deviceId=OTHER_DEVICE))  # the new device from now on
    assert device.kept()


def test_the_device_is_remembered_across_restarts(device, tmp_path):
    device.ownership.on_configuration(configuration())
    restarted = Ownership(tmp_path / "outbox", device.queues, device.photos, device.alerts)
    restarted.on_configuration(configuration(deviceId=OTHER_DEVICE))
    assert device.empty()


def test_a_subscriber_hears_of_the_cached_configuration_at_once(tmp_path):
    store = ConfigurationStore(tmp_path)
    store.apply(configuration_document(), '"1"')
    seen = []
    ConfigurationStore(tmp_path).subscribe(lambda c: seen.append(c.device_id))
    assert seen == [DEVICE_ID]


@pytest.mark.parametrize(("answer", "deletes"), [
    (response(403, {"code": "DEVICE_NOT_PAIRED"}), True),
    (response(404, {"code": "DEVICE_NOT_FOUND"}), True),
    (response(403, {"code": "FORBIDDEN"}), False),
    (response(404, {"code": "NOT_FOUND"}), False),  # no such route: a wrong URL, not a deleted device
    (response(500), False),
    (response(503), False),
    (response(409, {"code": "MODEL_NOT_PUBLISHED"}), False)])
def test_only_the_answers_that_prove_there_is_no_owner_delete(device, answer, deletes):
    api = Api(FakeHttp(answer), None, BASE, FaultBoard(), on_account_fault=device.ownership.on_account_fault)
    api.request("GET", BASE + "/api/v1/alerts", trace_id="t")
    assert device.empty() is deletes and device.kept() is not deletes
