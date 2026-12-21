#!/usr/bin/env python3
"""Stage 1.0.1 registry inputs offline from the released, hash-pinned 1.0.0 package."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import zipfile
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.0.1"
RELEASE_SHA256 = "e924436faa7b81ab7564224f6d46ff0f32d4d2ce67e1cde0484ca9c20771a2fa"
POD = "NitroFileViewerLibreOfficeRuntime"
AAR = "nitro-file-viewer-libreoffice-runtime"


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def extract_native(archive, output):
    if sha(archive) != RELEASE_SHA256:
        raise ValueError("Expected the original v1.0.0 GitHub release tarball")
    with tarfile.open(archive, "r|gz") as source:
        for member in source:
            if not member.name.startswith("package/native/") or member.isdir():
                continue
            name = Path(member.name).relative_to("package/native")
            if not member.isfile() or ".." in name.parts:
                raise ValueError("Unexpected native archive member")
            target = output / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as stream:
                shutil.copyfileobj(source.extractfile(member), stream)
            target.chmod(member.mode & 0o777)
    inventory = json.loads((output / "manifest.json").read_bytes())
    for row in inventory["files"]:
        if sha(output / row["path"]) != row["sha256"]:
            raise ValueError(f"Native file mismatch: {row['path']}")


def update_font_inventory(runtime, font_source):
    # The shipped resource edit replaced four Liberation Sans Narrow files.
    # Fix the source links in staging, without touching the fonts or engine.
    for path in sorted((runtime / "source-link").glob("*.cdx.json")):
        bom = json.loads(path.read_bytes())
        sources = {c["name"]: c for c in bom["components"]
                   if c["bom-ref"].startswith("source-archive:")}
        opensans = sources["font_opensans"]
        if sha(font_source) != opensans["hashes"][0]["content"]:
            raise ValueError("Expected Open_Sans.zip from the corresponding source")
        for component, status in [(opensans, "packaged-resource"),
                                  (sources["font_liberation_narrow"], "build-only")]:
            for prop in component["properties"]:
                if prop["name"] == "nitro-file-viewer:distribution-status":
                    prop["value"] = status

        replacements = {}
        with zipfile.ZipFile(font_source) as fonts:
            for component in bom["components"]:
                if not component["name"].startswith("assets/unpack/user/fonts/LiberationSansNarrow-"):
                    continue
                name = component["name"].replace("LiberationSansNarrow-", "OpenSans_Condensed-")
                font = runtime / name
                if font.read_bytes() != fonts.read("static/OpenSans_Condensed/" + font.name):
                    raise ValueError(f"Font source mismatch: {name}")
                digest = sha(font)
                ref = f"runtime-font:{quote(name, safe='')}:{digest}"
                replacements[component["bom-ref"]] = ref
                component.update({"name": name, "bom-ref": ref,
                                  "hashes": [{"alg": "SHA-256", "content": digest}],
                                  "properties": [
                                      {"name": "nitro-file-viewer:source-components", "value": opensans["name"]},
                                      {"name": "nitro-file-viewer:size-bytes", "value": str(font.stat().st_size)},
                                  ]})
        if len(replacements) != 4:
            raise ValueError("Expected four replacement fonts")
        for edge in bom["dependencies"]:
            if edge["ref"] in replacements:
                edge["ref"] = replacements[edge["ref"]]
                edge["dependsOn"] = [opensans["bom-ref"]]
            else:
                edge["dependsOn"] = [replacements.get(ref, ref) for ref in edge["dependsOn"]]
        bom["version"] += 1
        write_json(path, bom)


def stage_android(native, font_source, output):
    runtime = native / "android/libreoffice"
    update_font_inventory(runtime, font_source)
    scripts = ROOT / "scripts/libreoffice"
    subprocess.run(["node", scripts / "generate-runtime-sbom.mjs", "--platform", "android",
                    "--runtime", runtime, "--output", runtime.with_suffix(".cdx.json")], check=True)
    subprocess.run([scripts / "package-android-runtime-aar.sh", runtime, output / "maven", VERSION],
                   check=True)
    repo = output / "maven/io/github/bowlerr" / AAR / VERSION
    archive = repo / f"{AAR}-{VERSION}.aar"
    with zipfile.ZipFile(archive) as aar:
        for library in (runtime / "jniLibs").glob("*/*.so"):
            name = "jni/" + library.relative_to(runtime / "jniLibs").as_posix()
            if hashlib.sha256(aar.read(name)).hexdigest() != sha(library):
                raise ValueError(f"Repackaged library changed: {name}")
    return {
        "ANDROID_AAR_SHA256": sha(archive),
        "ANDROID_SBOM_SHA256": sha(repo / f"{AAR}-{VERSION}-sbom.cdx.json"),
        "ANDROID_PROVENANCE_SHA256": sha(repo / f"{AAR}-{VERSION}-provenance.json"),
    }


def stage_ios(native, output):
    runtime = native / "ios/libreoffice"
    ios = output / "ios"
    ios.mkdir()
    name = f"{POD}-{VERSION}"
    archive = ios / f"{name}.zip"
    # Preserve both arm64 slices and all shipped resources. Leave the original
    # engine metadata and historical input inventories inside the archive.
    components = []
    with zipfile.ZipFile(archive, "x") as target:
        for file in sorted(runtime.rglob("*")):
            if file.is_dir():
                continue
            relative = file.relative_to(runtime).as_posix()
            entry = zipfile.ZipInfo(relative, (2020, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = file.stat().st_mode << 16
            with file.open("rb") as source, target.open(entry, "w") as dest:
                shutil.copyfileobj(source, dest)
            components.append({"type": "file", "name": relative,
                               "hashes": [{"alg": "SHA-256", "content": sha(file)}]})

    with zipfile.ZipFile(archive) as packed:
        if packed.testzip() is not None:
            raise ValueError("iOS archive integrity check failed")
    digest = sha(archive)
    sbom = ios / f"{name}-sbom.cdx.json"
    write_json(sbom, {
        "bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
        "metadata": {"component": {"type": "library", "name": POD, "version": VERSION,
                                   "hashes": [{"alg": "SHA-256", "content": digest}]}},
        "components": components,
    })
    provenance = ios / f"{name}-provenance.json"
    write_json(provenance, {
        "pod": POD, "version": VERSION, "archiveSha256": digest,
        "archiveSizeBytes": archive.stat().st_size, "runtimeSbomSha256": sha(sbom),
        "sourcePackageSha256": RELEASE_SHA256, "engineVersion": "1.0.0",
        "sourceDirectory": "package/native/ios/libreoffice",
    })
    podspec = ios / f"{POD}.podspec"
    podspec.write_text(f"""Pod::Spec.new do |s|
  s.name = '{POD}'
  s.version = '{VERSION}'
  s.summary = 'Pinned offline LibreOffice runtime for Nitro File Viewer'
  s.homepage = 'https://github.com/Bowlerr/react-native-nitro-file-viewer'
  s.license = {{ :type => 'MPL-2.0', :file => 'NitroFileViewerLibreOfficeResources.bundle/notices/LibreOffice-LICENSE.txt' }}
  s.author = 'Chris Bowler'
  s.source = {{ :http => "#{{s.homepage}}/releases/download/v{VERSION}/{archive.name}", :sha256 => '{digest}' }}
  s.platform = :ios, '15.1'
  s.vendored_frameworks = '{POD}.xcframework'
  s.resources = 'NitroFileViewerLibreOfficeResources.bundle'
  s.preserve_paths = 'engine-metadata.env'
  s.frameworks = 'MobileCoreServices', 'UniformTypeIdentifiers'
  s.libraries = 'z', 'iconv', 'sqlite3'
