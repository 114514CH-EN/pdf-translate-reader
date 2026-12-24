"""v1.27: every service keeps its own key, a document keeps its own language and can be renamed,
a backup can be brought back, deleted documents share one usage row."""
import json
import shutil
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import CONFIG_PATH, UPLOAD_DIR
from app.db import get_db
from app.main import app
from app.services import backup, settings_store

OURS = {"X-PDFTR-Restore": "1"}
FIXTURE = Path(__file__).parent / "fixture.pdf"


@pytest.fixture()
def c():
    before = settings_store.load_settings()
    with get_db() as db:  # as on a first start, whatever ran before
        db.execute("DELETE FROM settings WHERE key='app_config'")
    with TestClient(app) as cl:
        yield cl
    with get_db() as db:  # leave the settings as they were for the other tests
        db.execute("DELETE FROM settings WHERE key='app_config'")
    settings_store.save_settings(before)


def _upload(c, name="settings-logic.pdf"):
    with open(FIXTURE, "rb") as f:
        return c.post("/api/documents", files={"file": (name, f, "application/pdf")}).json()["doc_id"]


def test_a_key_stays_with_its_service(c):
    put = lambda api: c.put("/api/settings", json={"api": api}).json()["api"]  # noqa: E731
    put({"provider": "deepseek", "api_key": "sk-deepseek-0001", "model": "deepseek-v4-pro"})
    a = put({"provider": "openai"})
    # its own address and model, and no key: the DeepSeek one is not carried over
    assert a["base_url"] == "https://api.openai.com/v1" and a["model"] == "gpt-4o-mini"
    assert a["api_key_masked"] is None and a["configured"] is False
    assert list(a["keys"]) == ["deepseek"]
    a = put({"api_key": "sk-openai-0002"})
    assert a["configured"] and set(a["keys"]) == {"deepseek", "openai"}
    a = put({"provider": "deepseek"})
    assert a["model"] == "deepseek-v4-pro" and a["api_key_masked"].endswith("0001") and a["configured"]
    a = put({"clear_api_key": True})
    assert a["api_key_masked"] is None and list(a["keys"]) == ["openai"]
    # nothing readable is stored or answered
    with get_db() as db:
        raw = db.execute("SELECT value_json FROM settings WHERE key='app_config'").fetchone()["value_json"]
    assert "sk-openai" not in raw and "sk-openai" not in CONFIG_PATH.read_text(encoding="utf-8")
    assert "sk-openai-0002" not in json.dumps(c.get("/api/settings").json())


def test_models_of_another_service_are_asked_with_its_own_key(c, monkeypatch):
    from app.routers import settings as router

    asked = []
    monkeypatch.setattr(router, "list_models", lambda cfg: asked.append(cfg) or {"ok": True, "models": []})
    c.put("/api/settings", json={"api": {"provider": "deepseek", "api_key": "sk-deepseek-0001"}})
    r = c.post("/api/settings/models", json={"provider": "openai"}).json()
    assert r["ok"] is False and not asked  # no key for it yet: nothing was sent anywhere
    c.post("/api/settings/models", json={"provider": "openai", "api_key": "sk-typed"})
    assert asked[0]["api_key"] == "sk-typed" and asked[0]["base_url"] == "https://api.openai.com/v1"
    c.post("/api/settings/models", json={"target": "translation"})
    assert asked[1]["api_key"] == "sk-deepseek-0001" and "deepseek.com" in asked[1]["base_url"]


def test_the_assistant_has_profiles_too(c):
    put = lambda a: c.put("/api/settings", json={"assistant": a}).json()["assistant"]  # noqa: E731
    c.put("/api/settings", json={"api": {"provider": "deepseek", "api_key": "sk-translate-1"}})
    a = put({"provider": "qwen", "api_key": "sk-qwen-0009"})
    assert a["model"] == "qwen-plus" and a["configured"]
    a = put({"copy_from_translation": True})
    assert a["provider"] == "deepseek" and a["api_key_masked"].endswith("te-1")
    a = put({"provider": "qwen"})
    assert a["api_key_masked"].endswith("0009") and set(a["keys"]) == {"qwen", "deepseek"}
    a = put({"temperature": 0.7})  # one field changes one field
    assert a["provider"] == "qwen" and a["temperature"] == 0.7 and a["api_key_masked"].endswith("0009")


