"""Domain errors raised by services and turned into clean JSON by main.py."""


class DomainError(Exception):
    """A business-rule violation the user can fix (bad input, duplicate code...)."""

    status_code = 400

    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.message = message
        if status_code is not None:
            self.status_code = status_code


class NotFound(DomainError):
    status_code = 404


class Conflict(DomainError):
    status_code = 409
