# R3 & PH1 dependency patches

This document records the frozen-lockfile and container OS dependency patches applied in **R3** (`v0.0.73`) and updated in **PH1 (`pilot-deps-docker-build`, 2026-12-20)** ahead of pilot VPS verification. Listing platform-specific lockfile entries does not establish testing on unverified platforms.

## PH1 pre-pilot update (2026-12-20)

Result after PH1:
- `pnpm audit --prod`: **0 vulnerabilities** (`0 critical, 0 high, 0 moderate, 0 low`).
- Full `pnpm audit` (532 lockfile packages, prod + dev): **0 vulnerabilities** (`0 critical, 0 high, 0 moderate, 0 low`).
- `pnpm why next zod`: single unified `next@16.4.6` across the workspace (including `medeo-font@1.1.0 -> next@16.4.6`) and single unified `zod@4.6.7`.
- Trivy 0.75.0 (`node-pkg` scanner on `runtime` and `tools`): **0 Node.js package vulnerabilities** in both images.

| Direct / build / override dependency | Before PH1 (`main` `db73761`) | After PH1 | Addressed advisories / reason |
|---|---|---|---|
| `next` / `eslint-config-next` | `16.3.8` | `16.4.6` | `GHSA-673q-mjm6-r5xr` (critical), `GHSA-2464-fhr4-w9xw` (critical), `GHSA-p3m5-59mp-jv5r` / `CVE-2026-94482` (high), `GHSA-f3mh-rxg3-f5g2` / `CVE-2026-119346`, `GHSA-7qx7-33qx-rqx2` / `CVE-2026-119347`, `GHSA-pc58-hwjq-p385` / `CVE-2026-119348`, `GHSA-rhh4-g77r-r9qj` / `CVE-2026-119349`, `GHSA-vc7v-qv4w-wrv8` / `CVE-2026-119351`, `GHSA-mfr8-8qww-v76h` / `CVE-2026-119790`; unified across `medeo-font` |
| `zod` + `"zod@4"` override | `4.6.1` | `4.6.7` | `GHSA-mrhx-c7xc-m3w5` (high, memory exhaustion on large collections); override aligns `eslint-plugin-react-hooks` transitive `zod` |
| `vitest` | `4.1.11` | `4.1.12` | `@vitest/mocker` security patch release |
| `"cross-spawn@7"` override | `7.0.6` | `7.1.2` | ReDoS / argument escaping security patch in dev dependency tree |
| `"vite@8"` override | `8.3.0` | `8.4.4` | Vite dev/test server security patches under `vitest` |
| `"brace-expansion@1"` / `"brace-expansion@5"` overrides | `1.1.20` / `5.0.11` | `1.1.22` / `5.1.6` | ReDoS patches in glob expansion dependencies |
| `"semver@6"` / `"semver@7"` overrides | `6.3.1` / `7.8.5` | `6.3.2` / `7.8.6` | `CVE-2026-137201` ReDoS fix |
| `"minimatch@10"` override | `10.2.6` | `11.0.19` | Glob matching DoS patches; verified compatible with `pnpm lint` (`--max-warnings=0`) |
| `pnpm` (`packageManager` & `Dockerfile` `PNPM_VERSION`) | `11.28.5` | `11.29.1` | Upgrades bundled dependencies in `/usr/local/lib/node_modules/pnpm`: `tar` `7.5.22 -> 8.0.2` (`CVE-2026-140118`..`140252`), `undici` `6.29.0 -> 7.30.2` (`CVE-2026-109383`, `CVE-2026-109869`, `CVE-2026-87018`, `CVE-2026-109924`, `CVE-2026-109932`), `semver` `7.8.5 -> 7.8.6` (`CVE-2026-137201`) |

### PH1 Dockerfile OS & packaging delta

