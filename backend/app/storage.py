"""File storage for item photos and backup zips.

Two interchangeable backends with the same five methods:

* LocalStorage    - files in the data folder (Windows PC, Docker, VPS). The default.
* SupabaseStorage - a *private* bucket in Supabase Storage, for Vercel, where a
                    function has no permanent disk.

Keys look like "photos/CON-RFX-001_2026....webp" or "backups/backup_....zip".
The rest of the app only ever calls get_storage(); it never knows which one it got.
"""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Protocol
from urllib.parse import quote

from .config import get_settings
from .errors import NotFound


@dataclass(frozen=True)
class StoredFile:
    name: str               # file name inside the folder, e.g. backup_20261203_101500.zip
    size: int               # bytes
    modified: dt.datetime   # naive local time, like the rest of the app


class Storage(Protocol):
    def put(self, key: str, data: bytes, content_type: str) -> None: ...
    def get(self, key: str) -> bytes: ...            # raises NotFound
    def delete(self, key: str) -> None: ...          # silent when missing
    def list(self, folder: str) -> list[StoredFile]: ...
    def download_url(self, key: str, filename: str) -> str | None: ...  # None = stream it ourselves


def _check_key(key: str) -> str:
    parts = key.split("/")
    if len(parts) != 2 or not all(parts) or any(p in (".", "..") for p in parts) or "\\" in key:
        raise ValueError(f"bad storage key: {key!r}")
    return key


# --------------------------------------------------------------------------- local disk


class LocalStorage:
    def __init__(self, root: Path) -> None:
        self.root = root

    def _path(self, key: str) -> Path:
        folder, name = _check_key(key).split("/")
        d = self.root / folder
        d.mkdir(parents=True, exist_ok=True)
        return d / name

    def put(self, key: str, data: bytes, content_type: str) -> None:
        target = self._path(key)
        tmp = target.with_name(target.name + ".part")
        tmp.write_bytes(data)
        tmp.replace(target)  # atomic: a half-written file is never seen

    def get(self, key: str) -> bytes:
        p = self._path(key)
        if not p.is_file():
            raise NotFound("File not found.")
        return p.read_bytes()

    def delete(self, key: str) -> None:
        try:
            self._path(key).unlink()
        except (FileNotFoundError, OSError):
            pass

    def list(self, folder: str) -> list[StoredFile]:
        d = self.root / folder
        if not d.is_dir():
            return []
        out = []
        for p in d.iterdir():
            if p.is_file() and not p.name.endswith(".part"):
                st = p.stat()
                out.append(StoredFile(p.name, st.st_size, dt.datetime.fromtimestamp(st.st_mtime)))
        return out

    def download_url(self, key: str, filename: str) -> str | None:
        return None


# --------------------------------------------------------------------------- Supabase Storage


class StorageError(RuntimeError):
    """Supabase answered with something we can't recover from (bad key, outage...)."""


