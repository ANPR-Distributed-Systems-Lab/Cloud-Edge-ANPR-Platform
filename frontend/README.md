# ANPR frontend

Angular web application of the platform. Screens so far, both backed by `device-management-service`:

- View 4, the configuration of the device of the account: one page per section (Configuration in the menu), with
  the limits of the contract checked before saving.
- View 5, the device of the account (Device in the menu), on two tabs:
  - Status: the device, online or not, its last report and its latest measurement, shown as the current state of an
    online device and as the last known state, with its time, of an offline one.
  - History: the latest 100 measurements of the last 7 days, newest first.

  Both tabs refresh every 10 seconds while the browser tab is visible, and at once when it is shown again. A request
  that gets no answer in 8 seconds is given up. On a lost connection, a timeout or a server error the last data stays
  with a note of its time ("Connection lost. Data from ...") and the page keeps trying; the device and the
  measurements are refreshed apart, so one failing does not hide the other. 401, 403 or an account without a device
  stop the refresh until Try again.

## Run locally

The dev server proxies `/api/v1/device` to device-management on port 8081 and the rest of `/api` to operations on port
8080 (`proxy.conf.json`), the same paths API Gateway routes in AWS. In development an interceptor adds the headers API
Gateway would inject: the account `11111111-1111-1111-1111-111111111111`, type `user`.

1. Start device-management with the `local` profile on port 8081 (both services default to 8080), e.g. in IntelliJ with
   the program argument `--server.port=8081`. It starts DynamoDB Local itself (`compose.yaml`).
2. Pair a device with the development account. Without API Gateway there is no AWS signature to check, so the request
   carries the headers the gateway injects for an administrator (`X-Account-Type: iam`); the `local` profile accepts
   any account as a person:

   ```bash
   curl -X POST http://localhost:8081/api/v1/admin/devices \
     -H "Content-Type: application/json" \
     -H "X-Account-Type: iam" -H "X-Account-Id: local-admin" \
     -d '{"accountId":"11111111-1111-1111-1111-111111111111","username":"rpi-01","password":"Local-Password-1"}'
   ```

   DynamoDB Local keeps the device across restarts; a second call returns 409 `ACCOUNT_HAS_DEVICE`.

3. `npm ci`, then `npm start` and open http://localhost:4200.

## Build and test

```bash
npm run build
npm test
npx prettier --check "src/**/*.{ts,html,scss}"
```

`start`, `build` and `test` first generate the API client from `../device-management-service/device-management-api.yaml`
into `src/app/api/generated/` (not committed), so it always matches the contract.