- **Base image digest retained:** `node:24.19.0-trixie-slim@sha256:ab3eebe934147fee049b5eb83c570f68c849a13c930bdfa482de99fcdfa3b3de`.
- **Resilient OS security patching (`os-base`):** exact `=version` pins (`libssl3t64=3.5.7-1~deb13u3`, `openssl-provider-legacy=3.5.7-1~deb13u3`) broke clean `docker build --no-cache` once Debian `trixie-security` superseded and removed `3.5.7-1~deb13u3`. `os-base` now runs `apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*` in a single layer. On 2026-12-20 (`debian 13.8`), this upgrades 21 base packages:
  - `libssl3t64` & `openssl-provider-legacy`: `3.5.6-1~deb13u2 -> 3.5.10-1~deb13u1`
  - `libc6` & `libc-bin`: `2.41-12+deb13u3 -> 2.41-12+deb13u6`
  - `liblzma5`: `5.8.1-1+deb13u1 -> 5.8.1-1+deb13u2`
  - `libzstd1`: `1.5.7+dfsg-1 -> 1.5.7+dfsg-1+deb13u1`
  - `zlib1g`: `1:1.3.dfsg+really1.3.1-1+b1 -> 1:1.3.dfsg+really1.3.1-1+deb13u1`
  - `passwd` & `login.defs`: `1:4.17.4-2 -> 1:4.17.5-0+deb13u1`
  - `libaudit1` (`1:4.0.2-2+b2 -> 1:4.0.2-2+deb13u1`) & `libaudit-common` (`1:4.0.2-2 -> 1:4.0.2-2+deb13u1`)
  - `gzip` (`1.13-1 -> 1.13-1+deb13u1`), `libpcre2-8-0` (`10.46-1~deb13u1 -> 10.46-1~deb13u3`), `libsqlite3-0` (`3.46.1-7+deb13u1 -> 3.46.1-7+deb13u2`), `perl-base` (`5.40.1-6 -> 5.40.1-6+deb13u1`), `apt` & `libapt-pkg7.0` (`3.0.3 -> 3.0.4`), `base-files` (`13.8+deb13u6 -> 13.8+deb13u8`), `bash` (`5.2.37-2+b9 -> 5.2.37-2+b10`), `libcap2` (`1:2.75-10+deb13u1+b1 -> 1:2.75-10+deb13u1+b3`), `tzdata` (`2026b-0+deb13u1 -> 2026f-0+deb13u1`).
- **`tools`-only `osmium-tool` (`O-ADDR-IMPORT`):** target `tools` installs `osmium-tool` (`1.18.0-1` on 2026-12-20, pulling only `libboost-program-options1.83.0 1.83.0-4.2` and `libexpat1 2.9.0-1~deb13u1` with `--no-install-recommends`) for `pnpm db:import:addresses`, with `# hadolint ignore=DL3008` (see `security-exceptions.md` `E-PH1-DL3008`). `osmium` is absent from `runtime`.
- **Packaging completeness & minimal surface:** `runtime` now copies `src/modules/search/word-forms/LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` alongside `word-forms.v1.csv` and `PROVENANCE.md` (`O-OC-LIC`); `tools` copies only container-used CLI subdirectories `ops/{deployment,backup-restore,local-bootstrap}` (excluding host-only `ops/auth-otp-source` Dockerfiles and offline Python/PowerShell scripts).

### Complete PH1 lockfile version delta (`main` `db73761` -> PH1)

