# Security policy

Nitro File Viewer processes complex, potentially attacker-controlled document
formats. Responsible vulnerability reports are important to the project.

## Supported versions

Version 1.0.0 is packaged as a release archive for the repository's
releases; it is not published to the npm registry.
Security fixes are developed against the current `main` branch and will be
included in the next version. Older snapshots and locally modified optional
engine builds are not maintained as separate security branches.

| Version                           | Security support         |
| --------------------------------- | ------------------------ |
| Current `main` / next pre-release | Best effort              |
| Older untagged snapshots          | Not separately supported |

## Report a vulnerability privately

Do not open a public issue, discussion, or pull request for a suspected
vulnerability. Use a
[private GitHub security advisory](https://github.com/Bowlerr/react-native-nitro-file-viewer/security/advisories/new).

Include, when available:

- the affected commit or package version;
- iOS/Android version, ABI, device type, and build configuration;
- the renderer family and whether the optional engine was attached;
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
unsafe native memory behavior, or optional-engine hardening regressions.

General crashes from malformed files are still useful, but may be handled as
reliability bugs when they do not cross a security boundary. Unsupported
formats, documented fidelity differences, and limits already listed in
[known limitations](docs/KNOWN_LIMITATIONS.md) are not vulnerabilities by
themselves.

The implementation threat model and current controls are documented in
[docs/SECURITY.md](docs/SECURITY.md). Release claims and open evidence gates are
tracked in [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md).
