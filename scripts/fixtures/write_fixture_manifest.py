#!/usr/bin/env python3
"""Write a deterministic fixture manifest with source-preservation hashes."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path


FAMILY_BY_EXTENSION = {
    ".csv": "spreadsheet",
    ".doc": "writer",
    ".docx": "writer",
    ".md": "text",
    ".odp": "presentation",
    ".ods": "spreadsheet",
    ".odt": "writer",
    ".pdf": "pdf",
    ".pps": "presentation",
    ".ppsx": "presentation",
    ".ppt": "presentation",
    ".pptx": "presentation",
    ".rtf": "writer",
    ".tsv": "spreadsheet",
    ".txt": "text",
    ".xls": "spreadsheet",
    ".xlsx": "spreadsheet",
}


def digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("fixture_directory", type=Path)
    args = parser.parse_args()
    directory = args.fixture_directory.resolve()

    entries = []
    for path in sorted(directory.iterdir(), key=lambda item: item.name):
        if not path.is_file() or path.name == "manifest.json":
            continue
        family = FAMILY_BY_EXTENSION.get(path.suffix.lower())
        if family is None:
            continue
        entry = {
            "file": path.name,
            "family": family,
            "bytes": path.stat().st_size,
            "sha256": digest(path),
        }
        if path.name in {
            "document-password-aes256.pdf",
            "document-password-restricted-aes256.pdf",
        }:
            entry["password"] = "nitro-viewer"
            entry["encryption"] = "AES-256"
            entry["expectedPages"] = 2
            if path.name == "document-password-restricted-aes256.pdf":
                entry["copyingPermitted"] = False
                entry["expectedTitle"] = "Nitro File Viewer PDF capability fixture"
                entry["expectedAuthor"] = "Nitro File Viewer contributors"
                entry["expectedOutlineItems"] = 2
        elif path.name == "document-capabilities.pdf":
            entry["expectedPages"] = 2
            entry["expectedTitle"] = "Nitro File Viewer PDF capability fixture"
            entry["expectedAuthor"] = "Nitro File Viewer contributors"
            entry["expectedOutlineItems"] = 2
            entry["expectedExternalLinks"] = 1
            entry["expectedInternalLinks"] = 1
        elif "-password." in path.name:
            entry["password"] = (
                "nitro-文書-🔐" if "-unicode-password." in path.name else "nitro-viewer"
            )
            entry["encryption"] = "intrinsic open-password encryption"
            entry["verification"] = (
                "empty and incorrect passwords rejected; documented password round-trip passed"
            )
        entries.append(entry)

    manifest = {
        "schemaVersion": 1,
        "licence": "CC0-1.0",
        "sourcePolicy": "project-generated; no third-party images or personal data",
        "files": entries,
    }
    (directory / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
