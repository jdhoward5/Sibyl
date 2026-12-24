import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  DEFAULT_CONTEXT_SETTINGS,
  DEFAULT_GENERATION_OPTIONS,
  type CompactionResult,
  type Conversation,
  type GenerationEvent,
  type HFModelDetail,
  type HFModelSummary,
  type Persona,
  type RendererSettings,
  type RendererSettingsPatch,
  type Result
} from '@shared/types'
import { DEFAULT_TTS_SETTINGS, type InstalledVoice } from '@shared/tts'
import { activeDirectionsForSpeaker, snapshotPersona } from '@shared/roleplay'
import { buildBeatPrompt } from '@shared/scene'
import { createSceneRun, setSceneNarration } from '@shared/sceneRun'
import { parseConversation } from '@shared/validation'
import { estimateModelFit } from '@shared/hardwareFit'

vi.mock('./lib/ttsPlayer', () => ({
  ttsPlayer: {
    init: vi.fn(),
    ensureContext: vi.fn(),
    prepareForSpeech: vi.fn(),
    setVolume: vi.fn()
  }
}))

const stamp = '2026-10-24T12:00:00.000Z'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function persona(id = 'character-a'): Persona {
  return {
    id,
    name: id,
    role: 'Guide',
    brief: 'A synthetic character used by this test.',
    avatar: { monogram: 'A', gradient: ['#ffffff', '#000000'] },
    voiceTags: [],
    version: 1
  }
}

function settings(): RendererSettings {
  return {
    modelsDir: '/unused-test-models',
    hfTokenConfigured: false,
    generation: { ...DEFAULT_GENERATION_OPTIONS },
    load: { gpuLayers: -1, contextSize: 4096, systemPrompt: '' },
    context: { ...DEFAULT_CONTEXT_SETTINGS },
    theme: 'dark',
    accent: 'rose',
    gpu: 'auto',
    verifyDownloads: true,
    personas: [persona()],
    promptPresets: [],
    generationProfiles: [],
    tts: { ...DEFAULT_TTS_SETTINGS },
    accessibility: { ...DEFAULT_ACCESSIBILITY_SETTINGS },
    backupRetention: 3,
    telemetry: false
  }
}

function conversation(): Conversation {
  return {
    id: 'conversation-a',
    title: 'Synthetic conversation',
    modelId: null,
    messages: [],
    personaId: 'character-a',
    personaSnapshot: snapshotPersona(persona(), stamp),
    createdAt: stamp,
    updatedAt: stamp
  }
}

function model(id: string): HFModelSummary {
  return { id, author: 'synthetic', likes: 0, downloads: 0, tags: [], lastModified: stamp, gated: false }
}

function detail(id: string): HFModelDetail {
  return { ...model(id), ggufFiles: [] }
}

function voice(id: string): InstalledVoice {
  return {
    id, name: id, language: 'en', quality: 'medium',
    modelPath: '/unused-test-voice', configPath: '/unused-test-config',
    sizeBytes: 1, installedAt: stamp
  }
}

let actions: typeof import('./store')['actions']
let getState: typeof import('./store')['getState']

const bridge = {
  settings: { set: vi.fn<(patch: RendererSettingsPatch) => Promise<Result<RendererSettings>>>() },
  conversations: { save: vi.fn<(value: Conversation) => Promise<Result<void>>>() },
  chat: { invalidateSession: vi.fn() },
  hf: { search: vi.fn(), modelDetail: vi.fn() },
  engine: { estimateModelFit: vi.fn(), load: vi.fn() },
  tts: { speak: vi.fn() }
}

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('window', { sibyl: bridge })
  ;({ actions, getState } = await import('./store'))
  Object.assign(getState(), {
    settings: settings(),
    conversations: [conversation()],
    activeConversationId: 'conversation-a'
  })
  bridge.settings.set.mockImplementation(async (patch) => ({
    ok: true,
    data: { ...getState().settings!, ...patch }
  }))
  bridge.conversations.save.mockImplementation(async (value) => {
    parseConversation(value)
    return { ok: true }
  })
  bridge.chat.invalidateSession.mockResolvedValue({ ok: true })
  bridge.tts.speak.mockResolvedValue({ ok: true })
  bridge.engine.load.mockResolvedValue({ ok: false, error: 'Synthetic load result' })
})

