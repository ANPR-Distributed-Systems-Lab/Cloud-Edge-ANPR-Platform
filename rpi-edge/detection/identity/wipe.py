"""Deletes everything the device collected, and the configuration it collected it with.

Whole files, not rows: a DELETE leaves the plates readable in the free pages of the SQLite files. Runs only while no
session does, so nothing holds the files. The models stay: they are not personal data.
"""
import contextlib
import shutil
import sqlite3
from dataclasses import dataclass
from pathlib import Path

from common.jsonlog import log


@dataclass(frozen=True)
class CollectedData:
    outbox: Path
    frames: Path
    configuration: Path  # the cached copy

    def exists(self) -> bool:
        return any(path.exists() for path in self._paths())

    def wipe(self, reason: str) -> bool:
        """Returns whether nothing is left. A failure is logged and leaves the rest for the next attempt."""
        if not self.exists():
            return True
        counts = self._counts()
        try:
            for path in self._paths():
                if path.is_dir() and not path.is_symlink():
                    shutil.rmtree(path)
                else:
                    path.unlink(missing_ok=True)
        except OSError as e:
            log("wipe_failed", level="error", reason=reason, error=repr(e))
            return False
        if any(counts.values()):  # an unconfirmed device has nothing to delete, again and again
            log("data_wiped", level="warning", reason=reason, **counts)
        return True

    def _paths(self) -> tuple[Path, ...]:
        return self.outbox, self.frames, self.configuration, self.configuration.with_name(
            self.configuration.name + ".tmp")

    def _counts(self) -> dict[str, int]:
        """For the log only; a database that cannot be read counts as empty and is deleted all the same."""
        counts = {"photo_files": len(list(self.frames.glob("*"))) if self.frames.is_dir() else 0,
                  "configuration": int(self.configuration.exists())}
        for database in sorted(self.outbox.glob("*.sqlite3")) if self.outbox.is_dir() else ():
            counts[database.stem] = 0
            with contextlib.suppress(sqlite3.Error), contextlib.closing(sqlite3.connect(database)) as db:
                for table in (database.stem, f"{database.stem}_quarantine"):
                    counts[database.stem] += db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        return counts
