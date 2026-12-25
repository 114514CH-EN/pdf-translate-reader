"""Reading scanned documents in the background, page by page.

One thread does the reading, for one document at a time (the one being looked at first), and
starts with the pages around the reader. What it has read is published in growing batches: the
first page as soon as it is there, then a few, then more — each time the PDF is written anew and
the reader's window loads it again, which should not happen every few seconds in a long book.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from pathlib import Path

import pymupdf as fitz

from ..config import UPLOAD_DIR
from ..db import get_db
from . import ocr, scan
from .extract import EXTRACT_VER, extract_page
from .page_store import insert_blocks, mark_references

BATCHES = (1, 3, 8, 20, 45, 90)
WRITE = threading.RLock()  # held while a document's PDF and pages are being replaced


class Job:
    def __init__(self, doc_id: int, todo: list[int], total: int, near: int):
        self.doc_id = doc_id
        self.todo = set(todo)
        self.total = total  # scanned pages of the document, those read earlier included
        self.near = near
        self.ready: dict[int, dict] = {}  # read, not yet published
        self.rounds = 0
        self.stop = False
        self.gone = False
        self.seen = 0.0  # when somebody last looked at this document
        self.took: list[float] = []


_jobs: dict[int, Job] = {}
_lock = threading.RLock()
_wake = threading.Event()
_thread: threading.Thread | None = None
_changes: dict[int, list[tuple[int, list[int]]]] = {}  # doc → [(number, pages)], since the program started
_errors: dict[int, str] = {}


def _dir(doc_id: int) -> Path:
    return UPLOAD_DIR / str(doc_id)


def _file(doc_id: int) -> Path | None:
    with get_db() as db:
        row = db.execute("SELECT file_path FROM documents WHERE id=?", (doc_id,)).fetchone()
    return Path(row["file_path"]) if row and row["file_path"] and Path(row["file_path"]).exists() else None


def number(doc_id: int) -> int:
    """How often pages of this document have been published since the program started."""
    with _lock:
        log = _changes.get(int(doc_id))
        return log[-1][0] if log else 0


def busy(doc_id: int) -> bool:
    with _lock:
        return int(doc_id) in _jobs


# ------------------------------------------------------------------ from outside
def any_running() -> bool:
    with _lock:
        return any(not j.stop for j in _jobs.values())


def look(doc_id: int, pages: list[int], start_it: bool) -> None:
    """A new document: remember which of its pages are scans, and begin."""
    scan.save_state(_dir(doc_id), {"pages": pages, "on": start_it})
    if start_it:
        start(doc_id)


def start(doc_id: int, near: int = 1) -> bool:
    d = _dir(doc_id)
    st = scan.load_state(d) or {"pages": _examine(doc_id)}
    left = [n for n in st["pages"] if not scan.was_read(d, n)]
    if not left or not ocr.available():
        return False
    scan.save_state(d, {**st, "on": True, "no": False})
    _errors.pop(doc_id, None)
    with _lock:
        if doc_id not in _jobs:
            _jobs[doc_id] = Job(doc_id, left, len(st["pages"]), near)
        else:
            _jobs[doc_id].stop = False
        _run_thread()
    _wake.set()
    return True


def stop(doc_id: int) -> None:
    """Enough for now (or: no, thank you). What has been read is kept."""
    d = _dir(doc_id)
    st = scan.load_state(d)
    if st:
        scan.save_state(d, {**st, "on": False, "no": True})
    with _lock:
        job = _jobs.get(doc_id)
        if job:
            job.stop = True
    _wake.set()


def forget(doc_id: int) -> None:
    """The document is being deleted."""
    with _lock:
        job = _jobs.pop(doc_id, None)
        if job:
            job.gone = job.stop = True
    _changes.pop(doc_id, None)


def resume(wait=None) -> None:
    """After a restart: go on with what was not finished. ``wait``: called first (an update may
    still be re-reading the documents)."""
    def run() -> None:
        if wait:
            wait()
        with get_db() as db:
            ids = [r["id"] for r in db.execute("SELECT id FROM documents WHERE status='ready' ORDER BY last_opened_at DESC")]
        for i in ids:
            st = scan.load_state(_dir(i))
            if st and st.get("on"):
                start(i)

    threading.Thread(target=run, name="scan-resume", daemon=True).start()


def _examine(doc_id: int) -> list[int]:
    path = _file(doc_id)
    if path is None:
        return []
    pages = scan.scanned_pages(path)
    # a picture or two in a long document are hardly worth asking about; the menu can still do it
    with fitz.open(path) as pdf:
        few = len(pages) < 3 and len(pages) < 0.3 * pdf.page_count
    scan.save_state(_dir(doc_id), {"pages": pages, "on": False, "no": few})
    return pages


def status(doc_id: int, near: int | None = None, since: int = 0) -> dict:
    """``since``: the number of the last publishing the caller knows; ``pages``: those that have
    changed after it (null: no idea, load everything)."""
    d = _dir(doc_id)
    st = scan.load_state(d)
    if not st or "pages" not in st:
        _examine(doc_id)
        st = scan.load_state(d) or {"pages": []}
    pages = st["pages"]
    with _lock:
        job = _jobs.get(doc_id)
        if job:
            job.seen = time.time()
            if near:
                job.near = near
            waiting = any(j is not job and j.seen > job.seen for j in _jobs.values())
        history = list(_changes.get(doc_id, []))
    done = sum(1 for n in pages if scan.was_read(d, n))
    if not pages:
        state = "none"
    elif job:
        state = "stopping" if job.stop else "running"
    elif done >= len(pages):
        state = "done"
    elif not ocr.available():
        state = "unavailable"
    else:
        state = "declined" if st.get("no") and not done else "offer"
    number = history[-1][0] if history else 0
    read = len(job.ready) if job else 0
    out = {
        "state": state, "total": len(pages), "done": done + read, "shown": done, "number": number,
        "pages": sorted({p for n, ps in history if n > since for p in ps}) if since <= number else None,
        "error": _errors.get(doc_id),
    }
    if job:
        out["seconds"] = round(sum(job.took[-8:]) / len(job.took[-8:]), 1) if job.took else None
        out["queued"] = waiting and not job.took
    if state == "done":
        out["unread"] = [n for n in pages if scan.failed(d, n)]
    return out


# ------------------------------------------------------------------ the thread
def _run_thread() -> None:
    global _thread
    if _thread is None or not _thread.is_alive():
        _thread = threading.Thread(target=_loop, name="scan-reader", daemon=True)
        _thread.start()


def _loop() -> None:
    while True:
        with _lock:
            job = max(_jobs.values(), key=lambda j: j.seen, default=None)
        if job is None:
            _wake.wait()
            _wake.clear()
            continue
        try:
            _step(job)
        except Exception as e:  # noqa: BLE001 — one document's trouble is not the others'
            print(f"[scan] document {job.doc_id}: {e}")
            _errors[job.doc_id] = str(e)
            _end(job)


def _end(job: Job) -> None:
    with _lock:
        if _jobs.get(job.doc_id) is job:
            del _jobs[job.doc_id]
    st = scan.load_state(_dir(job.doc_id))
    if st and not job.gone:
        scan.save_state(_dir(job.doc_id), {**st, "on": False})


def _step(job: Job) -> None:
    """Read one page; publish when enough have come together."""
    path = _file(job.doc_id)
    if path is None or job.gone:
        return _end(job)
    if job.todo and not job.stop:
        # from the reader's page onwards, then back
        n = min(job.todo, key=lambda p: (p - job.near) if p >= job.near else 2 * (job.near - p) + 1)
        t = time.time()
        try:
            with fitz.open(path) as pdf:
                picture = scan.render(pdf.load_page(n - 1))
            job.ready[n] = scan.read_image(*picture)
        except Exception as e:  # noqa: BLE001 — a page that cannot be read stays a picture
            print(f"[scan] document {job.doc_id} page {n}: {e}")
            job.ready[n] = {"ver": scan.VER, "turn": 0, "lean": 0.0, "unread": True, "lines": [], "formulas": [], "figures": []}
        job.todo.discard(n)
        job.took.append(time.time() - t)
    last = job.stop or not job.todo
    if job.gone:
        return _end(job)
    if job.ready and (last or len(job.ready) >= BATCHES[min(job.rounds, len(BATCHES) - 1)]):
        if publish(job.doc_id, job.ready):
            job.ready = {}
            job.rounds += 1
        elif last:
            time.sleep(1)  # the file is in use: try again
            return None
    if last:
        _end(job)
    return None


def _replace(tmp: Path, path: Path, patience: float = 6.0) -> bool:
    """Windows does not replace a file that somebody is reading just now: wait for a gap."""
    until = time.time() + patience
    while True:
        try:
            tmp.replace(path)
            return True
        except PermissionError:
            if time.time() > until:
                tmp.unlink(missing_ok=True)
                return False
            time.sleep(0.15)


def publish(doc_id: int, read: dict[int, dict]) -> bool:
    """Put pages that were read into the PDF and the database."""
    with WRITE:
        path = _file(doc_id)
        if path is None:
            return True
        d = _dir(doc_id)
        with get_db() as db:  # by this the same file is recognised when it is imported again
            row = db.execute("SELECT file_hash FROM documents WHERE id=?", (doc_id,)).fetchone()
            if row and not row["file_hash"]:
                src = next((p for p in d.glob("source.*")), path)
                db.execute("UPDATE documents SET file_hash=? WHERE id=?", (hashlib.sha256(src.read_bytes()).hexdigest(), doc_id))
        good = {n: r for n, r in read.items() if r["lines"]}
        sizes: dict[int, tuple[float, float]] = {}
        pictures: dict[int, dict] = {}  # pages that stay what they were: a photo, handwriting
        if len(good) < len(read):
            with fitz.open(path) as pdf:
                for n in read:
                    if n not in good:
                        pictures[n] = extract_page(pdf.load_page(n - 1), d / "images")
        if good:
            tmp = path.with_suffix(".tmp.pdf")
            pdf = fitz.open(path)
            try:
                for n, r in sorted(good.items()):
                    scan.apply(pdf, n, r)
                    box = pdf.load_page(n - 1).rect
                    sizes[n] = (round(box.width, 2), round(box.height, 2))
                pdf.save(tmp, garbage=1, deflate=True)
            finally:
                pdf.close()
            if not _replace(tmp, path):
                return False
        mark = False
        with get_db() as db:
            for n, payload in pictures.items():
                page = db.execute("SELECT id FROM pages WHERE doc_id=? AND page_no=?", (doc_id, n)).fetchone()
                if page and not db.execute("SELECT 1 FROM blocks WHERE page_id=? LIMIT 1", (page["id"],)).fetchone():
                    db.execute("UPDATE pages SET extract_json=? WHERE id=?", (json.dumps(payload, ensure_ascii=False), page["id"]))
                    insert_blocks(db, doc_id, page["id"], n, payload)
            for n, r in sorted(good.items()):
                page = db.execute("SELECT id FROM pages WHERE doc_id=? AND page_no=?", (doc_id, n)).fetchone()
                if page is None:
                    continue
                payload = {**scan.payload(r), "ver": EXTRACT_VER}
                payload["width"], payload["height"] = sizes[n]
                db.execute("UPDATE pages SET width=?, height=?, extract_json=? WHERE id=?",
                           (*sizes[n], json.dumps(payload, ensure_ascii=False), page["id"]))
                # what the reader put on the page themselves stays
                db.execute("DELETE FROM blocks WHERE page_id=? AND COALESCE(meta_json, '') NOT LIKE '%\"user\"%'", (page["id"],))
                db.execute("UPDATE blocks SET order_idx=order_idx+100000 WHERE page_id=?", (page["id"],))
                count = insert_blocks(db, doc_id, page["id"], n, payload)
                mark = True
                db.execute("UPDATE blocks SET order_idx=order_idx-100000+? WHERE page_id=? AND order_idx>=100000", (count, page["id"]))
            if mark:
                mark_references(db, doc_id)
            for f in (f for n in good for f in (d / "assets").glob(f"*_{n:04d}_*")):
                try:
                    f.unlink()
                except OSError:
                    pass
            # the addresses of all page pictures carry this time: it has to be another one
            db.execute("UPDATE documents SET updated_at=CASE WHEN updated_at >= datetime('now')"
                       " THEN datetime(updated_at, '+1 second') ELSE datetime('now') END WHERE id=?", (doc_id,))
        for n, r in read.items():  # last: until this is written, the page counts as not read
            scan.store(d, n, r)
        with _lock:
            log = _changes.setdefault(doc_id, [])
            log.append((log[-1][0] + 1 if log else 1, sorted(read)))
        return True
