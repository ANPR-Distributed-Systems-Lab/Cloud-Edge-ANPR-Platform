# Scripts

Python tools for working with the deployed `dev` environment. Every example below is run from the repository root
in PowerShell. Each script also explains itself: `python <script> --help`, and its docstring.

## Before the first run

```powershell
pip install -r infrastructure/scripts/requirements.txt   # boto3
aws sso login --profile dev                               # the AWS session, repeat when it expires
```

- Scripts in `identity/` read the ids and URLs from the Terraform outputs, so `terraform` must be on the PATH.
- `environment/db_tunnel.py` also needs the Session Manager plugin: `winget install Amazon.SessionManagerPlugin`.
- `--profile dev` can be left out when `$env:AWS_PROFILE = "dev"` is set.

## Layout

| Folder | What it is for |
|---|---|
| `environment/` | Switching the environment on and off, emptying its data, reaching its database |
| `identity/` | Accounts of people and devices, and checks that use them (`api_client.py` is their shared helper) |
| `tests/` | pytest tests of all of the above, with AWS and the API replaced by stubs |

## environment/

The three workflows run these scripts in CI (`Start environment`, `Stop environment`, `Reset environment`);
locally the same code runs against whatever the AWS session points at.

### environment_power.py: start, stop and look at the environment

Switches the RDS databases, the database access host (EC2) and the ECS services. Safe to run again: whatever is
already in the wanted state is left alone. `--dry-run` only prints what would change.

```powershell
$env:ECS_CLUSTER = "anpr-dev"; $env:RDS_NAME_PREFIX = "anpr-dev"   # or --cluster / --db-prefix

python infrastructure/scripts/environment/environment_power.py status
python infrastructure/scripts/environment/environment_power.py start --dry-run
python infrastructure/scripts/environment/environment_power.py stop
```

### environment_reset.py: empty the data, keep the infrastructure

Empties the operations database, the DynamoDB tables, the storage bucket, **every Cognito user** and the SQS
queues; the models bucket is not touched. Without `--confirm` it only prints what would be deleted. The environment
must be running.

```powershell
python infrastructure/scripts/environment/environment_reset.py --prefix anpr-dev                      # dry run
python infrastructure/scripts/environment/environment_reset.py --prefix anpr-dev --confirm anpr-dev   # deletes
```

Afterwards create your account again with `identity/create_user.py`, the device with `identity/create_device.py`, and put
its [credentials on the Pi](#putting-the-credentials-on-the-pi): the reset deletes the account of the device too.

### db_tunnel.py: reach the private database from this computer

Opens a port-forwarding session through the database access host (SSM, no SSH) and prints the connection details.
Keep the window open, Ctrl+C closes the tunnel. In pgAdmin or psql use the host `127.0.0.1` (not `localhost`),
port `5433`, database `operations`.

```powershell
python infrastructure/scripts/environment/db_tunnel.py --profile dev
```

The password is read with the command the script prints (`aws ssm get-parameter --with-decryption ...`).

## identity/

People and devices live in the Cognito user pool of the environment (`docs/identity-and-access.md`).

### create_user.py: create the account of a person

Asks for the password twice (it has to meet the policy of the pool).

```powershell
python infrastructure/scripts/identity/create_user.py kamil --profile dev
```

It prints the account id (Cognito `sub`).

### create_device.py: pair an edge device with a person, or delete it

Writes the generated credentials to `--out`, which must be **outside** the repository.

```powershell
python infrastructure/scripts/identity/create_device.py --person-username kamil --out C:\secrets\rpi-01.json --profile dev
python infrastructure/scripts/identity/create_device.py --delete <deviceId> --profile dev
```

An existing file is only replaced with `--force`.

#### Putting the credentials on the Pi

The device reads them from `/config/device-credentials.json`, in the volume `rpi-edge_rpi-edge-config` on the Pi. Run the
commands from `rpi-edge/`; `--context rpi` sends them to the Pi.

**The Pi already runs the current code and its `.env` is right:** copy the file, nothing else. The device notices it
within seconds, deletes the data of the previous account by itself and needs no restart.

```powershell
cd G:\repos\Cloud-Edge-ANPR-Platform\rpi-edge
docker --context rpi compose cp C:\secrets\rpi-01.json rpi-edge:/config/device-credentials.json
```

**The Pi runs older code, has no container yet, or the environment was rebuilt:** follow
[Deploying to the Pi](../../rpi-edge/README.md#deploying-to-the-pi), "First start, or a new device account". Older code can
send the unsent data of the previous account to the new one, so it must be replaced before the file is copied.

After a reset of the data (`environment_reset.py`) `API_BASE_URL` and `COGNITO_CLIENT_ID` stay the same; after Terraform has
created the environment again, take them from here (from the repository root):

```powershell
terraform -chdir=infrastructure/envs/dev output -raw api_endpoint
terraform -chdir=infrastructure/envs/dev output -json user_pool_client_ids   # "device"
```

Check that the file is there without printing it (it holds the password), then delete the local copy:

```powershell
docker --context rpi run --rm -v rpi-edge_rpi-edge-config:/config alpine ls -l /config/device-credentials.json
Remove-Item C:\secrets\rpi-01.json
```

The log must show `identity_confirmed` (`docker --context rpi compose logs -f`).

### check_platform.py: see what the platform shows the owner of a device

Signs in as the person (password from `$env:CHECK_PLATFORM_PASSWORD` or asked for) and reads the device, the latest
detections or the alerts. Plate numbers are masked unless `--show-plates` is given. The `dev` web client does not
allow password sign-in, so add `--admin-auth` there.

```powershell
python infrastructure/scripts/identity/check_platform.py --username kamil --admin-auth --profile dev device
python infrastructure/scripts/identity/check_platform.py --username kamil --admin-auth --profile dev detections --limit 10
python infrastructure/scripts/identity/check_platform.py --username kamil --admin-auth --profile dev alert --list
```

## Tests

```powershell
pip install pytest boto3
python -m pytest infrastructure/scripts
```

No AWS access is needed. `pytest.ini` puts `environment/` and `identity/` on the import path.
