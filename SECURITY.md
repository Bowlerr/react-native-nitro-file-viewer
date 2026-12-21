# Security policy

The package processes complex, potentially attacker-controlled document
formats. Responsible vulnerability reports are important to the project.

## Supported versions

Version 1.0.0 is available as an archive on
[GitHub Releases](https://github.com/Bowlerr/react-native-nitro-file-viewer/releases/tag/v1.0.0).
It has not been published to the npm registry.
Security fixes target the current `main` branch. Older snapshots and
locally modified engine builds have no separate security branches.

| Version                  | Security support         |
| ------------------------ | ------------------------ |
| 1.0.0 (release archive)  | Best effort              |
| Current `main`           | Best effort              |
| Older untagged snapshots | Not separately supported |

## Report a vulnerability privately

Do not open a public issue, discussion, or pull request for a suspected
vulnerability. Use GitHub's
[private vulnerability report form](https://github.com/Bowlerr/react-native-nitro-file-viewer/security/advisories/new).
If the form is unavailable after signing in, keep the details private.
Do not attach a reproducer to a public request for help.

Include, when available:

- the affected commit or package version;
- iOS/Android version, ABI, device type, and build configuration;
- the renderer family and whether the Office engine was present (release
  archive) or left out (Lite mode);
- minimal reproduction steps and observed impact;
- a synthetic reproducer or minimized document;
- relevant logs with paths, tokens, passwords, and private content removed;
- any suggested mitigation or embargo constraints.

Do not send real customer documents, credentials, access tokens, signing
material, or passwords. If a reproducer cannot safely be shared, describe how a
maintainer can generate an equivalent synthetic file.

## What to expect

Maintainers will acknowledge a usable report as capacity permits, confirm the
affected boundary, coordinate a remediation and disclosure plan, and credit the
reporter if requested and appropriate. This volunteer project does not promise
a fixed response or release SLA. Please avoid public disclosure until a fix or
mutually agreed disclosure date is available.

## Security scope

High-value reports include source-boundary bypasses, unintended network or
external-link activity, parser escapes, cross-viewer temporary-file access,
password exposure, resource-limit bypasses, stale-session data disclosure,
unsafe native memory behavior, or engine hardening regressions.

General crashes from malformed files are still useful, but may be handled as
reliability bugs when they do not cross a security boundary. Unsupported
formats, documented fidelity differences, and limits already listed in
[known limitations](docs/KNOWN_LIMITATIONS.md) are not vulnerabilities by
themselves.

The implementation threat model and current controls are documented in
[docs/SECURITY.md](docs/SECURITY.md). See the
[open checks for 1.0.0](docs/SECURITY.md#open-at-100) and the
[historical release checklist](docs/RELEASE_READINESS.md).
