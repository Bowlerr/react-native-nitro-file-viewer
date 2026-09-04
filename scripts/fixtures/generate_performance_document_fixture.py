#!/usr/bin/env python3
"""Build the deterministic 50-page DOCX performance fixture."""

from __future__ import annotations

import argparse
import tempfile
import zipfile
from pathlib import Path

from docx import Document
from docx.enum.text import WD_BREAK
from docx.oxml.ns import qn
from docx.shared import Pt


FIXED_ZIP_TIMESTAMP = (2020, 1, 1, 0, 0, 0)
TARGET_PAGE_COUNT = 50


def set_run_font(run, name: str, size: int | None = None) -> None:
    run.font.name = name
    run_fonts = run._element.get_or_add_rPr().get_or_add_rFonts()
    run_fonts.set(qn("w:ascii"), name)
    run_fonts.set(qn("w:hAnsi"), name)
    if size is not None:
        run.font.size = Pt(size)


def add_benchmark_page(document: Document, page_number: int) -> None:
    page_start = document.add_paragraph()
    page_start.add_run().add_break(WD_BREAK.PAGE)

    heading = document.add_paragraph(style="Heading 1")
    heading.add_run(f"Performance navigation target {page_number:02d}")

    marker = document.add_paragraph()
    marker_run = marker.add_run(f"Search marker: NFV-PERF-PAGE-{page_number:03d}")
    marker_run.bold = True
    set_run_font(marker_run, "Aptos", 11)

    body = document.add_paragraph()
    body.add_run(
        "Deterministic representative content for measuring cold and warm open, "
        "page navigation, search, rendering stability, and retained memory. "
        "The viewer must keep this source byte-for-byte unchanged."
    )

    unicode_paragraph = document.add_paragraph()
    unicode_paragraph.add_run(
        "Unicode coverage: café — Ελληνικά — العربية — हिन्दी — 日本語. "
        f"Document sequence {page_number:02d} of {TARGET_PAGE_COUNT}."
    )

    table = document.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    headers = ("Metric", "Sequence", "Expected", "Marker")
    for cell, value in zip(table.rows[0].cells, headers, strict=True):
        run = cell.paragraphs[0].add_run(value)
        run.bold = True

    rows = (
        ("Open", page_number, "read-only", f"OPEN-{page_number:03d}"),
        ("Search", page_number * 2, "latest result", f"SEARCH-{page_number:03d}"),
        ("Navigate", page_number * 3, "bounded", f"NAV-{page_number:03d}"),
        ("Close", page_number * 4, "no retained session", f"CLOSE-{page_number:03d}"),
    )
    for values in rows:
        cells = table.add_row().cells
        for cell, value in zip(cells, values, strict=True):
            cell.text = str(value)


def normalize_docx_archive(source: Path, destination: Path) -> None:
    with zipfile.ZipFile(source, "r") as source_zip:
        with zipfile.ZipFile(
            destination,
            "w",
            compression=zipfile.ZIP_DEFLATED,
            compresslevel=9,
        ) as destination_zip:
            for info in sorted(source_zip.infolist(), key=lambda item: item.filename):
                normalized = zipfile.ZipInfo(info.filename, FIXED_ZIP_TIMESTAMP)
                normalized.compress_type = zipfile.ZIP_DEFLATED
                normalized.external_attr = info.external_attr
                normalized.create_system = info.create_system
                destination_zip.writestr(
                    normalized,
                    source_zip.read(info.filename),
                    compress_type=zipfile.ZIP_DEFLATED,
                    compresslevel=9,
                )


def build_fixture(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    document = Document(source)
    document.core_properties.title = "Nitro File Viewer 50-page performance fixture"
    document.core_properties.subject = "Deterministic offline renderer benchmark"
    document.core_properties.keywords = "Nitro File Viewer, performance, DOCX"
    document.core_properties.last_modified_by = "Nitro File Viewer fixture generator"
    document.core_properties.revision = 1

    # The checked-in source fixture renders as two pages. Add one explicit page
    # break and a bounded content block for every remaining page.
    for page_number in range(3, TARGET_PAGE_COUNT + 1):
        add_benchmark_page(document, page_number)

    with tempfile.TemporaryDirectory(
        prefix="nfv-performance-docx-", dir=destination.parent
    ) as temporary_directory:
        raw_output = Path(temporary_directory) / "raw.docx"
        document.save(raw_output)
        normalize_docx_archive(raw_output, destination)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    build_fixture(args.source.resolve(), args.output.resolve())


if __name__ == "__main__":
    main()
