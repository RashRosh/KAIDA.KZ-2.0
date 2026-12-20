# R3 & PH1 security assessment and exceptions

Status:
- `E-R3-OS`, `E-R3-GO`, `E-R3-BRACES` and `E-R3-TOOLS-HEALTH` were APPROVED by PO on 2026-10-09 for isolated local R3 testing (`v0.0.73`).
- Updated on **2026-12-20 (`PH1` / `pilot-deps-docker-build`)** after clean Linux `amd64` `--no-cache` rebuilds and fresh scanner verification (`Hadolint 2.15.1` `hadolint/hadolint@sha256:32dac94127fd60b7b7e3fbfc65e1383b9b5e25c9bfd7b8536de7a539fe68a12d`; `Trivy 0.75.0` `aquasec/trivy@sha256:af6acf9a6b85dfe389a1941505c0ce9efef52a4719635e1a962f022a3d855daa`; Trivy DB v2 `UpdatedAt 2026-12-20T13:09:48Z`, `DownloadedAt 2026-12-20T18:21:23Z`, policy bundle `sha256:b591e9190cff4aa4e385b1a25bccfd9ecf178d3c77fd194e1410b7ce7e1df058`).
- The PH1 delta (`E-R3-OS` Debian 13.8 refresh + `tools`-only `libexpat1`, and `E-PH1-DL3008`) is presented for explicit PO confirmation at PH1 acceptance (`docs/slices/pilot-deps-docker-build/SLICE_CONTRACT.md`). **Not a public or VPS launch authorization:** live pilot VPS deployment remains gated on completing the remaining pre-pilot queue (`PH2 -> PH6`).

## PH1 scanner summary (2026-12-20)

| Target | CRITICAL | HIGH (all unfixed OS) | MEDIUM | LOW | UNKNOWN | Fixable HIGH/CRITICAL | Node.js vulns | Secrets | Misconfiguration checks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `runtime` (`kaida-app`) | 0 | 50 | 71 | 66 | 11 | **0** | **0** | **0** | **0 failed** (27 passed) |
| `tools` (`kaida-tools`) | 0 | 55 | 79 | 66 | 11 | **0** | **0** | **0** | `DS-0026` LOW (`E-R3-TOOLS-HEALTH`); 26 passed |
| `Dockerfile` | — | — | — | — | — | — | — | **0** | **0 failed** (27 Trivy checks passed; Hadolint `[]`) |

All supplied `HIGH`/`CRITICAL` fixes in npm/pnpm and Debian `trixie` / `trixie-security` are applied (`0` fixable `HIGH`/`CRITICAL` findings remain in either image). `UNKNOWN` records in both images (`liblzma5 5.8.1-1+deb13u2` 3 `TEMP-*` IDs, `libseccomp2 2.6.0-2` 7 `TEMP-*` IDs, `libsqlite3-0 3.46.1-7+deb13u2` `CVE-2026-152923`) have no upstream Debian fix and are retained explicitly rather than treated as clearance.

## E-R3-OS: Debian 13.8 packages without a supplied upstream fix

Targets:
- **`runtime` and `tools` (shared base, Debian 13.8, `node:24.19.0-trixie-slim@sha256:ab3eebe934147fee049b5eb83c570f68c849a13c930bdfa482de99fcdfa3b3de` + `apt-get upgrade -y`):** 18 packages, 50 `HIGH` package/CVE occurrences (15 distinct CVEs; 0 fixed versions supplied by Debian `trixie` / `trixie-security` in the fresh Trivy DB). Compared to R3 (2026-10-09, 43 occurrences across 16 packages), the 2026-12-20 vulnerability DB adds unfixed Debian advisories on `dpkg` (`1.22.22`, 1 CVE) and `libsqlite3-0` (`3.46.1-7+deb13u2`, 6 CVEs).
- **`tools` only (additional dependency of `osmium-tool 1.18.0-1`):** `libexpat1` (`2.9.0-1~deb13u1`, 5 `HIGH` CVEs without a supplied Debian `trixie` fix). Absent from `runtime`.

| Package | Target | Installed version (2026-12-20) | Unfixed HIGH CVEs |
|---|---|---|---|
| `bsdutils` | `runtime`, `tools` | `1:2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `dpkg` | `runtime`, `tools` | `1.22.22` | CVE-2026-91094 |
| `libacl1` | `runtime`, `tools` | `2.3.2-2+b1` | CVE-2026-54369 |
| `libblkid1` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `libexpat1` | `tools` only | `2.9.0-1~deb13u1` | CVE-2026-113351, CVE-2026-115506, CVE-2026-117610, CVE-2026-118370, CVE-2026-137992 |
| `liblastlog2-2` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `libmount1` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `libsmartcols1` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `libsqlite3-0` | `runtime`, `tools` | `3.46.1-7+deb13u2` | CVE-2026-119373, CVE-2026-119374, CVE-2026-119379, CVE-2026-119586, CVE-2026-154739, CVE-2026-154740 |
| `libsystemd0` | `runtime`, `tools` | `257.13-1~deb13u1` | CVE-2026-16742 |
| `libtinfo6` | `runtime`, `tools` | `6.5+20250216-2` | CVE-2025-69720 |
| `libudev1` | `runtime`, `tools` | `257.13-1~deb13u1` | CVE-2026-16742 |
| `libuuid1` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `login` | `runtime`, `tools` | `1:4.16.0-2+really2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `mount` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |
| `ncurses-base` | `runtime`, `tools` | `6.5+20250216-2` | CVE-2025-69720 |
| `ncurses-bin` | `runtime`, `tools` | `6.5+20250216-2` | CVE-2025-69720 |
| `perl-base` | `runtime`, `tools` | `5.40.1-6+deb13u1` | CVE-2026-9538 |
| `util-linux` | `runtime`, `tools` | `2.41.5-0+deb13u1` | CVE-2026-76642, CVE-2026-78408, CVE-2026-78409, CVE-2026-78410 |