describe('composer drafts', () => {
  it('clears only the originating submitted text and preserves newer edits', () => {
    const first = conversation()
    const second = { ...first, id: 'conversation-b' }
    getState().conversations = [first, second]
    actions.updateComposerDraft(first.id, { text: 'First draft' })
    actions.selectConversation(second.id)
    actions.updateComposerDraft(second.id, { text: 'Second draft' })
    actions.updateComposerDraft(first.id, { text: 'First draft with more text' })
    actions.clearSubmittedComposerDraft(first.id, 'First draft')
    expect(getState().composerDrafts.get(first.id)?.text).toBe('First draft with more text')
    actions.clearSubmittedComposerDraft(first.id, 'First draft with more text')
    expect(getState().composerDrafts.get(first.id)?.text).toBe('')
    expect(getState().composerDrafts.get(second.id)?.text).toBe('Second draft')
    expect(bridge.conversations.save).not.toHaveBeenCalled()
  })
})

describe('conversation settings commit', () => {
  it('keeps the prior knowledge and overrides if the combined save fails', async () => {
    const before = { ...conversation(), knowledgeMode: 'scoped' as const }
    getState().conversations = [before]
    bridge.conversations.save.mockResolvedValueOnce({ ok: false, error: 'Disk unavailable' })

    expect(await actions.saveConversationSettings(before.id, {
      knowledgeMode: 'public-only', overrides: { systemPrompt: 'Synthetic prompt' }
    })).toBe(false)

    expect(bridge.conversations.save).toHaveBeenCalledTimes(1)
    expect(getState().conversations[0]).toBe(before)
    expect(getState().unsavedConversationIds).toEqual([])
    expect(bridge.chat.invalidateSession).not.toHaveBeenCalled()
  })
})

