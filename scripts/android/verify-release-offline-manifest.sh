#!/usr/bin/env bash
set -euo pipefail

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
library_manifest="$project_root/android/src/main/AndroidManifest.xml"
merged_manifest=${1:-"$project_root/example/android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml"}

if [[ ! -f "$merged_manifest" ]]; then
  echo "Release merged manifest is missing: $merged_manifest" >&2
  echo "Build the Release example before running this check." >&2
  exit 1
fi

python3 - "$library_manifest" "$merged_manifest" <<'PY'
import sys
import xml.etree.ElementTree as ET

ANDROID = "{http://schemas.android.com/apk/res/android}"
FORBIDDEN_PERMISSIONS = {
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.INTERNET",
}
PDF_SERVICE = "com.margelo.nitro.nitrofileviewer.IsolatedPdfRenderService"
OFFICE_SERVICE = "com.margelo.nitro.nitrofileviewer.LibreOfficeWorkerService"


def attribute(element, name):
    return element.get(f"{ANDROID}{name}")


def parse_manifest(path):
    try:
        return ET.parse(path).getroot()
    except (ET.ParseError, OSError) as error:
        raise SystemExit(f"Could not parse Android manifest {path}: {error}")


def assert_offline_permissions(path, root):
    found = {
        attribute(element, "name")
        for tag in ("uses-permission", "uses-permission-sdk-23")
        for element in root.findall(tag)
    }
    forbidden = sorted(FORBIDDEN_PERMISSIONS.intersection(found))
    if forbidden:
        raise SystemExit(
            f"Networking permission found in offline manifest {path}: "
            + ", ".join(forbidden)
        )


def require_service(root, name):
    application = root.find("application")
    if application is None:
        raise SystemExit("Release manifest is missing its application element.")
    matches = [
        service
        for service in application.findall("service")
        if attribute(service, "name") == name
    ]
    if len(matches) != 1:
        raise SystemExit(
            f"Release manifest must contain exactly one {name}; found {len(matches)}."
        )
    return matches[0]


library_path, merged_path = sys.argv[1:]
library = parse_manifest(library_path)
merged = parse_manifest(merged_path)
assert_offline_permissions(library_path, library)
assert_offline_permissions(merged_path, merged)

pdf = require_service(merged, PDF_SERVICE)
office = require_service(merged, OFFICE_SERVICE)

for service, name, process in (
    (pdf, PDF_SERVICE, ":nitro_file_viewer_pdf"),
    (office, OFFICE_SERVICE, ":nitro_file_viewer_office"),
):
    if attribute(service, "exported") != "false":
        raise SystemExit(f"Release renderer service must be non-exported: {name}")
    if attribute(service, "enabled") != "true":
        raise SystemExit(f"Release renderer service must be explicitly enabled: {name}")
    if attribute(service, "process") != process:
        raise SystemExit(
            f"Release renderer service {name} must use process {process}."
        )
    if attribute(service, "stopWithTask") != "true":
        raise SystemExit(
            f"Release renderer service must stop with the host task: {name}"
        )

if attribute(pdf, "isolatedProcess") != "true":
    raise SystemExit("Release PDF renderer must run under an isolated UID.")
if attribute(office, "isolatedProcess") not in (None, "false"):
    raise SystemExit(
        "Release Office worker unexpectedly claims isolated-UID operation; "
        "the current runtime requires a same-UID containment process."
    )
PY

echo "Release manifests contain an isolated PDF service, a private same-UID Office worker, and no Internet or network-state permission."