def test_old_plain_keys_in_profiles_are_encrypted(c):
    with get_db() as db:
        db.execute("DELETE FROM settings WHERE key='app_config'")
        db.execute("INSERT INTO settings (key, value_json) VALUES ('app_config', ?)", (json.dumps(
            {"provider": "deepseek", "profiles": {"openai": {"api_key": "sk-plain-77"}}}),))
    assert settings_store.migrate_secrets() is True
    assert "sk-plain-77" not in CONFIG_PATH.read_text(encoding="utf-8")
    assert settings_store.load_settings()["profiles"]["openai"]["api_key"] == "sk-plain-77"


def test_rename(c):
    d = _upload(c)
    assert c.put(f"/api/documents/{d}", json={"title": "  第 3 讲: 伯努利/方程 "}).json()["title"] == "第 3 讲 伯努利方程"
    assert next(x for x in c.get("/api/documents").json() if x["id"] == d)["title"] == "第 3 讲 伯努利方程"
    assert c.put(f"/api/documents/{d}", json={"title": " ??? "}).status_code == 400
    assert c.put("/api/documents/999999", json={"title": "x"}).status_code == 404
    c.delete(f"/api/documents/{d}")


def test_a_document_keeps_its_language(c):
    """Another language in the settings is for new documents; the old ones go on being shown,
    edited and exported in theirs."""
    c.put("/api/settings", json={"translation": {"target_lang": "zh"}})
    d = _upload(c)
    page = c.get(f"/api/documents/{d}/pages/1/blocks").json()
    b = next(x for x in page["blocks"] if x["type"] == "paragraph")["id"]
    c.put(f"/api/blocks/{b}/translation", json={"text": "中文译文"})
    c.put("/api/settings", json={"translation": {"target_lang": "ja"}})

    def text():
        blocks = c.get(f"/api/documents/{d}/pages/1/blocks").json()["blocks"]
        return next(x for x in blocks if x["id"] == b)["translation"]

    assert text() == "中文译文"
    c.put(f"/api/blocks/{b}/translation", json={"text": "改过的译文"})
    assert text() == "改过的译文"  # it was stored as Japanese before, and the page did not change
    assert "改过的译文" in c.post(f"/api/documents/{d}/export", json={"format": "md"}).content.decode("utf-8")
    assert c.post(f"/api/documents/{d}/replace", json={"find": "改过", "dry_run": True}).json()["hits"] == 1

    new = c.post("/api/documents/blank", json={"title": "new"}).json()["doc_id"]
    langs = {x["id"]: x["target_lang"] for x in c.get("/api/documents").json()}
    assert langs[new] == "ja" and langs[d] == "zh"
    # one document can be changed on purpose, and changed back
    assert c.put(f"/api/documents/{d}", json={"target_lang": "ja"}).json()["target_lang"] == "ja"
    assert not text()
    c.put(f"/api/documents/{d}", json={"target_lang": "zh"})
    assert text() == "改过的译文"
    assert c.put(f"/api/documents/{d}", json={"target_lang": "tlh"}).status_code == 400
    for x in (d, new):
        c.delete(f"/api/documents/{x}")