describe('model load memory preflight', () => {
  it('uses the main-process estimate for an over-budget warning', async () => {
    const gib = 1024 ** 3
    const fit = estimateModelFit({
      model: { sizeBytes: 80 * gib }, contextSize: 4096, gpuLayers: 0, gpuEnabled: false,
      memoryMode: 'capacity', resources: {
        systemMemoryTotalBytes: 16 * gib, systemMemoryFreeBytes: 8 * gib,
        vramTotalBytes: null, vramUsedBytes: null
      }
    })
    const confirm = vi.fn(() => false)
    Object.assign(window, { confirm })
    bridge.engine.estimateModelFit.mockResolvedValueOnce({ ok: true, data: fit })
    await actions.loadModel('model-a')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Over the memory budget'))
    expect(bridge.engine.load).not.toHaveBeenCalled()
  })

  it('does not queue a preflight ahead of interrupting active generation', async () => {
    Object.assign(getState().engine, { state: 'generating' })
    await actions.loadModel('model-a')
    expect(bridge.engine.estimateModelFit).not.toHaveBeenCalled()
    expect(bridge.engine.load).toHaveBeenCalledWith('model-a')
  })

  it('still allows loading when the estimate is unavailable', async () => {
    bridge.engine.estimateModelFit.mockRejectedValueOnce(new Error('Unavailable'))
    await actions.loadModel('model-a')
    expect(bridge.engine.load).toHaveBeenCalledWith('model-a')
  })
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('character save and apply', () => {
  it('waits for the library save before snapshotting the edited character', async () => {
    const pending = deferred<Result<RendererSettings>>()
    bridge.settings.set.mockReturnValueOnce(pending.promise)
    const saving = actions.savePersona({ ...persona(), name: 'Edited character' }, 'conversation-a')
    await Promise.resolve()
    expect(bridge.conversations.save).not.toHaveBeenCalled()
    const patch = bridge.settings.set.mock.calls[0][0]
    pending.resolve({ ok: true, data: { ...settings(), ...patch } })
    expect(await saving).toBe(true)
    expect(getState().conversations[0].personaSnapshot?.persona).toMatchObject({
      name: 'Edited character', version: 2
    })
    expect(bridge.conversations.save).toHaveBeenCalledOnce()
  })

  it('applies newly created characters instead of clearing the conversation identity', async () => {
    expect(await actions.savePersona(persona('new-character'), 'conversation-a')).toBe(true)
    expect(getState().conversations[0]).toMatchObject({
      personaId: 'new-character',
      personaSnapshot: { sourcePersonaId: 'new-character', persona: { id: 'new-character' } }
    })
  })

  it('Save only updates the library without changing the frozen conversation identity', async () => {
    expect(await actions.savePersona({ ...persona(), name: 'Library edit' })).toBe(true)
    expect(getState().settings?.personas[0].name).toBe('Library edit')
    expect(getState().conversations[0].personaSnapshot?.persona.name).toBe('character-a')
    expect(bridge.conversations.save).not.toHaveBeenCalled()
  })

  it.each(['result', 'rejection'] as const)('does not apply or report success after a settings %s failure', async (kind) => {
    if (kind === 'result') bridge.settings.set.mockResolvedValueOnce({ ok: false, error: 'Disk unavailable' })
    else bridge.settings.set.mockRejectedValueOnce(new Error('Bridge unavailable'))
    const before = getState().conversations[0]
    expect(await actions.savePersona(persona('new-character'), 'conversation-a')).toBe(false)
    expect(getState().conversations[0]).toBe(before)
    expect(bridge.conversations.save).not.toHaveBeenCalled()
    expect(bridge.chat.invalidateSession).not.toHaveBeenCalled()
    expect(getState().toast?.kind).toBe('error')
  })

  it('reports conversation save failure so the editor can retain its draft', async () => {
    bridge.conversations.save.mockResolvedValueOnce({ ok: false, error: 'Disk unavailable' })
    expect(await actions.savePersona(persona('new-character'), 'conversation-a')).toBe(false)
    expect(getState().unsavedConversationIds).toContain('conversation-a')
    expect(bridge.chat.invalidateSession).not.toHaveBeenCalled()
  })
})

function sceneWithDirections(): Conversation {
  const cast = ['character-a', 'character-b', 'character-c']
  const directions = ['active', 'consumed', 'resolved'].map((id) => ({
    id,
    content: `Synthetic ${id} speaker-only guidance`,
    target: { kind: 'speaker' as const, speakerId: 'character-c' },
    scope: 'persistent' as const,
    enabled: true,
    createdAt: stamp,
    ...(id === 'consumed' ? { consumedAt: stamp, consumedByMessageId: 'beat-1' } : {}),
    ...(id === 'resolved' ? { resolvedAt: stamp } : {})
  }))
  return {
    ...conversation(),
    cast,
    castSnapshots: cast.map((id) => snapshotPersona(persona(id), stamp)),
    messages: [
      ...directions.map((direction) => ({
        id: `note-${direction.id}`,
        role: 'user' as const,
        content: direction.content,
        director: true,
        directionId: direction.id,
        createdAt: stamp
      })),
      { id: 'beat-1', role: 'assistant', speakerId: 'character-c', content: 'Synthetic reply.', createdAt: stamp }
    ],
    directions
  }
}

describe('scene cast removal', () => {
  it('retires active and historical scoped directions without losing their targets or notes', async () => {
    const before = sceneWithDirections()
    parseConversation(before)
    getState().conversations = [before]
    await actions.removeCastMember('character-c')
    const after = getState().conversations[0]
    expect(() => parseConversation(after)).not.toThrow()
    expect(after.cast).toEqual(['character-a', 'character-b'])
    expect(after.messages).toEqual(before.messages)
    for (const direction of after.directions!) {
      expect(direction).toMatchObject({ enabled: false, target: { kind: 'speaker', speakerId: 'character-c' } })
      expect(direction.resolvedAt).toBeTruthy()
    }
    expect(after.directions![1].consumedByMessageId).toBe('beat-1')
    expect(after.directions![2].resolvedAt).toBe(stamp)
    expect(bridge.chat.invalidateSession).toHaveBeenCalledWith(before.id)
    expect(getState().unsavedConversationIds).toEqual([])

    for (const speakerId of ['character-a', 'character-b', 'character-c']) {
      expect(activeDirectionsForSpeaker(after.directions, speakerId)).toEqual([])
      const prompt = buildBeatPrompt({
        messages: after.messages,
        speaker: persona(speakerId),
        cast: after.cast!.map((id) => persona(id)),
        directions: after.directions
      })
      expect(JSON.stringify(prompt)).not.toContain('speaker-only guidance')
    }
  })

  it('keeps the original cast and directions when persistence fails', async () => {
    const before = sceneWithDirections()
    getState().conversations = [before]
    bridge.conversations.save.mockResolvedValueOnce({ ok: false, error: 'Disk unavailable' })
    await actions.removeCastMember('character-c')
    expect(getState().conversations[0]).toBe(before)
    expect(getState().unsavedConversationIds).toEqual([])
    expect(bridge.chat.invalidateSession).not.toHaveBeenCalled()
  })

  it('does not allow unretired out-of-cast guidance through validation', () => {
    const scene = sceneWithDirections()
    scene.cast = ['character-a', 'character-b']
    scene.castSnapshots = scene.castSnapshots!.slice(0, 2)
    for (const partial of [
      { enabled: true, resolvedAt: stamp },
      { enabled: false, resolvedAt: undefined },
      { enabled: true, resolvedAt: undefined }
    ]) {
      scene.directions = [{ ...sceneWithDirections().directions![0], ...partial }]
      scene.messages = []
      expect(() => parseConversation(scene)).toThrow(/target speaker must be in the cast/)
    }
  })
})

describe('narration retry', () => {
  function seedNarrationFailure() {
    const character = { ...persona(), voice: { voiceId: 'character-voice', rate: 1.2 } }
    const scene = {
      ...conversation(),
      personaSnapshot: snapshotPersona(character, stamp),
      messages: [{ id: 'beat-1', role: 'assistant' as const, speakerId: character.id, content: 'Synthetic reply.', createdAt: stamp }]
    }
    const current = getState()
    current.settings!.tts = { ...DEFAULT_TTS_SETTINGS, enabled: true, autoSpeak: true, voiceId: null }
    current.tts = { available: true, speakingMessageId: null, synthesizing: false }
    current.installedVoices = [voice('character-voice')]
    current.conversations = [scene]
    current.turnOperation = { kind: 'scene', operationId: 'turn-1', conversationId: scene.id, messageId: 'beat-1', phase: 'failed' }
    current.scenePlay = setSceneNarration({
      ...createSceneRun({ convId: scene.id, now: Date.now(), maxTokensPerBeat: 100 }),
      activeOperationId: 'turn-1'
    }, 'error', 'beat-1', 'Synthetic failure')
  }

  it('uses the character voice and rate even without a global voice', async () => {
    seedNarrationFailure()
    actions.retrySceneNarration()
    expect(bridge.tts.speak).toHaveBeenCalledWith(expect.objectContaining({
      messageId: 'beat-1', voiceId: 'character-voice', rate: 1.2
    }))
    const { ttsPlayer } = await import('./lib/ttsPlayer')
    expect(ttsPlayer.prepareForSpeech).toHaveBeenCalledWith('beat-1')
    expect(getState().scenePlay?.narration).toBe('pending')
  })

  it('uses the same scene fallback as normal narration when the character voice is missing', () => {
    seedNarrationFailure()
    getState().installedVoices = [voice('scene-voice')]
    getState().conversations[0].sceneVoice = { voiceId: 'scene-voice', rate: 0.9 }
    actions.retrySceneNarration()
    expect(bridge.tts.speak).toHaveBeenCalledWith(expect.objectContaining({ voiceId: 'scene-voice', rate: 1.2 }))
  })

  it('restores retry controls if speech kickoff fails', async () => {
    seedNarrationFailure()
    bridge.tts.speak.mockResolvedValueOnce({ ok: false, error: 'Synthetic kickoff failure' })
    actions.retrySceneNarration()
    await Promise.resolve()
    await Promise.resolve()
    expect(getState().scenePlay?.status).toBe('narration-error')
    expect(getState().turnOperation.phase).toBe('failed')
  })
})

it('discards a full summary if the user cancels before it is saved', async () => {
  const scene = sceneWithDirections()
  const pending = deferred<Result<CompactionResult>>()
  const summarize = vi.fn(() => pending.promise)
  const abortSummarize = vi.fn(async () => ({ ok: true, data: { aborted: true } }))
  Object.assign(window, { sibyl: { ...bridge, chat: { ...bridge.chat, summarize, abortSummarize } } })
  getState().conversations = [scene]

  const summarizing = actions.compact(undefined, { full: true })
  expect(summarize).toHaveBeenCalledWith(scene.id)
  actions.cancelFullSummary()
  expect(abortSummarize).toHaveBeenCalledWith(scene.id)
  pending.resolve({
    ok: true,
    data: { compaction: {
      summary: 'A summary arrived after cancellation.', summaryOnly: true,
      throughMessageId: 'beat-1', foldedCount: 4, originalTokens: 100, summaryTokens: 10,
      compactedAt: stamp
    } }
  })

  expect(await summarizing).toBe(false)
  expect(bridge.conversations.save).not.toHaveBeenCalled()
  expect(getState().conversations[0]).toBe(scene)
  expect(getState().turnOperation.phase).toBe('complete')
})

it('uses pending input for automatic compaction and surfaces a failed pass', async () => {
  const active = conversation()
  const content = 'The next message'
  const projection = { conversationId: active.id, prospectiveInput: { content } }
  const projectedUsage = vi.fn(async () => ({
    ok: true,
    data: {
      conversationId: active.id, contextSize: 2048, usedTokens: 1800, responseReserveTokens: 128,
      fraction: 0.88, willOverflow: false, shouldAutoCompact: true,
      compactionRunwayActive: false, level: 'critical', exact: false
    }
  }))
  const compact = vi.fn(async () => ({ ok: false, error: 'The model returned an empty summary.' }))
  const send = vi.fn(async () => ({ ok: true }))
  Object.assign(window, {
    sibyl: { ...bridge, chat: { ...bridge.chat, compact, send }, context: { projectedUsage } }
  })
  getState().engine = { ...getState().engine, modelId: 'model-a' }

  expect(await actions.sendMessage(content)).toBe(true)
  expect(projectedUsage).toHaveBeenCalledWith(projection)
  expect(compact).toHaveBeenCalledWith(active.id, projection)
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: content }))
  expect(getState().toast).toMatchObject({ kind: 'error', message: 'The model returned an empty summary.' })
})

