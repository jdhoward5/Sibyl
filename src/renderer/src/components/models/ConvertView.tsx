import { useEffect, useState } from 'react'
import { conversionOptions, precisions, type ConversionState, type Precision } from '@shared/conversion'
import type { Result } from '@shared/types'
import { formatBytes } from '@shared/format'
import { CheckIcon, FolderIcon, LayersIcon } from '../../lib/icons'
import { useModelFit } from '../../lib/useModelFit'
import { actions } from '../../store'

export function ConvertView({ onInstalled }: { onInstalled: () => void }) {
  const api = window.sibyl.conversion
  const [state, setState] = useState<ConversionState>()
  const [repo, setRepo] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState('')
  const [choice, setChoice] = useState<{ id?: string; precision: Precision }>()
  const [editing, setEditing] = useState(false)
  const { parameters } = useModelFit()

  useEffect(() => {
    void actions.refreshHardware()
    let initial = true
    const unsubscribe = api.onChange(next => {
      initial = false
      setState(next)
      setEditing(false)
    })
    void api.status().then(res => {
      if (initial && res.data) setState(res.data)
      if (!res.ok) setError(res.error || 'Could not check conversion status.')
    })
    return () => { initial = false; unsubscribe() }
  }, [api])

  async function request(label: string, operation: () => Promise<Result<void>>) {
    setError('')
    setPending(label)
    try {
      const res = await operation()
      if (!res.ok) setError(res.error || 'Operation failed. Try again.')
    } catch {
      setError('Could not reach the converter. Try again.')
    } finally {
      setPending('')
    }
  }

  const source = editing ? undefined : state?.source
  const plan = source && conversionOptions(source, parameters)
  const active = !!state?.active
  const selected = (choice && (!choice.id || choice.id === source?.id) ? choice.precision : undefined)
    ?? state?.precision ?? plan?.recommended ?? 'Q5_K_M'
  const option = plan?.options.find(p => p.id === selected)
  const done = state?.result && state.precision === selected && source ? state.result : undefined
  const install = state?.tools === 'none' || (source?.kind !== 'gguf' && state?.tools !== 'complete')
  const budget = parameters?.resources
  const memory = parameters?.gpuEnabled && budget?.vramTotalBytes
    ? formatBytes(budget.vramTotalBytes) + (budget.unifiedMemory ? ' shared' : ' VRAM')
    : budget ? formatBytes(budget.systemMemoryTotalBytes) + ' RAM' : null

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[920px] px-8 py-6 text-[13px] text-sibyl-secondary">
        <section aria-label="Model source" className="border-b border-sibyl-border pb-5">
          {source ? (
            <div className="flex items-center gap-4">
              <div className="sigil-frame h-10 w-10"><LayersIcon size={21} /></div>
              <div className="min-w-0 flex-1">
                <h2 className="break-all text-[15px] font-semibold text-sibyl-text">{source.name}</h2>
                <p className="mt-1 text-sibyl-muted">
                  {source.kind === 'hf' ? 'Hugging Face' : 'On this machine'} · {source.kind === 'gguf' ? 'GGUF' : 'SafeTensors'} · {formatBytes(source.bytes)}
                </p>
              </div>
              <button className="btn-surface" disabled={active || !!pending}
                onClick={() => { setEditing(true); setError(''); setChoice(undefined) }}>Change source</button>
            </div>
          ) : (
            <fieldset disabled={!!pending}>
              <legend className="display-title text-xl">Choose a source</legend>
              <p className="mt-1 mb-4">Start with an unquantized model. Sibyl creates a new file and keeps your original intact.</p>
              <form className="flex gap-2" onSubmit={e => {
                e.preventDefault()
                const id = repo.trim().replace(/^https:\/\/huggingface\.co\//i, '').replace(/\/$/, '')
                if (id) void request('Checking repository…', () => api.repo(id))
              }}>
                <input className="input min-w-0 flex-1 placeholder:text-sibyl-muted" aria-label="Hugging Face repository"
                  placeholder="Hugging Face URL or owner/model" value={repo} onChange={e => setRepo(e.target.value)} />
                <button className="btn-primary" disabled={!repo.trim()}>Check model</button>
              </form>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="mr-1 text-sibyl-muted">Or open</span>
                <button className="btn-surface text-[13px]" onClick={() => void request('Checking folder…', () => api.pick('folder'))}>
                  <FolderIcon size={16} /> SafeTensors folder
                </button>
                <button className="btn-surface text-[13px]" onClick={() => void request('Reading GGUF…', () => api.pick('gguf'))}>
                  <LayersIcon size={16} /> Full-precision GGUF
                </button>
                {editing && <button className="btn-ghost" onClick={() => { setEditing(false); setError(''); setChoice(undefined) }}>Back</button>}
              </div>
              {pending && <p role="status" className="mt-3">{pending}</p>}
              {error && <p role="alert" className="mt-3 text-sibyl-glow">{error}</p>}
            </fieldset>
          )}
        </section>

        <div className="mt-5 grid items-start gap-6 min-[900px]:grid-cols-[minmax(0,1fr)_278px] lg:grid-cols-[minmax(0,1fr)_294px]">
          <fieldset disabled={active || !!pending} className="min-w-0">
            <legend className="display-title text-xl">Precision</legend>
            <p className="mt-1 mb-3 text-[12px] text-sibyl-muted">
              {plan?.recommended ? 'Recommended for ' + (memory || 'a balance of size and quality') +
                (parameters ? ' at ' + parameters.contextSize.toLocaleString() + ' tokens.' : '.')
                : 'Choose how much detail to keep. Smaller files use less memory.'}
            </p>
            <div className="divide-y divide-sibyl-border/70">
              {precisions.map((p, i) => {
                const item = plan?.options[i]
                return (
                  <label key={p.id} className={`flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-3 hover:bg-sibyl-surface-2 ${selected === p.id ? 'bg-sibyl-accent/10' : ''}`}>
                    <input type="radio" name="precision" checked={selected === p.id}
                      className="h-4 w-4 shrink-0 accent-sibyl-accent"
                      onChange={() => { setChoice({ id: source?.id, precision: p.id }); setError('') }} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 text-sibyl-text">
                        <strong className="font-mono text-[13px]">{p.id}</strong>{p.label}
                        {plan?.recommended === p.id && <span className="text-[11px] font-semibold text-sibyl-glow">Recommended</span>}
                      </span>
                      <span className="mt-0.5 block text-[12px] text-sibyl-muted">{p.hint}</span>
                    </span>
                    {item && <span className="shrink-0 text-[12px] tabular-nums">{formatBytes(item.output)}</span>}
                  </label>
                )
              })}
            </div>
          </fieldset>
          <aside aria-label="Conversion summary" className="card min-w-0 p-4">
            <h2 className="display-title text-xl">{done ? 'Added to Installed' : 'GGUF output'}</h2>
            {option && source ? (
              <>
                <p className="mt-2 break-all font-mono text-xs leading-relaxed text-sibyl-glow">{option.filename}</p>
                <dl className="my-4 grid grid-cols-[1fr_auto] gap-y-2 tabular-nums">
                  {source.kind === 'hf' && !done && <><dt>Download</dt><dd>{formatBytes(source.bytes)}</dd></>}
                  <dt>{done ? 'File size' : 'Estimated file'}</dt><dd>{formatBytes(done?.sizeBytes ?? option.output)}</dd>
                  {!done && <><dt>Peak disk needed</dt><dd>{formatBytes(option.required)}</dd>
                    <dt>Free on disk</dt><dd>{formatBytes(source.freeBytes)}</dd></>}
                </dl>
                {done ? (
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-primary" onClick={onInstalled}><CheckIcon size={16} /> View library</button>
                    <button className="btn-ghost" onClick={() => actions.revealModel(done.id)}>Show file</button>
                  </div>
                ) : active ? (
                  <>
                    <div role="status" className="break-words text-sibyl-text">{state?.stage}
                      {state?.progress != null && ' · ' + Math.floor(state.progress * 100) + '%'}
                    </div>
                    <progress aria-label="Current stage" className="mt-3 w-full accent-sibyl-accent" max={1} value={state?.progress} />
                    <p className="my-2 text-xs text-sibyl-muted">You can switch tabs. Keep Sibyl open and unlocked.</p>
                    <button className="btn-surface mt-2 w-full" disabled={!!pending}
                      onClick={() => void request('Canceling…', () => api.cancel())}>{pending || 'Cancel conversion'}</button>
                  </>
                ) : (
                  <>
                    <p className="border-t border-sibyl-border pt-3 leading-relaxed text-sibyl-text">
                      {!option.space ? 'Insufficient disk space. Choose a smaller file or free up space and check again.' : option.fit?.summary}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-sibyl-muted">
                      Saves to Installed. Temporary files are removed after conversion.
                      {install && (source.kind === 'gguf'
                        ? ' First use downloads the llama.cpp quantizer.'
                        : ' First use downloads llama.cpp and isolated Python tools. Allow 3 GB extra for setup.')}
                    </p>
                    <button className="btn-primary mt-4 w-full" disabled={!!pending || !option.space}
                      onClick={() => void request('Starting…', () => api.start(source.id, selected))}>
                      {install ? 'Install tools & convert' : 'Convert to GGUF'}
                    </button>
                    {state?.stage && !state.result && <p className="mt-2" role="status">{state.stage}</p>}
                  </>
                )}
                {(error || state?.error) && <p className="mt-3 break-words text-sibyl-glow" role="alert">{error || state?.error}</p>}
              </>
            ) : (
              <div className="mt-2 space-y-3 leading-relaxed">
                <p>Choose a model to see file sizes, disk requirements and a recommendation for {memory || 'this machine'}.</p>
                <p className="border-t border-sibyl-border pt-3">For SafeTensors, include all weight shards, config.json and the tokenizer.</p>
                <p>For GGUF, use a single F32, F16 or BF16 file.</p>
                <p className="text-xs leading-relaxed text-sibyl-muted">Conversion runs locally with llama.cpp b9616. Tools download on first use. Finished models appear in Installed.</p>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}
