import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { conversionSizes, type ConversionState, type Precision, type SourceKind } from '@shared/conversion'
import { getModelsDir, importLocalModel } from './store'
import { inspectCheckpoint, inspectGguf, stageCheckpoint, type Checkpoint } from './conversionSource'
import { ConversionTools, linkOrCopy, type Report } from './conversionTools'

async function freeBytes(dir: string) {
  const stats = await fs.statfs(dir)
  return stats.bavail * stats.bsize
}

export class ConversionManager {
  private input?: Checkpoint
  private controller?: AbortController
  private pending?: Promise<void>
  private state: ConversionState
  private inspecting = false
  private epoch = 0

  constructor(private tools: ConversionTools, private notify: (state: ConversionState) => void) {
    this.state = { tools: tools.status, active: false }
  }

  status() { return this.state }

  private update(next: ConversionState) {
    this.state = next
    this.notify(next)
  }

  async inspect(kind: SourceKind, location: string) {
    if (this.pending || this.inspecting) throw new Error('A conversion or inspection is already running.')
    const epoch = this.epoch
    this.inspecting = true
    try {
      const input = await inspectCheckpoint(kind, location)
      const free = await freeBytes(await getModelsDir())
      if (epoch !== this.epoch) return
      const name = kind === 'hf' ? location : path.basename(location)
      const stem = name.replace(/^converted-/i, '').replace(/\.gguf$/i, '')
        .replace(/\b(?:BF16|F16|F32)\b/gi, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/[._-]+$/, '')
      const outputBase = 'converted-' + (stem.slice(0, 100) || 'model')
      const source = { kind, name, outputBase, freeBytes: free, parameters: input.parameters, bytes: input.bytes, id: randomUUID() }
      this.input = input
      this.update({ active: false, source, tools: this.tools.status })
    } finally {
      this.inspecting = false
    }
  }

  start(id: string, precision: Precision) {
    if (this.pending || this.inspecting) throw new Error('A conversion or inspection is already running.')
    const { source } = this.state
    if (!this.input || !source || id !== source.id) throw new Error('Select the source again.')
    const controller = new AbortController()
    this.controller = controller
    this.update({ active: true, source, precision, tools: this.tools.status, stage: 'Checking disk space' })
    this.pending = this.execute(this.input, precision, controller.signal).then(
      result => this.update({ active: false, source, precision, result, tools: this.tools.status, stage: 'Added to Installed' }),
      err => this.update({ active: false, source, precision, tools: this.tools.status,
        stage: controller.signal.aborted ? 'Conversion canceled' : undefined,
        error: controller.signal.aborted ? undefined : err instanceof Error ? err.message : 'Conversion failed.' })
    ).finally(() => {
      this.pending = undefined
      this.controller = undefined
    })
  }

  async cancel() {
    this.controller?.abort()
    await this.pending
  }

  async reset() {
    this.epoch++
    await this.cancel()
    this.input = undefined
    this.update({ active: false, tools: this.tools.status })
  }

  private async execute(input: Checkpoint, precision: Precision, signal: AbortSignal) {
    const dir = await getModelsDir()
    const { required, filename } = conversionSizes(this.state.source!, precision)
    const dest = path.join(dir, filename)
    const checkSpace = async () => {
      if (await freeBytes(dir) < required) throw new Error('Free up space in the models folder and try again.')
    }
    await checkSpace()
    await fs.lstat(dest).then(() => { throw new Error('This output already exists. Choose another precision or move the existing file.') },
      err => { if (err.code !== 'ENOENT') throw err })
    let last = 0
    const report: Report = (stage, progress) => {
      const now = Date.now()
      if (stage === this.state.stage && now - last < 200) return
      last = now
      this.update({ ...this.state, stage, progress, tools: this.tools.status })
    }
    await this.tools.setup(input.kind !== 'gguf', report, signal)
    signal.throwIfAborted()
    await checkSpace()
    const work = await fs.mkdtemp(path.join(dir, '.convert-'))
    try {
      const output = path.join(work, 'output.gguf')
      let full = input.location
      if (input.kind !== 'gguf') {
        const folder = path.join(work, 'model')
        await stageCheckpoint(input, folder, report, signal, required)
        const type = precision === 'F16' ? 'f16' : precision === 'BF16' ? 'bf16' : 'auto'
        full = type === 'auto' ? path.join(work, 'intermediate.gguf') : output
        report('Converting SafeTensors to 16-bit GGUF')
        await this.tools.convert([folder, '--outfile', full, '--outtype', type], signal)
      }
      if (full !== output) {
        report('Writing ' + precision + ' weights')
        await this.tools.quantize(full, output, precision, signal)
      }
      report('Checking GGUF and adding to Installed')
      await inspectGguf(output, false)
      signal.throwIfAborted()
      await linkOrCopy(output, dest, signal)
      try {
        signal.throwIfAborted()
        const { id, filename, sizeBytes } = await importLocalModel(dest)
        return { id, filename, sizeBytes }
      } catch (err) {
        await fs.unlink(dest)
        throw err
      }
    } finally {
      await fs.rm(work, { force: true, recursive: true, maxRetries: 3, retryDelay: 150 })
    }
  }
}
