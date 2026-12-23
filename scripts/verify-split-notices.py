#!/usr/bin/env python3
"""Compare the split 1.0.1 notices and font inventories offline, without extracting files."""

import argparse
import hashlib
import json
import runpy
import tarfile
from pathlib import Path
from zipfile import ZipFile

REGISTRY = runpy.run_path(str(Path(__file__).with_name("verify-registry-runtimes.py")))
ROOT = REGISTRY["ROOT"]
require = REGISTRY["require"]
sha = REGISTRY["sha"]
BUNDLE = REGISTRY["IOS_BUNDLE"]
SOURCE_SHA256 = REGISTRY["SOURCE_SHA256"]
OPENSYMBOL_SHA256 = "f543e6e2d7275557a839a164941c0a86e5f2c3f2a0042bfc434c88c6dde9e140"
PDFIUM = set("""
    abseil.txt agg23.txt bblanchon-pdfium-binaries-MIT.txt catapult.txt cpu_features.txt
    fast_float.txt freetype.txt icu.txt lcms.txt libjpeg_turbo.ijg libjpeg_turbo.md libopenjpeg.txt
    libpng.txt libunwind.txt llvm-libc.txt pdfium.txt simdutf.txt zlib.txt
""".split())
# The original iOS source-link files predate these removals. Only these exact
# historical records may be absent from the shipped bundle.
REMOVED = {"resources/share/fonts/truetype/" + name for name in """
    LiberationSansNarrow-Bold.ttf LiberationSansNarrow-BoldItalic.ttf
    LiberationSansNarrow-Italic.ttf LiberationSansNarrow-Regular.ttf
    LinBiolinum_R_G.ttf LinBiolinum_RB_G.ttf LinBiolinum_RI_G.ttf
    LinLibertine_DR_G.ttf LinLibertine_R_G.ttf LinLibertine_RB_G.ttf
    LinLibertine_RBI_G.ttf LinLibertine_RI_G.ttf LinLibertine_RZ_G.ttf LinLibertine_RZI_G.ttf
""".split()}


def source_inventory(path):
    with path.open("rb") as stream:
        require(sha(stream) == SOURCE_SHA256, "Expected the published 1.0.0 corresponding source")
    with tarfile.open(path, "r:") as archive:
        prefix = "nitro-file-viewer-1.0.0-corresponding-source/"
        files = {m.name[len(prefix):]: m for m in archive if m.isfile() and m.name.startswith(prefix)}
        ledger = archive.extractfile(files.pop("SHA256SUMS")).read().decode().splitlines()
        hashes = {name: sha(archive.extractfile(member)) for name, member in files.items()}
    require(sorted(ledger) == sorted(f"{digest}  {name}" for name, digest in hashes.items()),
            "Incomplete or incorrect corresponding-source ledger")
    engine = ROOT / "third_party/libreoffice"
    # The one new patch is supplied alongside the iOS source notice, outside
    # the pinned 1.0.0 source archive. All historical inputs remain required.
    patches = [p for p in engine.rglob("*.patch") if p != ROOT / REGISTRY["IOS_PATCH"]]
    inputs = [*patches, *engine.rglob("*.sha256"), engine / "revision.env",
              engine / "ios-simulator-joined-source/ios-simulator-build-path-map.json"]
    require(len(inputs) == 39, "Expected 28 patches, nine manifests, the revision and the Simulator map")
    for item in inputs:
        name = "build/" + item.relative_to(ROOT).as_posix()
        require(hashes.get(name) == hashlib.sha256(item.read_bytes()).hexdigest(),
                "Source bundle differs from " + name)
    print(f"Verified {len(hashes)} source ledger entries and {len(inputs)} local engine inputs.")
    return hashes


def check_text(data, expected, name):
    require(data.strip() and data == expected, "Missing or changed notice: " + name)


def check_source_offer(text, docs, patch_digest):
    required = [
        "at least three years after version 1.0.1",
        "/releases/download/v1.0.0/nitro-file-viewer-1.0.0-corresponding-source.tar",
        SOURCE_SHA256, "/" + REGISTRY["IOS_PATCH"].as_posix(), patch_digest,
        "/scripts/rebuild-ios-worksheet-runtime.py", "/third_party/libreoffice/SOURCE_CORRESPONDENCE.md",
    ]
    require(all(value in text for value in required), "Incomplete 1.0.1 source offer")
    sample = "\n".join(("> " + line).rstrip() for line in text.splitlines())
    require(sample in docs, "App source instructions differ from the packaged offer")


def check_ios_source(ios):
    statement = (ROOT / "third_party/notices/SOURCE-AVAILABILITY.txt").read_bytes()
    notice = REGISTRY["IOS_NOTICE"]
    supplement = REGISTRY["IOS_SUPPLEMENT"]
    check_text(ios.read(notice), statement + REGISTRY["IOS_NOTE"], notice)
    check_text(ios.read(supplement), (ROOT / REGISTRY["IOS_PATCH"]).read_bytes(), supplement)


