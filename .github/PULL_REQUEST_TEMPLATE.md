<!-- For suspected vulnerabilities, follow SECURITY.md before opening a PR.
Keep sensitive details, private documents and credentials out of public diffs. -->

## Summary

<!-- What changed, and why? Keep the scope focused. -->

## User-visible behavior

<!-- Describe the before/after behavior. Write "None" when appropriate. -->

## Security and lifecycle impact

<!-- Cover source validation, parser/resource bounds, passwords, links,
temporary data, process boundaries, async generations, and session cleanup. -->

## Validation

<!-- List exact commands and results. Distinguish simulator/emulator evidence
from physical-device evidence and Debug from Release. -->

- [ ] `corepack yarn verify`
- [ ] Relevant Android tests/builds
- [ ] Relevant iOS tests/builds
- [ ] Relevant mobile E2E flow(s)
- [ ] `git diff --check`

## Documentation and release evidence

- [ ] Public API and examples are updated or unchanged.
- [ ] Format, fidelity, security, limitations, and release-readiness claims are
      updated or unchanged.
- [ ] New fixtures are synthetic/project-owned, deterministic, and manifest
      verified.
- [ ] Logs and screenshots contain no secrets, personal paths, private files,
      or real passwords.
- [ ] Dependency, binary, licence, notice, SBOM, and package-size effects are
      documented or not applicable.

## Related issue or discussion

<!-- Fixes #123 / Discussion link / None -->
