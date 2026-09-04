#!/usr/bin/env python3
"""Verify fixture presence, sizes, and SHA-256 hashes."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile


EXPECTED_FIXTURES = {
    "delimited.csv",
    "delimited.tsv",
    "document-password-aes256.pdf",
    "document-password-restricted-aes256.pdf",
    "document-capabilities.pdf",
    "document-password.doc",
    "document-password.docx",
    "document-password.odt",
    "document-unicode-password.doc",
    "document-unicode-password.docx",
    "document-unicode-password.odt",
    "document.doc",
    "document.docx",
    "document.odt",
    "document.pdf",
    "document.rtf",
    "markdown.md",
    "plain-text.txt",
    "presentation-password.odp",
    "presentation-password.ppsx",
    "presentation-password.pptx",
    "presentation-hidden.pptx",
    "presentation-unicode-password.odp",
    "presentation-unicode-password.ppsx",
    "presentation-unicode-password.pptx",
    "presentation.odp",
    "presentation.pps",
    "presentation.ppsx",
    "presentation.ppt",
    "presentation.pptx",
    "spreadsheet-password.ods",
    "spreadsheet-password.xls",
    "spreadsheet-password.xlsx",
    "spreadsheet-hidden.xlsx",
    "spreadsheet-unicode-password.ods",
    "spreadsheet-unicode-password.xls",
    "spreadsheet-unicode-password.xlsx",
    "spreadsheet.ods",
    "spreadsheet.xls",
    "spreadsheet.xlsx",
}

OFFICE_PASSWORD_FIXTURES = {
    name for name in EXPECTED_FIXTURES if "-password." in name
}


def digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    manifest_path = args.manifest.resolve()
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    if data.get("schemaVersion") != 1:
        raise ValueError("unsupported fixture manifest schema")
    if data.get("licence") != "CC0-1.0":
        raise ValueError("fixture manifest must retain the CC0-1.0 licence")

    expected_names = set()
    for entry in data["files"]:
        path = manifest_path.parent / entry["file"]
        expected_names.add(path.name)
        if not path.is_file():
            raise FileNotFoundError(path)
        if path.stat().st_size != entry["bytes"]:
            raise ValueError(f"fixture size changed: {path.name}")
        if digest(path) != entry["sha256"]:
            raise ValueError(f"fixture hash changed: {path.name}")
        if path.name in {
            "document-password-aes256.pdf",
            "document-password-restricted-aes256.pdf",
        }:
            if entry.get("password") != "nitro-viewer":
                raise ValueError("encrypted PDF test password changed")
            if entry.get("encryption") != "AES-256":
                raise ValueError("encrypted PDF algorithm metadata changed")
            if path.name == "document-password-restricted-aes256.pdf":
                if entry.get("copyingPermitted") is not False:
                    raise ValueError("restricted PDF copy policy changed")
                if entry.get("expectedOutlineItems") != 2:
                    raise ValueError("restricted PDF outline contract changed")
        elif path.name == "document-capabilities.pdf":
            if entry.get("expectedTitle") != "Nitro File Viewer PDF capability fixture":
                raise ValueError("PDF capability title changed")
            if entry.get("expectedAuthor") != "Nitro File Viewer contributors":
                raise ValueError("PDF capability author changed")
            if entry.get("expectedOutlineItems") != 2:
                raise ValueError("PDF capability outline contract changed")
            if entry.get("expectedExternalLinks") != 1:
                raise ValueError("PDF capability external-link contract changed")
            if entry.get("expectedInternalLinks") != 1:
                raise ValueError("PDF capability internal-link contract changed")
        elif path.name in OFFICE_PASSWORD_FIXTURES:
            expected_password = (
                "nitro-文書-🔐"
                if "-unicode-password." in path.name
                else "nitro-viewer"
            )
            if entry.get("password") != expected_password:
                raise ValueError(f"encrypted fixture test password changed: {path.name}")
            if entry.get("verification") != (
                "empty and incorrect passwords rejected; documented password round-trip passed"
            ):
                raise ValueError(f"encrypted fixture verification metadata changed: {path.name}")

    if expected_names != EXPECTED_FIXTURES:
        missing = sorted(EXPECTED_FIXTURES - expected_names)
        unexpected = sorted(expected_names - EXPECTED_FIXTURES)
        raise ValueError(
            f"fixture contract changed: missing={missing}, unexpected={unexpected}"
        )

    with ZipFile(manifest_path.parent / "presentation-hidden.pptx") as archive:
        notes = archive.read("ppt/notesSlides/notesSlide1.xml")
    if b"NFV-SPEAKER-NOTES: Offline notes remain inert and local." not in notes:
        raise ValueError("presentation speaker-notes marker is missing")

    actual_names = {
        path.name
        for path in manifest_path.parent.iterdir()
        if path.is_file() and path.name != manifest_path.name
    }
    untracked = actual_names - expected_names
    if untracked:
        raise ValueError(f"untracked fixture files: {sorted(untracked)}")
    print(f"Verified {len(expected_names)} fixture files.")


if __name__ == "__main__":
    main()
