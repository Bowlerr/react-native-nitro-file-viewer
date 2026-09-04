#!/usr/bin/env python3
"""Generate PDF metadata, outline, link, and restricted-copy fixtures."""

from __future__ import annotations

import argparse
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.annotations import Link
from pypdf.constants import UserAccessPermissions


TITLE = "Nitro File Viewer PDF capability fixture"
AUTHOR = "Nitro File Viewer contributors"
PASSWORD = "nitro-viewer"


def write_capability_fixture(source: Path, output: Path) -> None:
    reader = PdfReader(source)
    if reader.is_encrypted or len(reader.pages) < 2:
        raise ValueError("source must be an unencrypted PDF with at least two pages")

    writer = PdfWriter()
    for page in reader.pages:
        writer.add_page(page)
    writer.add_metadata({"/Title": TITLE, "/Author": AUTHOR})
    parent = writer.add_outline_item("Overview", 0, bold=True)
    writer.add_outline_item("Details", 1, parent=parent)
    writer.add_annotation(
        0,
        Link(
            rect=(72, 72, 260, 96),
            url="https://example.com/nitro-file-viewer",
        ),
    )
    writer.add_annotation(
        0,
        Link(rect=(72, 108, 260, 132), target_page_index=1),
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("wb") as stream:
        writer.write(stream)


def write_restricted_fixture(source: Path, output: Path) -> None:
    reader = PdfReader(source)
    writer = PdfWriter()
    writer.clone_document_from_reader(reader)
    default_permissions = UserAccessPermissions(4_294_967_292)
    permissions = default_permissions & ~(
        UserAccessPermissions.EXTRACT
        | UserAccessPermissions.EXTRACT_TEXT_AND_GRAPHICS
    )
    writer.encrypt(
        user_password=PASSWORD,
        owner_password=f"{PASSWORD}-owner",
        permissions_flag=permissions,
        algorithm="AES-256",
    )
    with output.open("wb") as stream:
        writer.write(stream)


def flatten_outline(items: list[object]) -> list[object]:
    flattened: list[object] = []
    for item in items:
        if isinstance(item, list):
            flattened.extend(flatten_outline(item))
        else:
            flattened.append(item)
    return flattened


def validate_capability_reader(reader: PdfReader) -> None:
    if reader.metadata.title != TITLE or reader.metadata.author != AUTHOR:
        raise ValueError("PDF metadata was not preserved")
    outline = flatten_outline(reader.outline)
    if [item.title for item in outline] != ["Overview", "Details"]:
        raise ValueError("PDF outline was not preserved")
    annotations = reader.pages[0].get("/Annots", [])
    resolved_annotations = [annotation.get_object() for annotation in annotations]
    actions = [annotation.get("/A", {}).get("/S") for annotation in resolved_annotations]
    has_internal_link = any(annotation.get("/Dest") is not None for annotation in resolved_annotations)
    if "/URI" not in actions or not has_internal_link:
        raise ValueError("PDF external and internal links were not preserved")


def validate_capability_fixture(path: Path) -> None:
    validate_capability_reader(PdfReader(path))


def validate_restricted_fixture(path: Path) -> None:
    reader = PdfReader(path)
    if not reader.is_encrypted:
        raise ValueError("restricted PDF is not encrypted")
    if reader.decrypt("definitely-wrong") != 0:
        raise ValueError("restricted PDF accepted the wrong password")
    if reader.decrypt(PASSWORD) == 0:
        raise ValueError("restricted PDF rejected the fixture password")
    permissions = int(reader.trailer["/Encrypt"]["/P"]) & 0xFFFFFFFF
    if permissions & int(UserAccessPermissions.EXTRACT):
        raise ValueError("restricted PDF unexpectedly permits text extraction")
    validate_capability_reader(reader)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("fixture_directory", type=Path)
    args = parser.parse_args()
    directory = args.fixture_directory.resolve()
    source = directory / "document.pdf"
    capabilities = directory / "document-capabilities.pdf"
    restricted = directory / "document-password-restricted-aes256.pdf"

    write_capability_fixture(source, capabilities)
    validate_capability_fixture(capabilities)
    write_restricted_fixture(capabilities, restricted)
    validate_restricted_fixture(restricted)


if __name__ == "__main__":
    main()
