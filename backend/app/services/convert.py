"""Word documents and slides in: turn .docx / .doc / .rtf / .odt and .pptx / .ppt / .odp into a
PDF, which the rest of the app reads.

The best result comes from the program that made the file, so this asks, in order:

  1. Microsoft Office (Windows, through its COM interface, driven by PowerShell)
  2. WPS              (Windows, the same interface under its own names)
  3. LibreOffice      (any system, `soffice --headless --convert-to pdf`)
  4. built in         (.docx through MuPDF, .pptx through pptx_simple) — always there, but
                      much of the layout is lost, so the upload says so

Nothing new has to be installed for any of these; each one that is missing is skipped.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

import pymupdf as fitz

WORD_EXT = {".docx", ".doc", ".rtf", ".odt"}
SLIDE_EXT = {".pptx", ".ppt", ".odp"}
OFFICE_EXT = WORD_EXT | SLIDE_EXT
TIMEOUT = 180  # a long document in Word takes a while; a hung converter must not hang the upload

SIMPLE = "内置转换"


class ConvertError(Exception):
    """Shown to the user as it is."""


def _no_window() -> dict:
    if sys.platform == "win32":
        return {"creationflags": 0x08000000}  # CREATE_NO_WINDOW: no console flashing up
    return {}


# Paths travel in environment variables, so quotes or spaces in a file name cannot break
# the script. ReadOnly, no conversion prompt, not added to the recent list; the dummy
# password makes a protected file fail at once instead of waiting on a dialog.
_PS = r"""
$ErrorActionPreference = 'Stop'
$app = New-Object -ComObject $env:PDFTR_PROGID
try { $app.Visible = $false } catch {}
try { $app.DisplayAlerts = 0 } catch {}
try {
  $doc = $app.Documents.Open($env:PDFTR_SRC, $false, $true, $false, 'pdftr-no-password')
  try { $doc.ExportAsFixedFormat($env:PDFTR_OUT, 17) }
  catch { $doc.SaveAs2($env:PDFTR_OUT, 17) }
  $doc.Close(0)
} finally {
  try { $app.Quit() } catch {}
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
"""

COM_APPS = [("Microsoft Word", "Word.Application"), ("WPS 文字", "KWps.Application")]

# PowerPoint runs once for the whole desktop: the object may be the very program the reader has
# their own slides open in. It is only told to quit when it was not running before.
_PS_SLIDES = r"""
$ErrorActionPreference = 'Stop'
$was = [bool](Get-Process -Name POWERPNT, wpp -ErrorAction SilentlyContinue)
$app = New-Object -ComObject $env:PDFTR_PROGID
try { $app.DisplayAlerts = 1 } catch {}
try {
  $deck = $app.Presentations.Open($env:PDFTR_SRC, -1, 0, 0)
  $deck.SaveAs($env:PDFTR_OUT, 32)
  $deck.Close()
} finally {
  try { if (-not $was -and $app.Presentations.Count -eq 0) { $app.Quit() } } catch {}
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)
}
"""

SLIDE_APPS = [("Microsoft PowerPoint", "PowerPoint.Application"), ("WPS 演示", "KWpp.Application")]


def _via_com(progid: str, src: Path, out: Path, script: str = _PS) -> bool:
    ps = shutil.which("powershell") or shutil.which("pwsh")
    if not ps:
        return False
    env = {**os.environ, "PDFTR_PROGID": progid, "PDFTR_SRC": str(src), "PDFTR_OUT": str(out)}
    try:
        subprocess.run(
            [ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
            env=env, capture_output=True, timeout=TIMEOUT, check=False, **_no_window(),
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return _is_pdf(out)


def find_soffice() -> str | None:
    for name in ("soffice", "libreoffice"):
        p = shutil.which(name)
        if p:
            return p
    candidates = [
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "LibreOffice/program/soffice.exe",
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "LibreOffice/program/soffice.exe",
        Path("/Applications/LibreOffice.app/Contents/MacOS/soffice"),
    ]
    for c in candidates:
        if c.is_file():
            return str(c)
    return None


def _via_libreoffice(src: Path, out: Path) -> bool:
    exe = find_soffice()
    if not exe:
        return False
    with tempfile.TemporaryDirectory(prefix="pdftr-lo-") as tmp:
        # a profile of its own: works even while LibreOffice is open on the desktop
        profile = Path(tmp, "profile").as_uri()
        try:
            subprocess.run(
                [exe, f"-env:UserInstallation={profile}", "--headless", "--norestore",
                 "--convert-to", "pdf", "--outdir", tmp, str(src)],
                capture_output=True, timeout=TIMEOUT, check=False, **_no_window(),
            )
        except (OSError, subprocess.TimeoutExpired):
            return False
        made = Path(tmp, src.stem + ".pdf")
        if not _is_pdf(made):
            return False
        shutil.move(str(made), out)
    return True


def _via_mupdf(src: Path, out: Path) -> bool:
    if src.suffix.lower() != ".docx":
        return False
    try:
        with fitz.open(src) as d:
            pdf = d.convert_to_pdf()
        out.write_bytes(pdf)
    except Exception:
        return False
    return _is_pdf(out)


def _via_simple_slides(src: Path, out: Path) -> bool:
    if src.suffix.lower() != ".pptx":
        return False
    from .pptx_simple import render

    try:
        out.write_bytes(render(src.read_bytes()))
    except Exception:  # noqa: BLE001 — damaged, or nothing in it that can be drawn
        return False
    return _is_pdf(out)


def _is_pdf(p: Path) -> bool:
    try:
        if not p.is_file() or p.stat().st_size == 0:
            return False
        with fitz.open(p) as d:
            return d.is_pdf and d.page_count > 0
    except Exception:
        return False


# what the start of each kind of file looks like: LibreOffice would otherwise happily open a
# damaged or misnamed file as plain text and "convert" its bytes into a page of gibberish
_ZIP, _OLE = (b"PK\x03\x04",), (b"\xd0\xcf\x11\xe0",)
_MAGIC = {".docx": _ZIP, ".odt": _ZIP, ".doc": _OLE, ".rtf": (b"{\\rtf",), ".pptx": _ZIP, ".odp": _ZIP, ".ppt": _OLE}


def office_to_pdf(data: bytes, ext: str, work: Path) -> tuple[bytes, str]:
    """The PDF for a Word or slides file, and which program made it (SIMPLE: the built-in way)."""
    ext = ext.lower()
    if ext not in OFFICE_EXT:
        raise ConvertError("不支持这种文件")
    if not data.startswith(_MAGIC[ext]):
        raise ConvertError(f"这个文件不是有效的 {ext} 文档：它可能已损坏，或者扩展名不对")
    work.mkdir(parents=True, exist_ok=True)
    job = work / uuid.uuid4().hex
    job.mkdir()
    try:
        # a plain ASCII name: some converters trip over unusual characters in paths
        src = job / f"source{ext}"
        src.write_bytes(data)
        out = job / "out.pdf"
        if sys.platform == "win32":
            slides = ext in SLIDE_EXT
            for name, progid in SLIDE_APPS if slides else COM_APPS:
                if _via_com(progid, src, out, _PS_SLIDES if slides else _PS):
                    return out.read_bytes(), name
        if _via_libreoffice(src, out):
            return out.read_bytes(), "LibreOffice"
        if _via_mupdf(src, out) or _via_simple_slides(src, out):
            return out.read_bytes(), SIMPLE
    finally:
        shutil.rmtree(job, ignore_errors=True)
    if ext == ".docx":
        raise ConvertError("这个 Word 文件转换失败：它可能已损坏，或设置了打开密码")
    if ext == ".pptx":
        raise ConvertError("这份 PPT 转换失败：它可能已损坏，或设置了打开密码")
    if ext in SLIDE_EXT:
        raise ConvertError(
            f"打开 {ext} 文件需要电脑上装有 Microsoft PowerPoint、WPS 或 LibreOffice（都没找到，或转换失败）。"
            "也可以先另存为 .pptx 或 PDF 再导入"
        )
    raise ConvertError(
        f"打开 {ext} 文件需要电脑上装有 Microsoft Word、WPS 或 LibreOffice（都没找到，或转换失败）。"
        "也可以先在 Word 里另存为 .docx 或 PDF 再导入"
    )
