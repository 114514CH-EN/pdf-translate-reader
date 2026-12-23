"""Slides without PowerPoint: a plain rendering of a .pptx, one page per slide.

Used only when neither PowerPoint, WPS nor LibreOffice is there. Text boxes, bullets, tables,
pictures and plain filled boxes land where the slide has them; charts, SmartArt, effects and
animations are left out (the upload says so).
"""
from __future__ import annotations

import html
import posixpath
import re
import xml.etree.ElementTree as ET
import zipfile
from io import BytesIO

import pymupdf as fitz

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
PT = 12700  # EMU per point
MAX_SLIDES = 400
MAX_XML = 40_000_000  # one part, unpacked: a crafted file must not fill the memory


class _Deck:
    def __init__(self, data: bytes):
        self.z = zipfile.ZipFile(BytesIO(data))
        self.names = set(self.z.namelist())
        self._xml: dict[str, ET.Element | None] = {}

    def xml(self, name: str) -> ET.Element | None:
        if name not in self._xml:
            root = None
            if name in self.names and self.z.getinfo(name).file_size <= MAX_XML:
                raw = self.z.read(name)
                if b"<!DOCTYPE" not in raw[:2000]:  # no entity tricks: Office never writes one
                    try:
                        root = ET.fromstring(raw)
                    except ET.ParseError:
                        root = None
            self._xml[name] = root
        return self._xml[name]

    def rels(self, name: str) -> dict[str, tuple[str, str]]:
        """{rId: (kind, part name)}"""
        folder, base = posixpath.split(name)
        root = self.xml(f"{folder}/_rels/{base}.rels")
        out = {}
        for r in root if root is not None else ():
            if r.get("TargetMode") == "External":
                continue
            target = r.get("Target") or ""
            part = target.lstrip("/") if target.startswith("/") else posixpath.normpath(posixpath.join(folder, target))
            out[r.get("Id") or ""] = ((r.get("Type") or "").rsplit("/", 1)[-1], part)
        return out

    def one(self, name: str, kind: str) -> str | None:
        return next((p for k, p in self.rels(name).values() if k == kind), None)


def _box(el: ET.Element | None) -> tuple[float, float, float, float] | None:
    xf = None if el is None else el.find(f"{P}spPr/{A}xfrm")
    if xf is None and el is not None:
        xf = el.find(f"{P}xfrm")
    if xf is None or xf.find(f"{A}off") is None or xf.find(f"{A}ext") is None:
        return None
    o, e = xf.find(f"{A}off"), xf.find(f"{A}ext")
    return float(o.get("x", 0)) / PT, float(o.get("y", 0)) / PT, float(e.get("cx", 0)) / PT, float(e.get("cy", 0)) / PT


def _ph(el: ET.Element) -> tuple[str, str] | None:
    p = el.find(f"{P}nvSpPr/{P}nvPr/{P}ph")
    if p is None:
        p = el.find(f"{P}nvPicPr/{P}nvPr/{P}ph")
    return None if p is None else (p.get("type") or "body", p.get("idx") or "")


def _find_ph(root: ET.Element | None, want: tuple[str, str]) -> ET.Element | None:
    if root is None:
        return None
    same = {"ctrTitle": "title", "subTitle": "body", "obj": "body"}
    kind = same.get(want[0], want[0])
    fallback = None
    for sp in root.iter(f"{P}sp"):
        have = _ph(sp)
        if have is None:
            continue
        if want[1] and have[1] == want[1]:
            return sp
        if same.get(have[0], have[0]) == kind and fallback is None:
            fallback = sp
    return fallback


def _theme_colours(deck: _Deck, master: str | None) -> dict[str, str]:
    theme = deck.xml(deck.one(master, "theme") or "") if master else None
    out = {}
    if theme is not None:
        for c in theme.iter(f"{A}clrScheme"):
            for slot in c:
                v = next(iter(slot), None)
                if v is not None:
                    out[slot.tag.replace(A, "")] = v.get("lastClr") or v.get("val") or "000000"
    for a, b in (("tx1", "dk1"), ("bg1", "lt1"), ("tx2", "dk2"), ("bg2", "lt2")):
        out.setdefault(a, out.get(b, "000000" if a.startswith("tx") else "FFFFFF"))
    return out


def _colour(fill: ET.Element | None, theme: dict[str, str]) -> str | None:
    """A solid fill as RRGGBB."""
    if fill is None:
        return None
    s = fill if fill.tag == f"{A}solidFill" else fill.find(f"{A}solidFill")
    if s is None:
        return None
    c = next(iter(s), None)
    if c is None:
        return None
    v = theme.get(c.get("val") or "") if c.tag == f"{A}schemeClr" else c.get("lastClr") or c.get("val")
    if not v or not re.fullmatch(r"[0-9A-Fa-f]{6}", v):
        return None
    rgb = [int(v[i:i + 2], 16) for i in (0, 2, 4)]
    mod, off = c.find(f"{A}lumMod"), c.find(f"{A}lumOff")
    if mod is not None:
        rgb = [x * int(mod.get("val", 100000)) / 100000 for x in rgb]
    if off is not None:
        rgb = [x + 255 * int(off.get("val", 0)) / 100000 for x in rgb]
    return "".join(f"{min(255, max(0, round(x))):02X}" for x in rgb)