| Package | `main` before PH1 | PH1 patched lockfile |
|---|---|---|
| `@isaacs/nonrecursive-glob-match` | — | 1.1.9 |
| `@next/env` | 16.3.8 | 16.4.6 |
| `@next/eslint-plugin-next` | 16.3.8 | 16.4.6 |
| `@next/swc-darwin-arm64` | 16.3.8 | 16.4.6 |
| `@next/swc-darwin-x64` | 16.3.8 | 16.4.6 |
| `@next/swc-linux-arm64-gnu` | 16.3.8 | 16.4.6 |
| `@next/swc-linux-arm64-musl` | 16.3.8 | 16.4.6 |
| `@next/swc-linux-x64-gnu` | 16.3.8 | 16.4.6 |
| `@next/swc-linux-x64-musl` | 16.3.8 | 16.4.6 |
| `@next/swc-win32-arm64-msvc` | 16.3.8 | 16.4.6 |
| `@next/swc-win32-x64-msvc` | 16.3.8 | 16.4.6 |
| `@oxc-project/types` | 0.149.0 | 0.163.0 |
| `@rolldown/binding-android-arm-eabi` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-android-arm64` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-darwin-arm64` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-darwin-x64` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-freebsd-x64` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-arm-gnueabihf` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-arm64-gnu` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-arm64-musl` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-ppc64-gnu` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-s390x-gnu` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-x64-gnu` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-linux-x64-musl` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-openharmony-arm64` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-wasm32-wasi` | — | 1.5.1 |
| `@rolldown/binding-win32-arm64-msvc` | 1.2.8 | 1.5.1 |
| `@rolldown/binding-win32-x64-msvc` | 1.2.8 | 1.5.1 |
| `@vitest/expect` | 4.1.11 | 4.1.12 |
| `@vitest/mocker` | 4.1.11 | 4.1.12 |
| `@vitest/pretty-format` | 4.1.11 | 4.1.12 |
| `@vitest/runner` | 4.1.11 | 4.1.12 |
| `@vitest/snapshot` | 4.1.11 | 4.1.12 |
| `@vitest/spy` | 4.1.11 | 4.1.12 |
| `@vitest/utils` | 4.1.11 | 4.1.12 |
| `brace-expansion` | 1.1.20, 5.0.11 | 1.1.22, 5.1.6 |
| `cross-spawn` | 7.0.6 | 7.1.2 |
| `eslint-config-next` | 16.3.8 | 16.4.6 |
| `minimatch` | 10.2.6, 3.1.5 | 11.0.19, 3.1.5 |
| `napi-windows-process-start-time` | — | 0.1.0 |
| `next` | 16.3.8 | 16.4.6 |
| `postcss` | 8.5.23, 8.5.28 | 8.5.23, 8.5.35 |
| `rolldown` | 1.2.8 | 1.5.1 |
| `semver` | 6.3.1, 7.8.5 | 6.3.2, 7.8.6 |
| `vite` | 8.3.0 | 8.4.4 |
| `vitest` | 4.1.11 | 4.1.12 |
| `zod` | 4.6.1 | 4.6.7 |

---

## Historical R3 baseline (`v0.0.73`, 2026-10-09)

R3 dependency changes were recorded in commits `1c22b99` and `412d2a9` (PR #163):

| Direct / build dependency | Before R3 | After R3 | Finding / reason |
|---|---|---|---|
| next / eslint-config-next | 16.3.4 | 16.3.8 | GHSA-vcvr-r3jv-pc5j (next/og ImageResponse RCE), CVE-2026-94483/94484/94485/94543/94544/94486; keep lint plugin aligned |
| sharp | 0.35.4 | 0.35.5 | GHSA-wq5f-xc86-pv6w (librsvg CVE-2026-96889); bundled native packages updated |
| source-map-js override | 1.2.1 | 1.2.2 | CVE-2026-93749 |
| brace-expansion overrides | 1.1.18 / 5.0.9 | 1.1.20 / 5.0.11 | CVE-2026-102276, CVE-2026-102278 |
| esbuild override | 0.18.20 / 0.25.12 / 0.28.2 | 0.28.2 only | Remove older embedded Go 1.20.7 / 1.23.12 stdlib findings; residual upstream compiler risk explicitly assessed |
| pnpm | 11.19.0 | 11.28.5 | Bundled undici 6.28.0 -> 6.29.0, CVE-2026-19534; same pnpm major |
| Node image | 24.19.0 bookworm-slim | 24.19.0 trixie-slim | Debian base with available security patches; Node version unchanged |