def check_archive_notices(component, archive, prefix):
    declared = [p["value"] for p in component["properties"] if p["name"] == "nitro-file-viewer:archive-notice"]
    actual = [name for name in archive.namelist() if name.startswith(prefix) and not name.endswith("/")]
    require(actual and len(set(actual)) == len(actual) and sorted(actual) == sorted(declared),
            "SBOM notice inventory mismatch: " + component["name"])


def check_notices(package, office, pdfium, ios, sources):
    # Keep bytes exact, including line endings. Never emit notice contents.
    def compare(name, data, expected, source=None):
        check_text(data, expected, name)
        if sources is not None and source:
            require(sources.get("notices/" + source) == hashlib.sha256(data).hexdigest(),
                    "Source notice mismatch: " + source)

    wrapper = "android/src/main/assets/nitro-file-viewer/licenses/"
    for name in ("LICENSE", "third_party/pdfium-android/LICENSE", "docs/THIRD_PARTY_NOTICES.md",
                 "third_party/libreoffice/SOURCE_CORRESPONDENCE.md", "third_party/notices/Nitro-0.37.1-LICENSE.txt"):
        source = "nitro/" + Path(name).name if name.startswith("third_party/notices/") else None
        compare(name, package.extractfile("package/" + name).read(), (ROOT / name).read_bytes(), source)

    supplements = ROOT / "third_party/libreoffice/notices"
    paths = sorted(supplements.glob("LibreOffice-*.txt"))
    require(len(paths) == 7, "Expected seven Office licence supplements")
    for path in paths:
        name = path.name
        expected = path.read_bytes()
        compare(name, package.extractfile("package/third_party/libreoffice/notices/" + name).read(),
                expected, "libreoffice/" + name)
        check_text(office.read("assets/nitro-file-viewer/notices/supplemental/" + name), expected, name)
        if name != "LibreOffice-CoinMP-LICENSE.txt":
            supplement = BUNDLE + "notices/supplemental/" + name.replace("LibreOffice-", "Supplement-")
            check_text(ios.read(supplement), expected, supplement)

    names = {p.name for p in (ROOT / wrapper).glob("*.txt")}
    actual = [m.name for m in package if m.name.startswith("package/" + wrapper) and m.isfile()]
    require(sorted(actual) == sorted("package/" + wrapper + n for n in names), "Android notice inventory mismatch")
    for name in names:
        data = package.extractfile("package/" + wrapper + name).read()
        check_text(data, (ROOT / wrapper / name).read_bytes(), name)
        if (supplements / name).is_file():
            check_text(data, (supplements / name).read_bytes(), name)

    ndk = "Android-NDK-r27b-libcxx-LICENSE.txt"
    expected = (ROOT / "third_party/notices" / ndk).read_bytes()
    compare(ndk, package.extractfile("package/" + wrapper + ndk).read(), expected, "android-ndk/" + ndk)
    check_text(office.read("assets/nitro-file-viewer/notices/supplemental/" + ndk), expected, ndk)
    statement = "SOURCE-AVAILABILITY.txt"
    text = (ROOT / "third_party/notices" / statement).read_bytes()
    check_source_offer(text.decode(), (ROOT / "docs/THIRD_PARTY_NOTICES.md").read_text(),
                       hashlib.sha256((ROOT / REGISTRY["IOS_PATCH"]).read_bytes()).hexdigest())
    for location in (wrapper, "third_party/notices/"):
        check_text(package.extractfile("package/" + location + statement).read(), text, location + statement)
    check_text(office.read("assets/nitro-file-viewer/notices/" + statement), text, statement)
    if sources is not None:
        require(sources.get("notices/" + statement) == REGISTRY["BASE_NOTICE_SHA256"],
                "Historical 1.0.0 source notice mismatch")
    check_ios_source(ios)

    for name in REGISTRY["NOTICES"]:
        android = office.read("assets/nitro-file-viewer/notices/" + name)
        apple = ios.read(BUNDLE + "notices/" + name)
        require(android.strip() and apple.strip(), "Empty engine notice: " + name)
        if name in ("LibreOffice-LICENSE.html", "LibreOffice-NOTICE.txt"):
            check_text(office.read("assets/" + name.removeprefix("LibreOffice-").lower()), android, name)
        if sources is not None:
            location = "android/" if name.startswith("LibreOffice-LICENSE") else ""
            require(sources["notices/libreoffice/" + location + name] == hashlib.sha256(android).hexdigest()
                    and sources["notices/libreoffice/" + name] == hashlib.sha256(apple).hexdigest(),
                    "Source engine notice mismatch: " + name)

    prefix = "assets/nitro-file-viewer/pdfium/notices/"
    require(sorted(f[len(prefix):] for f in pdfium.namelist() if f.startswith(prefix)) == sorted(PDFIUM),
            "Pdfium notice inventory mismatch")
    for name in PDFIUM:
        data = pdfium.read(prefix + name)
        require(data.strip(), "Empty Pdfium notice: " + name)
        if sources is not None:
            require(sources["notices/pdfium/" + name] == hashlib.sha256(data).hexdigest(),
                    "Source Pdfium notice mismatch: " + name)


