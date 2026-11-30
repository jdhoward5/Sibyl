import { useEffect, useId, useRef, useState } from 'react'
import { actions, useStore } from '../../store'
import { formatBytes } from '@shared/format'
import { BoxIcon, ChevronRight, CheckIcon } from '../../lib/icons'

export function ModelPicker({ compact = false }: { compact?: boolean }) {
  const models = useStore((s) => s.installedModels)
  const engine = useStore((s) => s.engine)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const pickerId = useId()

  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  const loaded = models.find((m) => m.id === engine.modelId)
  const loading = engine.state === 'loading'
  if (models.length === 0) return null
  const label = loaded ? `Change model (${loaded.filename})` : 'Select a model'

  return (
    <div
      ref={ref}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <button
        ref={trigger}
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? pickerId : undefined}
        title={label}
        className={compact ? 'btn-surface h-8 w-8 p-0' : 'btn-surface h-9 max-w-[220px]'}
      >
        <BoxIcon size={15} className="text-sibyl-accent" />
        {!compact && (
          <>
            <span className="truncate">{loaded ? loaded.filename.replace(/\.gguf$/i, '') : label}</span>
            <ChevronRight size={14} className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
          </>
        )}
      </button>

      {open && (
        <div id={pickerId} className="absolute right-0 top-11 z-30 max-h-[60vh] w-[340px] max-w-[80vw] animate-fade-in overflow-y-auto rounded-xl border border-sibyl-border bg-sibyl-surface p-1.5 shadow-2xl">
          {models.map((m) => {
            const isLoaded = m.id === engine.modelId
            return (
              <button
                key={m.id}
                disabled={loading}
                onClick={() => {
                  setOpen(false)
                  trigger.current?.focus()
                  if (!isLoaded) void actions.loadModel(m.id)
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  isLoaded ? 'bg-sibyl-surface-2' : 'hover:bg-sibyl-surface-2'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-sibyl-text">
                    {m.filename.replace(/\.gguf$/i, '')}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-sibyl-muted">
                    <span className="truncate">{m.repoId}</span>
                    {m.quant && <span className="chip">{m.quant}</span>}
                    <span>{formatBytes(m.sizeBytes)}</span>
                  </div>
                </div>
                {isLoaded && <CheckIcon size={16} className="shrink-0 text-sibyl-accent" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
