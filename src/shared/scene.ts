// Self-roleplay "scene" helpers. A scene is a conversation with a cast of two or
// more personas who converse with each other; the human can watch, join in as
// their own character, or drop out-of-character "director" notes to steer it.
//
// Pure data + string assembly only — NO node/electron imports, so the renderer
// can use it and it stays unit-testable (`scene.test.ts`). The engine maps the
// neutral `SceneTurn`s here onto node-llama-cpp's chat-history items.

import type {
  ChatMessage,
  CompactionInfo,
  Conversation,
  Persona,
  RoleplayState,
  SceneDirection,
  UserCharacter
} from './types'
import {
  activeDirectionsForSpeaker,
  directedSpeakerId,
  directionPrompt,
  messageContentForSpeaker,
  personaPromptForSpeaker,
  publicCastDescription,
  publicRelationshipPrompt,
  resolveConversationPersona,
  roleplayStatePrompt
} from './roleplay'

/** A scene needs at least this many AI characters to be a conversation-with-itself. */
export const MIN_SCENE_CAST = 2

/** True when a conversation is a self-roleplay scene (cast of ≥2 personas). */
export function isScene(conv: Pick<Conversation, 'cast'> | null | undefined): boolean {
  return (conv?.cast?.length ?? 0) >= MIN_SCENE_CAST
}

/** Resolve a cast from frozen snapshots first, with the library as a legacy fallback. */
export function sceneCast(
  conv: Pick<Conversation, 'cast' | 'castSnapshots' | 'personaOverrides'> | null | undefined,
  personas: Persona[] | undefined
): Persona[] {
  if (!conv?.cast?.length) return []
  const out: Persona[] = []
  for (const id of conv.cast) {
    const p = resolveConversationPersona(conv, id, personas)
    if (p && !out.some((q) => q.id === p.id)) out.push(p)
  }
  return out
}

/**
 * Honor a targeted next beat, then rotate after the last actual speaker.
 */
export function nextSpeakerId(
  conv: Pick<Conversation, 'cast' | 'messages' | 'directions' | 'castSnapshots' | 'personaOverrides'>,
  personas: Persona[] | undefined
): string | null {
  const cast = sceneCast(conv, personas)
  if (!cast.length) return null
  const directed = directedSpeakerId(conv.directions, cast)
  if (directed) return directed
  let lastSpeakerId: string | undefined
  for (let i = conv.messages.length - 1; i >= 0; i--) {
    const m = conv.messages[i]
    if (m.role === 'assistant' && m.speakerId && !m.error &&
      (m.content.trim() || m.segments?.some((segment) => segment.content.trim()))) {
      lastSpeakerId = m.speakerId
      break
    }
  }
  const idx = lastSpeakerId ? cast.findIndex((c) => c.id === lastSpeakerId) : -1
  if (idx < 0) return cast[0].id
  return cast[(idx + 1) % cast.length].id
}

/** The human participant's display name in a scene (their character, or "You"). */
export function userDisplayName(userCharacter: UserCharacter | undefined): string {
  return userCharacter?.name?.trim() || 'You'
}

/** One neutral history turn the engine maps onto a chat-history item. */
export interface SceneTurn {
  role: 'user' | 'model'
  text: string
}

/** Everything the engine needs to generate one beat for a given speaker. */
export interface BeatPrompt {
  /** System turn (the speaker's brief + scene roster + rules). */
  system: string
  /** Prior history to seed the session with (alternating user/model turns). */
  history: SceneTurn[]
  /** The final user turn to prompt with (the lines the speaker is responding to). */
  prompt: string
  /** Stop triggers that catch the model trying to write other characters. */
  stopTriggers: string[]
}

/** How a non-active message is rendered into the transcript fed to the speaker. */
function otherLine(
  m: ChatMessage,
  cast: Persona[],
  userName: string,
  content: string
): string {
  content = content.trim()
  if (m.director) return `[Director: ${content}]`
  if (m.role === 'user') return `${userName}: ${content}`
  const name =
    m.speakerName?.trim() || cast.find((c) => c.id === m.speakerId)?.name || 'Someone'
  return `${name}: ${content}`
}

