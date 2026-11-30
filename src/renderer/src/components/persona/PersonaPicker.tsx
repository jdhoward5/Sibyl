import { useState } from 'react'
import { actions, useStore } from '../../store'
import { PersonaCard } from './PersonaCard'
import { PersonaEditor } from './PersonaEditor'
import { PlusIcon, ChevronRight, ChatIcon, UsersIcon } from '../../lib/icons'

type Mode = 'thread' | 'scene'

const modes = [
  { value: 'thread', Icon: ChatIcon, label: 'One character' },
  { value: 'scene', Icon: UsersIcon, label: 'Ensemble scene' }
] as const

/**
 * The new-conversation picker shown over the chat column. Two modes:
 *  - Thread: pick one saved persona (or blank) to write a solo conversation.
 *  - Scene: pick a cast of ≥2 personas who roleplay with each other while you
 *    watch, join in, or direct.
 */
export function PersonaPicker({ canCancel }: { canCancel: boolean }) {
  const personas = useStore((s) => s.settings?.personas ?? [])
  const [mode, setMode] = useState<Mode>('thread')
  // Thread: `undefined` = nothing chosen, `null` = explicitly blank.
  const [selected, setSelected] = useState<string | null | undefined>(personas[0]?.id)
  // Scene: the chosen cast (persona ids), premise and the human's own character.
  const [cast, setCast] = useState<string[]>([])
  const [premise, setPremise] = useState('')
  const [playName, setPlayName] = useState('')
  const [playDesc, setPlayDesc] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)

  const chosen = personas.find((p) => p.id === selected) ?? null

  const startThread = (personaId: string | null): void => {
    actions.newConversation(personaId ?? undefined)
    actions.closePersonaPicker()
  }
  const startScene = (): void => {
    if (cast.length < 2) return
    actions.newScene(cast, {
      premise: premise.trim() || undefined,
      userCharacter:
        playName.trim() || playDesc.trim() ? { name: playName.trim(), description: playDesc.trim() } : undefined
    })
    actions.closePersonaPicker()
  }
  const toggleCast = (id: string): void =>
    setCast((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))

  return (
    <div className="persona-picker flex-1 overflow-y-auto">
      <div className="persona-picker-content mx-auto max-w-[760px] px-8 pb-12 pt-14">
        <div className="persona-picker-choices">
          <div className="persona-picker-intro">
            <h2 className="display-title mb-4 text-[30px]">
              {mode === 'scene' ? 'Cast an ensemble scene' : 'Who enters the studio?'}
            </h2>

            <div role="group" aria-label="Conversation type" className="mb-6 inline-flex flex-wrap items-center gap-1 rounded-xl border border-sibyl-border bg-sibyl-surface p-1">
              {modes.map(({ value, Icon, label }) => (
                <button
                  key={value}
                  onClick={() => setMode(value)}
                  aria-pressed={mode === value}
                  className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-semibold transition-colors ${
                    mode === value ? 'bg-sibyl-accent/15 text-sibyl-accent' : 'text-sibyl-muted hover:text-sibyl-text'
                  }`}
                >
                  <Icon size={15} /> {label}
                </button>
              ))}
            </div>

            <p className="mb-7 text-[14.5px] leading-relaxed text-sibyl-muted">
              {mode === 'scene'
                ? 'Pick two or more characters. They’ll converse with each other — watch it play out, jump in as your own character, or step in to direct.'
                : 'Choose a character and begin a private conversation, or open a blank page.'}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {personas.map((p) =>
              mode === 'scene' ? (
                <PersonaCard key={p.id} persona={p} selected={cast.includes(p.id)} onClick={() => toggleCast(p.id)} />
              ) : (
                <PersonaCard key={p.id} persona={p} selected={selected === p.id} onClick={() => setSelected(p.id)} />
              )
            )}

            {/* Blank thread (solo only) */}
            {mode === 'thread' && (
              <button
                onClick={() => setSelected(null)}
                aria-pressed={selected === null}
                className={`flex items-center gap-3 rounded-lg border bg-sibyl-surface p-4 text-left transition-colors ${
                  selected === null ? 'border-sibyl-accent/60 ring-[3px] ring-sibyl-accent/10' : 'border-sibyl-border hover:border-sibyl-accent/40'
                }`}
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-dashed border-sibyl-border text-sibyl-muted">
                  <PlusIcon size={18} />
                </div>
                <div>
                  <div className="text-[14px] font-semibold text-sibyl-text">Blank conversation</div>
                  <div className="text-[12px] text-sibyl-muted">No character · global brief</div>
                </div>
              </button>
            )}

            {/* New persona */}
            <button
              onClick={() => setEditorOpen(true)}
              className="flex items-center gap-3 rounded-lg border border-dashed border-sibyl-accent/40 bg-sibyl-accent/[0.04] p-4 text-left transition-colors hover:bg-sibyl-accent/10"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sibyl-accent/15 text-sibyl-accent">
                <PlusIcon size={18} />
              </div>
              <div>
                <div className="text-[14px] font-semibold text-sibyl-accent">New character</div>
                <div className="text-[12px] text-sibyl-muted">Shape one from scratch</div>
              </div>
            </button>
          </div>

          {mode === 'scene' && (
            <details className="mt-4 rounded-lg border border-sibyl-border px-3 py-2.5">
              <summary className="cursor-pointer text-[13px] font-medium text-sibyl-text">
                Add a premise or your own character (optional)
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-3">
                <label className="grid gap-1.5 text-[13px] text-sibyl-secondary">
                  Premise
                  <textarea
                    value={premise}
                    onChange={(e) => setPremise(e.target.value)}
                    rows={2}
                    placeholder="Where does the scene begin?"
                    className="input w-full text-[13.5px]"
                  />
                </label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                  <label className="grid gap-1.5 text-[13px] text-sibyl-secondary">
                    Your character’s name
                    <input value={playName} onChange={(e) => setPlayName(e.target.value)} className="input w-full" />
                  </label>
                  <label className="grid gap-1.5 text-[13px] text-sibyl-secondary">
                    Your character’s description
                    <input value={playDesc} onChange={(e) => setPlayDesc(e.target.value)} className="input w-full" />
                  </label>
                </div>
              </div>
            </details>
          )}
        </div>

        <div className="persona-picker-actions mt-6 flex flex-wrap items-center justify-end gap-2">
          {mode === 'scene' && (
            <span role="status" className="mr-auto text-[12.5px] text-sibyl-muted">
              {cast.length === 0
                ? 'Select at least two characters.'
                : cast.length === 1
                  ? 'Select one more character.'
                  : `${cast.length} characters cast.`}
            </span>
          )}
          {canCancel && (
            <button onClick={() => actions.closePersonaPicker()} className="btn-ghost px-4 py-2.5 text-[13px]">
              Cancel
            </button>
          )}
          {mode === 'scene' ? (
            <button
              onClick={startScene}
              disabled={cast.length < 2}
              className="btn-primary h-[42px] px-5 text-[14px] disabled:opacity-40"
            >
              Start scene{cast.length >= 2 ? ` · ${cast.length}` : ''}
              <ChevronRight size={16} />
            </button>
          ) : (
            <button
              onClick={() => startThread(selected === undefined ? null : selected)}
              className="btn-primary h-[42px] px-5 text-[14px]"
            >
              {chosen ? `Begin with ${chosen.name}` : 'Begin blank conversation'}
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      </div>

      {editorOpen && (
        <PersonaEditor
          onClose={() => setEditorOpen(false)}
          // Newly-saved persona becomes selectable; pre-select the freshest one after close.
        />
      )}
    </div>
  )
}
