import { useRef, useEffect } from 'react'
import { actions, EMPTY_COMPOSER_DRAFT, getState, useStore } from '../../store'
import { estimateTokens, formatTokens } from '@shared/context'
import { isScene } from '@shared/scene'
import type { Conversation, DirectionScope } from '@shared/types'
import { rendererTurnIsBusy } from '@shared/turn'
import { SendIcon, StopIcon, MegaphoneIcon, SpeakerIcon } from '../../lib/icons'

export function Composer({ conversation }: { conversation: Conversation }) {
  const id = conversation.id
  const { text, mode, directionScope, directionTarget } = useStore(
    (s) => s.composerDrafts.get(id) ?? EMPTY_COMPOSER_DRAFT
  )
  const ref = useRef<HTMLTextAreaElement>(null)
  const turnOperation = useStore((s) => s.turnOperation)
  const busy = rendererTurnIsBusy(turnOperation)
  const stopping = turnOperation.phase === 'stopping'
  const generating = turnOperation.phase === 'generating' || stopping
  const hasModel = useStore((s) => Boolean(s.engine.modelId))
  const loadingModel = useStore((s) => s.engine.state === 'loading')
  const scene = isScene(conversation)
  const personas = useStore((s) => s.settings?.personas ?? [])
  const cast = scene
    ? (conversation.cast ?? []).map((personaId) => ({
        id: personaId,
        name:
          conversation.castSnapshots?.find((snapshot) => snapshot.sourcePersonaId === personaId)?.persona.name ??
          personas.find((persona) => persona.id === personaId)?.name ??
          personaId
      }))
    : []
  const directing = scene && mode === 'direct'
  const needsTarget = directing && directionTarget !== 'cast' && !cast.some((persona) => persona.id === directionTarget)
  const canSubmit = hasModel && !loadingModel && !needsTarget

  // Auto-grow the textarea up to a cap.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [text])

  const submit = async (): Promise<void> => {
    const submitted = text
    if (busy || !canSubmit || !submitted.trim() || getState().activeConversationId !== id) return
    let accepted: boolean
    if (scene) {
      accepted =
        mode === 'direct'
          ? await actions.sceneDirect(submitted, {
              scope: directionScope,
              target:
                directionTarget === 'cast'
                  ? { kind: 'cast' }
                  : { kind: 'speaker', speakerId: directionTarget }
            })
          : await actions.sceneSpeak(submitted)
    } else {
      accepted = await actions.sendMessage(submitted)
    }
    if (accepted) {
      actions.clearSubmittedComposerDraft(id, submitted)
    }
  }

  const placeholder = scene
    ? directing
      ? 'Direct the scene (e.g. “raise the tension”)…'
      : 'Speak as your character…'
    : 'Write a message…'

  return (
    <div className="shrink-0 px-4 pb-4 pt-2">
      <div className="mx-auto max-w-3xl">
        {(!hasModel || loadingModel) && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-sibyl-border bg-sibyl-surface px-3 py-2">
            <p role="status" className="text-[12.5px] text-sibyl-secondary">
              {loadingModel
                ? 'Loading the model… You can keep drafting.'
                : 'Load a local model to generate a reply. You can start drafting now.'}
            </p>
            {!loadingModel && (
              <button onClick={() => actions.openModelSetup(id)} className="btn-primary h-8 shrink-0">
                Set up a model
              </button>
            )}
          </div>
        )}
        {scene && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-0.5 rounded-lg border border-sibyl-border bg-sibyl-surface p-0.5">
              <button
                onClick={() => actions.updateComposerDraft(id, { mode: 'speak' })}
                aria-pressed={mode === 'speak'}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                  mode === 'speak' ? 'bg-sibyl-accent-2/15 text-sibyl-accent-2' : 'text-sibyl-muted hover:text-sibyl-text'
                }`}
                title="Join the scene as your own character"
              >
                <SpeakerIcon size={13} /> Speak
              </button>
              <button
                onClick={() => actions.updateComposerDraft(id, { mode: 'direct' })}
                aria-pressed={mode === 'direct'}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                  mode === 'direct' ? 'bg-sibyl-accent/15 text-sibyl-accent' : 'text-sibyl-muted hover:text-sibyl-text'
                }`}
                title="Steer the scene out-of-character"
              >
                <MegaphoneIcon size={13} /> Direct
              </button>
            </div>
            <span className="text-[11px] text-sibyl-muted">
              {mode === 'direct'
                ? 'Out-of-character note that steers the next beats.'
                : 'Your line, then a character responds.'}
            </span>
            {mode === 'direct' && (
              <>
                <select
                  value={directionScope}
                  onChange={(e) => actions.updateComposerDraft(id, { directionScope: e.target.value as DirectionScope })}
                  className="input h-7 w-auto py-0 text-[11px]"
                  aria-label="Direction lifetime"
                >
                  <option value="next-beat">Next beat</option>
                  <option value="until-resolved">Until resolved</option>
                  <option value="persistent">Persistent</option>
                  <option value="scene-metadata">Scene metadata</option>
                </select>
                <select
                  value={directionTarget}
                  onChange={(e) => actions.updateComposerDraft(id, { directionTarget: e.target.value })}
                  className="input h-7 w-auto py-0 text-[11px]"
                  aria-label="Direction target"
                  aria-invalid={needsTarget || undefined}
                >
                  {needsTarget && <option value={directionTarget} disabled>Character removed. Choose a target.</option>}
                  <option value="cast">Whole cast</option>
                  {cast.map((persona) => (
                    <option key={persona.id} value={persona.id}>{persona.name}</option>
                  ))}
                </select>
              </>
            )}
          </div>
        )}
        <div className="conversation-composer flex items-end gap-2 rounded-2xl border border-sibyl-border bg-sibyl-surface p-2 shadow-xl transition-colors focus-within:border-sibyl-accent/60">
          <textarea
            ref={ref}
            value={text}
            onChange={(e) => actions.updateComposerDraft(id, { text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && canSubmit) {
                e.preventDefault()
                void submit()
              }
            }}
            rows={1}
            aria-label={directing ? 'Director note' : 'Message'}
            placeholder={placeholder}
            className="no-drag selectable min-w-0 max-h-[220px] flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] text-sibyl-text placeholder:text-sibyl-muted outline-none"
          />
          {generating ? (
            <button
              onClick={() => actions.abortGeneration()}
              disabled={stopping}
              className="btn-surface h-10 w-10 shrink-0 p-0 disabled:opacity-40"
              title={stopping ? 'Stopping…' : 'Stop'}
            >
              <StopIcon size={18} />
            </button>
          ) : (
            <button
              onClick={() => void submit()}
              disabled={busy || !canSubmit || !text.trim()}
              className={`h-10 w-10 shrink-0 p-0 ${scene && mode === 'direct' ? 'btn-surface' : 'btn-primary'}`}
              title={scene ? (mode === 'direct' ? 'Add director note' : 'Speak') : 'Send'}
            >
              {scene && mode === 'direct' ? <MegaphoneIcon size={18} /> : <SendIcon size={18} />}
            </button>
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-center gap-2 text-[10.5px] text-sibyl-muted">
          <span>Runs entirely on your machine. Sibyl never sends your conversations anywhere.</span>
          {text.trim() && (
            <span className="font-mono text-sibyl-muted/60">· ~{formatTokens(estimateTokens(text))} tokens</span>
          )}
        </div>
      </div>
    </div>
  )
}
