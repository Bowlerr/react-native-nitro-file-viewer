#!/usr/bin/env python3
"""Check the unsigned 1.0.1 runtime staging directory offline without extracting archives."""

import argparse
import hashlib
import json
import os
import plistlib
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.0.1"
ABIS = {"arm64-v8a", "armeabi-v7a", "x86", "x86_64"}
NOTICES = ["LibreOffice-" + name for name in ("COPYING.txt", "LICENSE.txt", "LICENSE.html", "NOTICE.txt")]
RELEASE_SHA256 = "e924436faa7b81ab7564224f6d46ff0f32d4d2ce67e1cde0484ca9c20771a2fa"
SOURCE_SHA256 = "76027a104879901fa26d82b4db12057783ba3c07c3a540f5797193722bcd7a48"
IOS_BASE_LIBRARIES = {
    "ios-arm64": ("DEVICE", "ff6aad3711260ed1d690ca4e91f6d0b5b0ffb381bc4fa7a6d08cff0cecff386c"),
    "ios-arm64-simulator": ("SIMULATOR", "ca0e6a739d286e4fea5d061829c77915a0867fac34e0317b587428e006bb8661"),
}
# SHA-256 of the sorted checksum ledger for all 2,248 v1.0.0 iOS files.
IOS_BASE_LEDGER_SHA256 = "0b9cf4ed54f34e0e0a40026a69e0cb0fb580e00535266d1bf3212382ae5f4bf6"
BASE_NOTICE_SHA256 = "35456a98e8c488360b460939e4830b37985c54d29a208b38ad88c1b881de0b9e"
IOS_BUNDLE = "NitroFileViewerLibreOfficeResources.bundle/"
IOS_BASE_BINDING = "base-1.0.0/runtime-binding.json"
IOS_NOTICE = IOS_BUNDLE + "notices/SOURCE-AVAILABILITY.txt"
IOS_PATCH = Path("third_party/libreoffice/patches/ios-explicit-hidden-worksheet.patch")
IOS_SUPPLEMENT = IOS_BUNDLE + "notices/" + IOS_PATCH.name
IOS_NOTE = (
    "\niOS 1.0.1 source supplement\n\n"
    f"This directory also contains {IOS_PATCH.name},\n"
    "the additional source change for the device and Simulator libraries.\n"
).encode()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def env(text):
    rows = [line.split("=", 1) for line in text.splitlines() if line and not line.startswith("#")]
    values = dict(rows)
    require(len(values) == len(rows), "Duplicate metadata key")
    return values


