#!/usr/bin/env python3
"""Explicit, empty-file-only recovery of private staging fixture logins.

Never resets CRM data, changes roles or connects to a shared database.
Credentials are generated locally, atomically saved with mode 0600 and never
printed. Run only after approval to invalidate private staging sessions.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "generated-artifacts/crm-staging"
ACCESS = BASE / "staging-access.json"
ACCOUNTS = [
    ("90000000-0000-0000-0000-000000000010", "manager@frisco.staging.test"),
    ("90000000-0000-0000-0000-000000000011", "frontdesk@frisco.staging.test"),
    ("90000000-0000-0000-0000-000000000012", "frontdesk@other.staging.test"),
    ("90000000-0000-0000-0000-000000000013", "corporate@staging.test"),
]


def sql(statement):
    result = subprocess.run(
        ["psql", "-XqAt", "-h", "/tmp/crm-staging-pg", "-p", "15439",
         "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        input=statement, text=True, capture_output=True, timeout=30,
    )
    if result.returncode:
        raise RuntimeError("Private staging database operation failed; details withheld.")
    return result.stdout.strip()


def restore():
    if sys.argv[1:] != ["--confirm-invalidate-staging-sessions"]:
        raise RuntimeError("Explicit staging-session invalidation approval is required.")
    if not ACCESS.is_file() or ACCESS.is_symlink() or ACCESS.stat().st_size != 0:
        raise RuntimeError("Recovery requires the existing, empty private staging access file.")
    if not (BASE / "suite-ready").is_file():
        raise RuntimeError("Private staging readiness marker is missing.")
    directory = json.loads(sql("SELECT to_json(current_setting('data_directory'));"))
    if Path(directory).resolve() != (BASE / "data").resolve():
        raise RuntimeError("Database is not the expected private staging cluster.")
    actual = json.loads(sql(
        "SELECT COALESCE(json_agg(json_build_array(user_id::text,email)"
        " ORDER BY user_id),'[]') FROM crm_staging_accounts;"
    ))
    if actual != [list(account) for account in ACCOUNTS]:
        raise RuntimeError("Fixture identities differ; no login records were changed.")
    records, updates = [], []
    for uid, email in ACCOUNTS:
        password, salt = secrets.token_urlsafe(20), secrets.token_hex(16)
        digest = hashlib.scrypt(password.encode(), salt=salt.encode(),
                                n=16384, r=8, p=1).hex()
        records.append({"user_id": uid, "email": email, "password": password})
        # Only fixed fixture identities and generated hexadecimal hashes.
        updates.append(
            f"UPDATE crm_staging_accounts SET password_hash='{salt}:{digest}' "
            f"WHERE user_id='{uid}' AND email='{email}';"
        )
    payload = {"key": secrets.token_hex(32), "accounts": records}
    with tempfile.NamedTemporaryFile(mode="w", dir=BASE, prefix=".access-recovery-",
                                     delete=False) as out:
        temporary = Path(out.name)
        os.fchmod(out.fileno(), 0o600)
        json.dump(payload, out, indent=2)
        out.write("\n")
        out.flush()
        os.fsync(out.fileno())
    # Keep the prepared private file if a database/publish operation fails;
    # never print its contents or delete it after a partially completed recovery.
    if ACCESS.stat().st_size != 0:
        temporary.unlink()
        raise RuntimeError("Access file changed during preparation; recovery stopped.")
    sql("BEGIN; " + " ".join(updates) +
        " DELETE FROM crm_staging_sessions; DELETE FROM crm_staging_attempts; COMMIT;")
    os.replace(temporary, ACCESS)
    print("Restored four private staging logins; previous staging sessions invalidated.")
    print("Credentials are in the private staging access record; no CRM records or roles changed.")


if __name__ == "__main__":
    try:
        restore()
    except Exception:
        print("Staging recovery did not finish. No credential values were logged; inspect private recovery state before retrying.", file=sys.stderr)
        sys.exit(1)
