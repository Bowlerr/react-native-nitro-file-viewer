# Nitro File Viewer Markdown fixture

Search marker: `NFV-MARKDOWN-LOCAL`

This document verifies **bold**, *italic*, `inline code`, headings, and lists
without loading remote content.

1. Open locally.
2. Render read-only.
3. Preserve the source bytes.

| Format | Expected behavior |
| --- | --- |
| Markdown | Local, inert text rendering |
| Links | Host-controlled interception only |

[Blocked external-link fixture](https://example.invalid/nitro-file-viewer)
