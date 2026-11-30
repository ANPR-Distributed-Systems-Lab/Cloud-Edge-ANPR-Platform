import json
import threading

import pytest
from samples import configuration_document

from detection.config.store import CACHE_FILE, ConfigurationStore, OtherDeviceConfiguration
from detection.contract.parsing import ContractError


def test_a_device_without_a_configuration_has_none(tmp_path):
    store = ConfigurationStore(tmp_path)
    assert store.current is None and store.etag is None
    stop = threading.Event()
    stop.set()
    assert store.wait_until_configured(stop) is None


def test_a_configuration_from_the_cloud_is_applied_and_kept_for_the_next_start(tmp_path):
    store = ConfigurationStore(tmp_path)
    assert store.apply(configuration_document(), '"3"') is True
    assert store.current.ml.ocr_min_confidence == 0.80
    assert store.wait_until_configured(threading.Event()) == store.current

    restarted = ConfigurationStore(tmp_path)
    assert restarted.current == store.current
    assert restarted.etag is None  # the first poll of a run fetches the configuration whole
    kept = restarted.current
    assert restarted.apply(configuration_document(), '"3"') is False  # the same again: no change
    assert restarted.current is kept  # unchanged object, so the frame loop does not re-apply the camera
    assert restarted.apply(configuration_document(ml={"ocrMinConfidence": 0.9}), '"4"') is True
    assert restarted.current is not kept


def test_a_configuration_outside_the_contract_is_refused_and_the_current_one_stays(tmp_path):
    store = ConfigurationStore(tmp_path)
    store.apply(configuration_document(), '"3"')
    with pytest.raises(ContractError):
        store.apply(configuration_document(ml={"ocrMinConfidence": 7}), '"4"')
    assert store.current.ml.ocr_min_confidence == 0.80 and store.etag == '"3"'


def test_a_configuration_of_another_device_is_neither_stored_nor_used(tmp_path):
    ConfigurationStore(tmp_path).apply(configuration_document(), '"1"')
    other = ConfigurationStore(tmp_path, lambda c: False)
    assert other.current is None  # not from the copy
    before = (tmp_path / CACHE_FILE).read_text()
    with pytest.raises(OtherDeviceConfiguration):
        other.apply(configuration_document(plateCooldownSeconds=7), '"2"')
    assert other.current is None and other.etag is None and (tmp_path / CACHE_FILE).read_text() == before


def test_an_unusable_copy_is_ignored(tmp_path):
    (tmp_path / CACHE_FILE).write_text(json.dumps({"etag": '"1"', "configuration": {"version": 1}}))
    assert ConfigurationStore(tmp_path).current is None
    (tmp_path / CACHE_FILE).write_text("{not json")
    assert ConfigurationStore(tmp_path).current is None