def _rgb(v: str) -> tuple[float, float, float]:
    return tuple(int(v[i:i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


def _size_of(level: int, sources: list[ET.Element | None], default: float) -> float:
    """The font size of a list level, from the first of the places that say one."""
    for el in sources:
        if el is None:
            continue
        for d in el.iter(f"{A}lvl{level + 1}pPr"):
            r = d.find(f"{A}defRPr")
            if r is not None and r.get("sz"):
                return int(r.get("sz", 1800)) / 100
    return default


def _text(body: ET.Element, sizes, theme: dict[str, str], bullets: bool) -> tuple[str, bool]:
    """A text body as HTML, and whether it holds anything."""
    out, any_text = [], False
    for p in body.iter(f"{A}p"):
        pr = p.find(f"{A}pPr")
        level = int(pr.get("lvl", 0)) if pr is not None else 0
        align = {"ctr": "center", "r": "right", "just": "justify"}.get((pr.get("algn") if pr is not None else "") or "", "left")
        runs = []
        base = sizes(level)
        for r in p:
            if r.tag == f"{A}br":
                runs.append("<br/>")
                continue
            if r.tag not in (f"{A}r", f"{A}fld"):
                continue
            t = "".join(x.text or "" for x in r.iter(f"{A}t"))
            if not t:
                continue
            any_text = any_text or bool(t.strip())
            rp = r.find(f"{A}rPr")
            st = [f"font-size:{(int(rp.get('sz')) / 100 if rp is not None and rp.get('sz') else base):.1f}pt"]
            if rp is not None:
                if rp.get("b") == "1":
                    st.append("font-weight:bold")
                if rp.get("i") == "1":
                    st.append("font-style:italic")
                c = _colour(rp, theme)
                if c:
                    st.append(f"color:#{c}")
                shift = int(rp.get("baseline") or 0)
                if shift:
                    t = f"\0{'sup' if shift > 0 else 'sub'}\1{t}\2"
            t = html.escape(t).replace("\0sup\1", "<sup>").replace("\0sub\1", "<sub>")
            if "\2" in t:
                t = t.replace("\2", "</sup>" if "<sup>" in t else "</sub>")
            runs.append(f"<span style=\"{';'.join(st)}\">{t}</span>")
        no_mark = pr is not None and pr.find(f"{A}buNone") is not None
        own_mark = pr is not None and (pr.find(f"{A}buChar") is not None or pr.find(f"{A}buAutoNum") is not None)
        mark = "• " if runs and ((bullets and not no_mark) or own_mark) else ""
        indent = level * 18 if (bullets or own_mark) else 0
        out.append(f"<p style=\"margin:0 0 4pt {indent}pt;text-align:{align};font-size:{base:.1f}pt\">{mark}{''.join(runs) or '&nbsp;'}</p>")
    return "".join(out), any_text


def _shapes(tree: ET.Element, dx=0.0, dy=0.0, sx=1.0, sy=1.0):
    """Every shape with its group's transform: (element, map from its own box to the slide's)."""
    for el in tree:
        if el.tag == f"{P}grpSp":
            xf = el.find(f"{P}grpSpPr/{A}xfrm")
            t = (dx, dy, sx, sy)
            if xf is not None and xf.find(f"{A}chExt") is not None:
                g = {k: xf.find(f"{A}{k}") for k in ("off", "ext", "chOff", "chExt")}
                if all(v is not None for v in g.values()):
                    ex = float(g["ext"].get("cx", 1)) / max(1.0, float(g["chExt"].get("cx", 1)))
                    ey = float(g["ext"].get("cy", 1)) / max(1.0, float(g["chExt"].get("cy", 1)))
                    ox = float(g["off"].get("x", 0)) / PT - float(g["chOff"].get("x", 0)) / PT * ex
                    oy = float(g["off"].get("y", 0)) / PT - float(g["chOff"].get("y", 0)) / PT * ey
                    t = (dx + ox * sx, dy + oy * sy, sx * ex, sy * ey)
            yield from _shapes(el, *t)
        elif el.tag in (f"{P}sp", f"{P}pic", f"{P}graphicFrame", f"{P}cxnSp"):
            yield el, (dx, dy, sx, sy)


def render(data: bytes) -> bytes:
    deck = _Deck(data)
    main = "ppt/presentation.xml"
    root = deck.xml(main)
    if root is None:
        raise ValueError("not a presentation")
    size = root.find(f"{P}sldSz")
    w = float(size.get("cx", 9144000)) / PT if size is not None else 720.0
    h = float(size.get("cy", 6858000)) / PT if size is not None else 540.0
    rels = deck.rels(main)
    pdf = fitz.open()
    for ref in list(root.iter(f"{P}sldId"))[:MAX_SLIDES]:
        part = rels.get(ref.get(f"{R}id") or "", ("", ""))[1]
        slide = deck.xml(part)
        if slide is None or slide.get("show") == "0":
            continue
        layout = deck.one(part, "slideLayout")
        master = deck.one(layout, "slideMaster") if layout else None
        lroot, mroot = deck.xml(layout or ""), deck.xml(master or "")
        theme = _theme_colours(deck, master)
        page = pdf.new_page(width=w, height=h)
        for where in (slide, lroot, mroot):
            bg = _colour(where.find(f"{P}cSld/{P}bg/{P}bgPr"), theme) if where is not None else None
            if bg:
                page.draw_rect(page.rect, color=None, fill=_rgb(bg))
                break
        styles = mroot.find(f"{P}txStyles") if mroot is not None else None
        pictures = deck.rels(part)
        tree = slide.find(f"{P}cSld/{P}spTree")
        for el, (dx, dy, sx, sy) in _shapes(tree) if tree is not None else ():
            ph = _ph(el)
            lph = _find_ph(lroot, ph) if ph else None
            mph = _find_ph(mroot, ph) if ph else None
            box = _box(el) or _box(lph) or _box(mph)
            if box is None:
                continue
            x, y, bw, bh = box
            rect = fitz.Rect(dx + x * sx, dy + y * sy, dx + (x + bw) * sx, dy + (y + bh) * sy)
            if rect.is_empty or rect.width < 2 or rect.height < 2:
                continue
            if el.tag == f"{P}pic":
                blip = el.find(f"{P}blipFill/{A}blip")
                name = pictures.get(blip.get(f"{R}embed") or "", ("", ""))[1] if blip is not None else ""
                if name in deck.names:
                    try:
                        page.insert_image(rect & page.rect, stream=deck.z.read(name), keep_proportion=False)
                    except Exception:  # noqa: BLE001 — a format that cannot be drawn (EMF, WMF)
                        page.draw_rect(rect, color=(0.8, 0.8, 0.8), width=0.7)
                continue
            if el.tag == f"{P}graphicFrame":
                _table(page, el, rect, theme)
                continue
            sp = el.find(f"{P}spPr")
            fill = _colour(sp, theme)
            line = _colour(sp.find(f"{A}ln"), theme) if sp is not None and sp.find(f"{A}ln") is not None else None
            if el.tag == f"{P}cxnSp":
                page.draw_line(rect.tl, rect.br, color=_rgb(line or "444444"), width=1)
                continue
            if fill or line:
                page.draw_rect(rect, color=_rgb(line) if line else None, fill=_rgb(fill) if fill else None, width=1)
            body = el.find(f"{P}txBody")
            if body is None:
                continue
            title = ph is not None and ph[0] in ("title", "ctrTitle")
            content = ph is not None and ph[0] in ("body", "obj", "subTitle")
            style = None if styles is None else styles.find(f"{P}{'titleStyle' if title else 'bodyStyle' if content else 'otherStyle'}")
            places = [body, *(None if q is None else q.find(f"{P}txBody") for q in (lph, mph)), style]
            markup, any_text = _text(body, lambda lv: _size_of(lv, places, 40 if title else 24 if content else 18), theme,
                                     bullets=ph is not None and ph[0] in ("body", "obj"))
            if any_text:
                ink = "000000" if not fill else theme.get("lt1", "FFFFFF") if sum(_rgb(fill)) < 1.2 else "000000"
                page.insert_htmlbox(rect + (5, 3, -5, -3), f"<div style=\"font-family:sans-serif;line-height:1.15;color:#{ink}\">{markup}</div>",
                                    scale_low=0.3)
    if pdf.page_count == 0:
        raise ValueError("no slides")
    out = pdf.tobytes(garbage=3, deflate=True)
    pdf.close()
    return out


def _table(page: fitz.Page, el: ET.Element, rect: fitz.Rect, theme: dict[str, str]) -> None:
    tbl = next(el.iter(f"{A}tbl"), None)
    if tbl is None:
        return
    cols = [float(c.get("w", 1)) / PT for c in tbl.iter(f"{A}gridCol")]
    rows = list(tbl.iter(f"{A}tr"))
    if not cols or not rows:
        return
    kx = rect.width / max(sum(cols), 1)
    heights = [float(r.get("h", 1)) / PT for r in rows]
    y = rect.y0
    for r, rh in zip(rows, heights):
        x = rect.x0
        for c, cw in zip(r.iter(f"{A}tc"), cols):
            cell = fitz.Rect(x, y, x + cw * kx * int(c.get("gridSpan", 1)), y + rh)
            fill = _colour(c.find(f"{A}tcPr"), theme)
            page.draw_rect(cell, color=(0.6, 0.6, 0.6), fill=_rgb(fill) if fill else None, width=0.6)
            body = c.find(f"{A}txBody")
            if body is not None:
                markup, some = _text(body, lambda _lv: 14.0, theme, bullets=False)
                if some:
                    page.insert_htmlbox(cell + (4, 2, -4, -2), f"<div style=\"font-family:sans-serif;line-height:1.1\">{markup}</div>", scale_low=0.3)
            x += cw * kx
        y += rh