class SupabaseStorage:
    """Talks to Supabase Storage's REST API (the same endpoints the official
    supabase-py / storage3 client uses) with the project's *secret* key, which
    never leaves the server. The bucket is private: the browser only gets
    photos through our own logged-in /api/photos route, and backup downloads
    through short-lived signed links."""

    def __init__(self, url: str, secret_key: str, bucket: str, transport=None) -> None:
        import httpx

        self.base = url.rstrip("/") + "/storage/v1"
        self.bucket = bucket
        self.http = httpx.Client(
            timeout=30,
            transport=transport,
            headers={"apikey": secret_key, "Authorization": f"Bearer {secret_key}"},
        )
        self._bucket_ready = False

    def _obj(self, key: str) -> str:
        return f"{self.base}/object/{self.bucket}/{quote(_check_key(key))}"

    @staticmethod
    def _fail(resp, what: str) -> StorageError:
        try:
            msg = resp.json().get("message") or resp.text
        except ValueError:
            msg = resp.text
        if resp.status_code in (401, 403):
            msg += " (check LABINV_SUPABASE_SECRET_KEY: it must be the secret / service_role key)"
        return StorageError(f"Supabase Storage {what} failed ({resp.status_code}): {msg[:300]}")

    @staticmethod
    def _missing(resp) -> bool:
        # Storage reports a missing object/bucket as 404, or as 400 with "not found".
        if resp.status_code == 404:
            return True
        if resp.status_code == 400:
            try:
                body = resp.json()
            except ValueError:
                return False
            return str(body.get("statusCode")) == "404" or "not found" in str(body.get("message", "")).lower()
        return False

    def ensure_bucket(self) -> None:
        """Create the private bucket on first use, so nobody has to click it together."""
        if self._bucket_ready:
            return
        r = self.http.get(f"{self.base}/bucket/{self.bucket}")
        if r.status_code == 200:
            self._bucket_ready = True
            return
        r = self.http.post(f"{self.base}/bucket", json={"id": self.bucket, "name": self.bucket, "public": False})
        if r.status_code in (200, 201) or "exist" in r.text.lower():
            self._bucket_ready = True
            return
        raise self._fail(r, "bucket create")

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self.ensure_bucket()
        name = key.rsplit("/", 1)[-1]
        r = self.http.post(
            self._obj(key),
            files={"file": (name, data, content_type)},
            data={"cacheControl": "3600"},
            headers={"x-upsert": "true"},
        )
        if r.status_code not in (200, 201):
            raise self._fail(r, "upload")

    def get(self, key: str) -> bytes:
        r = self.http.get(self._obj(key))
        if r.status_code == 200:
            return r.content
        if self._missing(r):
            raise NotFound("File not found.")
        raise self._fail(r, "download")

    def delete(self, key: str) -> None:
        r = self.http.request("DELETE", f"{self.base}/object/{self.bucket}", json={"prefixes": [_check_key(key)]})
        if r.status_code not in (200, 204) and not self._missing(r):
            raise self._fail(r, "delete")

    def list(self, folder: str) -> list[StoredFile]:
        out: list[StoredFile] = []
        offset = 0
        while True:
            r = self.http.post(
                f"{self.base}/object/list/{self.bucket}",
                json={"prefix": folder, "limit": 1000, "offset": offset, "sortBy": {"column": "name", "order": "asc"}},
            )
            if self._missing(r):
                return out  # bucket not created yet = nothing stored yet
            if r.status_code != 200:
                raise self._fail(r, "list")
            rows = r.json()
            for row in rows:
                if not row.get("id"):  # sub-folders come back without an id
                    continue
                meta = row.get("metadata") or {}
                stamp = row.get("updated_at") or row.get("created_at")
                out.append(StoredFile(row["name"], int(meta.get("size") or 0), _parse_ts(stamp)))
            if len(rows) < 1000:
                return out
            offset += 1000

    def download_url(self, key: str, filename: str) -> str | None:
        """A signed link valid for 5 minutes. Big backup zips then download
        straight from Supabase instead of passing through a Vercel function."""
        r = self.http.post(f"{self.base}/object/sign/{self.bucket}/{quote(_check_key(key))}", json={"expiresIn": 300})
        if r.status_code != 200:
            if self._missing(r):
                raise NotFound("File not found.")
            raise self._fail(r, "sign")
        signed = r.json().get("signedURL") or r.json().get("signedUrl")
        if not signed:
            raise StorageError("Supabase Storage returned no signed link.")
        sep = "&" if "?" in signed else "?"
        return f"{self.base}{signed}{sep}download={quote(filename)}"


def _parse_ts(value: str | None) -> dt.datetime:
    if not value:
        return dt.datetime.now()
    stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if stamp.tzinfo is not None:  # show it in the server's local time, like local files
        stamp = stamp.astimezone().replace(tzinfo=None)
    return stamp


# --------------------------------------------------------------------------- factory


# Tests swap in an httpx.MockTransport here to fake Supabase.
_TRANSPORT = None


@lru_cache
def _cached(backend: str, root: str, url: str, key: str, bucket: str) -> Storage:
    if backend == "supabase":
        return SupabaseStorage(url, key, bucket, transport=_TRANSPORT)
    return LocalStorage(Path(root))


def get_storage() -> Storage:
    s = get_settings()
    return _cached(s.storage_backend, str(s.data_dir), s.supabase_url, s.supabase_secret_key, s.supabase_bucket)
