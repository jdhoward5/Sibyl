import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, Conversation, GenerationEvent, InstalledModel } from '@shared/types'

const fakes = vi.hoisted(() => {
  const settings = {
    gpu: 'cpu',
    load: { gpuLayers: -1, contextSize: 2048, systemPrompt: 'test' },
    generation: {
      temperature: 0.8,
      topP: 0.9,
      topK: 40,
      minP: 0.05,
      maxTokens: 256,
      repeatPenalty: 1.1
    },
    context: {
      autoCompact: true,
      compactThreshold: 0.85,
      warnThreshold: 0.7,
      compactTargetFraction: 0.5,
      compactRunwayTurns: 3,
      keepRecentMessages: 12,
      keepRecentFraction: 0.35,
      summaryTokenFraction: 0.1
    },
    personas: [] as AppSettings['personas']
  }
  const installed = new Map<string, InstalledModel>()
  const sessions: Array<{
    prompt: ReturnType<typeof vi.fn>
    promptWithMeta: ReturnType<typeof vi.fn>
    setChatHistory: ReturnType<typeof vi.fn>
  }> = []
  const llama = { loadModel: vi.fn(), getVramState: vi.fn(async () => ({ total: 1, used: 0 })), gpu: false }
  return { settings, installed, sessions, llama }
})

vi.mock('./store', () => ({
  getSettings: vi.fn(async () => fakes.settings as unknown as AppSettings),
  getInstalledModel: vi.fn(async (id: string) => fakes.installed.get(id) ?? null),
  upsertInstalledModel: vi.fn(async () => undefined)
}))

vi.mock('./llama', () => ({
  getLlamaInstance: vi.fn(async () => fakes.llama)
}))

vi.mock('node-llama-cpp', () => ({
  LlamaChatSession: class {
    prompt = vi.fn<(prompt: string, options?: unknown) => Promise<string>>(async () => 'ok')
    promptWithMeta = vi.fn(async (prompt: string, options: unknown) => ({
      responseText: await this.prompt(prompt, options),
      stopReason: 'eogToken'
    }))
    setChatHistory = vi.fn()
    chatWrapper = {
      generateContextState: ({ chatHistory }: {
        chatHistory: Array<{ type: string; text?: string }>
      }) => ({
        contextText: {
          tokenize: (tokenizer: (text: string) => number[]) =>
            tokenizer(chatHistory.map(({ type, text }) => `${type}: ${text ?? ''}`).join('\n'))
        }
      })
    }
    model: unknown
    constructor({ contextSequence }: { contextSequence: { model: unknown } }) {
      this.model = contextSequence.model
      fakes.sessions.push(this)
    }
  }
}))

import { InferenceEngine, parseRoleplayMaintenance } from './engine'

function model(id: string): InstalledModel {
  return {
    id,
    repoId: 'test/repo',
    filename: `${id}.gguf`,
    path: `C:/models/${id}.gguf`,
    sizeBytes: 1,
    installedAt: '2026-01-01T00:00:00.000Z',
    availability: 'available'
  }
}