describe('scene turn ownership', () => {
  function prepareScene() {
    const scene = sceneWithDirections()
    scene.director = {
      enabled: true, useModel: false, pacing: 'balanced', initiative: 'balanced',
      interruption: 'natural-pauses', inspectIntent: false
    }
    const advance = vi.fn(async () => ({ ok: true }))
    Object.assign(window, { sibyl: { ...bridge, chat: { ...bridge.chat, advance } } })
    Object.assign(getState(), {
      conversations: [scene],
      engine: { ...getState().engine, modelId: 'model-a' }
    })
    return { scene, advance }
  }

  it('resumes rotation after a persistent instruction', async () => {
    const { scene, advance } = prepareScene()
    expect(await actions.advanceScene()).toBe(true)
    expect(advance).toHaveBeenCalledWith(expect.objectContaining({ speakerId: 'character-a' }))
    expect(getState().conversations[0].directions).toEqual(scene.directions)
  })

  it('targets the requested speaker without the optional director', async () => {
    const { scene, advance } = prepareScene()
    scene.director = undefined
    expect(await actions.sceneDirect('Answer now.', {
      target: { kind: 'speaker', speakerId: 'character-b' }
    })).toBe(true)
    expect(advance).toHaveBeenCalledWith(expect.objectContaining({ speakerId: 'character-b' }))
  })

  it('keeps a one-shot pending after an empty response and consumes it on the saved retry', async () => {
    const { scene, advance } = prepareScene()
    scene.directions![0].scope = 'next-beat'
    scene.roleplayState = { schemaVersion: 1, facts: [], beatsSinceMaintenance: 2 }
    const empty = async () => ({ ok: true, data: [] })
    const events = vi.fn<(receive: (event: GenerationEvent) => void) => void>()
    vi.stubGlobal('document', { documentElement: { classList: { toggle: vi.fn() }, style: { setProperty: vi.fn() } } })
    Object.assign(window, { sibyl: {
      ...bridge,
      vault: { status: async () => ({ ok: true, data: { state: 'unlocked' } }), listBackups: empty },
      settings: { get: async () => ({ ok: true, data: settings() }) },
      app: { info: empty, storageIssues: empty },
      engine: { status: async () => ({ ok: true, data: getState().engine }), onStatus: vi.fn() },
      conversations: { ...bridge.conversations, list: async () => ({ ok: true, data: [scene] }) },
      chat: { ...bridge.chat, advance, onEvent: events },
      context: { onUsage: vi.fn() },
      models: { list: empty },
      downloads: { list: empty, onProgress: vi.fn() },
      update: { status: empty, onEvent: vi.fn() },
      tts: { status: empty, listVoices: empty, listDownloads: empty, onStatus: vi.fn(),
        onVoiceProgress: vi.fn(), onEvent: vi.fn() }
    } })
    await actions.init()
    const [receive] = events.mock.calls[0]
    const finish = async (text: string) => {
      expect(await actions.advanceScene()).toBe(true)
      const beat = getState().conversations[0].messages.at(-1)!
      expect(beat.speakerId).toBe('character-c')
      const ids = { conversationId: scene.id, messageId: beat.id }
      receive({ type: 'token', ...ids, text })
      receive({ type: 'done', ...ids, stats: {
        completionTokens: 2, durationMs: 10, promptTokens: 20, tokensPerSecond: 200
      } })
      await vi.waitFor(() => expect(getState().turnOperation.phase).toBe('complete'))
      return bridge.conversations.save.mock.calls.at(-1)![0]
    }
    const failed = await finish('character-a: Wrong speaker.')
    expect(failed.messages.at(-1)?.error).toBeTruthy()
    expect(failed.directions![0].consumedAt).toBeUndefined()
    expect(failed.roleplayState?.beatsSinceMaintenance).toBe(2)
    const success = await finish('**character-c:** Here.')
    expect(success.messages.at(-1)?.content).toBe('Here.')
    expect(success.directions![0].consumedByMessageId).toBe(success.messages.at(-1)?.id)
    expect(success.roleplayState?.beatsSinceMaintenance).toBe(3)
  })

  it('allows a manual beat after autoplay stops', async () => {
    const { scene, advance } = prepareScene()
    scene.directions![0].scope = 'next-beat'
    getState().scenePlay = createSceneRun({ convId: scene.id, now: Date.now(), maxTokensPerBeat: 256 })
    actions.stopScenePlay()
    expect(await actions.advanceScene()).toBe(true)
    expect(advance).toHaveBeenCalledOnce()
    expect(getState().scenePlay?.status).toBe('stopped')
  })

  it('keeps history intact when retrying a former cast member', async () => {
    const { scene, advance } = prepareScene()
    await actions.removeCastMember('character-c')
    await actions.regenerate('beat-1')
    expect(getState().conversations[0].messages).toEqual(scene.messages)
    expect(advance).not.toHaveBeenCalled()
    expect(getState().turnOperation.phase).toBe('failed')
  })

  it.each(['speak', 'direct'])('accepts a saved %s draft even when the director pauses', async (mode) => {
    const { advance } = prepareScene()
    const input = 'Your turn. [WAIT FOR HUMAN]'
    const accepted = mode === 'speak' ? await actions.sceneSpeak(input) : await actions.sceneDirect(input)
    expect(getState().conversations[0].messages.at(-1)?.content).toBe(input)
    expect(advance).not.toHaveBeenCalled()
    expect(accepted).toBe(true)
  })

  it.each(['navigate', 'stop'])('cancels a pending beat on %s without saving a stale snapshot', async (mode) => {
    const { scene, advance } = prepareScene()
    getState().scenePlay = createSceneRun({ convId: scene.id, now: Date.now(), maxTokensPerBeat: 256 })
    const gate = deferred<Result<void>>()
    bridge.chat.invalidateSession.mockReturnValueOnce(gate.promise)
    const pending = actions.advanceScene()
    await vi.waitFor(() => expect(bridge.chat.invalidateSession).toHaveBeenCalled())
    if (mode === 'navigate') actions.selectConversation('another')
    else actions.stopScenePlay()
    gate.resolve({ ok: true })
    expect(await pending).toBe(false)
    expect(advance).not.toHaveBeenCalled()
    const [placeholder, restored] = bridge.conversations.save.mock.calls
    expect(restored[0].updatedAt >= placeholder[0].updatedAt).toBe(true)
    expect(restored[0].messages).toEqual(scene.messages)
    expect(getState().turnOperation.phase).toBe('complete')
  })
})

