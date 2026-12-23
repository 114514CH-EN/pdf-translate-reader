"""What happens when the model service fails: clear words, no hopeless calls, no endless waiting."""
import asyncio
import json
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.db import get_db
from app.main import app
from app.services import llm_client as llm
from app.services import translate_worker as tw

FIXTURE = Path(__file__).parent / "fixture.pdf"


@pytest.fixture
def service():
    """A tiny OpenAI-compatible service whose next answers the test sets."""
    state = {"reply": None, "calls": 0}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            state["calls"] += 1
            code, headers, text = state["reply"](state["calls"], body)
            self.send_response(code)
            for k, v in {"Content-Type": "application/json", **headers}.items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(text.encode())

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    state["cfg"] = {"provider": "custom", "base_url": f"http://127.0.0.1:{srv.server_port}/v1", "api_key": "k", "model": "m"}
    yield state
    srv.shutdown()


def fails(code, msg="no", **headers):
    return lambda n, body: (code, headers, json.dumps({"error": {"message": msg}}))


def says(content):
    return 200, {}, json.dumps({"id": "x", "object": "chat.completion", "created": 1, "model": "m", "choices": [
        {"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}]})


def ask(service):
    return asyncio.run(llm.chat_completion(service["cfg"], [{"role": "user", "content": "hi"}]))


@pytest.mark.parametrize("code,words,hopeless", [
    (401, "API Key 无效", True), (402, "余额不足", True), (404, "找不到这个模型", True), (403, "没有权限", False),
])
def test_refusals_are_explained(service, code, words, hopeless):
    service["reply"] = fails(code, "their own words")
    with pytest.raises(Exception) as e:
        ask(service)
    text = llm.explain_error(e.value)
    assert words in text and "their own words" in text and "Error" not in text
    assert llm.is_hopeless(e.value) is hopeless
    assert service["calls"] == 1  # asking again would not help


def test_web_page_instead_of_a_model(service):
    service["reply"] = lambda n, b: (200, {"Content-Type": "text/html"}, "<html>login</html>")
    with pytest.raises(llm.ModelReplyError, match="Base URL"):
        ask(service)


def test_answer_in_the_wrong_format_is_explained():
    with pytest.raises(json.JSONDecodeError) as e:
        json.loads("Sure! Here is the summary")
    assert "格式" in llm.explain_error(e.value) and "Error" not in llm.explain_error(e.value)


def test_retry_after(service, monkeypatch):
    waits = []

    async def no_wait(s):
        waits.append(s)

    monkeypatch.setattr(llm, "_sleep", no_wait)
    # a date is allowed too (it used to break the call)
    when = format_datetime(datetime.now(timezone.utc) + timedelta(seconds=20), usegmt=True)
    service["reply"] = lambda n, b: (429, {"Retry-After": when}, "{}") if n == 1 else says("ok")
    assert ask(service) == "ok"
    assert 10 < waits[0] <= 20
    # "come back in an hour": say so now instead of looking stuck
    service.update(calls=0, reply=fails(429, "daily quota", **{"Retry-After": "3600"}))
    with pytest.raises(Exception) as e:
        ask(service)
    assert service["calls"] == 1 and "额度" in llm.explain_error(e.value)


def run_job(monkeypatch, model, items=1):
    monkeypatch.setattr(tw, "chat_completion", model)
    monkeypatch.setattr(tw, "MAX_BATCH_ITEMS", items)
    client = TestClient(app)
    doc = client.post("/api/documents", files={"file": ("f.pdf", FIXTURE.read_bytes(), "application/pdf")}).json()["doc_id"]
    try:
        job = tw.start_translate_job(doc, {"scope": "doc", "force": True})
        end = time.time() + 30
        while time.time() < end:
            with get_db() as db:
                row = dict(db.execute("SELECT * FROM jobs WHERE id=?", (job,)).fetchone())
            if row["status"] not in ("queued", "running"):
                break
            time.sleep(0.05)
        return row
    finally:
        client.delete(f"/api/documents/{doc}")


def good(messages):
    ids = re.findall(r"<<<id=(\d+) type=\w+(?: sentences=(\d+))?>>>\n(.*?)(?=\n\n<<<id=|\Z)", messages[-1]["content"], re.S)
    return json.dumps({"translations": [
        {"id": int(i), "sentences": [f"第{k + 1}句译文。" for k in range(int(n))]} if n
        else {"id": int(i), "translation": "一段译文。" + " ".join(tw.PH_RE.findall(t))} for i, n, t in ids]}, ensure_ascii=False)


def test_job_stops_when_the_service_is_down(monkeypatch):
    calls = []

    async def down_later(cfg, messages, **kw):
        calls.append(1)
        if len(calls) <= tw.WAVE:
            return good(messages)
        raise llm.ModelReplyError("模型服务暂时出错")

    row = run_job(monkeypatch, down_later)
    assert row["status"] == "done_with_errors" and row["error"] == "模型服务暂时出错"
    # one good wave, two lost ones, then no more asking; the rest is offered for retry
    assert len(calls) <= tw.WAVE * 3
    assert row["done"] == row["total"] and row["failed"] == len(json.loads(row["result_json"])["failed_ids"]) > 0


def test_unusable_answers_have_a_reason(monkeypatch):
    async def chatty(cfg, messages, **kw):
        return "Sorry, I cannot do that."

    row = run_job(monkeypatch, chatty, items=12)
    assert row["status"] == "error" and "格式" in row["error"]
