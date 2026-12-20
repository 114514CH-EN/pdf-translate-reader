"""Two documents translated at the same time: both finish, sharing one limit on model calls."""
import asyncio
import json
import re
import threading
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app
from app.services import translate_worker as tw

FIXTURE = Path(__file__).parent / "fixture.pdf"
PAPER = Path(__file__).parent / "data" / "sample-paper.pdf"


def test_two_documents_translate_at_once(monkeypatch):
    lock = threading.Lock()
    live = {"now": 0, "most": 0, "calls": 0}

    async def slow_model(cfg, messages, **kw):
        with lock:
            live["now"] += 1
            live["calls"] += 1
            live["most"] = max(live["most"], live["now"])
        try:
            await asyncio.sleep(0.15)
            user = messages[-1]["content"]
            out = []
            for m in re.finditer(r"<<<id=(\d+) type=\w+(?: sentences=(\d+))?>>>\n(.*?)(?=\n\n<<<id=|\Z)", user, re.S):
                bid, n, text = int(m.group(1)), m.group(2), m.group(3)
                phs = " ".join(tw.PH_RE.findall(text))
                if n:
                    out.append({"id": bid, "sentences": [f"这是第{i + 1}句的译文。" for i in range(int(n))]})
                else:
                    out.append({"id": bid, "translation": f"这是一段测试译文。{phs}".strip()})
            return json.dumps({"translations": out}, ensure_ascii=False)
        finally:
            with lock:
                live["now"] -= 1

    monkeypatch.setattr(tw, "chat_completion", slow_model)
    monkeypatch.setattr(tw, "MAX_BATCH_ITEMS", 1)  # many small batches: the jobs really queue for the limit
    client = TestClient(app)
    ids = [client.post("/api/documents", files={"file": (p.name, p.read_bytes(), "application/pdf")}).json()["doc_id"]
           for p in (FIXTURE, PAPER, FIXTURE)]
    try:
        jobs = [tw.start_translate_job(d, {"scope": "doc", "force": True}) for d in ids]
        deadline = time.time() + 60
        while time.time() < deadline:
            with get_db() as db:
                st = [db.execute("SELECT status, error FROM jobs WHERE id=?", (j,)).fetchone() for j in jobs]
            if all(s["status"] not in ("queued", "running") for s in st):
                break
            time.sleep(0.1)
        assert [s["status"] for s in st] == ["done"] * 3, [dict(s) for s in st]
        assert live["calls"] > 3
        assert 2 <= live["most"] <= 3  # shared: never more than three model calls at once
    finally:
        for d in ids:
            client.delete(f"/api/documents/{d}")


def test_document_deleted_while_translating(monkeypatch):
    """Deleting a document mid-translation: the job ends quietly, no thread dies with a traceback."""
    crashes = []
    monkeypatch.setattr(threading, "excepthook", lambda a: crashes.append(a.exc_value))
    started = threading.Event()

    async def slow_model(cfg, messages, **kw):
        started.set()
        await asyncio.sleep(0.3)
        ids = [int(x) for x in re.findall(r"<<<id=(\d+)", messages[-1]["content"])]
        return json.dumps({"translations": [{"id": i, "translation": "这是一段测试译文。"} for i in ids]}, ensure_ascii=False)

    monkeypatch.setattr(tw, "chat_completion", slow_model)
    monkeypatch.setattr(tw, "MAX_BATCH_ITEMS", 1)
    client = TestClient(app)
    doc_id = client.post("/api/documents", files={"file": ("p.pdf", FIXTURE.read_bytes(), "application/pdf")}).json()["doc_id"]
    job = tw.start_translate_job(doc_id, {"scope": "doc", "force": True})
    assert started.wait(10)
    assert client.delete(f"/api/documents/{doc_id}").status_code in (200, 204)
    time.sleep(1.5)
    with get_db() as db:
        row = db.execute("SELECT status FROM jobs WHERE id=?", (job,)).fetchone()
    assert row is None or row["status"] not in ("queued", "running")
    assert crashes == []