/** Compose the system prompt: the speaker's brief, then scene rules + roster. */
function buildSystem(
  speaker: Persona,
  cast: Persona[],
  userCharacter: UserCharacter | undefined,
  scenePremise: string | undefined,
  sceneInstruction: string | undefined,
  roleplayState: RoleplayState | undefined,
  knowledgeMode: Conversation['knowledgeMode'],
  directions: SceneDirection[] | undefined,
  compaction: Pick<CompactionInfo, 'summary' | 'summaryOnly'> | undefined
): string {
  const lines: string[] = []
  const brief = speaker.brief?.trim()
  if (brief) lines.push(brief, '')
  const identity = personaPromptForSpeaker(speaker, cast)
  if (identity) lines.push(identity, '')

  const who = speaker.role?.trim() ? `${speaker.name}, ${speaker.role.trim()}` : speaker.name
  lines.push(
    `You are playing ${who}, one character in a shared, ongoing scene. Write only ` +
      `${speaker.name}'s next beat — what ${speaker.name} says, does, and thinks — then stop. ` +
      `The other characters and the human each take their own turns: never write their ` +
      `dialogue, put words in their mouth, or describe their actions and reactions — not ` +
      `even inside your narration. End your beat at ${speaker.name}'s own words and actions; ` +
      `do not continue into how anyone else responds. Do not prefix your reply with your ` +
      `name or any name label. Stay fully in character and never mention being an AI.`
  )

  lines.push('', 'Characters in the scene:')
  for (const c of cast) {
    const tag = c.id === speaker.id ? ' (you)' : ''
    const description = publicCastDescription(c)
    const role = description ? ` — ${description}` : ''
    lines.push(`- ${c.name}${tag}${role}`)
  }
  const ucName = userCharacter?.name?.trim()
  const ucDesc = userCharacter?.description?.trim()
  if (ucName || ucDesc) {
    lines.push(`- ${ucName || 'You'} (the human participant)${ucDesc ? ` — ${ucDesc}` : ''}`)
  }

  const premise = scenePremise?.trim()
  if (premise) lines.push('', `Setting: ${premise}`)
  const instruction = sceneInstruction?.trim()
  if (instruction) {
    lines.push(
      '',
      'Scene instruction (applies to every character and the whole scene):',
      instruction
    )
  }
  const publicRelationships = publicRelationshipPrompt(cast)
  if (publicRelationships) lines.push('', 'Public relationships:', publicRelationships)
  const continuity = roleplayStatePrompt(
    { roleplayState, knowledgeMode, compaction },
    speaker.id
  )
  if (continuity) lines.push('', 'Known continuity:', continuity)
  const activeDirections = activeDirectionsForSpeaker(directions, speaker.id)
  const directionText = directionPrompt(activeDirections)
  if (directionText) lines.push('', 'Active director guidance:', directionText)

  return lines.join('\n')
}

/**
 * Build everything needed to generate the next beat for `speaker`.
 *
 * The transcript is mapped from the active speaker's point of view: their own
 * prior beats become unprefixed `model` turns; every other character's line, the
 * human's lines, and director notes become name-prefixed `user` turns. Runs of
 * consecutive "other" lines are coalesced into a single user turn so the chat
 * template never sees two user turns in a row. The trailing run (what's happened
 * since the speaker last spoke) becomes the `prompt`.
 */
