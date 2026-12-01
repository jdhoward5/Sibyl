import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Conversation, Persona } from '@shared/types'
import { actions, useStore } from '../../store'
import { formatTokens } from '@shared/context'
import { resolveConversationPersona } from '@shared/roleplay'
import { isScene, sceneCast, nextSpeakerId } from '@shared/scene'
import { sceneRunStopLabel } from '@shared/sceneRun'
import { rendererTurnIsBusy } from '@shared/turn'
import { ConversationList } from './ConversationList'
import { Message } from './Message'
import { Composer } from './Composer'
import { ContextMeter } from './ContextMeter'
import { ConversationSettingsDrawer } from './ConversationSettingsDrawer'
import { ModelPicker } from '../common/ModelPicker'
import { Avatar } from '../persona/Avatar'
import { PersonaPicker } from '../persona/PersonaPicker'
import { PersonaEditor } from '../persona/PersonaEditor'
import {
  CompressIcon,
  AlertTriangleIcon,
  SearchIcon,
  SlidersIcon,
  EditIcon,
  ChevronRight,
  MoreVerticalIcon,
  XIcon,
  PlusIcon,
  PlayIcon,
  PauseIcon,
  StepForwardIcon,
  UsersIcon,
  StopIcon,
  RefreshIcon,
  SpeakerIcon,
  SibylSigilIcon
} from '../../lib/icons'

/** Banner shown when the next reply may not fit the remaining context window. */
function OverflowBanner() {
  const usage = useStore((s) => s.contextUsage)
  const compacting = useStore((s) => s.compacting)
  const busy = useStore((s) => rendererTurnIsBusy(s.turnOperation))
  const autoCompact = useStore((s) => s.settings?.context.autoCompact ?? false)
  if (!usage || !usage.willOverflow) return null
  return (
    <div className="mx-auto mt-3 flex max-w-[680px] items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-[12.5px] text-amber-200">
      <AlertTriangleIcon size={16} className="shrink-0 text-amber-400" />
      <span className="flex-1">
        The context window is nearly full. The next reply may be truncated.{' '}
        {autoCompact
          ? 'Older messages will be summarized automatically on your next send.'
          : 'Compact the conversation to free up space.'}
      </span>
      <button
        onClick={() => void actions.compact()}
        disabled={Boolean(compacting) || busy}
        className="btn-surface shrink-0 px-2.5 py-1 text-[12px] disabled:opacity-40"
      >
        <CompressIcon size={13} /> {compacting ? 'Compacting…' : 'Compact now'}
      </button>
    </div>
  )
}

/** Status strip shown above the composer while a compaction pass is running. */
function CompactionStatus() {
  const compacting = useStore((s) => s.compacting)
  const stopping = useStore((s) => s.turnOperation.phase === 'stopping')
  if (!compacting) return null
  return (
    <div className="shrink-0 px-4">
      <div className="mx-auto flex max-w-3xl items-center gap-2.5 rounded-lg border border-sibyl-border bg-sibyl-surface px-3 py-2 text-[12px] text-sibyl-secondary">
        <CompressIcon size={13} className="shrink-0 text-sibyl-accent" />
        <span className="flex-1" role="status">
          {stopping ? 'Cancelling summary…' : compacting === 'full'
            ? 'Summarizing the conversation…'
            : 'Summarizing earlier messages to free up context…'}
        </span>
        {compacting === 'full' && (
          <button className="btn-ghost px-2 py-1" disabled={stopping} onClick={actions.cancelFullSummary}>
            Cancel
          </button>
        )}
        <span className="flex items-center gap-1" aria-hidden>
          <span className="h-1.5 w-1.5 animate-pulse-glow rounded-full bg-sibyl-accent" />
          <span className="h-1.5 w-1.5 animate-pulse-glow rounded-full bg-sibyl-accent [animation-delay:0.2s]" />
          <span className="h-1.5 w-1.5 animate-pulse-glow rounded-full bg-sibyl-accent [animation-delay:0.4s]" />
        </span>
      </div>
    </div>
  )
}

