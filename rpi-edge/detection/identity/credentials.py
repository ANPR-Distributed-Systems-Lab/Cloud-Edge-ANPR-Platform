"""The device account and what its data is bound to.

A binding is the account in the credentials file together with the environment it signs in to. Data collected under one
binding is never sent under another: a different account, API or app client is a different device.
"""
import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path

SCRYPT = {"n": 2**14, "r": 8, "p": 1}  # about 50 ms on the Pi; computed once per start, not per request


@dataclass(frozen=True)
class Credentials:
    username: str
    password: str = field(repr=False)

    @classmethod
    def load(cls, path: Path) -> "Credentials | None":
        """None when the file is missing or unusable."""
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            username, password = data["username"], data["password"]
        except (OSError, ValueError, KeyError, TypeError):
            return None
        usable = isinstance(username, str) and isinstance(password, str) and username and password
        return cls(username, password) if usable else None


@dataclass(frozen=True)
class Binding:
    api_base_url: str
    cognito_region: str | None
    cognito_client_id: str | None
    credentials: Credentials | None  # None: no usable file, or a development platform without sign-in

    @property
    def signs_in(self) -> bool:
        return bool(self.cognito_region and self.cognito_client_id)

    def fingerprint(self, salt: bytes) -> str:
        account = [self.credentials.username, self.credentials.password] if self.credentials else None
        text = json.dumps([self.api_base_url, self.cognito_region, self.cognito_client_id, account])
        return hashlib.scrypt(text.encode(), salt=salt, **SCRYPT).hex()
