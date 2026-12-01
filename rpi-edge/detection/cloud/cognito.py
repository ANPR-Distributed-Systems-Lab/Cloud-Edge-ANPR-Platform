"""Sign-in of the device account with Amazon Cognito (docs/identity-and-access.md, section 3).

The `device` app client is public (no secret) and allows USER_PASSWORD_AUTH and REFRESH_TOKEN_AUTH. The
device signs in with its username and password once, then renews the access token with the refresh token,
and falls back to the password when the refresh token is refused (expired, revoked). Tokens stay in memory.

One object signs in one device: the `sub` of the first token (or the confirmed device of the run) is the only one it
ever hands out, and a token of any other device raises OtherDevice instead.

A refusal that no retry changes (wrong password, unknown user or app client, no credentials) raises AuthError and is
remembered for REFUSED_SECONDS, so that the threads asking for the token do not lock the account by themselves. Cognito
out of reach, throttling, an account locked by too many attempts or a Cognito failure raise NetworkError, as any request
without an answer: the device is offline for the platform and tries again later.
"""
import base64
import json
import threading
import time

from common.jsonlog import log
from detection.cloud.transport import Http, NetworkError
from detection.identity.credentials import Binding

RENEW_BEFORE_SECONDS = 120  # renew a little before expiry, so a request never leaves with a dying token
# Answers of InitiateAuth that a retry does not change; anything else (throttling, InternalErrorException) passes.
REFUSALS = {"NotAuthorizedException", "UserNotFoundException", "UserNotConfirmedException",
            "PasswordResetRequiredException", "ResourceNotFoundException", "InvalidParameterException"}
LOCKED = "Password attempts exceeded"  # a NotAuthorizedException that passes: the password was not even checked
REFUSED_SECONDS = 300.0


class AuthError(Exception):
    """Cognito refused the sign-in: no retry gets a token until the account or the setup is fixed."""


class CredentialsError(AuthError):
    """The credentials file of the device is missing or unreadable (infrastructure/scripts/README.md)."""


class OtherDevice(AuthError):
    """The account signed in as a device other than the one this run belongs to."""


class CognitoAuth:
    def __init__(self, binding: Binding, http: Http, device_id: str | None = None, clock=time.monotonic):
        """`device_id`: the confirmed device; None takes the device of the first token."""
        self.url = f"https://cognito-idp.{binding.cognito_region}.amazonaws.com/"
        self.client_id = binding.cognito_client_id
        self.credentials = binding.credentials
        self.http = http
        self.device_id = device_id
        self.clock = clock
        self._refused: tuple[float, AuthError] | None = None  # until when, with what
        self._access: str | None = None
        self._expires_at = 0.0
        self._refresh: str | None = None
        # Every thread that talks to the platform asks for the token: one signs in, the others wait and reuse it.
        self._lock = threading.Lock()

    def token(self) -> str:
        """A valid access token, renewed or obtained when needed."""
        with self._lock:
            if self._access is None or self.clock() >= self._expires_at - RENEW_BEFORE_SECONDS:
                if self._refused is not None and self.clock() < self._refused[0]:
                    raise self._refused[1]
                try:
                    self._renew()
                except AuthError as e:
                    self._refused = (self.clock() + REFUSED_SECONDS, e)
                    raise
                self._refused = None
            return self._access

    def invalidate(self) -> None:
        """Called after a 401: the next token() renews even if the token looks valid."""
        with self._lock:
            self._access = None

    def _renew(self) -> None:
        if self._refresh is not None:
            try:
                self._store(self._initiate("REFRESH_TOKEN_AUTH", {"REFRESH_TOKEN": self._refresh}))
                return
            except AuthError as e:
                log("cognito_refresh_failed", level="warning", error=str(e))
                self._refresh = None
        if self.credentials is None:
            raise CredentialsError("no usable device credentials")
        self._store(self._initiate("USER_PASSWORD_AUTH", {"USERNAME": self.credentials.username,
                                                          "PASSWORD": self.credentials.password}))
        log("cognito_signed_in", username=self.credentials.username)

    def _initiate(self, flow: str, parameters: dict) -> dict:
        headers = {"Content-Type": "application/x-amz-json-1.1",
                   "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth"}
        body = {"AuthFlow": flow, "ClientId": self.client_id, "AuthParameters": parameters}
        try:
            response = self.http.request("POST", self.url, headers=headers, body=body)
        except NetworkError as e:
            raise NetworkError(f"Cognito {flow}: {e}") from None
        try:
            payload = response.json()
        except ValueError:
            payload = None
        payload = payload if isinstance(payload, dict) else {}
        if response.status == 200 and "AuthenticationResult" in payload:
            return payload["AuthenticationResult"]
        # Cognito errors are {"__type": "NotAuthorizedException", "message": ...}; neither holds a secret.
        error = str(payload.get("__type", "")).rsplit("#", 1)[-1]
        message = f"{flow}: HTTP {response.status} {error}".strip()
        locked = LOCKED in str(payload.get("message", ""))
        challenged = "ChallengeName" in payload  # e.g. a password that must be changed first
        if (error in REFUSALS and not locked) or challenged:
            raise AuthError(message)
        raise NetworkError(f"Cognito {message}")

    def _store(self, result: dict) -> None:
        device_id = subject(result["AccessToken"])
        if self.device_id is not None and device_id != self.device_id:
            self._access = self._refresh = None
            raise OtherDevice("the account is another device")
        self.device_id = device_id
        self._access = result["AccessToken"]
        self._expires_at = self.clock() + int(result.get("ExpiresIn", 3600))
        self._refresh = result.get("RefreshToken", self._refresh)  # present on sign-in, or with token rotation


def subject(token: str) -> str:
    """The `sub` of an access token, which is the deviceId. It comes from Cognito over TLS, so its signature is not
    checked here; a token that cannot be read is treated as no answer."""
    try:
        payload = token.split(".")[1]
        sub = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["sub"]
    except (IndexError, ValueError, KeyError, TypeError):
        raise NetworkError("Cognito: the access token cannot be read") from None
    if not isinstance(sub, str) or not sub:
        raise NetworkError("Cognito: the access token names no device")
    return sub