/** Divider marking where older turns have been folded into a summary. */
function CompactionDivider({ conversation }: { conversation: Conversation }) {
  const c = conversation.compaction
  if (!c) return null
  return (
    <div className="my-1 flex items-center gap-2 text-[11.5px] text-sibyl-muted/80" title={c.summary}>
      <div className="h-px flex-1 bg-sibyl-border/60" />
      <CompressIcon size={12} />
      <span>
        {c.foldedCount} earlier {c.foldedCount === 1 ? 'message' : 'messages'} summarized
        {c.originalTokens > 0 && (
          <> · {formatTokens(c.originalTokens)} → {formatTokens(c.summaryTokens)} tokens</>
        )}
      </span>
      <div className="h-px flex-1 bg-sibyl-border/60" />
    </div>
  )
}

/** A hairline scene caption above the first beat (uses the persona's role). */
function SceneDivider({ caption }: { caption: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-px flex-1 bg-sibyl-border/70" />
      <span className="eyebrow text-[10.5px] tracking-[0.1em] text-sibyl-faint">scene · {caption}</span>
      <div className="h-px flex-1 bg-sibyl-border/70" />
    </div>
  )
}

/** Overflow menu collapsing find / compact / thread-settings into one control. */
function HeaderMenu({
  hasOverrides,
  onFind,
  onThreadSettings
}: {
  hasOverrides: boolean
  onFind: () => void
  onThreadSettings: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const compacting = useStore((s) => s.compacting)
  const busy = useStore((s) => rendererTurnIsBusy(s.turnOperation))
  const canCompact = useStore((s) => Boolean(s.engine.modelId) && (s.contextUsage?.contextSize ?? 0) > 0)
  const hasMessages = useStore((s) =>
    s.conversations.find((c) => c.id === s.activeConversationId)?.messages.some(
      (m) => m.role !== 'system' && !m.director && (m.content.trim() || m.segments?.length)
    )
  )

  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  const item = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] text-sibyl-secondary transition-colors hover:bg-sibyl-surface-2 hover:text-sibyl-text disabled:opacity-40'

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="btn-ghost relative h-8 w-8 p-0" title="More">
        <MoreVerticalIcon size={16} />
        {hasOverrides && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-sibyl-accent" />}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-30 w-56 animate-fade-in rounded-lg border border-sibyl-border bg-sibyl-surface p-1 shadow-2xl">
          <button
            className={item}
            onClick={() => {
              setOpen(false)
              onFind()
            }}
          >
            <SearchIcon size={15} className="text-sibyl-muted" />
            <span className="flex-1">Find in conversation</span>
            <span className="font-mono text-[10.5px] text-sibyl-faint">Ctrl+F</span>
          </button>
          {canCompact && (
            <button
              className={item}
              disabled={Boolean(compacting) || busy}
              onClick={() => {
                setOpen(false)
                void actions.compact()
              }}
            >
              <CompressIcon size={15} className="text-sibyl-muted" />
              {compacting ? 'Compacting…' : 'Compact context'}
            </button>
          )}
          {canCompact && hasMessages && (
            <button
              className={item}
              disabled={Boolean(compacting) || busy}
              onClick={() => {
                setOpen(false)
                void actions.compact(undefined, { full: true })
              }}
            >
              <CompressIcon size={15} className="text-sibyl-muted" />
              Summarize and resume
            </button>
          )}
          <button
            className={item}
            onClick={() => {
              setOpen(false)
              onThreadSettings()
            }}
          >
            <SlidersIcon size={15} className={hasOverrides ? 'text-sibyl-accent' : 'text-sibyl-muted'} />
            Conversation settings & export
          </button>
        </div>
      )}
    </div>
  )
}

