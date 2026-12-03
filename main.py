"""Vercel entrypoint.

Vercel looks for a FastAPI `app` in a file like this one at the repo root.
The real application lives in backend/app/, so we put backend/ on the import
path and re-export the same `app`. Locally you keep using:
    cd backend && uvicorn app.main:app
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))

from app.main import app  # noqa: E402

__all__ = ["app"]