it('restores the previous visibility when a change fails to save', async () => {
  const scene = sceneWithDirections()
  getState().conversations = [scene]
  bridge.conversations.save.mockResolvedValueOnce({ ok: false, error: 'Unavailable' })
  await actions.setMessageVisibility('beat-1', { kind: 'private', characterIds: ['character-c'] })
  expect(getState().conversations[0]).toBe(scene)
  expect(getState().unsavedConversationIds).toEqual([])
  expect(getState().toast?.kind).toBe('error')
})

it('withdraws shared summaries and restricts sourced facts when a folded beat becomes private', async () => {
  const scene = sceneWithDirections()
  scene.compaction = {
    summary: 'A shared recap.', throughMessageId: 'beat-1', foldedCount: 4,
    originalTokens: 100, summaryTokens: 10, compactedAt: stamp
  }
  scene.roleplayState = {
    schemaVersion: 1, beatsSinceMaintenance: 0, recap: scene.compaction.summary,
    facts: [{
      id: 'sourced', category: 'plot', text: 'A shared detail.', visibility: { kind: 'public' },
      provenanceMessageIds: ['beat-1'], userAuthored: true, pinned: true, updatedAt: stamp
    }]
  }
  getState().conversations = [scene]
  await actions.setMessageVisibility('beat-1', { kind: 'private', characterIds: ['character-c'] })
  const saved = bridge.conversations.save.mock.calls[0][0]
  expect(saved.compaction).toBeUndefined()
  expect(saved.roleplayState?.recap).toBeUndefined()
  const cast = scene.castSnapshots!.map((snapshot) => snapshot.persona)
  const prompt = (speaker: Persona) => JSON.stringify(buildBeatPrompt({ ...saved, speaker, cast }))
  expect(prompt(cast[0])).not.toMatch(/shared recap|shared detail|Synthetic reply/)
  expect(prompt(cast[2])).toContain('A shared detail.')
})