/** The persona header strip at the top of the chat column. */
function PersonaStrip({
  conversation,
  persona,
  onEditPersona,
  onFind,
  onThreadSettings
}: {
  conversation: Conversation
  persona: Persona | null
  onEditPersona: () => void
  onFind: () => void
  onThreadSettings: () => void
}) {
  return (
    <div className="conversation-header flex shrink-0 items-center gap-3 border-b border-sibyl-border/60 px-3.5 py-3">
      {/* The persona block itself is the edit affordance — no separate button. */}
      <button
        onClick={onEditPersona}
        title={persona ? 'Edit character' : 'Add a character'}
        className="no-drag group -mx-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-sibyl-surface-2"
      >
        {persona ? (
          <Avatar avatar={persona.avatar} size={40} />
        ) : (
          <div className="sigil-frame h-10 w-10 shrink-0 rounded-full">
            <SibylSigilIcon size={20} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="conversation-title truncate text-[15px] font-semibold tracking-tight text-sibyl-text">
              {persona ? persona.name : conversation.title}
            </span>
            {persona && (
              <span className="shrink-0 rounded-full border border-sibyl-accent-2/30 px-2 py-px font-mono text-[11px] text-sibyl-accent-2">
                character
              </span>
            )}
            <EditIcon size={12} className="shrink-0 text-sibyl-muted opacity-0 transition-opacity group-hover:opacity-70" />
          </div>
          <div className="truncate text-[12.5px] text-sibyl-muted">
            {persona
              ? [persona.role, ...persona.voiceTags].filter(Boolean).join(' · ') || 'Character'
              : 'No character · click to add'}
          </div>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-2.5">
        <ModelPicker />
        <ContextMeter />
        <HeaderMenu hasOverrides={Boolean(conversation.overrides)} onFind={onFind} onThreadSettings={onThreadSettings} />
      </div>
    </div>
  )
}

/** A cast member chip — click to make them speak next; ✕ to drop from the cast. */
function CastChip({
  persona,
  isNext,
  isCurrent,
  disabled,
  hasModel,
  onSpeak,
  onRemove
}: {
  persona: Persona
  isNext: boolean
  isCurrent: boolean
  disabled: boolean
  hasModel: boolean
  onSpeak: () => void
  onRemove: () => void
}) {
  const color = persona.avatar.gradient[0]
  return (
    <div
      data-active-turn={isCurrent || undefined}
      className={`cast-chip turn-marker flex shrink-0 items-center gap-1 rounded-full border p-1 transition-colors ${
        isCurrent || isNext ? 'border-sibyl-accent/60 bg-sibyl-accent/[0.08]' : 'border-sibyl-border hover:border-sibyl-accent/40'
      }`}
    >
      <button
        onClick={onSpeak}
        disabled={disabled || !hasModel}
        title={`${persona.name} speaks next`}
        aria-label={`Have ${persona.name} speak next`}
        aria-current={isCurrent || undefined}
        className="no-drag flex items-center gap-1.5 rounded-full disabled:cursor-not-allowed"
      >
        <Avatar avatar={persona.avatar} size={24} glow={false} ring={isNext ? color : undefined} />
        <span className="max-w-[105px] truncate text-[12px] font-semibold text-sibyl-text">
          {persona.name}
        </span>
      </button>
      <button
        onClick={onRemove}
        disabled={disabled}
        title="Remove from scene"
        aria-label={`Remove ${persona.name} from scene`}
        className="no-drag flex h-6 w-6 items-center justify-center rounded-full text-sibyl-muted hover:bg-sibyl-surface hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <XIcon size={12} />
      </button>
    </div>
  )
}

/** Dropdown to add another persona to the cast. */
function AddCastMenu({ conversation, disabled }: { conversation: Conversation; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const personas = useStore((s) => s.settings?.personas ?? [])
  const available = personas.filter((p) => !conversation.cast?.includes(p.id))

  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  const close = (): void => {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div
      ref={ref}
      className="relative shrink-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <button
        ref={trigger}
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        title="Add a character"
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? menuId : undefined}
        className="btn-surface no-drag h-8 shrink-0 px-2"
      >
        <PlusIcon size={15} /> Add character
      </button>
      {open && !disabled && (
        <div id={menuId} className="absolute right-0 top-10 z-30 max-h-72 w-56 animate-fade-in overflow-y-auto rounded-lg border border-sibyl-border bg-sibyl-surface p-1 shadow-2xl">
          {available.length === 0 ? (
            <div className="px-2.5 py-3 text-center text-[12px] text-sibyl-muted">
              Every character is already in the cast.
            </div>
          ) : (
            available.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  actions.addCastMember(p.id)
                  close()
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-sibyl-surface-2"
              >
                <Avatar avatar={p.avatar} size={26} glow={false} />
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12.5px] font-semibold text-sibyl-text">{p.name}</div>
                  {p.role && <div className="truncate text-[11px] text-sibyl-muted">{p.role}</div>}
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/** Header strip for a scene: the cast, transport (play/step), and the controls. */
function SceneStrip({
  conversation,
  activeSpeakerId,
  onFind,
  onThreadSettings
}: {
  conversation: Conversation
  activeSpeakerId?: string
  onFind: () => void
  onThreadSettings: () => void
}) {
  const personas = useStore((s) => s.settings?.personas ?? [])
  const run = useStore((s) => (s.scenePlay?.convId === conversation.id ? s.scenePlay : null))
  const playing = run?.status === 'running'
  const busy = useStore((s) => rendererTurnIsBusy(s.turnOperation))
  const hasModel = useStore((s) => Boolean(s.engine.modelId) && s.engine.state !== 'loading')
  const [clock, setClock] = useState(Date.now())
  const cast = sceneCast(conversation, personas)
  const nextId = nextSpeakerId(conversation, personas)
  const nextName = cast.find((c) => c.id === nextId)?.name
  const elapsedSeconds = run ? Math.max(0, Math.round((clock - run.startedAt) / 1_000)) : 0
  const deadlineSeconds = run ? Math.round((run.deadlineAt - run.startedAt) / 1_000) : 0
  const runLabel = sceneRunStopLabel(run?.stopReason)
  const runConvId = run?.convId
  const runStartedAt = run?.startedAt
  const runStatus = run?.status

  useEffect(() => {
    setClock(Date.now())
    if (!runConvId || runStatus !== 'running') return
    const timer = setInterval(() => setClock(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [runConvId, runStartedAt, runStatus])

  return (
    <div className="conversation-header shrink-0 border-b border-sibyl-border/60">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-[1_1_21rem] items-center gap-2" role="group" aria-label="Scene cast">
          <UsersIcon size={16} className="shrink-0 text-sibyl-accent-2" />
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto p-1">
            {cast.map((p) => (
              <CastChip
                key={p.id}
                persona={p}
                isNext={p.id === nextId && !playing && !busy}
                isCurrent={p.id === activeSpeakerId}
                disabled={busy || playing}
                hasModel={hasModel}
                onSpeak={() => void actions.advanceScene(p.id)}
                onRemove={() => actions.removeCastMember(p.id)}
              />
            ))}
          </div>
          <AddCastMenu key={conversation.id} conversation={conversation} disabled={busy || playing} />
        </div>

        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2.5">
          <div className="flex items-center gap-1.5" role="group" aria-label="Scene playback">
            {run?.status === 'narration-error' ? (
              <>
                <button
                  onClick={() => actions.retrySceneNarration()}
                  className="btn-surface no-drag h-8 px-2.5 text-[12px]"
                  title="Retry the failed narration without regenerating this beat"
                >
                  <RefreshIcon size={13} /> Retry narration
                </button>
                <button
                  onClick={() => actions.continueSceneMuted()}
                  className="btn-ghost no-drag h-8 px-2.5 text-[12px]"
                  title="Continue this run without speech"
                >
                  <SpeakerIcon size={13} /> Continue muted
                </button>
              </>
            ) : (
              <button
                onClick={() => actions.toggleScenePlay()}
                disabled={!hasModel || cast.length < 2 || (busy && !playing && run?.status !== 'paused')}
                className={`no-drag flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-semibold transition-colors disabled:opacity-40 ${
                  playing
                    ? 'bg-sibyl-accent/15 text-sibyl-accent'
                    : 'btn-surface'
                }`}
                title={playing ? 'Pause after the current beat or narration' : 'Run six bounded scene beats'}
              >
                {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                {run?.pauseAfterCurrent
                  ? 'Pausing…'
                  : playing
                    ? 'Pause'
                    : run?.status === 'paused'
                      ? 'Resume'
                      : run?.status === 'stopped'
                        ? 'Continue +6'
                        : 'Play 6'}
              </button>
            )}
            {run && run.status !== 'stopped' && (
              <button
                onClick={() => actions.stopScenePlay('manual-stop', true)}
                className="btn-ghost no-drag h-8 w-8 p-0"
                title="Stop this run and abort the active scene operation"
              >
                <StopIcon size={14} />
              </button>
            )}
            <button
              onClick={() => void actions.advanceScene()}
              disabled={!hasModel || busy || playing || run?.status === 'narration-error' || cast.length < 2}
              className="btn-ghost no-drag h-8 w-8 p-0 disabled:opacity-40"
              title={nextName ? `Advance — ${nextName} speaks next` : 'Advance one beat'}
            >
              <StepForwardIcon size={15} />
            </button>
          </div>

          <div className="flex items-center gap-2.5 border-l border-sibyl-border/60 pl-2.5">
            <ModelPicker compact />
            <ContextMeter />
            <HeaderMenu hasOverrides={Boolean(conversation.overrides)} onFind={onFind} onThreadSettings={onThreadSettings} />
          </div>
        </div>
      </div>
      {run && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-t border-sibyl-border/40 bg-sibyl-surface/30 px-4 py-1.5 text-[10.5px] text-sibyl-muted">
          <span className={runLabel && !playing ? 'text-amber-300' : ''}>
            {run.narrationError ||
              runLabel ||
              run.lastDirectorIntent ||
              (run.lastDirectorFallback
                ? `Director fallback: ${run.lastDirectorFallback}`
                : 'Bounded scene run in progress')}
          </span>
          <span className="font-mono">
            {run.remainingBeats} beats remaining · {elapsedSeconds}s/{deadlineSeconds}s ·{' '}
            {formatTokens(run.completionTokensUsed)}/{formatTokens(run.completionTokenBudget)} completion tokens
            {conversation.director?.enabled &&
              ` · ${formatTokens(run.directorTokensUsed)}/${formatTokens(run.directorTokenBudget)} director tokens`}
          </span>
        </div>
      )}
    </div>
  )
}

export function ChatView() {
  const conversation = useStore((s) => s.conversations.find((c) => c.id === s.activeConversationId))
  const hasModel = useStore((s) => Boolean(s.engine.modelId) && s.engine.state !== 'loading')
  const unsaved = useStore((s) =>
    conversation ? s.unsavedConversationIds.includes(conversation.id) : false
  )
  const personas = useStore((s) => s.settings?.personas ?? [])
  const pickerOpen = useStore((s) => s.personaPickerOpen)
  const hasConversations = useStore((s) => s.conversations.length > 0)
  const turn = useStore((s) => s.turnOperation)
  const scrollRef = useRef<HTMLDivElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [personaEditorOpen, setPersonaEditorOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findIdx, setFindIdx] = useState(0)
  const [expandedSummary, setExpandedSummary] = useState<string | null>(null)
  const messages = conversation?.messages ?? []
  const lastLen = messages[messages.length - 1]?.content.length ?? 0
  const activeMessage = turn.messageId && turn.conversationId === conversation?.id && rendererTurnIsBusy(turn)
    ? messages.find((message) => message.id === turn.messageId && message.role === 'assistant')
    : undefined

  const persona = conversation
    ? resolveConversationPersona(conversation, conversation.personaId, personas)
    : null
  const speaker = persona ? persona.name.split(/\s+/)[0] : 'Sibyl'
  const scene = isScene(conversation)
  // O(1) per-beat speaker lookup instead of a linear scan per message per render
  // (ChatView re-renders on every streamed token).
  const personaById = useMemo(() => {
    const map = new Map(personas.map((p) => [p.id, p]))
    for (const snapshot of conversation?.castSnapshots ?? []) {
      map.set(snapshot.sourcePersonaId, snapshot.persona)
    }
    return map
  }, [personas, conversation?.castSnapshots])

  // The picker takes over the column when explicitly opened, or when there's no
  // active thread to show.
  const showPicker = pickerOpen || !conversation

  // Keep the view pinned to the latest content while streaming.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200
    if (nearBottom) el.scrollTo({ top: el.scrollHeight, behavior: 'instant' })
  }, [messages.length, lastLen])

  const visible = messages.filter((m) => m.role !== 'system')
  const through = conversation?.compaction?.throughMessageId
  const foldedThroughIdx = through ? visible.findIndex((m) => m.id === through) : -1

  const fq = findQuery.trim().toLowerCase()
  const matchIds = fq ? visible.filter((m) => m.content.toLowerCase().includes(fq)).map((m) => m.id) : []
  const safeIdx = matchIds.length ? Math.min(findIdx, matchIds.length - 1) : 0
  const currentMatchId = matchIds[safeIdx] ?? null
  const fullSummary = foldedThroughIdx >= 0 && conversation?.compaction?.summaryOnly
    ? conversation.compaction
    : null
  const summaryKey = conversation && fullSummary ? `${conversation.id}:${fullSummary.compactedAt}` : null
  const findingEarlierMessage = Boolean(findOpen && currentMatchId &&
    visible.slice(0, foldedThroughIdx + 1).some((message) => message.id === currentMatchId))
  const showEarlierMessages = !fullSummary || expandedSummary === summaryKey || findingEarlierMessage
  const firstVisibleIdx = showEarlierMessages ? 0 : foldedThroughIdx + 1
  const summaryCard = fullSummary && (
    <section aria-label="Conversation summary" className="rounded-lg border border-sibyl-border bg-sibyl-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-sibyl-text">Conversation summary</h2>
        <button
          className="btn-ghost px-2 py-1 text-xs"
          aria-expanded={showEarlierMessages}
          disabled={findingEarlierMessage}
          onClick={() => setExpandedSummary(showEarlierMessages ? null : summaryKey)}
        >
          {showEarlierMessages ? 'Hide earlier messages' : `Show earlier messages (${fullSummary.foldedCount})`}
        </button>
      </div>
      <p className="mt-2 break-words text-[14px] leading-relaxed text-sibyl-secondary">{fullSummary.summary}</p>
    </section>
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault()
        setFindOpen(true)
        setTimeout(() => findInputRef.current?.focus(), 0)
      } else if (e.key === 'Escape' && findOpen) {
        setFindOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [findOpen])

  useEffect(() => {
    if (!findOpen || !currentMatchId) return
    document.getElementById(`msg-${currentMatchId}`)?.scrollIntoView({ block: 'center' })
  }, [findOpen, currentMatchId])

  const stepMatch = (dir: number): void => {
    if (!matchIds.length) return
    setFindIdx((i) => (Math.min(i, matchIds.length - 1) + dir + matchIds.length) % matchIds.length)
  }

  return (
    <div className="flex min-h-0 flex-1">
      <ConversationList />
      <div className="flex min-w-0 flex-1 flex-col">
        {showPicker ? (
          <PersonaPicker canCancel={hasConversations} />
        ) : (
          <>
            {scene ? (
              <SceneStrip
                conversation={conversation!}
                activeSpeakerId={activeMessage?.speakerId}
                onFind={() => {
                  setFindOpen(true)
                  setTimeout(() => findInputRef.current?.focus(), 0)
                }}
                onThreadSettings={() => setSettingsOpen(true)}
              />
            ) : (
              <PersonaStrip
                conversation={conversation!}
                persona={persona}
                onEditPersona={() => setPersonaEditorOpen(true)}
                onFind={() => {
                  setFindOpen(true)
                  setTimeout(() => findInputRef.current?.focus(), 0)
                }}
                onThreadSettings={() => setSettingsOpen(true)}
              />
            )}

            {unsaved && (
              <div className="shrink-0 border-b border-amber-400/25 bg-amber-400/10 px-4 py-1.5 text-center text-[11.5px] text-amber-200">
                Changes are only in memory because the conversation could not be saved.
              </div>
            )}

            {findOpen && (
              <div className="flex shrink-0 items-center gap-2 border-b border-sibyl-border/60 bg-sibyl-surface/40 px-4 py-2">
                <SearchIcon size={14} className="shrink-0 text-sibyl-muted" />
                <input
                  ref={findInputRef}
                  value={findQuery}
                  onChange={(e) => {
                    setFindQuery(e.target.value)
                    setFindIdx(0)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      stepMatch(e.shiftKey ? -1 : 1)
                    } else if (e.key === 'Escape') {
                      setFindOpen(false)
                    }
                  }}
                  placeholder="Find in conversation…"
                  className="input h-7 flex-1 text-[12.5px]"
                />
                <span className="shrink-0 font-mono text-[11.5px] text-sibyl-muted">
                  {matchIds.length ? `${safeIdx + 1}/${matchIds.length}` : '0/0'}
                </span>
                <button onClick={() => stepMatch(-1)} disabled={!matchIds.length} className="btn-ghost h-7 w-7 p-0 disabled:opacity-40" title="Previous match (Shift+Enter)">
                  <ChevronRight size={15} className="-rotate-90" />
                </button>
                <button onClick={() => stepMatch(1)} disabled={!matchIds.length} className="btn-ghost h-7 w-7 p-0 disabled:opacity-40" title="Next match (Enter)">
                  <ChevronRight size={15} className="rotate-90" />
                </button>
                <button onClick={() => setFindOpen(false)} className="btn-ghost h-7 w-7 p-0" title="Close">
                  <XIcon size={15} />
                </button>
              </div>
            )}

            {visible.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                <p className="max-w-md text-[14px] leading-relaxed text-sibyl-muted">
                  {scene
                    ? hasModel
                      ? 'Watch the scene unfold with Play, advance one beat, or join in below.'
                      : 'Your cast is ready. Draft a line or director note while you set up a model.'
                    : persona
                      ? `Write the first beat with ${persona.name} below.`
                    : 'Write below to begin a private, on-device conversation.'}
                </p>
              </div>
            ) : (
              <div ref={scrollRef} className="conversation-transcript flex-1 overflow-y-auto">
                <OverflowBanner />
                <div className="mx-auto flex max-w-[680px] flex-col gap-[26px] px-7 py-7">
                  {scene
                    ? conversation!.scenePremise && <SceneDivider caption={conversation!.scenePremise} />
                    : persona && persona.role && <SceneDivider caption={persona.role} />}
                  {summaryCard}
                  {visible.slice(firstVisibleIdx).map((m, index) => {
                    const i = firstVisibleIdx + index
                    // In a scene each beat attributes its own speaker; otherwise the
                    // single persona (or "Sibyl") labels every assistant turn.
                    const beatPersona = scene && m.speakerId ? (personaById.get(m.speakerId) ?? null) : null
                    const beatSpeaker = scene ? (m.speakerName ?? beatPersona?.name ?? 'Character') : speaker
                    return (
                      <div key={m.id} className="contents">
                        <div id={`msg-${m.id}`} className={foldedThroughIdx >= 0 && i <= foldedThroughIdx ? 'opacity-45' : ''}>
                          <Message
                            message={m}
                            active={m === activeMessage}
                            streaming={m === activeMessage && turn.phase === 'generating'}
                            isLast={i === visible.length - 1}
                            highlighted={m.id === currentMatchId}
                            speaker={beatSpeaker}
                            avatar={scene ? beatPersona?.avatar : undefined}
                          />
                        </div>
                        {i === foldedThroughIdx && !fullSummary && <CompactionDivider conversation={conversation!} />}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            <CompactionStatus />
            {conversation && <Composer key={conversation.id} conversation={conversation} />}
          </>
        )}
      </div>

      {settingsOpen && conversation && (
        <ConversationSettingsDrawer
          key={conversation.id}
          conversation={conversation}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {personaEditorOpen && conversation && (
        <PersonaEditor
          key={conversation.personaId ?? 'new'}
          initialPersonaId={conversation.personaId ?? null}
          conversationId={conversation.id}
          onClose={() => setPersonaEditorOpen(false)}
        />
      )}
    </div>
  )
}
