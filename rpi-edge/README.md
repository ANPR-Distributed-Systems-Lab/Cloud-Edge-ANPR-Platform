# rpi-edge

Code of the edge node, a Raspberry Pi 5 with the IMX477 camera, in one Docker image with two modes:

| Mode | What it does | Document |
|---|---|---|
| `collection` | Records full-resolution frames to a USB stick, controlled from a browser: the training data of ml-models | [DATA_COLLECTION.md](DATA_COLLECTION.md) |
| `detection` | Reads plates (detector + OCR on the Pi), buffers them and sends them to the platform in batches | [DETECTION.md](DETECTION.md) |

Setting up the Pi and the `rpi` Docker context: [RASPBERRY_PI_SETUP.md](RASPBERRY_PI_SETUP.md).
What the LEDs, the buzzer and the LCD of both modes show, and every fault: [INDICATORS.md](INDICATORS.md).

## Deploying to the Pi

Run everything in PowerShell from `rpi-edge/`. `--context rpi` sends each command to the Pi. The image is built there,
so the Pi needs internet access.

### Settings (`.env`)

```powershell
Copy-Item .env.example .env    # first time only
```

| Setting | Value | Other values |
|---|---|---|
| `EDGE_MODE` | `detection` | `collection`: start in the data collection mode |
| `API_BASE_URL` | `terraform output api_endpoint` in `infrastructure/envs/dev` | `http://localhost:8100`: [without AWS](#the-detection-mode-without-aws) |
| `COGNITO_REGION` | `eu-central-1` | empty: no sign-in (without AWS) |
| `COGNITO_CLIENT_ID` | `device` of `terraform output user_pool_client_ids` | empty: no sign-in (without AWS) |
| `GPS_DEVICE` | `/dev/ttyAMA0` | empty, with `GPS_FIXED_LOCATION=52.2297,21.0122`: a fixed position |

`API_BASE_URL` and `COGNITO_CLIENT_ID` change only when Terraform creates the environment again. To read them, from the
repository root:

```powershell
terraform -chdir=infrastructure/envs/dev output -raw api_endpoint
terraform -chdir=infrastructure/envs/dev output -json user_pool_client_ids   # "device"
```

### What do you want to do?

**New code or a changed `.env`**, same device:

```powershell
docker --context rpi compose up -d --build
```

**First start, or a new device account.** The device is created with
[create_device.py](../infrastructure/scripts/README.md), which writes its credentials to a file. The order matters when
the Pi still runs an older version: the code first, then the credentials.

```powershell
docker --context rpi compose down
docker --context rpi compose create --build
docker --context rpi compose cp C:\secrets\rpi-01.json rpi-edge:/config/device-credentials.json
docker --context rpi compose up -d
Remove-Item C:\secrets\rpi-01.json
```

The data of the previous account is deleted by itself, nothing has to be cleaned first. On a Pi that already runs the
current code the `cp` alone is enough: it notices the new file within seconds.

**Start, stop, restart, logs:**

```powershell
docker --context rpi compose up -d
docker --context rpi compose stop
docker --context rpi compose restart
docker --context rpi compose logs -f --tail 50
```

### Cleaning

Stop the container first, start it again afterwards. **What is deleted cannot be recovered.**

```powershell
docker --context rpi compose stop
```

| | Unsent data, photos | Cached configuration | Models | Credentials | Collection settings |
|---|---|---|---|---|---|
| A. detection data | deleted | deleted | kept | kept | kept |
| B. detection data and models | deleted | deleted | deleted | kept | kept |
| C. everything | deleted | deleted | deleted | deleted | deleted |

A. The detection data (the usual choice):

```powershell
docker --context rpi run --rm -v rpi-edge_rpi-edge-state:/state -v rpi-edge_rpi-edge-config:/config alpine sh -c "rm -rf /state/outbox /state/frames /state/seal.json /config/device-config.json"
```

B. The models too; they are downloaded again at the next start:

```powershell
docker --context rpi run --rm -v rpi-edge_rpi-edge-state:/state -v rpi-edge_rpi-edge-config:/config alpine sh -c "rm -rf /state/outbox /state/frames /state/seal.json /state/models /config/device-config.json"
```

C. Everything; continue with "First start, or a new device account":

```powershell
docker --context rpi compose down
docker --context rpi volume rm rpi-edge_rpi-edge-state rpi-edge_rpi-edge-config
```

See what is left:

```powershell
docker --context rpi run --rm -v rpi-edge_rpi-edge-state:/state -v rpi-edge_rpi-edge-config:/config alpine ls -A /state /config
```

### Did it work?

The log of a good first start, in this order: `session_starting` (`confirmed: false`), `cognito_signed_in`,
`identity_confirmed`, `session_starting` (`confirmed: true`), `camera_started`, and `detection_summary` every 30 s. A
restart with the same account begins at `confirmed: true`.

| On the LCD or the FAULTS page | Cause |
|---|---|
| `CONFIRMING DEVICE` | nothing is collected until the account is confirmed; the FAULTS page has the reason |
| `sign-in refused` | wrong account or password, or the wrong `COGNITO_CLIENT_ID` |
| `no credentials` | `/config/device-credentials.json` is missing or damaged |
| `device not found` | the device was deleted: create it again |
| `device has no owner` | operations-service does not have the pairing yet: wait a moment |
| `WAITING FOR MODELS` | the models are being downloaded, or not published |

Every other fault: [INDICATORS.md](INDICATORS.md).

`Could not resolve hostname anpr-rpi.local` from a command: the PC lost the name of the Pi for a moment (mDNS). Nothing is
wrong with the Pi; check with `docker --context rpi ps` and repeat the command.

## Choosing the mode

The mode is set with `EDGE_MODE` in `rpi-edge/.env` ([settings](#settings-env)) on the machine you run `docker compose`
from.

Both modes are the same service: `EDGE_MODE` is the mode the container starts in (`detection` without a `.env`).
**Holding the run switch (GPIO22) for 2 s** switches to the other mode without touching the container: `main.py`
stops the running mode completely (camera, threads, web server) before it starts the other one, so the two never run
at once. After a restart the container starts in `EDGE_MODE` again. `docker compose logs -f` shows the JSON logs of
whichever mode runs (`mode_started`, `mode_switched`).

`main.py` opens the peripherals once and runs `collection.main.run` or `detection.main.run`. Both modes keep their
state in Docker volumes, so a mode switch or a rebuild loses nothing: `rpi-edge-config` (`/config`: the settings of both modes, the
device credentials, the copy of the device configuration) and `rpi-edge-state` (`/state`: the unsent
data, the seal of the confirmed account and the model cache of the detection mode).

## Layout

```
main.py             entry point: runs one mode at a time, EDGE_MODE first, switched by a long press
common/             shared by both modes: JSON logs, atomic JSON files, auto exposure, the sensor limits, Pi health,
                    the peripherals (LCD, buzzer, LEDs, tact switches), the LCD pages and the faults
collection/         the data collection mode (web UI in collection/ui/)
detection/          the detection mode: contract/, config/, gps/, vision/, rules/, delivery/, cloud/ (DETECTION.md, section 2)
tests/              unit tests (pytest), no camera, network or GPU
tools/              development tools: dev_cloud.py (the platform without AWS), stress_test.py (power supply test),
                    wiring_check.py (LEDs, buzzer and switches, one by one)
```

## Development

Code runs in the container on the Pi (it needs the camera); everything else is tested on the PC.

```bash
uv sync                 # Windows: set UV_CACHE_DIR to a disk with space first
uv run pytest
```

The tests use synthetic data only: no frames or plate texts. HTTP is replaced by a scripted fake (`tests/fakes.py`),
so the AWS paths (Cognito, ingest, device-management) are tested without AWS. The outbox tests use a real SQLite file
in a temporary directory, which is embedded and takes milliseconds. The tests also run on the Pi, inside the image,
which matters for `tests/vision/test_preprocess.py` (the preprocessing must give the pixels of ml-models there too,
within the ARM tolerance described in DETECTION.md, section 2):

```bash
docker compose run --rm --no-deps rpi-edge sh -c "uv pip install -q --python /opt/venv/bin/python pytest && /opt/venv/bin/python -m pytest -q -p no:cacheprovider tests"
```

`docker compose up --watch` syncs code changes into the running container and restarts it; dependency or Dockerfile
changes rebuild the image.

### The detection mode without AWS

`tools/dev_cloud.py` stands in for the platform: it serves the device configuration from
`tools/dev-device-config.json` (the defaults of device-management for this Pi; edit it to change thresholds,
flips or model versions, the Pi picks the change up at its next poll), the models from a directory laid out like
the models bucket, and accepts the batches of detections (printing counts, never plates). Run it on the PC and
reach it from the Pi through an SSH tunnel, so the Pi needs nothing installed and no firewall rule changes:

```bash
uv run python tools/dev_cloud.py <models-dir>     # port 8100; <models-dir>/detector/v2/model.onnx, ocr/v3/model.onnx, ocr/v3/plate_config.yaml
ssh -N -R 8100:127.0.0.1:8100 kamiljach@anpr-rpi.local
```

(`127.0.0.1`, not `localhost`: Windows' ssh tries `::1` first, and the server listens on IPv4 only.)

and in `.env`:

```
EDGE_MODE=detection
API_BASE_URL=http://localhost:8100
```

The container uses the host network, so `localhost` on the Pi is the end of the tunnel. The configuration and the
models are kept on the Pi, so it keeps detecting without the PC; the stand-in only has to be reachable when
batches go out (they wait in the outbox otherwise). `dev_cloud.py --ingest-status 503` (or `400`) shows the
retries (or the quarantine). It also takes locations, metrics and photos (`--uploads <dir>` keeps the photos, which
show plates: keep that folder outside the repository), and refuses a batch that breaks the main rules of the ingest
contracts, with `fields[]` as the platform does, so a mistake shows before AWS. `--alerts <file>` serves an alert list (a JSON array of alerts in the shape of
operations-service; it holds plates, so keep it outside the repository). The stand-in is for development only: against AWS, `API_BASE_URL` is the API Gateway
and the Cognito settings are filled in (`.env.example`).

### Replaying frames

`REPLAY_DIR` makes the detection mode read recorded JPEGs (e.g. a session of the collection mode, in name order,
looping) instead of the camera; everything after the camera is the same. It is how the mode is tested at the desk.
The directory must be inside the container, e.g. a session on the USB stick, mounted read-only by a one-off
container (on the Pi, with the service stopped so that only one process analyses):

```bash
docker run --rm --privileged --network host -v /dev:/dev \
  -v rpi-edge_rpi-edge-state:/state -e EDGE_MODE=detection \
  -e STATE_DIR=/state/replay -e CONFIG_DIR=/state/replay/config \
  -e API_BASE_URL=http://localhost:8100 -e GPS_FIXED_LOCATION=52.229676,21.012229 \
  -e REPLAY_DIR=/mnt/usb/rpi-edge/<session> --entrypoint sh rpi-edge-rpi-edge \
  -c 'mkdir -p /mnt/usb && mount -o ro /dev/sda1 /mnt/usb && exec /opt/venv/bin/python main.py'
```

`CONFIG_DIR` keeps the replay apart from the device: without a seal of its own it would delete the cached
configuration of the device. Delete `/state/replay` afterwards: its outbox holds plate texts.
