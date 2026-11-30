# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Sibyl is for character roleplayers and fiction writers who want a private place
to develop characters, explore dialogue and relationships, and see how a scene
unfolds. They may write their own lines, direct the cast, or watch the characters
interact.

## Product Purpose

Sibyl is a private desktop studio for creating reusable AI characters, writing
one-on-one conversations, and casting ensemble scenes. A successful session lets
the writer turn a character idea or premise into dialogue they can steer, revisit,
and branch as the story develops.

## Positioning

Private, on-device character creation and roleplay lead product decisions. Models
generate dialogue and synthesize character voices on the user's computer. In an
ensemble scene, each character responds from their own perspective, with access to
the parts of the story they are meant to know. The writer can see the full scene
and move between watching, participating, and directing.

## Operating Context

- Sibyl ships as an Electron desktop app for Windows 10/11 x64 and Apple Silicon
  macOS. The `web` schema value describes the renderer. The UI runs inside the
  desktop app and depends on its local engine, vault, and native window and file
  controls.
- Studio is where writers create and resume conversations. Characters is the
  reusable character library. Models houses the installed library, hardware-fit
  guidance, and Hugging Face browsing. Settings contains inference, accessibility,
  and vault controls.
- Writers can add GGUF files they already have or download them from Hugging Face.
  Model size, context length, and available RAM and VRAM affect what can run
  locally. The app estimates memory fit and shows the active inference backend.
- A conversation can be a blank thread, a one-on-one character thread, or a scene
  with two or more characters. Scenes advance one beat at a time, by manual step
  or bounded autoplay. A writer can speak as their own character or leave a
  director note that steers upcoming beats.

## Capabilities and Constraints

- Reusable characters can have private motivations, relationships, opening lines,
  generation settings, and a local voice. Conversations retain character snapshots
  and let the writer explicitly refresh them from the library.
- The transcript preserves speaker attribution and distinguishes dialogue from
  director notes. Search, branching, and editable continuity facts help writers
  resume longer stories. Character-scoped knowledge limits what each character sees
  in the default mode.
- Piper synthesizes speech on-device for individual replies and scene narration.
  Availability depends on the local runtime and installed voice files.
- Conversation content, character data, and semantic metadata are private. Sibyl
  uses an authenticated encrypted vault for storage and encrypted snapshots for
  recovery. Private content and synthesized audio stay off remote services and out
  of logs. Sibyl sends no telemetry.
- A recovery passphrase is required. Device unlock is optional, and passkey unlock
  depends on a compatible authenticator. Encrypted `.sibyl` bundles support moving
  a conversation or library between devices. Plaintext conversation export is an
  explicit user action with a warning.

## Brand Commitments

The product name is Sibyl. The existing sigil appears in the app and on the
[app icon](build/icon.png). User-facing terminology includes Studio, Characters,
Models, scenes, beats, and director notes.

## Evidence on Hand

- The [README](README.md) describes shipped capabilities and includes a
  [Studio screenshot from v2.0.0](docs/screenshot.png).
- The product specifications describe [character knowledge and continuity](docs/ROLEPLAY_DATA.md),
  [hardware-fit estimates](docs/HARDWARE_FIT.md), [vault guarantees](docs/VAULT_FORMAT.md),
  and [encrypted portability](docs/PORTABLE_BUNDLES.md).
- The [Electron end-to-end checks](scripts/ui-e2e.mjs) exercise scene controls,
  vault setup and recovery, encrypted portability, and accessibility preferences.

## Product Principles

1. Keep creative work private by default, from the first line through narration,
   storage, and recovery.
2. Let the writer decide when to watch, speak, direct, pause, or branch.
3. Preserve each character's identity, knowledge, and attribution as the story grows.
4. Explain local hardware limits and keep model and inference choices in the user's hands.

## Accessibility & Inclusion

Sibyl targets WCAG 2.2 AA for core chat, scene, settings, model, character, and
vault workflows. It provides keyboard navigation, reduced motion, high contrast,
and UI scaling. The [release checklist](docs/ACCESSIBILITY.md) calls for automated
checks plus manual keyboard, Windows Narrator, and macOS VoiceOver passes.