def sha(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()


def verify_ledger(path, files):
    # Only use paths from the real inventory, never paths supplied by a ledger.
    actual = sorted(f"{digest}  {file.relative_to(path.parent).as_posix()}" for file, digest in files.items())
    require(actual == sorted(path.read_text().splitlines()), f"Incomplete or incorrect {path.name}")


def inventory(root):
    require(root.is_dir() and not root.is_symlink(), "Expected a real staging directory")
    files = {}
    ledger = root / "SHA256SUMS"
    for path in root.rglob("*"):
        require(not path.is_symlink(), "Staging tree contains a symbolic link")
        if path.is_dir() or path == ledger:
            continue
        require(path.is_file(), "Staging tree contains a non-regular file")
        with path.open("rb") as stream:
            files[path] = sha(stream)
    require(ledger.is_file(), "Missing SHA256SUMS")
    verify_ledger(ledger, files)
    return files


def verify_members(archive, expected, members):
    require(len(members) == len(expected) and set(members) == set(expected),
            "Archive inventory differs from the bill of materials")
    for name, digest in expected.items():
        with archive.open(name) as stream:
            require(sha(stream) == digest, f"Archive member checksum mismatch: {name}")


def verify_ios_base(members):
    ledger = "".join(f"{members[name]}  {name}\n" for name in sorted(members))
    require(hashlib.sha256(ledger.encode()).hexdigest() == IOS_BASE_LEDGER_SHA256,
            "Expected the original v1.0.0 iOS file inventory")


def verify_ios(directory, pod, pins, files):
    name = f"{pod}-{VERSION}"
    archive = directory / f"{name}.zip"
    spec = directory / f"{pod}.podspec"
    sbom = directory / f"{name}-sbom.cdx.json"
    provenance = directory / f"{name}-provenance.json"
    required = {archive: "ARCHIVE", spec: "PODSPEC", sbom: "SBOM", provenance: "PROVENANCE"}
    require(set(directory.iterdir()) == set(required), "Unexpected iOS release inventory")
    for path, key in required.items():
        require(files[path] == pins[f"IOS_{key}_SHA256"], f"Incorrect pin for {path.name}")

    digest = files[archive]
    evidence = json.loads(provenance.read_bytes())
    patch = (ROOT / IOS_PATCH).read_bytes()
    patch_hash = hashlib.sha256(patch).hexdigest()
    require(patch.strip() and evidence["pod"] == pod and evidence["version"] == VERSION and
            evidence["archiveSha256"] == digest and evidence["archiveSizeBytes"] == archive.stat().st_size and
            evidence["runtimeSbomSha256"] == files[sbom] and evidence["engineVersion"] == VERSION and
            evidence["baseEngineVersion"] == "1.0.0" and evidence["sourcePackageSha256"] == RELEASE_SHA256 and
            evidence["sourceDirectory"] == "package/native/ios/libreoffice" and
            evidence["baseCorrespondingSourceSha256"] == SOURCE_SHA256 and
            evidence["worksheetPatch"] == IOS_PATCH.as_posix() and evidence["worksheetPatchSha256"] == patch_hash and
            evidence["baseLibrarySha256"] == {key: value for key, (_, value) in IOS_BASE_LIBRARIES.items()},
            "iOS provenance mismatch")
    spec_text = spec.read_text()
    for field in (f"s.name = '{pod}'", f"s.version = '{VERSION}'", f":sha256 => '{digest}'",
                  f"/releases/download/v{VERSION}/{archive.name}", "s.platform = :ios, '15.1'"):
        require(field in spec_text, f"Podspec missing {field}")

    bom = json.loads(sbom.read_bytes())
    component = bom["metadata"]["component"]
    require(component["name"] == pod and component["version"] == VERSION and
            component["hashes"] == [{"alg": "SHA-256", "content": digest}], "iOS SBOM binding mismatch")
    expected = {row["name"]: row["hashes"][0]["content"] for row in bom["components"]}
    require(len(expected) == len(bom["components"]), "Duplicate iOS SBOM file")
    with ZipFile(archive) as z:
        verify_members(z, expected, z.namelist())
        metadata = z.read("engine-metadata.env")
        meta = env(metadata.decode())
        require(meta["RUNTIME_VERSION"] == evidence["engineVersion"] and meta["SIMULATOR_SUPPORT"] == "arm64-real"
                and meta["IOS_WORKSHEET_PATCH_SHA256"] == patch_hash,
                "iOS engine metadata mismatch")
        # Undo only the documented substitutions and compare every remaining
        # byte and path with the original release ledger.
        base = expected.copy()
        require("runtime-binding.json" not in base and IOS_BASE_BINDING in base,
                "The v1.0.0 runtime binding must be identified as historical")
        base["runtime-binding.json"] = base.pop(IOS_BASE_BINDING)
        require(base.pop(IOS_SUPPLEMENT) == patch_hash, "Incorrect iOS source supplement")
        statement = (ROOT / "third_party/notices/SOURCE-AVAILABILITY.txt").read_bytes()
        require(z.read(IOS_NOTICE) == statement + IOS_NOTE, "Incorrect iOS source statement")
        base[IOS_NOTICE] = BASE_NOTICE_SHA256
        info = IOS_BUNDLE + "Info.plist"
        bundle = z.read(info)
        fields = plistlib.loads(bundle)
        require(fields["CFBundleVersion"] == fields["CFBundleShortVersionString"] == VERSION,
                "Incorrect iOS resource bundle version")
        base[info] = hashlib.sha256(bundle.replace(b"<string>1.0.1</string>", b"<string>1.0.0</string>")).hexdigest()
        metadata = metadata.removesuffix(f"IOS_WORKSHEET_PATCH_SHA256={patch_hash}\n".encode())
        metadata = metadata.replace(b"RUNTIME_VERSION=1.0.1\n", b"RUNTIME_VERSION=1.0.0\n")
        framework = f"{pod}.xcframework"
        slices = plistlib.loads(z.read(f"{framework}/Info.plist"))["AvailableLibraries"]
        require(len(slices) == 2 and {s["LibraryIdentifier"] for s in slices} == {"ios-arm64", "ios-arm64-simulator"},
                "Expected arm64 device and Simulator libraries")
        rebuilt = {}
        for entry in slices:
            identifier = entry["LibraryIdentifier"]
            key, old = IOS_BASE_LIBRARIES[identifier]
            library = f"{framework}/{identifier}/{entry['LibraryPath']}"
            new = expected[library]
            variant = "simulator" if key == "SIMULATOR" else None
            require(entry.get("SupportedPlatformVariant") == variant and entry["SupportedArchitectures"] == ["arm64"]
                    and new == meta[f"{key}_LIBRARY_SHA256"]
                    and new not in evidence["baseLibrarySha256"].values() and new not in rebuilt.values(),
                    f"Invalid {key} library")
            rebuilt[identifier] = new
            base[library] = old
            metadata = metadata.replace(f"{key}_LIBRARY_SHA256={new}\n".encode(),
                                        f"{key}_LIBRARY_SHA256={old}\n".encode())
        require(evidence["librarySha256"] == rebuilt, "iOS library provenance mismatch")
        base["engine-metadata.env"] = hashlib.sha256(metadata).hexdigest()
        verify_ios_base(base)
        resources = ["PrivacyInfo.xcprivacy", "share/registry/main.xcd", "program/bootstraprc", "services.rdb",
                     "notices/SOURCE-AVAILABILITY.txt", *("notices/" + name for name in NOTICES)]
        for path in resources:
            require(z.getinfo("NitroFileViewerLibreOfficeResources.bundle/" + path).file_size, f"Empty {path}")


def verify_office_payload(archive, components):
    # The runtime SBOM retains the input layout. Packaging moves these files
    # and emits the manifest, distribution binding and Prefab descriptors.
    root = "assets/nitro-file-viewer/"
    generated = {"AndroidManifest.xml", root + "distribution.env", "prefab/prefab.json",
                 "prefab/modules/cokit/module.json"}
    expected = {}
    seen = set()
    for row in components:
        name = row["name"]
        require(name not in seen, f"Duplicate Android SBOM file: {name}")
        seen.add(name)
        if name.startswith("jniLibs/"):
            member = "jni/" + name.removeprefix("jniLibs/")
        elif name.startswith("include/"):
            member = "prefab/modules/cokit/" + name
        elif name.startswith("assets/"):
            member = name
        else:
            member = root + name
        digest = row["hashes"][0]["content"]
        # Both metadata copies map to one asset and must be identical.
        if member in expected:
            require(member == root + "engine-metadata.env" and expected[member] == digest,
                    f"Conflicting Android SBOM files: {member}")
        expected[member] = digest
    members = archive.namelist()
    require(len(set(members)) == len(members) and generated <= set(members), "Invalid Android AAR layout")
    verify_members(archive, expected, set(members) - generated)
    return {name for name in expected if name.startswith("jni/")}


def verify_android(maven, group, artifact, version, pins, files, pdfium=False):
    directory = maven / group.replace(".", "/") / artifact / version
    stem = f"{artifact}-{version}"
    aar, pom, module, sbom, provenance = [directory / (stem + suffix) for suffix in
                                         (".aar", ".pom", ".module", "-sbom.cdx.json", "-provenance.json")]
    primary = {path: files[path] for path in (aar, pom, module, sbom, provenance)}
    verify_ledger(directory / "checksums.sha256", primary)
    for path, digest in primary.items():
        require(Path(str(path) + ".sha256").read_text() == digest + "\n", f"Bad sidecar for {path.name}")
    require(files[aar] == pins["AAR"] and files[sbom] == pins["SBOM"] and files[provenance] == pins["PROVENANCE"],
            f"Unpinned {artifact} package")
    project = ElementTree.parse(pom)
    require([project.findtext("{*}" + key) for key in ("groupId", "artifactId", "version", "packaging")] ==
            [group, artifact, version, "aar"], f"Bad {artifact} POM")
    gradle = json.loads(module.read_bytes())
    variant, = gradle["variants"]
    target, = variant["files"]
    require(gradle["component"] == {"group": group, "module": artifact, "version": version} and
            target["name"] == target["url"] == aar.name and target["sha256"] == files[aar] and
            target["size"] == aar.stat().st_size, f"Bad {artifact} module")
    evidence = json.loads(provenance.read_bytes())
    require(evidence["coordinate"] == f"{group}:{artifact}:{version}" and
            evidence["aarSha256"] == files[aar], f"Bad {artifact} provenance")
    with ZipFile(aar) as z:
        base = "assets/nitro-file-viewer/" + ("pdfium/" if pdfium else "")
        metadata = env(z.read(base + "distribution.env").decode())
        require(metadata["RUNTIME_VERSION"] == version, f"Bad {artifact} version")
        if pdfium:
            expected = {f"jni/{abi}/libpdfium.so": digest for abi, digest in evidence["nativeLibraries"].items()}
            verify_members(z, expected, [name for name in z.namelist() if name.startswith("jni/")])
            libraries = set(expected)
            notices = ["pdfium.txt", "bblanchon-pdfium-binaries-MIT.txt"]
        else:
            require(metadata["RUNTIME_SBOM_SHA256"] == files[sbom] == evidence["runtimeSbomSha256"],
                    "Office SBOM binding mismatch")
            libraries = verify_office_payload(z, json.loads(sbom.read_bytes())["components"])
            notices = [*NOTICES, "SOURCE-AVAILABILITY.txt", "supplemental/Android-NDK-r27b-libcxx-LICENSE.txt"]
            notices.extend("supplemental/" + path.name for path in
                           (ROOT / "third_party/libreoffice/notices").glob("LibreOffice-*.txt"))
            for path in ("assets/program/bootstraprc", "assets/program/services.rdb", "assets/share/registry/main.xcd"):
                require(z.getinfo(path).file_size, f"Empty {path}")
        for notice in notices:
            require(z.getinfo(base + "notices/" + notice).file_size, f"Empty {notice}")
        library = "libpdfium.so" if pdfium else "liblo-native-code.so"
        require({f"jni/{abi}/{library}" for abi in ABIS} <= libraries and
                {name.split("/")[1] for name in libraries} == ABIS, f"Incorrect ABI set for {artifact}")


def verify_package_bom(bom, name, digest, expected):
    component = bom["metadata"]["component"]
    require(component["name"] == name and component["version"] == VERSION and
            component["hashes"] == [{"alg": "SHA-256", "content": digest}],
            "npm inventory does not identify the staged package")
    bound = [item for item in bom["components"] if item["name"] in expected]
    require(len(bound) == len(expected) and {item["name"] for item in bound} == expected.keys(),
            "Missing or duplicated native component")
    for item in bound:
        version, digest = expected[item["name"]]
        require(item["version"] == version and item["hashes"] == [{"alg": "SHA-256", "content": digest}],
                f"Unpinned native component {item['name']}")


def verify(root):
    files = inventory(root)
    libreoffice = ROOT / "third_party/libreoffice"
    pins = env((libreoffice / "runtime-artifacts.env").read_text())
    require(pins["RUNTIME_VERSION"] == VERSION and env((root / "runtime-artifacts.env").read_text()) == pins,
            "The staged runtime pins do not match the 1.0.1 candidate")
    # Four iOS files, eleven per Maven coordinate, the npm pair and runtime pins.
    require(len(files) == 29, "Unexpected staging inventory")
    dist = env((libreoffice / "distribution.env").read_text())
    verify_ios(root / "ios", dist["IOS_RUNTIME_POD"], pins, files)
    office = {key: pins[f"ANDROID_{key}_SHA256"] for key in ("AAR", "SBOM", "PROVENANCE")}
    verify_android(root / "maven", dist["ANDROID_RUNTIME_GROUP"], dist["ANDROID_RUNTIME_ARTIFACT"],
                   VERSION, office, files)
    pdf = env((ROOT / "third_party/pdfium-android/revision.env").read_text())
    version = pdf["ARTIFACT_VERSION"]
    manifest = ROOT / f"scripts/repository/maven/pdfium-{version}-exact-current.json"
    primaries = {row["name"]: row["sha256"] for row in json.loads(manifest.read_bytes())["maven"]["primaryArtifacts"]}
    stem = f"{pdf['ARTIFACT_NAME']}-{version}"
    pdfium = {"AAR": pdf["ARTIFACT_SHA256"], "SBOM": primaries[stem + "-sbom.cdx.json"],
              "PROVENANCE": primaries[stem + "-provenance.json"]}
    verify_android(root / "maven", pdf["ARTIFACT_GROUP"], pdf["ARTIFACT_NAME"], version, pdfium, files, pdfium=True)
    package = "react-native-nitro-file-viewer"
    stem = f"{package}-{VERSION}"
    digest = files[root / f"{stem}.tgz"]
    require(os.environ.get("NFV_EXPECTED_NPM_SHA256") == digest,
            "Set NFV_EXPECTED_NPM_SHA256 to the independently verified npm tarball digest")
    verify_package_bom(json.loads((root / f"{stem}.cdx.json").read_bytes()), package, digest, {
        dist["IOS_RUNTIME_POD"]: (VERSION, pins["IOS_ARCHIVE_SHA256"]),
        dist["ANDROID_RUNTIME_ARTIFACT"]: (VERSION, office["AAR"]),
        pdf["ARTIFACT_NAME"]: (version, pdfium["AAR"]),
    })
    print(f"Verified {len(files)} local checksums, iOS arm64 device and Simulator files, "
          "and four Android ABIs for Office and Pdfium. Unsigned local evidence only.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    verify(parser.parse_args().root)