it.each([
  { beats: 8, fraction: 0.2, willOverflow: false, shouldAutoCompact: false },
  { beats: 12, fraction: 0.9, willOverflow: false, shouldAutoCompact: false },
  { beats: 13, fraction: 0.9, willOverflow: false, shouldAutoCompact: true },
  { beats: 3, fraction: 0.98, willOverflow: true, shouldAutoCompact: true }
])('uses the selected speaker’s context decision after $beats beats', async ({
  beats, fraction, willOverflow, shouldAutoCompact
}) => {
  const scene = sceneWithDirections()
  scene.directions![0].scope = 'next-beat'
  scene.roleplayState = { schemaVersion: 1, facts: [], beatsSinceMaintenance: beats }
  for (let i = 2; i <= beats; i++) {
    scene.messages.push({ ...scene.messages.at(-1)!, id: `beat-${i}` })
  }
  scene.director = {
    enabled: true,
    useModel: false,
    pacing: 'balanced',
    initiative: 'balanced',
    interruption: 'natural-pauses',
    inspectIntent: false
  }
  const projectedUsage = vi.fn(async () => ({
    ok: true,
    data: {
      conversationId: scene.id,
      usedTokens: Math.round(4096 * fraction),
      contextSize: 4096,
      responseReserveTokens: willOverflow ? 512 : 128,
      fraction,
      willOverflow,
      shouldAutoCompact,
      compactionRunwayActive: fraction > 0.85 && !shouldAutoCompact,
      level: fraction > 0.85 ? 'critical' : 'ok',
      exact: false
    }
  }))
  const compact = vi.fn(async () => ({ ok: false, error: 'No foldable history.' }))
  const advance = vi.fn(async () => ({ ok: true }))
  Object.assign(window, {
    sibyl: { ...bridge, chat: { ...bridge.chat, compact, advance }, context: { projectedUsage } }
  })
  Object.assign(getState(), {
    conversations: [scene],
    engine: { ...getState().engine, modelId: 'model-a' }
  })

  expect(await actions.advanceScene()).toBe(true)
  expect(projectedUsage).toHaveBeenCalledWith({ conversationId: scene.id, nextSpeakerId: 'character-c' })
  expect(compact).toHaveBeenCalledTimes(shouldAutoCompact ? 1 : 0)
  if (shouldAutoCompact) expect(compact).toHaveBeenCalledWith(scene.id, { conversationId: scene.id, nextSpeakerId: 'character-c' })
  expect(advance).toHaveBeenCalledWith(expect.objectContaining({ speakerId: 'character-c' }))
})

