# ADR 0001: Renderer engine boundary

- Status: Accepted; LibreOfficeKit/Collabora selected for the free engine path
- Date: 2026-08-10

## Context

The release target includes PDF, legacy and OOXML Microsoft Office, OpenDocument, RTF, text, Markdown, CSV, and TSV on iOS and Android. It also requires offline password decryption, high layout fidelity, lazy rendering, search, and a strict view-only security posture.

No system API provides that complete matrix on both platforms. Redirecting to another app, Quick Look, Android Intents, cloud conversion, or a remote WebView would violate the product definition. Building DOC/XLS/PPT, OOXML, ODF, PDF, layout, font substitution, charting, and cryptography engines in this repository would create an unsafe and effectively unmaintainable parser suite.

## Decision

1. The public component is a Nitro View with atomic source/options structs and small event payloads.
2. The core owns URI validation, lifecycle, cancellation, limits, password UI, temporary-data policy, capabilities, and typed errors.
3. Each platform exposes an implemented renderer-provider registry and isolated
   session contract. Large document models remain native and provider sessions
   receive navigation commands without serializing those models through JSI.
4. Built-in renderers provide platform PDF and text-family foundations. They must never advertise unsupported capabilities.
5. LibreOfficeKit from the Collabora Office mobile source tree is the selected free engine for Office and OpenDocument integration. It will render directly through the native tiled C/C++ API; the Collabora browser UI, WebView, and server components are not part of the package.
6. The engine is built from the audited commit in `third_party/libreoffice/revision.env` and distributed separately from the MIT core with its MPL/LGPL and transitive third-party obligations.
7. All engine work is serialized away from the JS and UI threads. Document models and tiles remain native, and tile memory is bounded by the configured cache limit.
8. Formats remain unsupported until the adapter and physical-device fixture gates pass. Selection of an engine is not proof of fidelity, encryption coverage, or production readiness.

## Options considered

### Platform preview controllers

Rejected as the common engine. Platform coverage and behavior differ, Android does not provide an equivalent embedded Office renderer, and capability/security controls are insufficiently consistent.

### WebView conversion

Rejected as the default. It increases the attack surface, complicates file-origin isolation, and still does not solve legacy Office fidelity or encryption reliably. Android explicitly discourages unsafe `file://` access patterns.

### Bespoke parsers

Rejected for complex Office/PDF/ODF formats. Format parsing and cryptography are security-critical and should come from maintained engines with a dedicated update path.

### LibreOfficeKit / Collabora mobile

Selected. It is the only evaluated path that is both free/open-source and has broad Office/ODF heritage plus native mobile builds. Its costs are engineering effort, binary size, startup and memory pressure, upstream API instability, licence compliance, and a demanding patch cadence. Those risks are controlled with a pinned source revision, a private adapter ABI, bounded tiled rendering, an SBOM/notice pipeline, and mandatory Android 16 KB alignment checks.

### Commercial SDK

Not selected for the default package because every downstream developer should be able to build and use the viewer without purchasing a vendor licence or shipping a secret licence key. A commercial adapter can still be added later as an optional provider.

## Required provider proof

The engine selection is complete, but production support is not. A trial build must prove every required format on physical iOS and Android devices, including encrypted fixtures, wrong-password behavior, large files, cancellation, offline network capture, source immutability, memory limits, and 16 KB Android page-size compatibility.

## Consequences

The repository can build and evolve without a paid vendor. The optional engine is substantially larger and has different licence obligations from the MIT core, so consumers must opt into its native artifacts. When this record was written, the pre-1.0 build reported `UNSUPPORTED_FORMAT` until those artifacts and the adapter were present. The 1.0.0 release archive carries the engine; Lite mode still reports `UNSUPPORTED_FORMAT` for Office formats.
