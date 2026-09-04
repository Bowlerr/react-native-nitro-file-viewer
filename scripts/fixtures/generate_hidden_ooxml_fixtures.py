#!/usr/bin/env python3
"""Create deterministic OOXML fixtures with one hidden worksheet/slide."""

from __future__ import annotations

import argparse
from pathlib import Path
from zipfile import ZipFile


def rewrite_member(
    source: Path,
    destination: Path,
    member_name: str,
    before: bytes,
    after: bytes,
    expected_count: int | None = 1,
) -> None:
    if source.resolve() == destination.resolve():
        raise ValueError("source and destination must differ")

    replaced = False
    with ZipFile(source, "r") as input_archive, ZipFile(destination, "w") as output_archive:
        for member in input_archive.infolist():
            payload = input_archive.read(member)
            if member.filename == member_name:
                count = payload.count(before)
                if (expected_count is None and count < 1) or (
                    expected_count is not None and count != expected_count
                ):
                    raise ValueError(f"unexpected replacement count in {member_name}: {count}")
                payload = payload.replace(before, after, 1)
                replaced = True
            output_archive.writestr(member, payload)
    if not replaced:
        destination.unlink(missing_ok=True)
        raise ValueError(f"missing OOXML member: {member_name}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("fixture_directory", type=Path)
    args = parser.parse_args()
    directory = args.fixture_directory.resolve()

    rewrite_member(
        directory / "spreadsheet.xlsx",
        directory / "spreadsheet-hidden.xlsx",
        "xl/workbook.xml",
        b'<x:sheet name="Data 2026"',
        b'<x:sheet state="hidden" name="Data 2026"',
    )
    presentation_stage = directory / ".presentation-hidden-stage.pptx"
    try:
        rewrite_member(
            directory / "presentation.pptx",
            presentation_stage,
            "ppt/slides/slide2.xml",
            b"<p:sld ",
            b'<p:sld show="0" ',
        )
        rewrite_member(
            presentation_stage,
            directory / "presentation-hidden.pptx",
            "ppt/notesSlides/notesSlide1.xml",
            b'<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" />',
            (
                b'<a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
                b'<a:r><a:rPr lang="en-GB"/><a:t>'
                b'NFV-SPEAKER-NOTES: Offline notes remain inert and local.'
                b'</a:t></a:r><a:endParaRPr lang="en-GB"/></a:p>'
            ),
            expected_count=None,
        )
    finally:
        presentation_stage.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
