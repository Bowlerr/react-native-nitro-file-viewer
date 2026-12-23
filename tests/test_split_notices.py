"""Offline checks for notice text and source mappings, using synthetic data only."""

import hashlib
import io
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/verify-split-notices.py"))


class SplitNoticesTest(unittest.TestCase):
    def setUp(self):
        self.name = "resources/share/fonts/truetype/OpenSans_Condensed-Bold.ttf"
        self.fonts = {self.name: hashlib.sha256(b"test font").hexdigest()}
        digest = hashlib.sha256(b"test archive").hexdigest()
        self.sources = {"dependencies/Open_Sans.zip": digest}
        self.source = {
            "bom-ref": "source-archive:open", "name": "font_opensans",
            "hashes": [{"alg": "SHA-256", "content": digest}],
            "properties": [
                {"name": "nitro-file-viewer:source-archive", "value": "Open_Sans.zip"},
                {"name": "nitro-file-viewer:distribution-status", "value": "packaged-resource"},
            ],
        }
        self.font = {
            "bom-ref": "runtime-font:bold", "name": self.name,
            "hashes": [{"alg": "SHA-256", "content": self.fonts[self.name]}],
            "properties": [{"name": "nitro-file-viewer:source-components", "value": "font_opensans"}],
        }
        self.bom = {
            "components": [self.source, self.font],
            "dependencies": [{"ref": "runtime-font:bold", "dependsOn": ["source-archive:open"]}],
        }

    def test_notice_bytes_are_exact_and_nonempty(self):
        verify = check["check_text"]
        verify(b"notice\n", b"notice\n", "fixture")
        for data, expected in [(b"notice", b"notice\n"), (b" ", b" "), (b"", b"")]:
            with self.assertRaisesRegex(ValueError, "notice: fixture"):
                verify(data, expected, "fixture")

    def test_app_offer_matches_the_base_archive_and_ios_patch(self):
        root = check["ROOT"]
        statement = (root / "third_party/notices/SOURCE-AVAILABILITY.txt").read_text()
        docs = (root / "docs/THIRD_PARTY_NOTICES.md").read_text()
        digest = hashlib.sha256((root / check["REGISTRY"]["IOS_PATCH"]).read_bytes()).hexdigest()
        verify = check["check_source_offer"]
        verify(statement, docs, digest)
        with self.assertRaisesRegex(ValueError, "source instructions"):
            verify(statement, docs.replace(digest, ""), digest)
        with self.assertRaisesRegex(ValueError, "source offer"):
            verify(statement, docs, "0" * 64)

    def test_expected_opensymbol_bytes_must_match_the_archived_font(self):
        name = "resources/share/fonts/truetype/opens___.ttf"
        digest = check["OPENSYMBOL_SHA256"]
        self.source["name"] = "collabora-online"
        self.font["properties"][0]["value"] = self.source["name"]
        self.font["name"] = name
        self.font["hashes"][0]["content"] = digest
        verify = check["check_links"]
        with self.assertRaisesRegex(ValueError, "Missing OpenSymbol"):
            verify(self.bom, {name: digest}, set(), self.sources)
        self.sources[f"dependencies/{digest}-opens___.ttf"] = digest
        verify(self.bom, {name: digest}, set(), self.sources)
        self.font["hashes"][0]["content"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "Unexpected OpenSymbol"):
            verify(self.bom, {name: "0" * 64}, set(), self.sources)

    def test_unpinned_sources_rejected_before_opening_tar(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = Path(temp) / "example.tar"
            archive.write_bytes(b"unverified")
            with self.assertRaisesRegex(ValueError, "published 1.0.0"):
                check["source_inventory"](archive)

    def test_notice_inventory_must_match_the_archive_exactly(self):
        prop = {"name": "nitro-file-viewer:archive-notice", "value": "notices/notice.txt"}
        verify = check["check_archive_notices"]
        with ZipFile(io.BytesIO(), "w") as archive:
            archive.writestr("notices/notice.txt", b"notice")
            archive.writestr("assets/extra", b"resource")
            verify({"name": "example", "properties": [prop]}, archive, "notices/")
            for properties in ([], [prop, prop], [dict(prop, value="notices/wrong")]):
                with self.assertRaisesRegex(ValueError, "notice inventory mismatch"):
                    verify({"name": "example", "properties": properties}, archive, "notices/")

    def test_ios_supplement_carries_the_current_offer_and_the_exact_patch(self):
        verify = check["check_ios_source"]
        registry = check["REGISTRY"]
        with tempfile.TemporaryDirectory() as temp, patch.dict(verify.__globals__, ROOT=Path(temp)):
            notice = Path(temp) / "third_party/notices/SOURCE-AVAILABILITY.txt"
            supplement = Path(temp) / registry["IOS_PATCH"]
            for path in (notice, supplement):
                path.parent.mkdir(parents=True)
                path.write_text("fixture " + path.name)
            statement = notice.read_bytes() + registry["IOS_NOTE"]
            source = supplement.read_bytes()
            for text, data in [(statement, source), (notice.read_bytes(), source), (statement, source + b"edit")]:
                with ZipFile(io.BytesIO(), "w") as ios:
                    ios.writestr(registry["IOS_NOTICE"], text)
                    ios.writestr(registry["IOS_SUPPLEMENT"], data)
                    if (text, data) == (statement, source):
                        verify(ios)
                    else:
                        with self.assertRaisesRegex(ValueError, "changed notice"):
                            verify(ios)

    def test_font_and_archive_hashes_must_match(self):
        verify = check["check_links"]
        verify(self.bom, self.fonts, set(), self.sources)
        for sources in ({}, {"dependencies/Open_Sans.zip": "0" * 64}):
            with self.assertRaisesRegex(ValueError, "Source dependency mismatch"):
                verify(self.bom, self.fonts, set(), sources)
        with self.assertRaisesRegex(ValueError, "Font hash mismatch"):
            verify(self.bom, {self.name: "0" * 64}, set(), self.sources)

    def test_only_historical_removals_may_be_missing(self):
        verify = check["check_links"]
        removed = next(iter(check["REMOVED"]))
        self.bom["components"].append(dict(self.font, name=removed, **{"bom-ref": "runtime-font:removed"}))
        verify(self.bom, self.fonts, {removed}, self.sources)
        for fonts, ignored in [(self.fonts, set()), ({}, {removed}), ({**self.fonts, removed: "0" * 64}, {removed})]:
            with self.assertRaisesRegex(ValueError, "Font inventory mismatch"):
                verify(self.bom, fonts, ignored, self.sources)

    def test_ambiguous_or_missing_source_links_fail(self):
        verify = check["check_links"]
        edge = self.bom["dependencies"][0]
        for edges in ([], [edge, edge], [dict(edge, dependsOn=[])], [dict(edge, dependsOn=edge["dependsOn"] * 2)]):
            with self.assertRaises(ValueError):
                verify(dict(self.bom, dependencies=edges), self.fonts, set(), None)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            verify(dict(self.bom, components=[self.source, self.font, self.font]), self.fonts, set(), None)

    def test_open_sans_cannot_be_attributed_to_the_removed_font(self):
        self.source["name"] = "font_liberation_narrow"
        self.font["properties"][0]["value"] = "font_liberation_narrow"
        with self.assertRaisesRegex(ValueError, "Wrong Open Sans source"):
            check["check_links"](self.bom, self.fonts, set(), None)

    def test_font_cannot_reference_a_build_only_or_unknown_archive(self):
        self.source["properties"][1]["value"] = "build-only"
        with self.assertRaisesRegex(ValueError, "packaged resource"):
            check["check_links"](self.bom, self.fonts, set(), None)
        self.bom["dependencies"][0]["dependsOn"] = ["unknown"]
        with self.assertRaisesRegex(ValueError, "Unknown font source"):
            check["check_links"](self.bom, self.fonts, set(), None)


if __name__ == "__main__":
    unittest.main()
