"""Synthetic checks for the offline native distribution preflight."""

import hashlib
import io
import json
import plistlib
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

check = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/verify-registry-runtimes.py"))
stage = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/stage-registry-runtimes.py"))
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

    def test_office_inventory_covers_final_ui_assets_and_merged_metadata(self):
        mapping = {
            "assets/notebookbar.ui": "assets/notebookbar.ui",
            "notices/notice": "assets/nitro-file-viewer/notices/notice",
            "engine-metadata.env": "assets/nitro-file-viewer/engine-metadata.env",
            "assets/nitro-file-viewer/engine-metadata.env": "assets/nitro-file-viewer/engine-metadata.env",
            "include/COKit.h": "prefab/modules/cokit/include/COKit.h",
            "jniLibs/arm64-v8a/example.so": "jni/arm64-v8a/example.so",
        }
        verify = check["verify_office_payload"]
        with ZipFile(io.BytesIO(), "w") as archive:
            for name in set(mapping.values()) | {"AndroidManifest.xml", "prefab/prefab.json",
                                                  "prefab/modules/cokit/module.json",
                                                  "assets/nitro-file-viewer/distribution.env"}:
                archive.writestr(name, b"fixture")
            rows = [{"name": name, "hashes": [{"content": digest}]} for name in mapping]
            self.assertEqual(verify(archive, rows), {"jni/arm64-v8a/example.so"})
            for index in [0, 3]:
                changed = rows.copy()
                changed[index] = dict(rows[index], hashes=[{"content": "0" * 64}])
                with self.assertRaises(ValueError):
                    verify(archive, changed)
            for wrong in [rows[1:], rows + [rows[0]]]:
                with self.assertRaises(ValueError):
                    verify(archive, wrong)


class IosRebuildTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.runtime = self.root / "native/ios/libreoffice"
        self.rebuild = self.root / "rebuilt"
        self.pod = stage["POD"]
        self.output = self.root / "ios"
        self.spec = self.root / "third_party/libreoffice" / f"{self.pod}.podspec"
        self.patch = self.root / check["IOS_PATCH"]
        self.patch.parent.mkdir(parents=True)
        self.patch.write_bytes(b"fixture source patch\n")
        self.spec.write_text("placeholder")
        notice = self.root / "third_party/notices/SOURCE-AVAILABILITY.txt"
        notice.parent.mkdir()
        notice.write_text("1.0.1 source\n")
        bundle = check["IOS_BUNDLE"]
        members = {"runtime-binding.json": b"historical binding", check["IOS_NOTICE"]: b"1.0.0 source\n",
                   bundle + "Info.plist": plistlib.dumps({"CFBundleVersion": "1.0.0",
                                                         "CFBundleShortVersionString": "1.0.0"})}
        for name in ["PrivacyInfo.xcprivacy", "share/registry/main.xcd", "program/bootstraprc", "services.rdb",
                     *("notices/" + name for name in check["NOTICES"])]:
            members[bundle + name] = b"unchanged"
        metadata = "RUNTIME_VERSION=1.0.0\nSIMULATOR_SUPPORT=arm64-real\n"
        self.libraries = {}
        slices = []
        self.base = {}
        for identifier, (key, _) in check["IOS_BASE_LIBRARIES"].items():
            library = f"lib{self.pod}.a"
            path = self.rebuild / identifier / library
            path.parent.mkdir(parents=True)
            path.write_bytes(b"!<arch>\nrebuilt " + identifier.encode())
            member = f"{self.pod}.xcframework/{identifier}/{library}"
            members[member] = b"!<arch>\noriginal " + identifier.encode()
            self.libraries[key] = (member, path)
            old = hashlib.sha256(members[member]).hexdigest()
            self.base[identifier] = (key, old)
            metadata += f"{key}_LIBRARY_SHA256={old}\n"
            entry = {"LibraryIdentifier": identifier, "LibraryPath": library, "SupportedArchitectures": ["arm64"]}
            if key == "SIMULATOR":
                entry["SupportedPlatformVariant"] = "simulator"
            slices.append(entry)
        members["engine-metadata.env"] = metadata.encode()
        members[f"{self.pod}.xcframework/Info.plist"] = plistlib.dumps({"AvailableLibraries": slices})
        for name, data in members.items():
            file = self.runtime / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
        self.originals = members
        ledger = "".join(f"{hashlib.sha256(members[name]).hexdigest()}  {name}\n" for name in sorted(members))
        overrides = {"ROOT": self.root, "IOS_BASE_LIBRARIES": self.base,
                     "BASE_NOTICE_SHA256": hashlib.sha256(members[check["IOS_NOTICE"]]).hexdigest(),
                     "IOS_BASE_LEDGER_SHA256": hashlib.sha256(ledger.encode()).hexdigest()}
        for scope in (stage["stage_ios"].__globals__, stage["REGISTRY"], check["verify_ios"].__globals__,
                      stage["REGISTRY"]["verify_ios_base"].__globals__):
            mocked = patch.dict(scope, overrides)
            mocked.start()
            self.addCleanup(mocked.stop)

    def stage_ios(self):
        return stage["stage_ios"](self.root / "native", self.root, self.rebuild)

    def test_only_rebuilt_slices_and_documented_changes_are_staged(self):
        pins = self.stage_ios()
        self.assertEqual(len(pins), 4)
        with ZipFile(next(self.output.glob("*.zip"))) as archive:
            self.assertEqual(set(archive.namelist()), set(self.originals) - {"runtime-binding.json"}
                             | {check["IOS_SUPPLEMENT"], check["IOS_BASE_BINDING"]})
            self.assertEqual(archive.read(check["IOS_BASE_BINDING"]), self.originals["runtime-binding.json"])
            for name, data in self.originals.items():
                self.assertEqual((self.runtime / name).read_bytes(), data)
            meta = check["env"](archive.read("engine-metadata.env").decode())
            self.assertEqual(meta["RUNTIME_VERSION"], "1.0.1")
            self.assertEqual(meta["IOS_WORKSHEET_PATCH_SHA256"], stage["sha"](self.patch))
            self.assertEqual(archive.read(check["IOS_SUPPLEMENT"]), self.patch.read_bytes())
            self.assertEqual(archive.read(check["IOS_NOTICE"]), b"1.0.1 source\n" + check["IOS_NOTE"])
            for key, (member, path) in self.libraries.items():
                self.assertEqual(archive.read(member), path.read_bytes())
                self.assertEqual(meta[f"{key}_LIBRARY_SHA256"], stage["sha"](path))
        # Repeat the recipe with the first pass digest in the podspec.
        archive = f"{self.pod}-1.0.1.zip"
        self.spec.write_text(f"s.name = '{self.pod}'\ns.version = '1.0.1'\ns.platform = :ios, '15.1'\n"
                             f"/releases/download/v1.0.1/{archive}\n:sha256 => '{pins['IOS_ARCHIVE_SHA256']}'\n")
        second = self.root / "second"
        second.mkdir()
        final = stage["stage_ios"](self.root / "native", second, self.rebuild)
        self.assertEqual(final["IOS_ARCHIVE_SHA256"], pins["IOS_ARCHIVE_SHA256"])
        ios = second / "ios"
        files = {p: stage["sha"](p) for p in ios.iterdir()}
        check["verify_ios"](ios, self.pod, final, files)
        self.patch.write_bytes(b"different source")
        with self.assertRaisesRegex(ValueError, "provenance"):
            check["verify_ios"](ios, self.pod, final, files)

    def test_changed_originals_are_rejected_before_staging(self):
        for name in [self.libraries["DEVICE"][0], "engine-metadata.env", check["IOS_NOTICE"]]:
            file = self.runtime / name
            file.write_bytes(b"change")
            with self.assertRaisesRegex(ValueError, "original v1.0.0"):
                self.stage_ios()
            self.assertFalse(self.output.exists())
            file.write_bytes(self.originals[name])

    def test_rebuild_requires_two_distinct_regular_replacements(self):
        member, simulator = self.libraries["SIMULATOR"]
        device = self.libraries["DEVICE"][1]
        for data in [self.originals[member], device.read_bytes(), b"invalid"]:
            simulator.write_bytes(data)
            with self.assertRaisesRegex(ValueError, "rebuilt ios-arm64-simulator"):
                self.stage_ios()
        simulator.unlink()
        with self.assertRaisesRegex(ValueError, "regular rebuilt"):
            self.stage_ios()
        simulator.symlink_to(device)
        with self.assertRaisesRegex(ValueError, "regular rebuilt"):
            self.stage_ios()


if __name__ == "__main__":
    unittest.main()
