"""Builds the public demo's sample library (/demo) in public/demo/library/:
PDFs and their covers, so the demo can show the library and the homework
exercise links: a few pages cut from the real books, and some whole
worksheets and exams, for Νίκος (Β΄ Γυμνασίου, D:/Modus/library/g8) and
Μαρία (Α΄ Λυκείου, D:/Modus/library/g10).
The matching rows are in lib/demo-data.ts: keep page numbers in step if
the content or the excerpts change.

Run: python scripts/make-demo-library.py   (needs PyMuPDF and the library
folder)
"""

from pathlib import Path

import fitz

OUT = Path(__file__).resolve().parent.parent / "public" / "demo" / "library"
LIBRARY = Path("D:/Modus/library")


def save_cover(doc, name):
    doc[0].get_pixmap(matrix=fitz.Matrix(0.6, 0.6)).save(OUT / f"{name}.png")


def excerpt(src, name, pages):
    """Pages (1-based, in order) of a real library PDF, as a new file."""
    source = fitz.open(LIBRARY / src)
    doc = fitz.open()
    for page in pages:
        doc.insert_pdf(source, from_page=page - 1, to_page=page - 1, links=False, annots=False)
    doc.set_toc([])
    doc.save(OUT / f"{name}.pdf", garbage=4, deflate=True)
    save_cover(doc, name)
    print(f"{name}.pdf: {len(doc)} pages from {src}")


def whole(src, name):
    doc = fitz.open(LIBRARY / src)
    doc.save(OUT / f"{name}.pdf", garbage=4, deflate=True)
    save_cover(doc, name)
    print(f"{name}.pdf: {len(doc)} pages (whole {src})")


def nikos():
    # Cover + §Α1.2 (book pp. 20-25: excerpt pages 2-7) + §Β1.4 (pp. 137-141: 8-12).
    excerpt("g8/math/book-g8-math.pdf", "book-g8-math", [1, *range(20, 26), *range(137, 142)])
    whole("g8/math/worksheet-roots-pythagoras.pdf", "worksheet-roots-pythagoras")
    whole("g8/math/exam-equations-2026-11-15.pdf", "exam-equations-2026-11-15")
    whole("g8/math/exam-equations-2026-11-15_solutions.pdf", "exam-equations-2026-11-15_solutions")


def maria():
    # Algebra: cover + §3.1 (book pp. 107-112, so book page p is excerpt p - 105).
    excerpt("g10/algebra/book-g10-algebra.pdf", "book-g10-algebra", [1, *range(107, 113)])
    # Geometry: cover + §3.2 (book pp. 17-23, so book page p is excerpt p - 15).
    excerpt("g10/geometry/book-g10-geometry.pdf", "book-g10-geometry", [1, *range(17, 24)])
    for stem in ("worksheet-real-numbers", "exam-real-numbers-2026-11-15"):
        whole(f"g10/algebra/{stem}.pdf", stem)
        whole(f"g10/algebra/{stem}_solutions.pdf", f"{stem}_solutions")


if __name__ == "__main__":
    for old in OUT.glob("*"):
        old.unlink()
    OUT.mkdir(parents=True, exist_ok=True)
    nikos()
    maria()
