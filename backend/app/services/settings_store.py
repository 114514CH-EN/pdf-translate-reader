"""Settings persistence: SQLite settings table mirrored to data/config.json."""
from __future__ import annotations

import copy
import json
from typing import Any

from ..config import save_config
from ..db import get_db
from .llm_client import DEFAULT_CONFIG, PRESETS
from .secret_store import decrypt, encrypt, is_encrypted


def _stored() -> dict[str, Any]:
    with get_db() as db:
        row = db.execute("SELECT value_json FROM settings WHERE key='app_config'").fetchone()
    if row:
        try:
            return json.loads(row["value_json"])
        except Exception:
            pass
    return {}


def _key_holders(cfg: dict[str, Any]) -> list[dict[str, Any]]:
    """Every dict of the settings that holds an API key: the two services in use (translation,
    reading assistant) and the ones set up earlier, kept under ``profiles``."""
    out = [cfg]
    if isinstance(cfg.get("assistant"), dict):
        out.append(cfg["assistant"])
    for holder in list(out):
        if isinstance(holder.get("profiles"), dict):
            out += [p for p in holder["profiles"].values() if isinstance(p, dict)]
    return out


def load_settings() -> dict[str, Any]:
    """Settings with API keys decrypted (keys are stored encrypted, see secret_store)."""
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    cfg.update(_stored())
    for holder in _key_holders(cfg):
        holder["api_key"] = decrypt(holder.get("api_key"))
    return cfg


def _for_storage(cfg: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(cfg)
    for holder in _key_holders(out):
        holder["api_key"] = encrypt(holder.get("api_key"))
    return out


PROFILE_FIELDS = ("base_url", "model", "api_key")


def use_provider(holder: dict[str, Any], provider: str) -> None:
    """Change the service in place. Address, model and key belong to a service: those of the one
    left are put away, and the new one gets what was filled in for it before, else its presets.
    So a key can never be sent to a service it was not entered for."""
    old = holder.get("provider")
    if provider == old:
        return
    profiles = dict(holder.get("profiles") or {})
    if old:
        profiles[old] = {k: holder.get(k) for k in PROFILE_FIELDS}
    saved = profiles.pop(provider, None) or {}
    preset = PRESETS.get(provider, {})
    holder["profiles"] = profiles
    holder["provider"] = provider
    holder["base_url"] = saved.get("base_url") or preset.get("base_url") or ""
    holder["model"] = saved.get("model") or preset.get("default_model") or ""
    holder["api_key"] = saved.get("api_key")


def profile_of(holder: dict[str, Any], provider: str | None) -> dict[str, Any]:
    """Address, model and key of one service, whether it is the one in use or not."""
    tmp = {k: holder.get(k) for k in ("provider", "profiles", *PROFILE_FIELDS)}
    if provider:
        use_provider(tmp, provider)
    tmp.pop("profiles", None)
    return tmp


def save_settings(cfg: dict[str, Any]) -> dict[str, Any]:
    merged = load_settings()
    merged.update(cfg)
    stored = _for_storage(merged)
    with get_db() as db:
        db.execute(
            "INSERT INTO settings (key, value_json) VALUES ('app_config', ?)"
            " ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",
            (json.dumps(stored, ensure_ascii=False),),
        )
    save_config(stored)  # data/config.json mirror never holds a plain key
    return merged


def migrate_secrets() -> bool:
    """Startup: re-save settings whose API keys are still stored in plain text."""
    raw = _stored()
    keys = [h.get("api_key") for h in _key_holders(raw)]
    if any(k and not is_encrypted(k) for k in keys):
        save_settings({})
        return True
    return False


def bump_glossary_rev() -> int:
    cfg = load_settings()
    rev = int(cfg.get("glossary_rev") or 0) + 1
    save_settings({"glossary_rev": rev})
    return rev


def mask_key(key: str | None) -> str | None:
    if not key:
        return None
    if len(key) <= 8:
        return "****"
    return key[:3] + "…" + key[-4:]
