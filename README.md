# Sibyl

Sibyl is a private desktop studio for creating AI characters, writing one-on-one
conversations, and casting ensemble scenes. Models, character voices, speech,
and encrypted conversation history stay on your own Windows or macOS machine.

![Sibyl](docs/screenshot.png)

## Features

- **Character studio** — create reusable characters with private motivations,
  relationships, voices, opening lines, and individual generation settings.
- **Ensemble scenes** — cast multiple characters, watch them converse, step
  through individual beats, join as your own character, or direct the action.
- **Encrypted private worlds** — conversations, characters, semantic metadata,
  backups, and portable `.sibyl` bundles are authenticated ciphertext at rest.
- **Local neural voices** — on-device Piper speech with per-character voices,
  scene narration, and no audio leaving the machine.
- **Browse & download** GGUF chat models straight from Hugging Face, with a
  curated view of quantizations (size vs. quality) and resumable downloads.
- **Convert to GGUF** from a Hugging Face repository, a local SafeTensors
  folder or a full-precision GGUF. Sibyl recommends a precision for this
  machine and adds the result to the model library.
- **GPU-accelerated local inference** via [`node-llama-cpp`](https://node-llama-cpp.withcat.ai)
  (llama.cpp). Streams tokens in real time. NVIDIA **CUDA** (incl. **Blackwell /
  RTX 50-series**) on Windows, Apple **Metal** on Apple-Silicon Macs.
- **Reading-first conversation UI** — markdown, branching, in-conversation
  search, compaction, attribution, and per-message performance stats.
- **Full control** — temperature, top-p/k, min-p, repeat penalty, context
  window, GPU layers, and inference backend (Auto/CUDA/Vulkan/CPU on Windows;
  Auto/Metal/CPU on macOS).
- **Secure by construction** — context isolation, no node integration in the
  renderer, a narrow typed preload bridge, strict CSP, navigation guards, and
  the optional Hugging Face token encrypted at rest via the OS keychain.

## Converting models

1. Open **Models → Convert**. Enter a Hugging Face model URL or
   `owner/model` and choose **Check model**, or select a local source.
   For gated models, accept the model terms on Hugging Face and configure
   a read token in Sibyl's settings.
2. Review the estimated download, peak disk usage and memory fit at the current
   context window. Q5_K_M balances quality and size. Q4_K_M saves space,
   Q6_K and Q8_0 keep more detail, and BF16 and F16 produce 16-bit files.
3. Choose **Install tools & convert** on first use. Later conversions reuse
   the tools. Keep Sibyl open and unlocked while the job runs. It is safe to
   leave the tab. Canceling discards temporary model files. Retrying a remote
   conversion downloads the checkpoint again.
4. Find the result under **Installed**. Sibyl registers it as a local model.
   Removing the entry leaves its file on disk. Existing files are never
   overwritten.

Use a trusted, complete Transformers text checkpoint with `config.json`,
tokenizer files, and `model.safetensors` or its numbered shards and index at
the root. Support depends on llama.cpp b9616 and the tokenizer. Custom Python
code, adapters, and prequantized checkpoints are unsupported. GGUF inputs
must be single F32, F16 or BF16 files. Estimates can vary with model
architecture. Separate drives or filesystems without hard links may require
additional space for a copy.

The first conversion downloads a checksum-verified llama.cpp quantizer.
SafeTensors also needs the converter, uv, isolated Python 3.12 and Python
wheels including PyTorch. Allow about 3 GB extra during setup. These tools
live under `converter-b9616` in Sibyl's application data. Local conversions
can run offline after setup. The existing inference engine stays unchanged.

## Architecture

```
┌─────────────────────────────────────────────────── Electron main (Node) ───┐
│  index.ts       hardened window, CSP, nav guards, lifecycle                │
│  ipc.ts         typed IPC router                             ┐             │
│  engine.ts      node-llama-cpp: load, GPU, stream            │             │
│  downloads.ts   resumable HF GGUF downloader                 ├─ events     │
│  hf.ts          Hugging Face search + model detail           ├─ broadcast  │
│  store.ts       encrypted settings, models, conversations    │             │
│  llama.ts       lazy CUDA backend (local source build)       ┘             │
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       │ contextBridge (preload/index.ts)
┌──────────────────────────────────────▼────── Renderer (React, isolated) ───┐
│  store.ts       external store (useSyncExternalStore)                      │
│  components/    Studio · Characters · Models · Settings                    │
│  lib/markdown   safe (no innerHTML) markdown → React elements              │
└────────────────────────────────────────────────────────────────────────────┘
```

Shared types and the IPC contract live in `src/shared`, imported by both sides so
the bridge can never drift.

## Requirements

- Windows 10/11 (x64) **or** macOS on Apple Silicon (arm64 — M1 or newer)
- Node.js 20+
- For **GPU acceleration**: nothing extra to install. node-llama-cpp ships
  prebuilt binaries — no CUDA Toolkit, Xcode, Visual Studio or CMake required.
  - **Windows**: an up-to-date NVIDIA driver (CUDA) or any Vulkan-capable GPU.
    The bundled CUDA backend runs on all modern NVIDIA GPUs including **Blackwell
    / RTX 50-series** (verified on an RTX 5090). Falls back to Vulkan, then CPU.
  - **macOS**: the GPU is used via **Metal** out of the box on Apple Silicon.
    Falls back to CPU. (Intel Macs aren't shipped — see the build notes below.)

## Getting started

```bash
npm install

# Run in development
npm run dev
```

### Verifying it works

```bash
npm test          # unit tests for the pure logic
npm run smoke     # downloads a tiny model + runs a real GPU generation
```

`npm run smoke` exercises the full pipeline outside Electron: it initializes the
CUDA backend, downloads `Qwen2.5-0.5B-Instruct` from Hugging Face, loads it on the
GPU and streams a response — printing the active backend and tokens/sec.

## Building an installer

```bash
# Windows: Squirrel.Windows installer + update package in release/<version>/squirrel/
npm run rebuild:llama   # custom from-source llama.cpp b9616 CUDA backend
npm run dist

# macOS: unsigned .dmg + .zip (Apple Silicon) in release/<version>/
npm run make-icon:mac      # one-time: (re)generate build/icon.icns
npm run rebuild:llama:mac  # custom from-source llama.cpp b9616 Metal backend
npm run dist:mac
```

`node-llama-cpp`'s native bindings and the compiled llama.cpp binaries are kept
outside the asar archive (see `electron-builder.yml`) so they load at runtime. The
custom **b9616** backend (CUDA on Windows, Metal on macOS) adds newer model
architectures — e.g. **gemma4** — that the prebuilt binaries don't yet support; it's
regenerated from source by the `rebuild:llama*` scripts above (not committed to git).

The Windows build uses **Squirrel.Windows** (side-by-side installs, applied on
restart — never overwriting the running binary). Before an update starts, Sibyl
verifies the release's detached Ed25519 manifest and exact Squirrel feed hash.
The macOS build is an **unsigned** `.dmg`: without an Apple Developer ID we can't
sign or notarize, so on first launch macOS Gatekeeper will block it —
**right-click → Open** (or
`xattr -dr com.apple.quarantine /Applications/Sibyl.app`) once to allow it.
Because Squirrel.Mac requires signing, the macOS build has **no in-app updater** —
update by re-downloading the `.dmg`. Windows updates automatically in-app.

### Cutting a release

Releases are cut **locally**, by hand — we don't run a self-hosted CI runner (that
would leave a GitHub-triggered build daemon on a machine holding your
credentials). [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs
typecheck/test/build on every push/PR via hosted Windows + macOS runners.

```bash
# Windows (on a CUDA-capable dev box):
npm run release         # clean npm-ci build + packaged GPU smoke + signed provenance + publish

# macOS (on an Apple-Silicon Mac):
npm run release:mac     # clean build + packaged Metal smoke + signed provenance + publish
```

`scripts/release.ps1` (Windows) and `scripts/release-mac.mjs` (macOS) each refuse
a dirty tree, rebuild from `npm ci` in a disposable worktree, verify pinned
dependencies/native hashes and tag state, run the static/Electron/passkey and
packaged-model gates, then emit SHA-256 files, a CycloneDX SBOM, package
inventory, and signed release manifest before publishing (requires an
authenticated `gh` CLI). Both platforms can target the same `v<version>` tag:
existing asset names are downloaded and hash-compared, exact matches are
skipped, and conflicts abort without overwriting.

## Security notes

- The renderer runs with `contextIsolation: true` and `nodeIntegration: false`.
  Its only capability is the typed `window.sibyl` bridge — every call is an
  `ipcRenderer.invoke` to an allow-listed channel; raw `ipcRenderer`/`fs`/`net`
  are never exposed.
- A strict Content-Security-Policy is applied both via response headers (main)
  and a `<meta>` tag. `connect-src` is limited to Hugging Face over TLS.
- External links open in the system browser; in-app navigation is blocked.
- Conversation/character content and semantic metadata are stored only as
  authenticated encrypted vault records under Electron's `userData`; rotating
  backups and portable `.sibyl` bundles are encrypted too. Every vault has an
  Argon2id recovery passphrase, with optional seamless OS-protected device unlock,
  optional “require unlock on open,” and capability-gated WebAuthn PRF passkey
  unlock. The optional Hugging Face token remains separately protected by
  `safeStorage` and never enters renderer memory.
- Sibyl sends **no telemetry**. Inference is fully local.

## License

MIT
