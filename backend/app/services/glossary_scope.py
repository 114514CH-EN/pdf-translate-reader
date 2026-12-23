"""Which glossary entries a document uses: its own, those of its course, and the global ones.

An entry belongs to a document (doc_id), to a course (course_id, doc_id NULL) or to everything
(both NULL). When the same term is in more than one, the narrower scope wins.
"""
from __future__ import annotations

#: takes the document's id twice
FOR_DOC = ("(doc_id=? OR (doc_id IS NULL AND (course_id IS NULL"
           " OR course_id=(SELECT d.course_id FROM documents d WHERE d.id=?))))")
#: narrowest first
RANK = "(CASE WHEN doc_id IS NOT NULL THEN 0 WHEN course_id IS NOT NULL THEN 1 ELSE 2 END)"


def scope_of(row) -> str:
    return "doc" if row["doc_id"] is not None else "course" if row["course_id"] is not None else "global"
