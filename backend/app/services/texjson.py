"""JSON from a model that writes LaTeX in it.

Models often forget to double the backslashes: ``"\\sigma"`` is then not valid JSON at all, and
``"\\frac"`` is worse — it *is* valid, and reads as a form feed followed by "rac". Both are put
right here before parsing.
"""
from __future__ import annotations

import json
import re

# LaTeX commands that begin with a letter JSON knows as an escape (b f n r t u)
_CMD = (
    r"bar|beta|begin|because|big[gl r]?|Big[gl r]?|binom|bf|boldsymbol|bmod|bot|boxed|breve|bullet|"
    r"flat|forall|frac|frown|"
    r"nabla|natural|ne|nearrow|neg|neq|nexists|ni|nleq|ngeq|nmid|not|notin|nparallel|nu|nwarrow|"
    r"rangle|rbrace|rbrack|rceil|Re|rfloor|rho|right|rightarrow|rightharpoonup|rm|root|"
    r"tan|tanh|tau|tbinom|text|textbf|textit|textrm|tfrac|therefore|theta|thickapprox|tilde|times|to|top|triangle|triangleq|"
    r"underbrace|underline|underset|unit|uparrow|uplus|upsilon"
)
_SLASH = re.compile(
    r"(?<!\\)((?:\\\\)*)\\(?:"
    rf"(?P<cmd>(?:{_CMD})(?![a-z]))"      # \frac, \theta …: a command, not a control character
    r"|(?P<esc>[\"\\/bfnrt]|u[0-9a-fA-F]{4})"  # a real escape
    r"|(?P<other>.))",                    # \sigma, \{, \, …: never valid in JSON
    re.S,
)


def _fix(m: re.Match) -> str:
    if m.group("esc") is not None:
        return m.group(0)
    return m.group(1) + "\\\\" + (m.group("cmd") or m.group("other"))


def loads(content: str):
    """The object in a model's reply (code fences and remarks around it ignored), or None."""
    txt = (content or "").strip()
    m = re.search(r"[\[{][\s\S]*[\]}]", txt)
    if not m:
        return None
    body = _SLASH.sub(_fix, m.group(0))
    for candidate in (body, m.group(0)):
        for strict in (True, False):  # a line break inside a string is forgiven the second time
            try:
                return json.loads(candidate, strict=strict)
            except ValueError:
                continue
    return None