def test_restore_a_backup(c):
    d1, d2 = _upload(c, "kept.pdf"), c.post("/api/documents/blank", json={"title": "deleted later"}).json()["doc_id"]
    c.put("/api/settings", json={"api": {"provider": "deepseek", "api_key": "sk-old-0001"}})
    with get_db() as db:
        db.execute("INSERT INTO notes (doc_id, page_no, content) VALUES (?, 1, 'kept note')", (d1,))
    shot = c.post("/api/settings/backups").json()["name"]
    # afterwards: a note is lost, a document deleted, another one added, the key changed
    with get_db() as db:
        db.execute("DELETE FROM notes WHERE doc_id=?", (d1,))
    c.delete(f"/api/documents/{d2}")
    d3 = c.post("/api/documents/blank", json={"title": "newer"}).json()["doc_id"]
    c.put("/api/settings", json={"api": {"api_key": "sk-new-0002"}})
    older = backup.BACKUP_DIR / "pdf_translate-20200101-000000.db"  # the oldest of all: the one pruned next
    shutil.move(backup.BACKUP_DIR / shot, older)

    r = c.post(f"/api/settings/backups/{older.name}/restore", headers=OURS).json()
    assert r["ok"] and r["before"] and "deleted later" in r["missing"] and r["repaged"] == []
    assert (backup.BACKUP_DIR / r["before"]).is_file() and older.is_file()
    ids = {x["id"] for x in c.get("/api/documents").json()}
    assert d1 in ids and d2 not in ids and d3 not in ids
    assert "kept note" in c.get(f"/api/notes?doc_id={d1}").text
    assert c.get("/api/settings").json()["api"]["api_key_masked"].endswith("0002")  # settings stay
    # the number of the newer document is not given out twice: its folder is still there
    assert c.post("/api/documents/blank", json={"title": "n"}).json()["doc_id"] > d3
    # and back again
    r = c.post(f"/api/settings/backups/{r['before']}/restore", headers=OURS).json()
    assert d3 in {x["id"] for x in c.get("/api/documents").json()}
    for x in {x["id"] for x in c.get("/api/documents").json()} & {d1, d3}:
        c.delete(f"/api/documents/{x}")
    shutil.rmtree(UPLOAD_DIR / str(d2), ignore_errors=True)
    older.unlink()


def test_a_bad_backup_changes_nothing(c):
    n = len(c.get("/api/documents").json())
    assert c.post("/api/settings/backups/pdf_translate-20200102-000000.db/restore").status_code == 403  # another site's page
    bad = backup.BACKUP_DIR / "pdf_translate-20200102-000000.db"
    backup.BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    bad.write_bytes(b"not a database at all" * 50)
    assert c.post(f"/api/settings/backups/{bad.name}/restore", headers=OURS).status_code == 400
    bad.unlink()
    assert c.post("/api/settings/backups/..%2Fpdf_translate.db/restore", headers=OURS).status_code in (404, 405)
    assert c.post("/api/settings/backups/config.json/restore", headers=OURS).status_code == 404
    good = backup.make_backup(force=True)
    with get_db() as db:
        d = db.execute("INSERT INTO documents (title, file_path, status) VALUES ('busy', '', 'ready')").lastrowid
        db.execute("INSERT INTO jobs (doc_id, kind, status) VALUES (?, 'translate', 'running')", (d,))
    r = c.post(f"/api/settings/backups/{good.name}/restore", headers=OURS)
    assert r.status_code == 409 and "进行" in r.json()["detail"]
    with get_db() as db:
        db.execute("DELETE FROM documents WHERE id=?", (d,))
    assert len(c.get("/api/documents").json()) == n


def test_deleted_documents_share_one_usage_row(c):
    with get_db() as db:
        for doc in (900001, 900002):
            db.execute("INSERT INTO usage_log (doc_id, purpose, model, prompt_tokens, completion_tokens)"
                       " VALUES (?, 'translate', 'm', 100, 10)", (doc,))
    rows = c.get("/api/settings/usage").json()["by_doc"]
    gone = [r for r in rows if r["doc_id"] == 0]
    assert len(gone) == 1 and gone[0]["tokens"] >= 220 and rows[-1] is gone[0]
    assert all(r["title"] for r in rows if r["doc_id"])
    with get_db() as db:
        db.execute("DELETE FROM usage_log WHERE doc_id>=900001")
