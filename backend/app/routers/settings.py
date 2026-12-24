"""App settings + API connection tests + usage statistics + backups."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..services import backup, usage
from ..services.llm_client import PRESETS, has_credentials, list_models, test_connection
from ..services.settings_store import load_settings, mask_key, profile_of, save_settings, use_provider

router = APIRouter(prefix="/api/settings", tags=["settings"])

_ASSISTANT_FIELDS = ("provider", "base_url", "model", "temperature", "max_tokens", "context_chars", "reply_lang",
                     "thinking")


def _configured(cfg: dict) -> bool:
    """Everything a call needs is there (a model name, and a key unless the service is local)."""
    return has_credentials(cfg) and bool(cfg.get("model") or PRESETS.get(cfg.get("provider") or "", {}).get("default_model"))


def _keys(holder: dict) -> dict[str, str]:
    """Which services have a key stored, with the key masked: {"deepseek": "sk-…1234"}."""
    out = {p: mask_key(v.get("api_key")) for p, v in (holder.get("profiles") or {}).items() if isinstance(v, dict)}
    if holder.get("provider"):
        out[holder["provider"]] = mask_key(holder.get("api_key"))
    return {p: k for p, k in out.items() if k}


def _nested() -> dict:
    from ..services.assistant import assistant_config

    cfg = load_settings()
    a = assistant_config()
    return {
        "api": {
            "provider": cfg.get("provider"),
            "base_url": cfg.get("base_url"),
            "api_key_masked": mask_key(cfg.get("api_key")),
            "model": cfg.get("model"),
            "configured": _configured(cfg),
            "keys": _keys(cfg),
        },
        "translation": {
            "target_lang": cfg.get("target_lang"),
            "style": cfg.get("style"),
            "thinking": cfg.get("thinking") or "off",
        },
        "ui": cfg.get("ui") or {},
        "assistant": {
            **{k: a.get(k) for k in _ASSISTANT_FIELDS},
            "api_key_masked": mask_key(a.get("api_key")),
            "configured": _configured(a),
            "keys": _keys(a),
        },
        "pricing": {"currency": "¥", "models": {}, "peak": {"enabled": False}, **(cfg.get("pricing") or {})},
        "pricing_presets": {"deepseek": {"currency": "¥", "models": usage.DEEPSEEK_PRICING,
                                         "peak": usage.DEEPSEEK_PEAK, "as_of": "2026-11"}},
        "peak_now": usage.is_peak(cfg),
        "keys_encrypted": True,
    }


@router.get("")
def get_settings():
    return {**_nested(), "presets": PRESETS}


@router.put("")
def put_settings(payload: dict):
    """Only what is named in the payload changes. A new provider brings its own address, model and
    key (see use_provider); an address or a model in the same payload is meant for that provider."""
    flat: dict = {}
    api = payload.get("api") or {}
    if api:
        cur = load_settings()
        if api.get("provider"):
            use_provider(cur, str(api["provider"]))
        for key in ("base_url", "model"):
            if key in api:
                cur[key] = str(api[key] or "").strip()
        if api.get("api_key"):
            cur["api_key"] = str(api["api_key"]).strip()
        if api.get("clear_api_key"):
            cur["api_key"] = None
        flat.update({k: cur.get(k) for k in ("provider", "base_url", "model", "api_key", "profiles")})
    tr = payload.get("translation") or {}
    for key in ("target_lang", "style"):
        if key in tr:
            flat[key] = tr[key]
    if tr.get("thinking") in ("off", "low", "high", "max"):
        flat["thinking"] = tr["thinking"]
    if "ui" in payload:
        flat["ui"] = payload["ui"]
    if isinstance(payload.get("pricing"), dict):
        p = payload["pricing"]
        models = {}
        for name, v in (p.get("models") or {}).items():
            try:
                m = {"in": float(v.get("in") or 0), "out": float(v.get("out") or 0),
                     "peak_mult": max(1.0, float(v.get("peak_mult") or 1))}
                if v.get("in_hit") not in (None, ""):
                    m["in_hit"] = float(v["in_hit"])
                models[str(name)] = m
            except (TypeError, ValueError, AttributeError):
                continue
        pk = p.get("peak") if isinstance(p.get("peak"), dict) else {}
        try:
            ranges = [[float(a), float(b)] for a, b in (pk.get("ranges") or usage.DEEPSEEK_PEAK["ranges"])][:6]
        except (TypeError, ValueError):
            ranges = usage.DEEPSEEK_PEAK["ranges"]
        flat["pricing"] = {
            "currency": str(p.get("currency") or "¥")[:4], "models": models,
            "peak": {"enabled": bool(pk.get("enabled")), "utc_offset": float(pk.get("utc_offset", 8)),
                     "weekdays_only": bool(pk.get("weekdays_only", True)), "ranges": ranges},
        }
    if isinstance(payload.get("assistant"), dict):
        cur = dict(load_settings().get("assistant") or {})
        cur.pop("same_as_translation", None)
        a = payload["assistant"]
        if not cur.get("provider"):  # never set up: what the page shows is the default provider
            from ..services.assistant import assistant_config

            cur = {**assistant_config(), **cur, "provider": assistant_config().get("provider")}
        if a.get("copy_from_translation"):
            base = {**load_settings(), **{k: flat[k] for k in ("provider", "base_url", "model", "api_key") if k in flat}}
            use_provider(cur, base.get("provider"))
            for key in ("base_url", "model", "api_key"):
                cur[key] = base.get(key)
        elif a.get("provider"):
            use_provider(cur, str(a["provider"]))
        for key in _ASSISTANT_FIELDS:
            if key in a and key != "provider":
                cur[key] = a[key].strip() if isinstance(a[key], str) else a[key]
        if a.get("api_key"):
            cur["api_key"] = str(a["api_key"]).strip()
        if a.get("clear_api_key"):
            cur["api_key"] = None
        flat["assistant"] = cur
    save_settings(flat)
    return _nested()


@router.post("/test-connection")
async def test_conn(payload: dict | None = None):
    """Test the translation API (default) or the reading assistant's own API."""
    if payload and payload.get("target") == "assistant":
        from ..services.assistant import AssistantNotConfigured, assistant_settings

        try:
            cfg = assistant_settings(purpose="test")
        except AssistantNotConfigured as e:
            from ..services.assistant import assistant_config

            a = assistant_config()
            if not has_credentials(a):
                return {"ok": False, "error": str(e)}
            # key present but no model yet: still connect so the model list can be offered
            preset = PRESETS.get(a.get("provider") or "", {})
            cfg = {"provider": a.get("provider"), "base_url": a.get("base_url") or preset.get("base_url") or "",
                   "api_key": a.get("api_key"), "model": "", "_purpose": "test"}
        return await test_connection(cfg)
    cfg = load_settings()
    if payload:
        api = payload.get("api") or payload
        cfg.update(profile_of(cfg, api.get("provider")))  # another provider: with its own key
        for key in ("base_url", "model", "api_key"):
            if api.get(key):
                cfg[key] = api[key]
    if not has_credentials(cfg):
        return {"ok": False, "error": "请先填写 API Key"}
    return await test_connection(cfg)