function nativeModel() {
  const tokenize = vi.fn((text: string) =>
    Array.from({ length: Math.max(1, Math.ceil(text.length / 4)) }, (_, i) => i)
  )
  const sequence = { model: { tokenizer: tokenize }, nextTokenIndex: 0, dispose: vi.fn() }
  const context = {
    contextSize: 2048,
    getSequence: vi.fn(() => sequence),
    dispose: vi.fn(async () => undefined)
  }
  const value = {
    trainContextSize: 4096,
    createContext: vi.fn(async ({ contextSize }: { contextSize: number }) => {
      context.contextSize = contextSize
      return context
    }),
    dispose: vi.fn(async () => undefined),
    tokenize
  }
  return { value, context, sequence }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const conversation: Conversation = {
  id: 'conv-1',
  title: 'Test',
  modelId: 'model-a',
  messages: [
    { id: 'user-1', role: 'user', content: 'hello', createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'assistant-1', role: 'assistant', content: '', createdAt: '2026-01-01T00:00:01.000Z' }
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:01.000Z'
}

describe('roleplay maintenance validation', () => {
  it('accepts only supported public facts with real provenance', () => {
    const result = parseRoleplayMaintenance(
      JSON.stringify({
        recap: 'Ada remains at the gate.',
        facts: [
          {
            category: 'location',
            text: 'Ada is at the gate.',
            sourceMessageIds: ['message-a']
          }
        ]
      }),
      new Set(['message-a']),
      '2026-01-01T00:00:00.000Z'
    )
    expect(result.recap).toBe('Ada remains at the gate.')
    expect(result.facts[0]).toMatchObject({
      category: 'location',
      visibility: { kind: 'public' },
      provenanceMessageIds: ['message-a'],
      pinned: false
    })
  })

  it('rejects invented provenance and unknown fields', () => {
    expect(() =>
      parseRoleplayMaintenance(
        JSON.stringify({
          recap: 'Bad.',
          facts: [
            {
              category: 'plot',
              text: 'Invented.',
              sourceMessageIds: ['missing'],
              secret: true
            }
          ]
        }),
        new Set(['message-a']),
        '2026-01-01T00:00:00.000Z'
      )
    ).toThrow(/invalid fact/)
  })
})

describe('InferenceEngine lifecycle', () => {
  it('runs a validated local director decision before releasing the engine', async () => {
    fakes.installed.set('model-a', model('model-a'))
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    fakes.settings.personas = [
      {
        id: 'director-a',
        name: 'Ada',
        role: 'Scout',
        brief: 'Ada',
        avatar: { monogram: 'A', gradient: ['#000', '#111'] },
        voiceTags: []
      },
      {
        id: 'director-b',
        name: 'Bo',
        role: 'Guide',
        brief: 'Bo',
        avatar: { monogram: 'B', gradient: ['#222', '#333'] },
        voiceTags: []
      }
    ]
    const scene: Conversation = {
      ...conversation,
      id: 'director-scene',
      cast: ['director-a', 'director-b'],
      director: {
        enabled: true,
        useModel: true,
        pacing: 'balanced',
        initiative: 'balanced',
        interruption: 'natural-pauses',
        inspectIntent: false
      },
      messages: []
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockResolvedValueOnce(
      '{"action":"continue","speakerId":"director-b","intent":"Bo should answer."}'
    )

    await expect(engine.directScene(scene)).resolves.toMatchObject({
      action: 'continue',
      speakerId: 'director-b',
      usedModel: true
    })
    expect((await engine.status()).operation).toBeUndefined()
  })

  it('accounts for an attempted director pass when output is invalid', async () => {
    fakes.installed.set('model-a', model('model-a'))
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    fakes.settings.personas = [
      {
        id: 'director-a',
        name: 'Ada',
        role: 'Scout',
        brief: 'Ada',
        avatar: { monogram: 'A', gradient: ['#000', '#111'] },
        voiceTags: []
      },
      {
        id: 'director-b',
        name: 'Bo',
        role: 'Guide',
        brief: 'Bo',
        avatar: { monogram: 'B', gradient: ['#222', '#333'] },
        voiceTags: []
      }
    ]
    const scene: Conversation = {
      ...conversation,
      id: 'director-scene',
      cast: ['director-a', 'director-b'],
      director: {
        enabled: true,
        useModel: true,
        pacing: 'balanced',
        initiative: 'balanced',
        interruption: 'natural-pauses',
        inspectIntent: false
      },
      messages: []
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    fakes.sessions.at(-1)!.prompt.mockResolvedValueOnce('not json')

    await expect(engine.directScene(scene)).resolves.toMatchObject({
      action: 'continue',
      speakerId: 'director-a',
      usedModel: true,
      fallbackReason: 'invalid-output'
    })
  })

  it('aborts only the active director pass for the matching conversation', async () => {
    fakes.installed.set('model-a', model('model-a'))
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    fakes.settings.personas = [
      {
        id: 'director-a',
        name: 'Ada',
        role: 'Scout',
        brief: 'Ada',
        avatar: { monogram: 'A', gradient: ['#000', '#111'] },
        voiceTags: []
      },
      {
        id: 'director-b',
        name: 'Bo',
        role: 'Guide',
        brief: 'Bo',
        avatar: { monogram: 'B', gradient: ['#222', '#333'] },
        voiceTags: []
      }
    ]
    const scene: Conversation = {
      ...conversation,
      id: 'director-scene',
      cast: ['director-a', 'director-b'],
      director: {
        enabled: true,
        useModel: true,
        pacing: 'balanced',
        initiative: 'balanced',
        interruption: 'natural-pauses',
        inspectIntent: false
      },
      messages: []
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    fakes.sessions.at(-1)!.prompt.mockImplementationOnce(
      (_prompt: string, options?: { signal?: AbortSignal }) =>
        new Promise<string>((resolve) => {
          options?.signal?.addEventListener('abort', () => resolve(''), { once: true })
        })
    )

    const decision = engine.directScene(scene)
    await vi.waitFor(() => {
      expect(engine.abortSceneDirector('other-scene')).toBe(false)
      expect(engine.abortSceneDirector(scene.id)).toBe(true)
    })
    await expect(decision).resolves.toMatchObject({
      usedModel: true,
      fallbackReason: 'timeout'
    })
  })

  it('bounds the private director prompt before local inference', async () => {
    fakes.installed.set('model-a', model('model-a'))
    const native = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(native.value)
    fakes.settings.personas = [
      {
        id: 'director-a',
        name: 'Ada',
        role: 'Scout',
        brief: 'Ada',
        avatar: { monogram: 'A', gradient: ['#000', '#111'] },
        voiceTags: []
      },
      {
        id: 'director-b',
        name: 'Bo',
        role: 'Guide',
        brief: 'Bo',
        avatar: { monogram: 'B', gradient: ['#222', '#333'] },
        voiceTags: []
      }
    ]
    const scene: Conversation = {
      ...conversation,
      id: 'director-scene',
      cast: ['director-a', 'director-b'],
      director: {
        enabled: true,
        useModel: true,
        sceneGoal: 'Keep the test bounded.',
        pacing: 'balanced',
        initiative: 'balanced',
        interruption: 'natural-pauses',
        inspectIntent: false
      },
      messages: [
        {
          id: 'large-message',
          role: 'assistant',
          speakerId: 'director-a',
          speakerName: 'Ada',
          content: `old-${'x'.repeat(20_000)}-newest`,
          createdAt: ''
        },
        {
          id: 'private', role: 'assistant', content: 'Hidden thought.', createdAt: '',
          segments: [{
            id: 'thought', kind: 'thought', content: 'Hidden thought.',
            visibility: { kind: 'private', characterIds: ['director-a'] }
          }]
        }
      ]
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    fakes.sessions.at(-1)!.prompt.mockResolvedValueOnce(
      '{"action":"continue","speakerId":"director-b","intent":"Continue."}'
    )

    const result = await engine.directScene(scene)
    expect(result.promptTokens).toBeLessThanOrEqual(896)
    expect(fakes.sessions.at(-1)!.prompt.mock.calls[0][0]).toContain('newest')
    expect(fakes.sessions.at(-1)!.prompt.mock.calls[0][0]).not.toContain('Hidden thought.')
  })

  beforeEach(() => {
    fakes.installed.clear()
    fakes.installed.set('model-a', model('model-a'))
    fakes.installed.set('model-b', model('model-b'))
    fakes.sessions.length = 0
    fakes.llama.loadModel.mockReset()
    fakes.settings.load.contextSize = 2048
    fakes.settings.load.gpuLayers = -1
    fakes.settings.load.systemPrompt = 'test'
    fakes.settings.generation.maxTokens = 256
    fakes.settings.context.compactThreshold = 0.85
    fakes.settings.context.keepRecentMessages = 12
    fakes.settings.context.keepRecentFraction = 0.35
    fakes.settings.context.compactTargetFraction = 0.5
    fakes.settings.context.compactRunwayTurns = 3
    fakes.settings.personas = []
  })

  it('reserves the selected context and flash attention during automatic model loading', async () => {
    fakes.installed.set('model-a', { ...model('model-a'), trainContextLength: 1024 })
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    expect(fakes.llama.loadModel).toHaveBeenCalledWith({
      modelPath: 'C:/models/model-a.gguf',
      gpuLayers: { fitContext: { contextSize: 1024 } },
      defaultContextFlashAttention: true
    })
    await engine.unload()
  })

  it('estimates memory without loading a model or disposing the active context', async () => {
    const engine = new InferenceEngine()
    await engine.estimateModelFit('model-a')
    expect(fakes.llama.loadModel).not.toHaveBeenCalled()
    const native = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(native.value)
    await engine.load('model-a')
    await engine.estimateModelFit('model-b')
    expect((await engine.status()).modelId).toBe('model-a')
    expect(native.context.dispose).not.toHaveBeenCalled()
    expect(fakes.llama.loadModel).toHaveBeenCalledTimes(1)
    await engine.unload()
  })

  it('lets the newest concurrent load win and disposes the stale resources', async () => {
    const first = nativeModel()
    const second = nativeModel()
    const gate = deferred<typeof first.value>()
    const started = deferred<void>()
    fakes.llama.loadModel.mockImplementationOnce(async () => {
      started.resolve()
      return gate.promise
    })
    fakes.llama.loadModel.mockResolvedValueOnce(second.value)
    const engine = new InferenceEngine()

    const loadA = engine.load('model-a')
    await started.promise
    const loadB = engine.load('model-b')
    gate.resolve(first.value)

    await expect(loadA).rejects.toThrow('superseded')
    await expect(loadB).resolves.toMatchObject({ state: 'ready', modelId: 'model-b' })
    expect(first.value.dispose).toHaveBeenCalledOnce()
    expect((await engine.status()).operation).toBeUndefined()
  })

  it('serializes load/unload and prevents a stale load from publishing', async () => {
    const first = nativeModel()
    const gate = deferred<typeof first.value>()
    const started = deferred<void>()
    fakes.llama.loadModel.mockImplementationOnce(async () => {
      started.resolve()
      return gate.promise
    })
    const engine = new InferenceEngine()
    const loading = engine.load('model-a')
    await started.promise
    const unloading = engine.unload()
    gate.resolve(first.value)

    await expect(loading).rejects.toThrow('superseded')
    await unloading
    await expect(engine.status()).resolves.toMatchObject({ state: 'idle', modelId: null })
  })

  it('aborts and unwinds generation before a new load disposes resources', async () => {
    const first = nativeModel()
    const second = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value).mockResolvedValueOnce(second.value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockImplementation(
      (_text: string, options: { signal: AbortSignal }) =>
        new Promise<string>((resolve) => {
          options.signal.addEventListener('abort', () => resolve('partial'), { once: true })
        })
    )
    const events: GenerationEvent[] = []
    engine.on('event', (event) => events.push(event as GenerationEvent))

    const generation = engine.generate(conversation, 'hello', 'assistant-1', undefined)
    await vi.waitFor(async () => {
      expect((await engine.status()).state).toBe('generating')
    })
    const loading = engine.load('model-b')
    await generation
    await loading

    expect(events.some((event) => event.type === 'aborted')).toBe(true)
    expect(first.value.dispose).toHaveBeenCalledOnce()
    await expect(engine.status()).resolves.toMatchObject({ state: 'ready', modelId: 'model-b' })
  })

  it('rejects load after shutdown', async () => {
    const engine = new InferenceEngine()
    await engine.shutdown()
    await expect(engine.load('model-a')).rejects.toThrow('shutting down')
  })

  it('probes hardware without loading a model or allocating a sequence', async () => {
    const engine = new InferenceEngine()
    const hardware = await engine.hardware()
    expect(hardware.gpuType).toBe(false)
    expect(fakes.llama.loadModel).not.toHaveBeenCalled()
    expect(fakes.sessions).toHaveLength(0)
    await engine.shutdown()
    await expect(engine.hardware()).rejects.toThrow('shutting down')
  })

  it('waits for a pending load before probing its backend without disposing the model', async () => {
    const engine = new InferenceEngine()
    const pending = deferred<ReturnType<typeof nativeModel>['value']>()
    const loaded = nativeModel()
    fakes.llama.loadModel.mockReturnValueOnce(pending.promise)
    const loading = engine.load('model-a')
    let measured = false
    const reading = engine.hardware().then(() => { measured = true })
    await vi.waitFor(() => expect(fakes.llama.loadModel).toHaveBeenCalled())
    expect(measured).toBe(false)
    pending.resolve(loaded.value)
    await Promise.all([loading, reading])
    expect(loaded.value.dispose).not.toHaveBeenCalled()
    expect(loaded.context.getSequence).toHaveBeenCalledTimes(1)
  })

  it('only aborts the operation matching its conversation and message', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockImplementation(
      (_text: string, options: { signal: AbortSignal }) =>
        new Promise<string>((resolve) => {
          options.signal.addEventListener('abort', () => resolve('partial'), { once: true })
        })
    )
    const generation = engine.generate(conversation, 'hello', 'assistant-1', undefined)
    await vi.waitFor(async () => {
      expect((await engine.status()).state).toBe('generating')
    })
    expect(
      engine.abortGeneration({ conversationId: 'other-conv', messageId: 'assistant-1' })
    ).toBe(false)
    expect((await engine.status()).state).toBe('generating')
    expect(
      engine.abortGeneration({ conversationId: 'conv-1', messageId: 'assistant-1' })
    ).toBe(true)
    await generation
    expect((await engine.status()).operation).toBeUndefined()
  })

  it('reloads the same model when its load configuration changes', async () => {
    const first = nativeModel()
    const second = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value).mockResolvedValueOnce(second.value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    fakes.settings.load.contextSize = 4096
    await engine.load('model-a')
    expect(fakes.llama.loadModel).toHaveBeenCalledTimes(2)
    expect(first.value.dispose).toHaveBeenCalledOnce()
  })

  it('rebuilds a warm session when effective prompt inputs change', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!

    await engine.generate(conversation, 'hello', 'assistant-1', undefined)
    expect(session.setChatHistory).toHaveBeenCalledTimes(1)

    const next: Conversation = {
      ...conversation,
      messages: [
        ...conversation.messages.slice(0, -1),
        {
          id: 'assistant-1',
          role: 'assistant',
          content: 'first answer',
          createdAt: '2026-01-01T00:00:01.000Z'
        },
        {
          id: 'user-2',
          role: 'user',
          content: 'again',
          createdAt: '2026-01-01T00:00:02.000Z'
        },
        {
          id: 'assistant-2',
          role: 'assistant',
          content: '',
          createdAt: '2026-01-01T00:00:03.000Z'
        }
      ]
    }
    fakes.settings.load.systemPrompt = 'edited prompt'
    await engine.generate(next, 'again', 'assistant-2', undefined)
    expect(session.setChatHistory).toHaveBeenCalledTimes(2)

    const third: Conversation = {
      ...next,
      messages: [
        ...next.messages.slice(0, -1),
        {
          id: 'assistant-2',
          role: 'assistant',
          content: 'second answer',
          createdAt: '2026-01-01T00:00:03.000Z'
        },
        {
          id: 'user-3',
          role: 'user',
          content: 'once more',
          createdAt: '2026-01-01T00:00:04.000Z'
        },
        {
          id: 'assistant-3',
          role: 'assistant',
          content: '',
          createdAt: '2026-01-01T00:00:05.000Z'
        }
      ]
    }
    await engine.generate(third, 'once more', 'assistant-3', undefined)
    expect(session.setChatHistory).toHaveBeenCalledTimes(2)
  })

  it('includes prospective user input in context accounting', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    const engine = new InferenceEngine()
    await engine.load('model-a')

    const current = await engine.computeUsage(conversation)
    const projected = await engine.computeProjectedUsage(conversation, {
      conversationId: conversation.id,
      prospectiveInput: { content: 'x'.repeat(1_200) }
    })

    expect(projected.conversationId).toBe(conversation.id)
    expect(projected.usedTokens).toBeGreaterThan(current.usedTokens + 250)
    expect(projected.responseReserveTokens).toBe(256)
    expect(projected.exact).toBe(false)
  })

  it('adapts response reserve to recent completion lengths', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    fakes.settings.generation.maxTokens = 2048
    const withStats: Conversation = {
      ...conversation,
      messages: [500, 900, 1200].map((completionTokens, index) => ({
        id: `assistant-${index}`,
        role: 'assistant' as const,
        content: 'completed response',
        createdAt: '',
        stats: {
          promptTokens: 10,
          completionTokens,
          tokensPerSecond: 1,
          durationMs: 1
        }
      }))
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')

    const usage = await engine.computeUsage(withStats)

    expect(usage.responseReserveTokens).toBe(1684)
  })

  it('rejects a prompt that already exceeds the context window', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    const oversized: Conversation = {
      ...conversation,
      messages: [
        {
          id: 'user-large',
          role: 'user',
          content: 'x'.repeat(10_000),
          createdAt: ''
        },
        {
          id: 'assistant-large',
          role: 'assistant',
          content: '',
          createdAt: ''
        }
      ]
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const events: GenerationEvent[] = []
    engine.on('event', (event) => events.push(event as GenerationEvent))

    await engine.generate(oversized, oversized.messages[0].content, 'assistant-large', undefined)

    expect(fakes.sessions.at(-1)!.prompt).not.toHaveBeenCalled()
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'error',
        error: expect.stringMatching(/fills the context window/)
      })
    )
  })

  it('does not let an outlier reply trigger early compaction, but protects minimum reply space', async () => {
    fakes.settings.generation.maxTokens = 2048
    fakes.settings.context.compactThreshold = 0.98
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const thread: Conversation = {
      ...conversation,
      messages: [{
        id: 'long', role: 'assistant', content: 'x'.repeat(4000), createdAt: '',
        stats: { promptTokens: 10, completionTokens: 1000, tokensPerSecond: 1, durationMs: 1 }
      }]
    }
    const project = (length: number) => engine.computeProjectedUsage(thread, {
      conversationId: thread.id, prospectiveInput: { content: 'y'.repeat(length) }
    })
    expect(await project(40)).toMatchObject({ willOverflow: true, shouldAutoCompact: false })
    expect(await project(3700)).toMatchObject({ willOverflow: true, shouldAutoCompact: true })
  })

  it('defers failed automatic summaries until more turns arrive unless space runs out', async () => {
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    const thread: Conversation = {
      ...conversation,
      messages: [{ id: 'long', role: 'assistant', content: 'x'.repeat(7000), createdAt: '' }]
    }
    const projection = { conversationId: thread.id, prospectiveInput: { content: 'Next?' } }
    const due = async () => (await engine.computeProjectedUsage(thread, projection)).shouldAutoCompact
    expect(await due()).toBe(true)
    session.prompt.mockResolvedValue('')
    await expect(engine.compact(thread, 'context', projection)).rejects.toThrow('empty summary')
    for (let i = 1; i <= 3; i++) {
      thread.messages.push({ id: `reply-${i}`, role: 'assistant', content: 'Yes.', createdAt: '' })
      expect(await due()).toBe(i === 3)
      if (i === 1) {
        expect(await engine.computeProjectedUsage(thread, {
          ...projection, prospectiveInput: { content: 'z'.repeat(700) }
        })).toMatchObject({ shouldAutoCompact: true })
      }
    }
  })

  it('compacts far enough to reach the low-water target', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    const longHistory: Conversation = {
      ...conversation,
      messages: Array.from({ length: 4 }, (_, index) => ({
        id: `message-${index + 1}`,
        role: 'assistant' as const,
        content: 'x'.repeat(1_600),
        createdAt: ''
      }))
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    fakes.sessions.at(-1)!.prompt.mockResolvedValueOnce('A short cumulative summary.')

    const result = await engine.compact(longHistory)

    expect(result.compaction.throughMessageId).toBe('message-3')
    expect(result.compaction.foldedCount).toBe(3)
  })

  it('compacts an oversized excerpt without dropping the end or the existing recap', async () => {
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const thread: Conversation = {
      ...conversation,
      messages: [
        { id: 'first', role: 'user', content: 'The voyage began.', createdAt: '' },
        { id: 'long', role: 'assistant', content: `The crate was loaded. ${'x'.repeat(12_000)} The crew arrived.`, createdAt: '' },
        { id: 'last', role: 'user', content: 'What happens next?', createdAt: '' }
      ],
      compaction: {
        summary: 'The crew accepted the assignment.', throughMessageId: 'first',
        foldedCount: 1, originalTokens: 10, summaryTokens: 9, compactedAt: ''
      }
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockImplementation(async (input: string) => {
      if (input.startsWith('Combine')) return 'The crew accepted the assignment, loaded the crate, and arrived.'
      if (input.includes('accepted the assignment')) return 'The crew accepted the assignment.'
      if (input.includes('arrived')) return 'The crew arrived.'
      return 'The crew loaded the crate.'
    })

    const { compaction } = await engine.compact(thread)
    expect(compaction).toMatchObject({
      throughMessageId: 'long',
      foldedCount: 2,
      summary: 'The crew accepted the assignment, loaded the crate, and arrived.'
    })
    const calls = session.prompt.mock.calls
    const transcript = calls.filter(([input]) => String(input).startsWith('Transcript excerpt:'))
    expect(transcript.length).toBeGreaterThan(1)
    expect(transcript.every(([input]) => String(input).includes('[long] Assistant: '))).toBe(true)
    expect(transcript.at(-1)?.[0]).toContain('The crew arrived.')
    expect(transcript.flatMap(([input]) => String(input).match(/x{2,}/g) ?? []).join('')).toBe('x'.repeat(12_000))
    expect(calls.at(-1)?.[0]).toContain('The crew accepted the assignment.')
    expect(calls.at(-1)?.[0]).not.toContain('What happens next?')
    for (const [index, [input, options]] of calls.entries()) {
      const [{ text }] = session.setChatHistory.mock.calls[index][0]
      expect(Math.ceil((text.length + String(input).length + 23) / 4) + options.maxTokens + 16).toBeLessThan(2048)
    }
  })

  it('leaves retained messages live when shrinking an oversized existing recap', async () => {
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const thread: Conversation = {
      ...conversation,
      messages: [
        { id: 'folded', role: 'user', content: 'The voyage began.', createdAt: '' },
        { id: 'retained', role: 'assistant', content: 'The crew arrived.', createdAt: '' }
      ],
      compaction: {
        summary: 'x'.repeat(1400), throughMessageId: 'folded', foldedCount: 1,
        originalTokens: 400, summaryTokens: 350, compactedAt: ''
      }
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockResolvedValueOnce('The voyage began.')

    await expect(engine.compact(thread)).resolves.toMatchObject({
      compaction: { throughMessageId: 'folded', foldedCount: 1, summary: 'The voyage began.' }
    })
    expect(session.prompt.mock.lastCall?.[0]).not.toContain('The crew arrived.')
  })

  it('reserves the pending input and leaves room for two ordinary chat replies in a tight window', async () => {
    fakes.settings.load.systemPrompt = 'a'.repeat(5800)
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    let thread: Conversation = {
      ...conversation,
      messages: [
        { id: 'first', role: 'user', content: 'x'.repeat(200), createdAt: '' },
        { id: 'recent', role: 'assistant', content: 'y'.repeat(1024), createdAt: '' }
      ]
    }
    const content = 'z'.repeat(160)
    const projection = { conversationId: thread.id, prospectiveInput: { content } }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockResolvedValue('The crew addressed the situation.')

    expect(await engine.computeProjectedUsage(thread, projection)).toMatchObject({ shouldAutoCompact: true })
    const { compaction } = await engine.compact(thread, 'context', projection)
    expect(compaction.throughMessageId).toBe('recent')
    expect(session.prompt.mock.lastCall?.[0]).not.toContain(content)
    thread = { ...thread, compaction }
    const createdAt = new Date(Date.parse(compaction.compactedAt) + 1000).toISOString()
    for (let turn = 0; turn < 2; turn++) {
      const usage = await engine.computeProjectedUsage(thread, projection)
      expect(usage).toMatchObject({ shouldAutoCompact: false, willOverflow: false, compactionRunwayActive: true })
      const request: Conversation = {
        ...thread,
        messages: [...thread.messages, { id: `user-${turn}`, role: 'user', content, createdAt }]
      }
      await engine.generate(request, content, `reply-${turn}`, undefined)
      expect(session.prompt).toHaveBeenLastCalledWith(content, expect.objectContaining({
        maxTokens: usage.responseReserveTokens
      }))
      thread = {
        ...request,
        messages: [...request.messages, {
          id: `reply-${turn}`, role: 'assistant',
          content: 'y'.repeat(usage.responseReserveTokens * 4), createdAt
        }]
      }
    }
  })

  it('skips threshold-only compaction when the fixed prompt is already above the threshold', async () => {
    fakes.settings.load.systemPrompt = 'a'.repeat(5800)
    fakes.settings.context.compactThreshold = 0.5
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const usage = await engine.computeProjectedUsage(conversation, {
      conversationId: conversation.id,
      prospectiveInput: { content: 'Hello again.' }
    })
    expect(usage.fraction).toBeGreaterThan(0.5)
    expect(usage).toMatchObject({ shouldAutoCompact: false, willOverflow: false })
  })

  it('rejects compaction before generation when the pending input leaves no room for a summary', async () => {
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    await expect(engine.compact(conversation, 'context', {
      conversationId: conversation.id,
      prospectiveInput: { content: 'x'.repeat(8200) }
    })).rejects.toThrow('too little context space')
    expect(fakes.sessions.at(-1)!.prompt).not.toHaveBeenCalled()
  })

  it('summarizes the complete public transcript in bounded chunks and resumes from the paragraph', async () => {
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    fakes.settings.personas = ['ada', 'bo'].map((id) => ({
      id, name: id, role: 'Keeper', brief: 'Keep watch.',
      avatar: { monogram: id, gradient: ['#000000', '#111111'] }, voiceTags: []
    }))
    const scene: Conversation = {
      ...conversation,
      cast: ['ada', 'bo'],
      knowledgeMode: 'public-only',
      messages: [
        { id: 'first', role: 'user', content: 'The lighthouse went dark.', createdAt: '' },
        {
          id: 'second', role: 'assistant', speakerId: 'ada', content: 'A private thought.',
          createdAt: '',
          segments: [
            { id: 'public', kind: 'action', content: `The crew waited. ${'x'.repeat(18000)} The lamps returned.`, visibility: { kind: 'public' } },
            { id: 'private', kind: 'thought', content: 'A private thought.', visibility: { kind: 'private', characterIds: ['ada'] } }
          ]
        },
        { id: 'third', role: 'user', director: true, content: 'Hidden director guidance.', createdAt: '' },
        { id: 'last', role: 'assistant', speakerId: 'bo', content: 'Bo climbed the tower.', createdAt: '' }
      ],
      compaction: {
        summary: 'An old, incomplete recap.', throughMessageId: 'first', foldedCount: 1,
        originalTokens: 12, summaryTokens: 6, compactedAt: ''
      },
      roleplayState: {
        schemaVersion: 1,
        beatsSinceMaintenance: 2,
        facts: [{
          id: 'fact', category: 'plot', text: 'An automatically extracted fact.', visibility: { kind: 'public' },
          provenanceMessageIds: ['first'], pinned: false, userAuthored: false, updatedAt: ''
        }]
      }
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockResolvedValue('The lighthouse went dark.\n\nBo climbed the tower.')

    const { compaction } = await engine.compact(scene, 'full')
    expect(compaction).toMatchObject({
      summary: 'The lighthouse went dark. Bo climbed the tower.',
      summaryOnly: true, throughMessageId: 'last', foldedCount: 4
    })
    expect(session.prompt.mock.calls.length).toBeGreaterThan(2)
    const prompts = session.prompt.mock.calls.map(([prompt]) => String(prompt)).join('\n')
    expect(prompts).toContain('You: The lighthouse went dark.')
    expect(prompts).toContain('The lamps returned.')
    expect(prompts).toContain('bo: Bo climbed the tower.')
    expect(prompts).not.toMatch(/A private thought|Hidden director guidance|An old, incomplete recap/)
    expect((prompts.match(/x{2,}/g) ?? []).join('')).toBe('x'.repeat(18000))
    expect(session.prompt.mock.lastCall?.[0]).toContain('Combine these chronological section recaps')
    for (const [prompt, options] of session.prompt.mock.calls) {
      expect(Math.ceil(String(prompt).length / 4) + options.maxTokens).toBeLessThan(2048)
    }

    await engine.generateBeat({ ...scene, compaction }, 'ada', 'next', undefined)
    expect(session.setChatHistory).toHaveBeenLastCalledWith([
      { type: 'system', text: expect.stringContaining(compaction.summary) }
    ])
    const system = session.setChatHistory.mock.lastCall?.[0][0].text
    expect(system).not.toContain('An automatically extracted fact.')
    expect(system).not.toContain('The lamps returned.')
    expect(session.prompt).toHaveBeenLastCalledWith(
      "(Pick up where the earlier conversation summary ends. Write ada's next beat.)",
      expect.anything()
    )
  })

  it('retries an empty or truncated merge without regenerating completed excerpts', async () => {
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const thread: Conversation = {
      ...conversation,
      messages: [{
        id: 'long', role: 'user', content: 'x'.repeat(12_000), createdAt: ''
      }]
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    let merges = 0
    session.promptWithMeta.mockImplementation(async (input: string) => {
      if (!input.startsWith('Combine')) return { responseText: 'The crew kept watch.', stopReason: 'eogToken' }
      merges += 1
      if (merges === 1) return { responseText: '', stopReason: 'maxTokens' }
      if (merges === 2) return { responseText: 'The crew watched until', stopReason: 'maxTokens' }
      return { responseText: 'The crew kept watch until morning.', stopReason: 'eogToken' }
    })

    await expect(engine.compact(thread, 'full')).resolves.toMatchObject({
      compaction: { summary: 'The crew kept watch until morning.' }
    })
    const calls = session.promptWithMeta.mock.calls
    const excerpts = calls.filter(([input]) => String(input).startsWith('Transcript excerpt:'))
    const mergeCalls = calls.filter(([input]) => String(input).startsWith('Combine'))
    expect(excerpts.length).toBeGreaterThan(1)
    expect(excerpts.flatMap(([input]) => String(input).match(/x{2,}/g) ?? []).join('')).toBe('x'.repeat(12_000))
    expect(new Set(mergeCalls.map(([input]) => input)).size).toBe(1)
    expect(mergeCalls).toHaveLength(3)
    expect(mergeCalls[1][1]).toMatchObject({ budgets: { thoughtTokens: 0 } })
  })

  it('retries a paragraph that grows beyond the token budget after formatting', async () => {
    const native = nativeModel()
    const tokenize = native.value.tokenize.getMockImplementation()!
    const formatted = 'The guide said: 12:30.'
    native.value.tokenize.mockImplementation((text) =>
      text === formatted ? Array<number>(410).fill(0) : tokenize(text)
    )
    fakes.llama.loadModel.mockResolvedValueOnce(native.value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt
      .mockResolvedValueOnce('The guide said:\n\n12:30.')
      .mockResolvedValueOnce('The guide gave the time as 12:30.')

    await expect(engine.compact(conversation, 'full')).resolves.toMatchObject({
      compaction: { summary: 'The guide gave the time as 12:30.' }
    })
    expect(session.prompt).toHaveBeenCalledTimes(2)
    expect(session.prompt.mock.calls[0][0]).toBe(session.prompt.mock.calls[1][0])
  })

  it('skips an unreachable scene threshold and drops optional facts that would exceed it', async () => {
    fakes.settings.context.compactThreshold = 0.5
    fakes.settings.personas = ['ada', 'bo'].map((id) => ({
      id, name: id, role: 'Guide', brief: 'Guide',
      avatar: { monogram: id, gradient: ['#000000', '#111111'] }, voiceTags: []
    }))
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const scene: Conversation = {
      ...conversation, cast: ['ada', 'bo'], scenePremise: 'x'.repeat(3800),
      roleplayState: { schemaVersion: 1, facts: [], beatsSinceMaintenance: 10 },
      messages: [{ id: 'old', role: 'assistant', speakerId: 'bo', content: 'Bo arrived.', createdAt: '' }]
    }
    const projection = { conversationId: scene.id, nextSpeakerId: 'ada' }
    const fixed = await engine.computeProjectedUsage(scene, projection)
    expect(fixed.fraction).toBeGreaterThan(0.5)
    expect(fixed.shouldAutoCompact).toBe(false)

    scene.scenePremise = 'x'.repeat(2740)
    scene.messages[0].content = 'y'.repeat(1000)
    expect((await engine.computeProjectedUsage(scene, projection)).shouldAutoCompact).toBe(true)
    fakes.sessions.at(-1)!.prompt.mockResolvedValueOnce(JSON.stringify({
      recap: 'Bo arrived.',
      facts: [{ category: 'location', text: 'z'.repeat(650), sourceMessageIds: ['old'] }]
    }))
    await expect(engine.compact(scene, 'context', projection)).resolves.toMatchObject({
      compaction: { summary: 'Bo arrived.', throughMessageId: 'old' }, roleplayFacts: []
    })
  })

  it.each([0.85, 0.5])('fits three scene beats after compaction at threshold %s', async (threshold) => {
    fakes.settings.load.contextSize = 4096
    fakes.settings.generation.maxTokens = 2048
    fakes.settings.context.compactThreshold = threshold
    fakes.settings.personas = ['ada', 'bo'].map((id) => ({
      id,
      name: id,
      role: 'Character',
      brief: 'x'.repeat(2200),
      avatar: { monogram: id, gradient: ['#000000', '#111111'] },
      voiceTags: []
    }))
    fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    const stats = { promptTokens: 10, completionTokens: 1500, tokensPerSecond: 1, durationMs: 1 }
    const scene: Conversation = {
      ...conversation,
      cast: ['ada', 'bo'],
      messages: ['ada', 'bo'].map((speakerId) => ({
        id: `initial-${speakerId}`, role: 'assistant', speakerId,
        content: 'x'.repeat(5600), createdAt: '', stats
      })),
      roleplayState: { schemaVersion: 1, facts: [], beatsSinceMaintenance: 0 }
    }
    const projection = { conversationId: scene.id, nextSpeakerId: 'ada' }
    expect(await engine.computeProjectedUsage(scene, projection)).toMatchObject({
      willOverflow: true, responseReserveTokens: 2048, compactionRunwayActive: false
    })

    session.prompt.mockResolvedValueOnce(JSON.stringify({ recap: 'x'.repeat(400), facts: [] }))
    const { compaction } = await engine.compact(scene)
    expect(compaction.foldedCount).toBe(1)
    const roleplayState = { ...scene.roleplayState!, recap: compaction.summary }
    const compacted = { ...scene, compaction, roleplayState }
    const events: GenerationEvent[] = []
    engine.on('event', (event: GenerationEvent) => events.push(event))

    for (const speakerId of ['ada', 'bo', 'ada']) {
      const usage = await engine.computeProjectedUsage(compacted, {
        ...projection, nextSpeakerId: speakerId
      })
      expect(usage.usedTokens + 2048).toBeGreaterThan(usage.contextSize)
      expect(usage).toMatchObject({ willOverflow: false, compactionRunwayActive: true })

      const messageId = `beat-${roleplayState.beatsSinceMaintenance}`
      const reply = 'x'.repeat(usage.responseReserveTokens * 4)
      session.prompt.mockResolvedValueOnce(reply)
      await engine.generateBeat(compacted, speakerId, messageId, undefined)
      expect(session.prompt).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.objectContaining({ maxTokens: usage.responseReserveTokens })
      )
      expect(events.at(-1)).toMatchObject({ messageId, type: 'done' })

      compacted.messages.push({
        id: messageId, role: 'assistant', speakerId, content: reply, createdAt: '',
        stats: { ...stats, completionTokens: usage.responseReserveTokens }
      })
      roleplayState.beatsSinceMaintenance++
    }

    expect(await engine.computeProjectedUsage(compacted, projection)).toMatchObject({
      compactionRunwayActive: false
    })
    expect(await engine.computeProjectedUsage(
      { ...compacted, roleplayState: { ...roleplayState, beatsSinceMaintenance: 1 } },
      { ...projection, prospectiveInput: { content: 'y'.repeat(8000) } }
    )).toMatchObject({ willOverflow: true, compactionRunwayActive: false })
  })

  it('uses the selected scene speaker ceiling and otherwise the largest adaptive cast reserve', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    fakes.settings.personas = [
      {
        id: 'persona-1',
        name: 'One',
        role: 'Scout',
        brief: 'Be concise.',
        avatar: { monogram: 'O', gradient: ['#000000', '#111111'] },
        voiceTags: [],
        generation: { ...fakes.settings.generation, maxTokens: 128 }
      },
      {
        id: 'persona-2',
        name: 'Two',
        role: 'Scholar',
        brief: 'Be expansive.',
        avatar: { monogram: 'T', gradient: ['#222222', '#333333'] },
        voiceTags: [],
        generation: { ...fakes.settings.generation, maxTokens: 768 }
      }
    ]
    const scene: Conversation = {
      ...conversation,
      id: 'scene-1',
      cast: ['persona-1', 'persona-2'],
      messages: []
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')

    const selected = await engine.computeProjectedUsage(scene, {
      conversationId: scene.id,
      nextSpeakerId: 'persona-1'
    })
    const conservative = await engine.computeUsage(scene)

    expect(selected.responseReserveTokens).toBe(128)
    expect(conservative.responseReserveTokens).toBe(256)
    await expect(
      engine.computeProjectedUsage(scene, {
        conversationId: scene.id,
        nextSpeakerId: 'not-in-cast'
      })
    ).rejects.toThrow(/not in this scene/)
  })

  it('applies scene-wide instruction and generation overrides to the next beat', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    fakes.settings.personas = [
      {
        id: 'persona-1',
        name: 'One',
        role: 'Scout',
        brief: 'Watch the road.',
        avatar: { monogram: 'O', gradient: ['#000000', '#111111'] },
        voiceTags: []
      },
      {
        id: 'persona-2',
        name: 'Two',
        role: 'Scholar',
        brief: 'Study every clue.',
        avatar: { monogram: 'T', gradient: ['#222222', '#333333'] },
        voiceTags: []
      }
    ]
    const scene: Conversation = {
      ...conversation,
      id: 'scene-instruction',
      cast: ['persona-1', 'persona-2'],
      messages: [],
      overrides: {
        systemPrompt: 'Keep the entire scene tense.',
        generation: {
          ...fakes.settings.generation,
          temperature: 0.17,
          maxTokens: 77
        }
      }
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!

    await engine.generateBeat(scene, 'persona-1', 'beat-1', undefined)

    const history = session.setChatHistory.mock.calls.at(-1)?.[0] as Array<{
      type: string
      text?: string
    }>
    expect(history[0].text).toContain('Keep the entire scene tense.')
    expect(session.prompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ temperature: 0.17, maxTokens: 77 })
    )
  })

  it.each(['{broken', '{"recap":"Unsafe","facts":[{"sourceMessageIds":["invented"]}]}', ''])(
    'retries unusable scene output as prose without accepting malformed facts (%#)', async (bad) => {
      fakes.llama.loadModel.mockResolvedValueOnce(nativeModel().value)
      fakes.settings.context.keepRecentMessages = 1
      const engine = new InferenceEngine()
      await engine.load('model-a')
      const session = fakes.sessions.at(-1)!
      const scene: Conversation = {
        ...conversation,
        cast: ['ada', 'bo'],
        messages: [
          { id: 'old', role: 'assistant', content: 'A bell rings.', createdAt: '' },
          { id: 'note', role: 'user', director: true, content: 'Secret direction.', createdAt: '' },
          { id: 'recent', role: 'assistant', content: 'Bo runs.', createdAt: '' }
        ]
      }
      session.prompt.mockResolvedValueOnce(bad).mockResolvedValueOnce('The bell rang.')
      await expect(engine.compact(scene)).resolves.toMatchObject({
        compaction: { summary: 'The bell rang.', throughMessageId: 'note' }, roleplayFacts: []
      })
      expect(session.prompt).toHaveBeenCalledTimes(2)
      expect(session.setChatHistory.mock.calls[0][0][0].text).toContain('JSON object')
      expect(session.setChatHistory.mock.calls[1][0][0].text).toContain('plain prose')
      expect(session.prompt.mock.calls[1][0]).toContain('A bell rings.')
      expect(session.prompt.mock.calls[1][0]).not.toContain('Secret direction.')
      session.prompt.mockResolvedValue('{"recap": "unfinished')
      await expect(engine.compact(scene)).rejects.toThrow('after three attempts')
    }
  )

  it('keeps private thoughts and director guidance out of the public scene recap', async () => {
    const first = nativeModel()
    fakes.llama.loadModel.mockResolvedValueOnce(first.value)
    fakes.settings.context.keepRecentMessages = 1
    const scene: Conversation = {
      ...conversation,
      id: 'scene-private-compaction',
      cast: ['persona-1', 'persona-2'],
      messages: [
        {
          id: 'director-note',
          role: 'user',
          content: 'Secretly make Ada betray Bo.',
          createdAt: '',
          director: true
        },
        {
          id: 'private-thought',
          role: 'assistant',
          content: 'Ada hides the map.',
          createdAt: '',
          speakerId: 'persona-1',
          speakerName: 'Ada',
          segments: [
            {
              id: 'thought-segment',
              kind: 'thought',
              content: 'Ada hides the map.',
              visibility: { kind: 'private', characterIds: ['persona-1'] }
            }
          ]
        },
        {
          id: 'public-beat',
          role: 'assistant',
          content: 'The bridge alarm sounds.',
          createdAt: '',
          speakerId: 'persona-2',
          speakerName: 'Bo'
        },
        {
          id: 'recent-beat',
          role: 'assistant',
          content: 'Ada reaches the console.',
          createdAt: '',
          speakerId: 'persona-1',
          speakerName: 'Ada'
        }
      ]
    }
    const engine = new InferenceEngine()
    await engine.load('model-a')
    const session = fakes.sessions.at(-1)!
    session.prompt.mockResolvedValueOnce(
      JSON.stringify({
        recap: 'The bridge alarm sounds.',
        facts: [
          {
            category: 'condition',
            text: 'The bridge alarm is sounding.',
            sourceMessageIds: ['public-beat']
          }
        ]
      })
    )

    await engine.compact(scene)

    const instruction = session.prompt.mock.calls.at(-1)?.[0] as string
    expect(instruction).toContain('The bridge alarm sounds.')
    expect(instruction).not.toContain('Secretly make Ada betray Bo.')
    expect(instruction).not.toContain('Ada hides the map.')
  })
})
