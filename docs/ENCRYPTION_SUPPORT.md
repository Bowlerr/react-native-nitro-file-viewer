# Encryption support matrix

Password support is a capability of the active native renderer, not of a filename. The viewer detects a container, asks the renderer whether encryption is supported, and never guesses that modification protection is content encryption.

Host and mobile password passes below belong to historical artifacts. They do
not qualify the current successor or a future frozen RC. Ordinary and Unicode
fixtures do not cover every algorithm/producer combination; exact-current
mobile and broader algorithm matrices remain pending.

| Family                                    | iOS built-in                    | Android built-in                                                                               | Provider release target                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF standard password security            | PDFKit password flow            | Pinned Pdfium C runtime on Android API 24+; password and unsupported-security errors are typed | Optional provider only for schemes outside the pinned Pdfium build                                                                                                                                                                                                                                                                                                                                                                            |
| Legacy Office `.doc/.xls`                 | None                            | None                                                                                           | Project-owned ordinary and Unicode-password DOC/XLS fixtures pass required/rejected/correct-password opens and tile rendering through the real host bridge, a physical Pixel, and a physical iPhone                                                                                                                                                                                                                                           |
| Legacy presentation `.ppt/.pps`           | None                            | None                                                                                           | A project-owned, read-only MS-PPT/MS-OFFCRYPTO RC4 CryptoAPI preprocessor passes missing/empty/wrong/correct-password, source-integrity, private-temp cleanup, Apache POI core-stream parity, and real tile rendering through the no-network host bridge for three pinned PPT vectors and their three byte-identical `.pps` show-extension variants. Exact Android/iOS Release proof and a broader producer/algorithm matrix remain required. |
| Encrypted OOXML `.docx/.xlsx/.pptx/.ppsx` | Container is routed to provider | Container is routed to provider                                                                | Project-owned ordinary and Unicode-password fixtures pass required/rejected/correct-password opens and tile rendering through the host bridge and arm64 mobile runtimes on a physical Pixel and iPhone; a broader maintained algorithm matrix remains required                                                                                                                                                                                |
| OpenDocument `.odt/.ods/.odp`             | None                            | None                                                                                           | Project-owned ordinary and Unicode-password fixtures pass required/rejected/correct-password opens and tile rendering through the host bridge and arm64 mobile runtimes on a physical Pixel and iPhone                                                                                                                                                                                                                                        |
| RTF/TXT/Markdown/CSV/TSV                  | Not applicable                  | Not applicable                                                                                 | Arbitrary encrypted wrappers are out of scope                                                                                                                                                                                                                                                                                                                                                                                                 |

DRM, Microsoft Information Protection, sensitivity labels, certificate security, custom PDF handlers, smart cards, hardware keys and password-protected archive containers are excluded.

Native prompting is the default. The Android PDF path converts prompt
characters directly into a bounded mutable UTF-8 buffer, passes mutable byte
arrays over Binder/JNI, and wipes Java/Kotlin/native buffers after the open
attempt. Native and host submissions above 4,096 UTF-16 code units are rejected
before renderer dispatch. A host-controlled password necessarily creates an immutable
JavaScript string temporarily before it reaches native code. Neither the
package nor a provider may log, persist, cache, analyze or transmit passwords.
See the [security model](SECURITY.md) for temporary-data requirements.

The ordinary checked-in encrypted fixtures use the public test password
`nitro-viewer`; Unicode variants use `nitro-文書-🔐`.
Generation verifies that an incorrect PDF password fails, both PDF fixtures
report AES-256 encryption, their two-page layouts remain renderable, and the
restricted fixture denies extraction while retaining metadata, outlines and
links. A native PDFKit
test independently proves locked state, wrong-password rejection,
correct-password unlock, two-page access, and unchanged source bytes. Eighteen Office/ODF
fixtures additionally prove explicit empty- and incorrect-password rejection, Unicode
password handling, plus
correct-password UNO round trips with unchanged source bytes for DOC, DOCX, ODT, XLS, XLSX, ODS,
PPTX, PPSX, and ODP. The actual shared C++ bridge is also compiled against
LibreOfficeKit and proves password-required, password-rejected, correct-password
open, document-family metadata, tile rendering, and unchanged source bytes for
all eighteen. Android's RN 0.87 API 35 Release matrix repeats the same password
families through the pinned mobile runtime. The physical Pixel 55-flow Release
matrix repeats all eighteen Office/ODF password fixtures and both encrypted PDF
fixtures, including wrong-password recovery and ordinary/Unicode correct
passwords. The physical iPhone 12 repeats required, wrong-password, and correct
ordinary/Unicode password flows for all eighteen Office/ODF fixtures, including
tile rendering, family-specific navigation, search, and unchanged source bytes.
A broader maintained encryption-algorithm matrix remains open.

Legacy encrypted PowerPoint compatibility uses no paid SDK and performs no
network operation. The bounded native preprocessor accepts only Office Binary
RC4 CryptoAPI with SHA-1 and 40- through 128-bit byte-aligned keys, creates a
mode-0600 renderer input in an app-private directory, keeps the encrypted source
read-only, wipes password-derived buffers on normal and exceptional paths, and
removes the decrypted copy when the native document closes. Unsupported crypto
variants fail with the typed unsupported-encryption result. Exact external
fixture provenance, reference-output hashes, standalone results, and the
focused no-network host bridge result are retained in
`.artifacts/apache-poi-encrypted-ppt-20260820/manifest.json`; that manifest
explicitly distinguishes the three Apache POI source vectors from the three
derived `.pps` show-extension variants and marks both mobile Release matrices
as pending. Microsoft documents `.pps` as the PowerPoint 97–2003 Show extension
that opens in Slide Show view and documents the underlying binary persistence
format in MS-PPT. This proves the viewer's encrypted `.pps` routing and renderer
path, not an additional encryption algorithm or independent producer sample.
