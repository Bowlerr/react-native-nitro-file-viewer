"""Synthetic checks for the offline native distribution preflight."""

import hashlib
import io
import runpy
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/verify-registry-runtimes.py"))
digest = hashlib.sha256(b"fixture").hexdigest()


class RegistryRuntimesTest(unittest.TestCase):
    def test_complete_ledger_required_even_when_bytes_are_unchanged(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            ledger = root / "SHA256SUMS"
            payload = root / "fixture"
            payload.write_bytes(b"fixture")
            row = f"{digest}  fixture\n"
            ledger.write_text(row)
            self.assertEqual(check["inventory"](root), {payload: digest})
            for bad in ("", row * 2, row.replace("fixture", "../fixture"), "0" * 64 + "  fixture\n"):
                ledger.write_text(bad)
                with self.assertRaisesRegex(ValueError, "SHA256SUMS"):
                    check["inventory"](root)
            ledger.write_text(row)
            (root / "extra").symlink_to(payload)
            with self.assertRaisesRegex(ValueError, "symbolic link"):
                check["inventory"](root)

    def test_local_ledger_cannot_replace_repository_pins(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            data = b"RUNTIME_VERSION=1.0.1\nIOS_ARCHIVE_SHA256=" + b"0" * 64 + b"\n"
            (root / "runtime-artifacts.env").write_bytes(data)
            (root / "SHA256SUMS").write_text(f"{hashlib.sha256(data).hexdigest()}  runtime-artifacts.env\n")
            with self.assertRaisesRegex(ValueError, "pins do not match"):
                check["verify"](root)

    def test_package_inventory_is_bound_to_each_native_archive(self):
        component = {"name": "example", "version": "1.0.1",
                     "hashes": [{"alg": "SHA-256", "content": digest}]}
        native = dict(component, name="runtime")
        expected = {"runtime": ("1.0.1", digest)}
        bom = {"metadata": {"component": component}, "components": [native]}
        verify = check["verify_package_bom"]
        verify(bom, "example", digest, expected)
        for entries in ([], [native, native], [dict(native, version="1.0.0")], [dict(native, hashes=[])]):
            with self.assertRaises(ValueError):
                verify(dict(bom, components=entries), "example", digest, expected)
        with self.assertRaises(ValueError):
            verify(bom, "example", "0" * 64, expected)

    def test_archive_requires_exact_names_and_contents(self):
        with ZipFile(io.BytesIO(), "w") as archive:
            archive.writestr("engine", b"fixture")
            verify = check["verify_members"]
            verify(archive, {"engine": digest}, archive.namelist())
            for bad in ({}, {"engine": "0" * 64}, {"engine": digest, "missing": digest}):
                with self.assertRaises(ValueError):
                    verify(archive, bad, archive.namelist())


if __name__ == "__main__":
    unittest.main()