export function buildBeatPrompt(params: {
  messages: ChatMessage[]
  speaker: Persona
  cast: Persona[]
  userCharacter?: UserCharacter
  scenePremise?: string
  sceneInstruction?: string
  roleplayState?: RoleplayState
  knowledgeMode?: Conversation['knowledgeMode']
  directions?: SceneDirection[]
  compaction?: Pick<CompactionInfo, 'summary' | 'summaryOnly'>
}): BeatPrompt {
  const {
    messages,
    speaker,
    cast,
    userCharacter,
    scenePremise,
    sceneInstruction,
    roleplayState,
    knowledgeMode = 'scoped',
    directions,
    compaction
  } = params
  const userName = userDisplayName(userCharacter)

  // Coalesce into a flat list of user/model turns. "Other" lines accumulate into
  // a buffer that is flushed (as one user turn) whenever the speaker speaks.
  const items: SceneTurn[] = []
  let buffer: string[] = []
  const flush = (): void => {
    if (buffer.length) {
      items.push({ role: 'user', text: buffer.join('\n') })
      buffer = []
    }
  }
  for (const m of messages) {
    // Structured directions are injected above according to target/lifetime.
    // Keep only legacy director notes in transcript replay.
    if (m.director && m.directionId) continue
    const visibleContent = messageContentForSpeaker(m, speaker.id, knowledgeMode)
    if (m.role === 'system' || !visibleContent.trim()) continue
    if (m.role === 'assistant' && m.speakerId === speaker.id) {
      flush()
      // Manual speaker picks and hidden intervening turns can put two beats
      // from the same character together. Keep the chat template alternating.
      const previous = items.at(-1)
      if (previous?.role === 'model') previous.text += '\n\n' + visibleContent.trim()
      else items.push({ role: 'model', text: visibleContent.trim() })
    } else {
      buffer.push(otherLine(m, cast, userName, visibleContent))
    }
  }
  flush()

  // Peel the prompt off the end: the trailing user turn is what the speaker
  // responds to. If the speaker spoke last (or the scene is empty), nudge them.
  let prompt: string
  let history: SceneTurn[]
  const last = items[items.length - 1]
  if (last && last.role === 'user') {
    prompt = last.text
    history = items.slice(0, -1)
  } else {
    if (items.length) {
      prompt = `(Continue the scene as ${speaker.name}.)`
    } else if (compaction?.summary.trim()) {
      prompt = `(Pick up where the earlier conversation summary ends. Write ${speaker.name}'s next beat.)`
    } else {
      prompt = `(You are ${speaker.name}. Open the scene.)`
    }
    history = items
  }

  // Keep the seeded history user-first. On a speaker's 2nd+ beat their own prior
  // line leads as a `model` turn; some chat templates (e.g. Gemma, which folds the
  // system prompt into the first user turn) assume the first turn after system is
  // a user turn. A tiny cue turn keeps the structure valid without distorting content.
  if (history.length && history[0].role === 'model') {
    history = [{ role: 'user', text: '(The scene so far.)' }, ...history]
  }

  // Catch the model running on into another character's turn.
  const names = new Set<string>()
  for (const c of cast) if (c.id !== speaker.id) names.add(c.name)
  names.add(userName)
  const stopTriggers: string[] = []
  for (const n of names) {
    const t = n.trim()
    // The plain script cue plus the markdown-bold forms instruct-tuned models
    // often emit when they start speaking as the next character.
    if (t) stopTriggers.push(`\n${t}:`, `\n**${t}:`, `\n**${t}**:`)
  }

  return {
    system: buildSystem(
      speaker,
      cast,
      userCharacter,
      scenePremise,
      sceneInstruction,
      roleplayState,
      knowledgeMode,
      directions,
      compaction
    ),
    history,
    prompt,
    stopTriggers
  }
}

/**
 * Strip a leading "Name:" the model sometimes prepends to its own beat despite
 * the instruction not to. Applied when a beat finishes (the name is shown by the
 * UI from attribution, so a duplicated prefix is noise).
 */
export function stripSpeakerPrefix(text: string, speakerName: string | undefined): string {
  const name = speakerName?.trim()
  if (!name) return text
  // Escape regex metacharacters so names like "Bo (pilot)" don't break the match.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const label = `(?:${escaped}\\s*[:：]|\\*\\*${escaped}(?:\\*\\*\\s*[:：]|\\s*[:：]\\*\\*))`
  return text.replace(new RegExp(`^\\s*(?:>\\s*)?${label}\\s*`, 'i'), '')
}

/**
 * Trim a finished beat at the first line where the model starts speaking AS
 * another character — a `Name:` script cue at the start of a line. Tolerates the
 * markdown-bold (`**Bo**:`), blockquote (`> Bo:`) and parenthetical (`Bo (sadly):`)
 * forms models emit, matching case-insensitively. This backstops the
 * generation-time stop triggers, which only catch a few exact strings and never
 * fire on the very first line. `names` are the other cast members plus the human;
 * returns the text unchanged when no foreign cue is found.
 */
export function truncateAtForeignSpeaker(text: string, names: string[]): string {
  const cues = names.map((n) => n.trim()).filter(Boolean)
  if (!cues.length) return text
  const alt = cues.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  // Line start, optional bold/blockquote prefix, the name, an optional
  // parenthetical aside, then a colon (ASCII or full-width).
  const re = new RegExp(`^[ \\t>*]*(?:${alt})[ *]*(?:\\([^)]*\\))?[ *]*[:：]`, 'im')
  const m = re.exec(text)
  if (!m) return text
  return text.slice(0, m.index).trimEnd()
}
