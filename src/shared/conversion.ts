import { estimateModelFit } from './hardwareFit'

export const precisions = [
  { id: 'Q4_K_M', bytes: 0.62, label: 'Smallest file', hint: 'Leaves more memory for longer chats.' },
  { id: 'Q5_K_M', bytes: 0.72, label: 'Balanced', hint: 'Good detail for everyday conversations.' },
  { id: 'Q6_K', bytes: 0.83, label: 'High fidelity', hint: 'Preserves more detail at a larger size.' },
  { id: 'Q8_0', bytes: 1.07, label: 'Near original', hint: 'Uses about half the space of 16-bit weights.' },
  { id: 'BF16', bytes: 2, label: '16-bit bfloat', hint: 'Keeps the range of BF16 source weights.' },
  { id: 'F16', bytes: 2, label: '16-bit float', hint: 'For FP16 sources. Large BF16 values may overflow.' }
] as const

export type Precision = typeof precisions[number]['id']
export type SourceKind = 'hf' | 'folder' | 'gguf'
export interface ConversionSource {
  id: string
  kind: SourceKind
  name: string
  parameters: number
  bytes: number
  freeBytes: number
  outputBase: string
}

export interface ConversionState {
  source?: ConversionSource
  tools: 'none' | 'quantizer' | 'complete'
  active: boolean
  stage?: string
  progress?: number
  precision?: Precision
  error?: string
  result?: { id: string; filename: string; sizeBytes: number }
}

export function parsePrecision(value: unknown): Precision {
  const precision = precisions.find(p => p.id === value)
  if (!precision) throw new Error('Unknown GGUF precision.')
  return precision.id
}

export function conversionSizes(source: ConversionSource, precision: Precision) {
  const bytes = precisions.find(p => p.id === precision)!.bytes
  const output = Math.ceil(source.parameters * bytes)
  const intermediate = source.kind !== 'gguf' && bytes < 2 ? source.parameters * 2 : 0
  const download = source.kind === 'hf' ? source.bytes : 0
  // Mixed tensors, alignment and vocabulary can increase the final file size.
  const required = Math.ceil((output + intermediate) * 1.08 + download + 128 * 1024 ** 2)
  return { output, required, filename: source.outputBase + '-' + precision + '.gguf' }
}

type FitParams = Pick<Parameters<typeof estimateModelFit>[0], 'resources' | 'contextSize' | 'gpuLayers' | 'gpuEnabled'>

export function conversionOptions(source: ConversionSource, hardware: FitParams | null) {
  const options = precisions.map(p => {
    const sizes = conversionSizes(source, p.id)
    const fit = hardware && estimateModelFit({
      ...hardware, memoryMode: 'capacity',
      model: { sizeBytes: sizes.output, paramLabel: (source.parameters / 1e9).toFixed(3) + 'B' }
    })
    return { ...p, ...sizes, fit, space: sizes.required <= source.freeBytes }
  })
  const candidates = options.filter(o => o.bytes < 2 && o.space && o.fit?.severity !== 'infeasible')
  // Prefer Q5 for daily use. Spend spare memory on Q6/Q8 only with ample headroom.
  const best = candidates.filter(o => o.fit?.severity === 'comfortable').at(-1)
    ?? candidates.find(o => o.id === 'Q5_K_M' && !o.fit?.usesCpuOffload)
    ?? candidates[0]
  return { options, recommended: best?.id }
}
