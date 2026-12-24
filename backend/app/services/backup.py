"""Database backups (data/backups): taken at startup and on demand, and brought back from the settings."""
from __future__ import annotations

import json
import re
import sqlite3
import time
from datetime import datetime
from pathlib import Path

from ..config import DATA_DIR, DB_PATH

BACKUP_DIR = DATA_DIR / "backups"
KEEP = 10
MIN_INTERVAL_S = 3600  # startup backups: at most one per hour


def list_backups() -> list[dict]:
    if not BACKUP_DIR.exists():
        return []
    out = []
    for p in sorted(BACKUP_DIR.glob("pdf_translate-*.db"), reverse=True):
        st = p.stat()
        out.append({"name": p.name, "size": st.st_size,
                    "created_at": datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds")})
    return out


class Busy(RuntimeError):
    pass


class BadBackup(RuntimeError):
    pass


def _pages(pdf: Path) -> int:
    import pymupdf as fitz

    try:
        with fitz.open(pdf) as d:
            return d.page_count
    except Exception:
        return 0


def restore(name: str) -> dict:
    """Put the library back to a backup: documents, translations, notes, glossary, cards.

    What is there now is backed up first, so this can be undone. The settings (API keys, theme)
    stay as they are. Files are not part of a backup: a document whose folder has been deleted
    since cannot come back and is left out; the files of newer documents stay on the disk."""
    from ..config import UPLOAD_DIR
    from ..db import get_db, init_db
    from . import scan_job

    path = BACKUP_DIR / name
    if not re.fullmatch(r"pdf_translate-[\d-]+\.db", name) or not path.is_file():
        raise FileNotFoundError(name)
    probe = sqlite3.connect(path)
    try:
        ok = probe.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        probe.execute("SELECT COUNT(*) FROM documents").fetchone()
    except sqlite3.DatabaseError:
        ok = False
    finally:
        probe.close()
    if not ok:
        raise BadBackup("这个备份文件已损坏，没有改动任何内容")
    with get_db() as db:
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('pending','running')").fetchone() or scan_job.any_running():
            raise Busy("还有翻译或识别在进行，等它完成或取消后再恢复")
        kept = db.execute("SELECT value_json FROM settings WHERE key='app_config'").fetchone()
        top = {r["name"]: r["seq"] for r in db.execute("SELECT name, seq FROM sqlite_sequence")}
    keep = path.read_bytes()  # the safety copy below may push this very backup out of the ten that are kept
    before = make_backup(force=True)
    if not path.is_file():
        path.write_bytes(keep)
    with scan_job.WRITE:
        src = sqlite3.connect(path)
        try:
            dst = sqlite3.connect(DB_PATH, timeout=30)
            try:
                src.backup(dst)
            except sqlite3.OperationalError as e:  # all or nothing: the library is as it was
                raise Busy("文档库正在被使用，过一会再试") from e
            finally:
                dst.close()
        finally:
            src.close()
    init_db()  # a backup from an older version gets the columns added since
    missing, repaged = [], []
    with get_db() as db:
        if kept:
            cfg = json.loads(kept["value_json"])
            old = db.execute("SELECT value_json FROM settings WHERE key='app_config'").fetchone()
            if old:  # belongs to the glossary, which has gone back as well
                cfg["glossary_rev"] = json.loads(old["value_json"]).get("glossary_rev") or 0
            db.execute("INSERT INTO settings (key, value_json) VALUES ('app_config', ?)"
                       " ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
                       (json.dumps(cfg, ensure_ascii=False),))
        # numbers given out since the backup are not given out again: their folders still exist
        for table, seq in top.items():
            if db.execute("UPDATE sqlite_sequence SET seq=MAX(seq, ?) WHERE name=?", (seq, table)).rowcount == 0:
                db.execute("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", (table, seq))
        db.execute("UPDATE jobs SET status='cancelled' WHERE status IN ('pending','running')")
        for r in db.execute("SELECT id, title, page_count FROM documents").fetchall():
            pdf = UPLOAD_DIR / str(r["id"]) / "original.pdf"
            if not pdf.is_file():
                missing.append(r["title"])
                db.execute("DELETE FROM documents WHERE id=?", (r["id"],))
            elif r["page_count"] and _pages(pdf) not in (0, r["page_count"]):
                repaged.append(r["title"])  # pages were added or removed since: said, not guessed at
        count = db.execute("SELECT COUNT(*) c FROM documents").fetchone()["c"]
    return {"ok": True, "documents": count, "missing": missing, "repaged": repaged,
            "before": before.name if before else None}


def make_backup(force: bool = False) -> Path | None:
    """Consistent copy via SQLite's online backup API; prunes to the newest KEEP."""
    if not DB_PATH.exists():
        return None
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    existing = sorted(BACKUP_DIR.glob("pdf_translate-*.db"))
    if not force and existing and time.time() - existing[-1].stat().st_mtime < MIN_INTERVAL_S:
        return None
    dest = BACKUP_DIR / f"pdf_translate-{datetime.now():%Y%m%d-%H%M%S}.db"
    if dest.exists():  # a second one within the same second
        return dest
    src = sqlite3.connect(DB_PATH)
    try:
        dst = sqlite3.connect(dest)
        try:
            src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()
    for old in sorted(BACKUP_DIR.glob("pdf_translate-*.db"))[:-KEEP]:
        try:
            old.unlink()
        except OSError:
            pass
    return dest