@router.post("/models")
def fetch_models(payload: dict | None = None):
    """拉取模型列表. Uses the saved settings of `target` (translation / assistant), overridden by
    what the form currently shows (provider / base_url, and a key the user just typed) — no save needed."""
    payload = payload or {}
    base = load_settings()
    if payload.get("target") == "assistant":
        from ..services.assistant import assistant_config

        cfg = profile_of(assistant_config(), payload.get("provider"))
    else:
        cfg = profile_of(base, payload.get("provider"))
    if payload.get("base_url") is not None:
        cfg["base_url"] = payload["base_url"]
    if payload.get("api_key"):
        cfg["api_key"] = payload["api_key"]
    if not cfg.get("base_url"):
        cfg["base_url"] = PRESETS.get(cfg.get("provider") or "", {}).get("base_url") or ""
    if not cfg["base_url"]:
        return {"ok": False, "models": [], "error": "请先填写接口地址"}
    if not has_credentials(cfg):
        return {"ok": False, "models": [], "error": "请先填写 API Key"}
    return list_models(cfg)


@router.get("/usage")
def get_usage(days: int = 30):
    return usage.summary(load_settings(), max(1, min(days, 3650)))


@router.get("/backups")
def get_backups():
    return {"dir": str(backup.BACKUP_DIR), "keep": backup.KEEP, "items": backup.list_backups()}


@router.post("/backups")
def create_backup():
    p = backup.make_backup(force=True)
    if p is None:
        raise HTTPException(500, "备份失败：找不到数据库文件")
    return {"name": p.name, "items": backup.list_backups()}


@router.post("/backups/{name}/restore")
def restore_backup(name: str, request: Request):
    # a page from somewhere else can send a plain POST to this address, but not with this header
    if request.headers.get("x-pdftr-restore") != "1":
        raise HTTPException(403, "这个请求不是从阅读器里发出的")
    try:
        return backup.restore(name)
    except FileNotFoundError:
        raise HTTPException(404, "找不到这个备份")
    except backup.Busy as e:
        raise HTTPException(409, str(e))
    except backup.BadBackup as e:
        raise HTTPException(400, str(e))