def check_links(bom, fonts, removed, sources):
    components = {c["bom-ref"]: c for c in bom["components"]}
    edges = {d["ref"]: d["dependsOn"] for d in bom["dependencies"]}
    require(len(components) == len(bom["components"]) and len(edges) == len(bom["dependencies"]),
            "Duplicate source-link reference")
    records = {ref: c for ref, c in components.items() if ref.startswith("runtime-font:")}
    expected = set(fonts) | removed
    require(not removed.intersection(fonts) and len(records) == len(expected)
            and {c["name"] for c in records.values()} == expected, "Font inventory mismatch")
    for ref, font in records.items():
        name = font["name"]
        if name in removed:
            continue
        require(font["hashes"] == [{"alg": "SHA-256", "content": fonts[name]}], "Font hash mismatch: " + name)
        labels = [p["value"] for p in font["properties"] if p["name"] == "nitro-file-viewer:source-components"]
        require(len(edges.get(ref, [])) == 1, "Missing or ambiguous font source: " + name)
        target = edges[ref][0]
        require(target in components, "Unknown font source: " + name)
        source = components[target]
        require(labels == [source["name"]], "Incorrect font source: " + name)
        if name.endswith("/opens___.ttf"):
            require(labels == ["collabora-online"], "Wrong OpenSymbol source")
            require(fonts[name] == OPENSYMBOL_SHA256, "Unexpected OpenSymbol 102.12 font")
            if sources is not None:
                font_path = f"dependencies/{OPENSYMBOL_SHA256}-opens___.ttf"
                require(sources.get(font_path) == OPENSYMBOL_SHA256, "Missing OpenSymbol source input")
        else:
            props = {p["name"]: p["value"] for p in source["properties"]}
            require(target.startswith("source-archive:") and source["name"].startswith("font_")
                    and props.get("nitro-file-viewer:distribution-status") == "packaged-resource",
                    "Font must reference a packaged resource: " + name)
        if "OpenSans_Condensed-" in name:
            require(labels == ["font_opensans"], "Wrong Open Sans source")

    if sources is None:
        return
    for ref, source in components.items():
        if not ref.startswith("source-archive:"):
            continue
        props = {p["name"]: p["value"] for p in source["properties"]}
        if props.get("nitro-file-viewer:distribution-status") not in ("linked-code", "packaged-resource"):
            continue
        if removed and source["name"] in ("font_liberation_narrow", "font_libertineg"):
            continue
        path = "dependencies/" + props["nitro-file-viewer:source-archive"]
        require(path in sources and source["hashes"] == [{"alg": "SHA-256", "content": sources[path]}],
                "Source dependency mismatch: " + path)


def verify(stage, source_tar):
    REGISTRY["verify"](stage)
    sources = source_inventory(source_tar) if source_tar else None
    with tarfile.open(next(stage.glob("*.tgz"))) as package, \
            ZipFile(next(stage.glob("maven/**/*libreoffice*.aar"))) as office, \
            ZipFile(next(stage.glob("maven/**/*pdfium*.aar"))) as pdfium, \
            ZipFile(next((stage / "ios").glob("*.zip"))) as ios:
        check_notices(package, office, pdfium, ios, sources)
        bom = json.loads(next(stage.glob("*.cdx.json")).read_bytes())
        components = {c["name"]: c for c in bom["components"]}
        check_archive_notices(components["nitro-file-viewer-libreoffice-runtime"], office,
                              "assets/nitro-file-viewer/notices/")
        check_archive_notices(components["nitro-file-viewer-pdfium-runtime"], pdfium,
                              "assets/nitro-file-viewer/pdfium/notices/")
        check_archive_notices(components["NitroFileViewerLibreOfficeRuntime"], ios, BUNDLE + "notices/")
        android_links = [f"assets/nitro-file-viewer/source-link/{abi}.cdx.json" for abi in REGISTRY["ABIS"]]
        ios_links = [f"sbom/{arch}/source-link.cdx.json" for arch in ("ios-arm64", "ios-arm64-simulator")]
        for archive, links, removed in [(office, android_links, set()), (ios, ios_links, REMOVED)]:
            fonts = {n.replace(BUNDLE, "resources/", 1): sha(archive.open(n)) for n in archive.namelist()
                     if n.lower().endswith((".ttf", ".otf", ".ttc", ".otc", ".woff", ".woff2"))}
            for link in links:
                check_links(json.loads(archive.read(link)), fonts, removed, sources)
            print(f"Matched {len(fonts)} fonts across {len(links)} inventories. Historical removals: {len(removed)}.")
    if not sources:
        print("Source archive comparison skipped. Supply --source-tar for the 1.0.0 source check.")
    print("Verified 1.0.1 source statements, iOS patch and all three archive notice inventories. "
          "No licence or relinking approval inferred.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("--source-tar", type=Path)
    args = parser.parse_args()
    verify(args.stage, args.source_tar)