it.each([false, true])('only pauses autoplay for changes to structured facts (extracted: %s)', async (extracted) => {
  const scene = sceneWithDirections()
  scene.roleplayState = { schemaVersion: 1, facts: [], beatsSinceMaintenance: 12 }
  const projectedUsage = vi.fn(async () => ({
    ok: true, data: { conversationId: scene.id, contextSize: 4096, shouldAutoCompact: true }
  }))
  const compact = vi.fn(async () => ({
    ok: true,
    data: {
      compaction: {
        summary: 'The guide replied.', throughMessageId: 'beat-1', foldedCount: 4,
        originalTokens: 100, summaryTokens: 5, compactedAt: stamp
      },
      roleplayFacts: extracted ? [{
        id: 'fact-1', category: 'plot', text: 'The guide replied.', visibility: { kind: 'public' },
        provenanceMessageIds: ['beat-1'], userAuthored: false, pinned: false, updatedAt: stamp
      }] : []
    }
  }))
  const advance = vi.fn(async () => ({ ok: true }))
  Object.assign(window, {
    sibyl: { ...bridge, chat: { ...bridge.chat, compact, advance }, context: { projectedUsage } }
  })
  Object.assign(getState(), {
    conversations: [scene],
    engine: { ...getState().engine, modelId: 'model-a' },
    scenePlay: createSceneRun({ convId: scene.id, now: Date.now(), maxTokensPerBeat: 256 })
  })
  expect(await actions.advanceScene()).toBe(!extracted)
  expect(getState().conversations[0].roleplayState?.beatsSinceMaintenance).toBe(0)
  expect(getState().scenePlay?.stopReason).toBe(extracted ? 'memory-maintenance' : undefined)
  expect(advance).toHaveBeenCalledTimes(extracted ? 0 : 1)
})

