# Contributing to Folio PDF

Thanks for contributing to Folio PDF! This project is licensed under **GPL-3.0-only** — any distributed modifications or forks must also remain open source under GPL-3.0.

## Local Setup

1. Install **Node.js 22+** and **Rust** (`rustup`, or use `./.toolchain/`).
2. Install Linux Tauri v2 dependencies (WebKit2GTK 4.1, GTK 3, `librsvg`, `openssl` — see [README.md](README.md)).
3. Install packages and generate the sample PDF:

   ```bash
   npm install
   npm run gen-sample
   ```

## Common Commands

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start web app dev server (`http://localhost:5173`) |
| `npm run tauri:dev` | Start Tauri v2 desktop app in dev mode |
| `npm run build:web` | Build static web app into `dist/` |
| `npm run build:extensions` | Build Chromium & Firefox MV3 extensions (`dist-ext-*/` & `release/*.zip`) |
| `npm run tauri:build:appimage` | Build Linux AppImage locally |
| `npm run typecheck` | Run strict TypeScript checks |
| `npm test` | Run Vitest unit & stress tests |
| `npm run tauri:test` | Run Rust unit tests |

## Core Invariants

Before submitting a pull request, make sure your change preserves these guarantees:

1. **Atomic in-place saves** on desktop (`temp -> fsync -> rename` in `src-tauri/src/file_service.rs`), never spawning duplicate copies.
2. **Canonical PDF coordinates** — store annotation geometry in PDF user-space points (72 DPI, bottom-left origin).
3. **Idempotent serialization** — `writeAnnotationsToPdf` uses the `ef-` `/NM` prefix so repeated autosaves never duplicate annotations or clobber unrelated PDF objects.
4. **PDF.js buffer safety** — always pass `pdfBytes.slice()` to `pdfjs-dist` so worker transfers never detach caller buffers.
5. **No mid-stroke autosave** — defer autosaves until pointer release.
6. **Zero telemetry / local-first** — user PDFs stay on the user's device; web persistent storage (`IndexedDB` + `navigator.storage.persist()`) is strictly opt-in.

## Pull Request Checklist

- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run tauri:test` passes
- [ ] `npm run build:web` and `npm run build:extensions` succeed
- [ ] Updated `DETAILS.md` if files, contracts, or architecture changed
