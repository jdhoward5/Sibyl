# Roleplay identity, knowledge, and memory

All structures in this document are private vault records. They are never
written to operational registries or logs.

## Forward schema

`Conversation.schemaVersion = 2` and `Persona.schemaVersion = 2` are the current
versions. Missing versions are legacy v1 and migrate forward when the encrypted
record is read. Migration is idempotent:

- ordinary persona threads receive a `PersonaSnapshot`;
- scenes receive ordered `castSnapshots`;
- knowledge mode defaults to `scoped`;
- structured state and direction collections start empty.

Persona snapshots contain the prompt-critical persona revision, including
identity, private goals, relationships, generation defaults, and voice
assignment. Prompt resolution prefers a snapshot over the live library.
Refreshing is an explicit user action.

Deleting a library persona presents the affected conversation count and three
choices:

- **Keep snapshots** retains the original source id and frozen identity.
- **Detach** rewrites every conversation-local semantic reference to a new
  opaque participant id.
- **Replace** deliberately substitutes another library persona and snapshot.

## Knowledge boundary

A legacy message without `segments` is public. New `MessageSegment` records
carry either public visibility or an allow-list of character ids. The human
view is omniscient, but model prompts are built from a deterministic projection:

1. public segments;
2. private segments whose allow-list contains the active speaker;
3. structured facts visible to the active speaker;
4. only directions active for that speaker.

`public-only` compatibility mode deliberately exposes all segments to every
speaker for small models. Exports label every segment `[Public]` or
`[Private → …]`.

Compaction summarizes public material only. Private segments promoted to
structured facts remain speaker-scoped and therefore cannot leak through the
shared prose recap.

Changing the visibility of a summarized scene beat invalidates the recap.
Sibyl rebuilds context from the transcript and restricts shared facts citing
that beat when it becomes private. This cannot retract information repeated
in later public dialogue.

## Structured continuity

`RoleplayState` keeps a compact prose recap plus validated facts. Each extracted
fact must reference at least one existing message id; user-authored facts may
have no provenance. User-pinned facts cannot be replaced by extracted state.
History edits prune stale provenance, preserve pinned corrections as
user-authored facts, and clear a recap whose compaction boundary no longer
exists.

Scenes use the selected speaker's projected context usage to decide when to
compact. The beat count only tracks the configured runway after compaction.
The adaptive reply estimate can trigger a warning, but only a shortage of
space for a short reply overrides the compaction threshold. If automatic
compaction fails, Sibyl waits for the configured number of turns before
trying again unless it runs out of reply space. Manual compaction stays
available.

For each public transcript excerpt, the first attempt requests a JSON recap
and a few public facts. Sibyl validates categories, lengths, fields and source
message IDs before merging facts through the pinned-fact guard. If the output
is unusable, the remaining two attempts request a fresh prose recap from the
same excerpt. These retries add no facts. If new facts would crowd out the
reply or exceed the compaction limit, Sibyl keeps the recap alone. Existing
facts are preserved. Autoplay pauses for review when structured facts change.

## Directions

Directions are independent records linked to their visible director note:

- lifetime: next beat, until resolved, persistent, or scene metadata;
- target: whole cast or one speaker;
- state: enabled, consumed, or resolved.

Structured director notes are not replayed as ordinary transcript turns.
The newest active **Next beat** note addressed to a character selects that
speaker even with the local director off. A manual speaker pick takes precedence.
Longer-lived notes guide the character when their turn comes without changing
the rotation.

One-shot notes get priority within the prompt budget. Notes left out of the
prompt stay pending. Sibyl marks a note consumed in a second save after a
nonempty reply from its intended speaker has been saved. If that save fails,
the direction remains active and autoplay stops. Empty and failed attempts
count against the autoplay budget but do not advance round-robin selection.

## Prompt budgets

Character identity, relationship context, structured state, and directions
have deterministic character ceilings in `src/shared/roleplay.ts`. These are
approximately 3,000, 1,000, 2,000, and 1,000 tokens respectively under the
project's conservative four-characters-per-token estimate. Truncation is
deterministic and happens before native inference.
