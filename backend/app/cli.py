"""Command line helpers (run inside the container with `docker compose exec app labinv ...`).

  labinv migrate                         create / upgrade tables
  labinv create-admin USERNAME           add an admin (asks for the password)
  labinv reset-password USERNAME         forgot the admin password? set a new one
  labinv import-legacy PATH [--replace]  bring in the old app's lab_inventory.db or data.zip
  labinv backup                          take a snapshot now
"""
from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path

from sqlalchemy import select

from .database import session_scope
from .errors import DomainError
from .migrate import upgrade_db


def _password(prompt: str = "Password: ") -> str:
    pw = getpass.getpass(prompt)
    if pw != getpass.getpass("Repeat password: "):
        sys.exit("Passwords don't match.")
    return pw


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="labinv", description="Lab Inventory admin commands")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate")
    ca = sub.add_parser("create-admin")
    ca.add_argument("username")
    ca.add_argument("--full-name", default="")
    rp = sub.add_parser("reset-password")
    rp.add_argument("username")
    li = sub.add_parser("import-legacy")
    li.add_argument("path", type=Path)
    li.add_argument("--replace", action="store_true", help="overwrite existing inventory (a backup is taken first)")
    sub.add_parser("backup")
    args = p.parse_args(argv)

    upgrade_db()
    if args.cmd == "migrate":
        print("Database is up to date.")
        return 0

    from .models import User
    from .services import auth, backup, legacy

    try:
        with session_scope() as db:
            if args.cmd == "create-admin":
                auth.create_user(db, None, {"username": args.username, "password": _password(), "full_name": args.full_name,
                                            "role": "admin", "must_change_password": False})
                print(f"Admin '{args.username}' created.")
            elif args.cmd == "reset-password":
                u = db.scalar(select(User).where(User.username == args.username.lower()))
                if not u:
                    sys.exit(f"No user called '{args.username}'.")
                auth.reset_password(db, u, u.id, _password("New password: "))
                u.must_change_password = False
                print(f"Password changed for '{u.username}'. Their other sessions were logged out.")
            elif args.cmd == "import-legacy":
                result = legacy.import_legacy(db, None, args.path.name, args.path.read_bytes(), replace=args.replace)
                for k, v in result["imported"].items():
                    print(f"  {k:20} {v}")
                for w in result["warnings"]:
                    print(f"  ! {w}")
            elif args.cmd == "backup":
                print("Created", backup.create_backup(db, None, "cli")["name"])
    except DomainError as exc:
        sys.exit(f"Error: {exc.message}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