end
""")
    return {
        "IOS_ARCHIVE_SHA256": digest, "IOS_PODSPEC_SHA256": sha(podspec),
        "IOS_SBOM_SHA256": sha(sbom), "IOS_PROVENANCE_SHA256": sha(provenance),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release", type=Path)
    parser.add_argument("font_source", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    if json.loads((ROOT / "package.json").read_bytes())["version"] != VERSION:
        raise ValueError("This staging recipe is specific to the 1.0.1 candidate")
    output = args.out.resolve()
    # Info-ZIP includes mode bits in the Maven artifact.
    os.umask(0o022)
    output.mkdir()
    native = output / "native"
    extract_native(args.release, native)
    revision = (ROOT / "third_party/libreoffice/revision.env").read_text().splitlines()
    os.environ["SOURCE_DATE_EPOCH"] = next(line.split("=", 1)[1] for line in revision
                                          if line.startswith("ENGINE_SOURCE_DATE_EPOCH="))
    os.environ.update(TZ="UTC", COPYFILE_DISABLE="1")
    if "ANDROID_NDK_ROOT" in os.environ:
        os.environ["ANDROID_NDK_HOME"] = os.environ["ANDROID_NDK_ROOT"]
    subprocess.run([ROOT / "scripts/android/verify-pdfium-runtime-aar.sh",
                    native / "android/pdfium-runtime.aar", "1.0.0-rc.1"], check=True,
                   env={**os.environ, "NFV_EXPECTED_PDFIUM_AAR_SHA256":
                        "24539184a898162e50f0f2b5f433b1a5ba43ad4f2a0c76924d01a0571356f625"})
    android = stage_android(native, args.font_source, output)
    ios = stage_ios(native, output)
    pins = {"RUNTIME_VERSION": VERSION, **ios, **android}
    (output / "runtime-artifacts.env").write_text("".join(f"{k}={v}\n" for k, v in pins.items()))
    expected = (ROOT / "third_party/libreoffice/runtime-artifacts.env").read_text()
    if pins != dict(line.split("=", 1) for line in expected.splitlines() if line and not line.startswith("#")):
        raise ValueError("Staged package hashes do not match the 1.0.1 candidate pins")
    print("Staged the iOS ZIP and Android AAR locally. No publication was performed.")


if __name__ == "__main__":
    main()
