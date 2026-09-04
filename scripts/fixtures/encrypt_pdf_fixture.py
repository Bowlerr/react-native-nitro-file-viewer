#!/usr/bin/env python3
"""Create and verify the AES-256 password-protected PDF test fixture."""

from __future__ import annotations

import argparse
from pathlib import Path

from pypdf import PdfReader, PdfWriter


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--password", default="nitro-viewer")
    args = parser.parse_args()

    reader = PdfReader(args.input.resolve())
    if reader.is_encrypted:
        raise ValueError("source PDF must be unencrypted")
    source_page_count = len(reader.pages)

    writer = PdfWriter()
    writer.clone_document_from_reader(reader)
    writer.encrypt(
        user_password=args.password,
        owner_password=f"{args.password}-owner",
        algorithm="AES-256",
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.resolve().open("wb") as stream:
        writer.write(stream)

    encrypted = PdfReader(args.output.resolve())
    if not encrypted.is_encrypted:
        raise ValueError("generated PDF is not encrypted")
    if encrypted.decrypt("definitely-wrong") != 0:
        raise ValueError("encrypted PDF accepted the wrong password")
    if encrypted.decrypt(args.password) == 0:
        raise ValueError("encrypted PDF rejected the fixture password")
    if len(encrypted.pages) != source_page_count:
        raise ValueError("encrypted PDF page count changed")


if __name__ == "__main__":
    main()
