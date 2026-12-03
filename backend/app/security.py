"""Password hashing, session tokens and CSRF tokens.

* Passwords: Argon2id (memory-hard, the current OWASP recommendation).
* Sessions: 32 random bytes in an httpOnly cookie. Only the SHA-256 of the token
  is stored, so a leaked database can't be used to hijack sessions.
* CSRF: double-submit token. A second, JS-readable cookie holds a per-session
  token that the UI echoes back in the X-CSRF-Token header. A malicious site
  can make the browser *send* our cookies but can't *read* them, so it can't
  forge the header. This closes the "any website can POST to localhost" hole.
"""
import hashlib
import hmac
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_hasher = PasswordHasher()  # sensible defaults: time_cost=3, memory_cost=64 MiB

SESSION_COOKIE = "labinv_session"
CSRF_COOKIE = "labinv_csrf"
CSRF_HEADER = "X-CSRF-Token"

MIN_PASSWORD_LEN = 8


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(password_hash)
    except InvalidHashError:
        return True


# A valid hash of a random password, used to keep login timing constant when
# the username doesn't exist (so attackers can't enumerate usernames).
DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def tokens_equal(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def validate_password_strength(password: str, username: str = "") -> None:
    from .errors import DomainError

    if len(password) < MIN_PASSWORD_LEN:
        raise DomainError(f"Password must be at least {MIN_PASSWORD_LEN} characters.")
    if username and password.lower() == username.lower():
        raise DomainError("Password can't be the same as the username.")
    if password.isdigit() or password.isalpha():
        raise DomainError("Use a mix of letters and numbers (or symbols) in the password.")
