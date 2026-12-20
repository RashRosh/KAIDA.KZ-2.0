# Current state · Opening PR for PH1 (`pilot-deps-docker-build`) on `slice/pilot-deps-docker-build` (2026-12-20)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `db73761aa0b71359d90cc7da44a21a28656f3f9c` (PR #362 `O-OC-LIC` docs merge, 2026-12-20; `KAIDA verify` `50632905038` PASS, `CodeQL` `50632905106` PASS).
- **Latest product checkpoint tag (`origin`):** `v0.0.154-seller-archive` at `dc1da3cbdce15adddb93673ac19f7a6a2da3c38e` (PR #360).
- **Active branch:** `slice/pilot-deps-docker-build` (from `db73761`).

## Last completed

- **PH1 (`pilot-deps-docker-build`) local implementation, container scans & pre-PR Controller review (2026-12-20):**
  - Updated `next` & `eslint-config-next` (`16.3.8 -> 16.4.6`, unified across `medeo-font`), `zod` (`4.6.1 -> 4.6.7`), `vitest` (`4.1.11 -> 4.1.12`), `pnpm` (`11.28.5 -> 11.29.1`), and `pnpm-workspace.yaml` overrides → `pnpm audit --prod` = **0** vulnerabilities, full `pnpm audit` = **0** vulnerabilities across 532 entries.
  - Updated `Dockerfile`: replaced removed Debian `=3.5.7-1~deb13u3` pins in `os-base` with `apt-get update && apt-get upgrade -y` on digest-pinned `node:24.19.0-trixie-slim`, installed `osmium-tool` (`1.18.0`) only in `tools` (`# hadolint ignore=DL3008`), narrowed `tools` `ops/` copy to `ops/{deployment,backup-restore,local-bootstrap}`, and added `LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` to `runtime`.
  - Clean `--no-cache` Linux `amd64` Docker builds (`tools` & `runtime`, both `USER 1000:1000`), `Hadolint 2.15.1` (`[]`), and `Trivy 0.75.0` (DB `2026-12-20T13:09:48Z`: `0` secrets, `0` Node.js vulns, `0` fixable `HIGH`/`CRITICAL`, `runtime` 0 misconfigs / `tools` only `DS-0026` LOW) **PASSED**; updated `ops/deployment/{dependency-patches,security-exceptions}.md`.
  - Local `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (`99/99` files, `1,140/1,140` tests, including cross-platform fix in `tests/unit/public-photos-config.test.ts` with `0` lines changed in `src/`), and `pnpm build` (`77/77` routes) **PASSED**; pre-commit `KAIDA Controller` diff & closed-contract audit **PASSED** (`0` remarks).

## Current task & next action

- **Current task:** opening PR for **PH1 (`pilot-deps-docker-build`)** and verifying green branch CI (`KAIDA verify`, `CodeQL`, `Dependency review`) per PO **Вариант Б** (`2026-12-20`).
- **Next action:** wait for green branch CI on the PR head SHA, obtain final-SHA `KAIDA Controller` gate verdict (`IMPLEMENTATION APPROVED FOR MANUAL ACCEPTANCE`), and hand off the final acceptance report to PO **without merging** (awaiting PO manual acceptance, including confirmation of the updated `E-R3-OS` / `E-PH1-DL3008` records in `ops/deployment/security-exceptions.md`).

## Unclosed risks and constraints

- **VPS purchase on hold until `PH1–PH6` close:** PS.kz Basic-3 (4 vCPU, 4 GB RAM, 80 GB SSD, Almaty) requires 4 GB swap, clean Ubuntu LTS without panels, Compose >= 2.24.4 (`!reset []`), and off-host backup copy.
- **Closed-pilot flags (PO 2026-12-19 & 2026-12-20):** AI input `off`; `/seller/batch` access returns in `PH5b`; `BUYER_REPORTS_LOCAL_TESTING=1` and free `WEB_PUSH_VAPID_*` wired in `PH3`; `organic` stays `off` until VPS retention timers pass `pnpm deploy:verify-retention`.
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file or model identifiers. Do NOT merge PR before PO reviews final PH1 report and gives manual acceptance.