describe('model discovery request ordering', () => {
  it('ignores an older search completing while the current search is pending', async () => {
    const older = deferred<Result<HFModelSummary[]>>()
    const latest = deferred<Result<HFModelSummary[]>>()
    bridge.hf.search.mockReturnValueOnce(older.promise).mockReturnValueOnce(latest.promise)
    actions.setDiscoverQuery('first')
    const first = actions.search()
    actions.setDiscoverQuery('second')
    const second = actions.search()
    older.resolve({ ok: false, error: 'Old failure' })
    await first
    expect(getState().discover).toMatchObject({ loading: true, error: null, results: [] })
    latest.resolve({ ok: true, data: [model('second')] })
    await second
    expect(getState().discover).toMatchObject({ loading: false, results: [model('second')] })
  })

  it('does not replace current results with an older response that arrives last', async () => {
    const older = deferred<Result<HFModelSummary[]>>()
    bridge.hf.search.mockReturnValueOnce(older.promise).mockResolvedValueOnce({ ok: true, data: [model('latest')] })
    const first = actions.search()
    await actions.search()
    older.resolve({ ok: true, data: [model('older')] })
    await first
    expect(getState().discover.results).toEqual([model('latest')])
  })

  it('dismisses pending details immediately and ignores their eventual response', async () => {
    const pending = deferred<Result<HFModelDetail>>()
    bridge.hf.modelDetail.mockReturnValueOnce(pending.promise)
    const opening = actions.openModelDetail('model-a')
    actions.closeModelDetail()
    expect(getState().discover).toMatchObject({ detailLoading: false, selected: null })
    pending.resolve({ ok: true, data: detail('model-a') })
    await opening
    expect(getState().discover).toMatchObject({ detailLoading: false, selected: null })
  })

  it('keeps the latest detail selection when earlier requests complete late', async () => {
    const older = deferred<Result<HFModelDetail>>()
    bridge.hf.modelDetail.mockReturnValueOnce(older.promise).mockResolvedValueOnce({ ok: true, data: detail('latest') })
    const first = actions.openModelDetail('older')
    await actions.openModelDetail('latest')
    older.resolve({ ok: true, data: detail('older') })
    await first
    expect(getState().discover.selected?.id).toBe('latest')
  })

  it('clears loading and reports IPC failures instead of leaving a stuck drawer or search', async () => {
    bridge.hf.search.mockRejectedValueOnce(new Error('Synthetic IPC failure'))
    await actions.search()
    expect(getState().discover).toMatchObject({ loading: false, error: 'Model search became unavailable.' })
    bridge.hf.modelDetail.mockRejectedValueOnce(new Error('Synthetic IPC failure'))
    await actions.openModelDetail('model-a')
    expect(getState().discover).toMatchObject({ detailLoading: false, selected: null, error: 'Model details became unavailable.' })
  })
})