Reachability & mitigation assessment: both images run as non-root `UID/GID 1000`; KAIDA uses PostgreSQL (`pg`), not SQLite (`libsqlite3-0`), and does not invoke `dpkg`, `systemd`, `udev`, `login`, `mount` or `perl` at runtime. In `tools`, `osmium-tool` / `libexpat1` is absent from `runtime`, publishes no network port, and processes only operator-supplied OpenStreetMap `.osm.pbf` extracts during one-off `pnpm db:import:addresses` runs. This is a bounded configuration assessment, not a claim of non-exploitability of every library. Review trigger: upstream Debian security update, base image refresh, changed exposure, or final pre-VPS verification (`PH6`).

## E-PH1-DL3008: unpinned `apt-get install` for `osmium-tool` in `tools`

Target: `Dockerfile` stage `tools` (`# hadolint ignore=DL3008` on `apt-get install --no-install-recommends -y osmium-tool`).

Rationale: Debian `trixie` / `trixie-security` removes superseded package revisions from package indices when security updates land (which broke exact R3 `=3.5.7-1~deb13u3` pins). Pinning exact Debian package revisions in `Dockerfile` turns upstream security releases into clean-build failures. Instead, the OS track is pinned via the `NODE_IMAGE` SHA-256 digest (`node:24.19.0-trixie-slim@sha256:ab3eebe9...`), `os-base` applies `apt-get upgrade -y`, and `osmium-tool` is installed only in `tools` (`--no-install-recommends`, apt lists removed in the same layer, followed by `USER 1000:1000`). Review trigger: moving `tools` builds to an internal pinned APT snapshot mirror or changing the base image track.

## E-R3-GO: latest esbuild compiler baseline

Target: `tools` only. `esbuild` `0.28.2` upstream Linux x64 binary contains the `go1.26.5` compiler string (re-verified in PH1 on 2026-12-20); older `esbuild` versions remain removed via `pnpm-workspace.yaml` override. Go `1.26.6` stdlib fixes exist, while Trivy does not enumerate Go stdlib findings on `esbuild` because its Go build-info marker is absent:

| Potential CVE | Affected component / finding | Fixed Go version |
|---|---|---|
| CVE-2026-33818 | encoding/asn1: Denial of Service via excessive recursion in Unmarshal | 1.26.6 |
| CVE-2026-39821 | golang.org/x/net/idna: incorrect Punycode label processing | 1.26.6 |
| CVE-2026-56853 | net/http: Unencrypted HTTP/2 connections vulnerable to Denial of Service | 1.26.6 |
| CVE-2026-56858 | html/template: Cross-Site Scripting via pathological input | 1.26.6 |
| CVE-2026-56859 | encoding/xml: Denial of Service via XML decoding recursion depth issue | 1.26.6 |
| CVE-2026-56860 | net/url: Denial of Service from quadratic complexity in path resolution | 1.26.6 |
| CVE-2026-56862 | crypto/tls: Denial of Service via indefinite KeyUpdate messages | 1.26.6 |

Mitigation: `tools` publishes no port, runs one-off trusted CLI commands (`drizzle-kit` / `tsx`), never runs `esbuild` as a server or on untrusted input, and `esbuild` is absent from `runtime`. Review trigger: upstream `esbuild` release compiled with newer Go, untrusted build inputs, or deployment review.

## E-R3-BRACES: trusted lint glob patterns

Target: `tools` only, `braces` `3.0.3` (`eslint-config-next 16.4.6 -> @next/eslint-plugin-next -> fast-glob -> micromatch -> braces`, absent from `runtime`). In PH1 (2026-12-20), neither `pnpm audit` nor Trivy DB v2 reports an active vulnerability on `braces@3.0.3`; the R3 bounded-usage note (`CVE-2026-93687` stack-overflow assessment on deeply nested untrusted globs) is retained because npm latest remains `3.0.3` and lint globs come solely from checked-in repository configuration.

## E-R3-TOOLS-HEALTH: one-off CLI image has no service healthcheck

Target: `tools` only; Trivy image-configuration rule `DS-0026` (`LOW`, `No HEALTHCHECK defined`). `runtime` defines a DB-backed HTTP `HEALTHCHECK` and passes all 27 checks. `tools` is an ephemeral one-off CLI (`docker compose --profile tools run --rm tools ...`) whose process exit code is its completion signal; adding a dummy `HEALTHCHECK` would provide no operational value. Note: `otp-source-cleanup` in `ops/deployment/docker-compose.vps.yml` defines its own explicit Compose-level `healthcheck` when running the supervised maintenance worker.

## Approval record

- **2026-10-09 (R3):** PO explicitly approved `E-R3-OS`, `E-R3-GO`, `E-R3-BRACES` and `E-R3-TOOLS-HEALTH` for isolated local R3 testing.
- **2026-12-20 (PH1, `v0.0.155-pilot-deps-docker-build`):** PO approved `docs/slices/pilot-deps-docker-build/SLICE_CONTRACT.md` and delegated technical sign-off on the updated `E-R3-OS` Debian 13.8 / `tools`-only `libexpat1` inventory and `E-PH1-DL3008` at PH1 closure (PR #363, `c20a58a`). Secrets are never excepted (`0` secrets in all scans). Live VPS deployment remains gated on `PH2 -> PH6`.
