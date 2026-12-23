#!/usr/bin/env python3
"""Rebuild only the two Calc objects changed for the iOS 1.0.1 runtime."""

import argparse
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile

REGISTRY = runpy.run_path(str(Path(__file__).with_name("verify-registry-runtimes.py")))
PATCH = REGISTRY["ROOT"] / REGISTRY["IOS_PATCH"]
LIBRARY = "libNitroFileViewerLibreOfficeRuntime.a"
# Postimages of the 1.0.0 source and its original patch series.
INPUTS = {
    Path("sc/source/ui/unoobj/docuno.cxx"): "5e422577f6ef643ad330c25b5efdecd0b553e0abb2459485651f9b15f28ef6f3",
    Path("sc/source/ui/view/tabview3.cxx"): "e2b30dfc1614b69b46b25815c46f6c98cfe97bb70a9fd3a94752d09d4232cc3c",
}


def digest(path):
    with path.open("rb") as stream:
        return REGISTRY["sha"](stream)


def compile_calc(source, build, platform, tree, output):
    simulator = platform == "ios-arm64-simulator"
    work = build / "workdir"
    external = work / "UnpackedTarball"
    api = work / "UnoApiHeadersTarget"
    # Include order, exception flags and definitions from sc/Library_sc.mk
    # and the arm64 iOS gbuild configuration used for the original slices.
    headers = [
        external / "liborcus/include", external / "mdds/include", external / "md4c/src",
        external / "icu/source", external / "icu/source/i18n", external / "icu/source/common",
        source / "external/boost/include", external / "boost", source / "sc/source/core/inc",
        source / "sc/source/filter/inc", source / "sc/source/ui/inc", source / "sc/inc",
        work / "SdiTarget/sc/sdi", source / "include", build / "config_host",
        work / "CustomTarget/officecfg/registry", api / "udkapi/comprehensive",
        api / "offapi/normal", api / "oovbaapi/normal", external / "libxml2/include",
    ]
    compiler = [
        "xcrun", "--sdk", "iphonesimulator" if simulator else "iphoneos",
        "clang++", "-arch", "arm64", "-stdlib=libc++",
        "-mios-simulator-version-min=15.0" if simulator else "-miphoneos-version-min=15.0",
        "-DAARCH64", "-DARM64", "-DBOOST_DETAIL_NO_CONTAINER_FWD", "-DCPPU_ENV=gcc3",
        "-DDISABLE_DYNLOADING", "-DIOS", "-DNDEBUG", "-DNO_PTHREAD_PRIORITY",
        "-DOSL_DEBUG_LEVEL=0", "-DUNIX", "-DUNX", "-D_PTHREADS", "-D_REENTRANT",
        "-DSC_DLLIMPLEMENTATION", '-DSC_INFO_OSVERSION="iOS"', "-fvisibility=hidden",
        "-finput-charset=UTF-8", "-fmessage-length=0", "-fno-common", "-pipe",
        "-fstack-protector-strong", "-ffunction-sections", "-fdata-sections",
        "-fvisibility-inlines-hidden", "-fno-strict-aliasing", "-fsigned-char",
        "-std=c++20", "-O2", "-fexceptions", "-DLIBO_INTERNAL_ONLY",
        f"-fmacro-prefix-map={source}/=", f"-fmacro-prefix-map={tree}/=",
        *([] if simulator else ["-g"]), *(f"-I{path}" for path in headers),
    ]
    output.mkdir()
    objects = []
    for relative in INPUTS:
        obj = output / relative.with_suffix(".o").name
        subprocess.run([*compiler, "-c", tree / relative, "-o", obj], cwd=output, check=True)
        subprocess.run(["xcrun", "strip", "-S", obj], cwd=output, check=True)
        obj.chmod(0o644)
        objects.append(obj)
    return objects


def rebuild(platform, source, build, framework, output):
    original = framework / platform / LIBRARY
    expected = REGISTRY["IOS_BASE_LIBRARIES"][platform][1]
    if digest(original) != expected:
        raise ValueError(f"Unexpected {platform} base archive")
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        scratch = Path(tmp)
        tree = scratch / "engine"
        for relative, expected_source in INPUTS.items():
            if digest(source / relative) != expected_source:
                raise ValueError(f"Unexpected Calc source for {relative}")
            (tree / relative).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / relative, tree / relative)

        baseline = compile_calc(source, build, platform, tree, scratch / "before")
        subprocess.run(["xcrun", "ar", "-x", original, *(obj.name for obj in baseline)],
                       cwd=scratch, check=True)
        for obj in baseline:
            if digest(obj) != digest(scratch / obj.name):
                raise ValueError(f"{platform} compiler did not reproduce {obj.name}")

        # Keep git apply rooted in the scratch copy even for an output directory
        # inside a checkout. Otherwise Git can skip paths outside the subfolder.
        env = os.environ.copy()
        for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
            env.pop(key, None)
        env["GIT_CEILING_DIRECTORIES"] = str(output)
        subprocess.run(["git", "apply", "--whitespace=error", PATCH], cwd=scratch, env=env, check=True)
        patched = compile_calc(source, build, platform, tree, scratch / "after")
        archive = scratch / LIBRARY
        shutil.copyfile(original, archive)
        subprocess.run(["xcrun", "ar", "-r", archive, *patched], cwd=scratch, check=True)
        for obj in patched:
            subprocess.run(["xcrun", "ar", "-x", archive, obj.name], cwd=scratch, check=True)
            if digest(obj) == digest(scratch / "before" / obj.name) or digest(obj) != digest(scratch / obj.name):
                raise ValueError(f"Unverified replacement of {platform} {obj.name}")

        # A byte-for-byte reversal also checks all unrelated archive members,
        # including duplicate filenames and the archive symbol table.
        reverse = scratch / "reverse.a"
        shutil.copyfile(archive, reverse)
        subprocess.run(["xcrun", "ar", "-r", reverse, *baseline], cwd=scratch, check=True)
        if digest(reverse) != expected:
            raise ValueError(f"{platform} archive changed outside the two Calc objects")
        (output / platform).mkdir()
        archive.rename(output / platform / LIBRARY)
        print(platform, digest(output / platform / LIBRARY), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("device-source", "device-build", "simulator-source", "simulator-build",
                "framework", "output"):
        parser.add_argument("--" + key, type=Path, required=True)
    args = parser.parse_args()
    os.environ.update(ZERO_AR_DATE="1", LC_ALL="C")
    root = args.output.resolve()
    root.mkdir(mode=0o700)
    rebuild("ios-arm64", args.device_source.resolve(), args.device_build.resolve(),
            args.framework.resolve(), root)
    rebuild("ios-arm64-simulator", args.simulator_source.resolve(), args.simulator_build.resolve(),
            args.framework.resolve(), root)
