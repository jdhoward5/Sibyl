import { promises as fs } from 'node:fs'
import path from 'node:path'
import { isMultipartGGUF } from '@shared/format'
import type { SourceKind } from '@shared/conversion'
import { hfFetch, hfHeaders } from './hf'
import { nlc } from './llama'
import { fetchFile, linkOrCopy, type Report } from './conversionTools'

interface Part { rfilename: string; size: number; lfs?: { sha256: string } }
export interface Checkpoint {
  kind: SourceKind
  location: string
  revision?: string
  parts: Part[]
  bytes: number
  parameters: number
}

const weights = /^model(?:-\d{5}-of-\d{5})?\.safetensors$/
const support = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json',
  'tokenizer.model', 'vocab.json', 'merges.txt', 'added_tokens.json', 'chat_template.jinja',
  'generation_config.json', 'model.safetensors.index.json', 'preprocessor_config.json']
const allowed = (name: string) => weights.test(name) || support.includes(name)

export function checkpointFiles(entries: Part[]) {
  const parts = entries.filter(f => allowed(f.rfilename))
  const names = new Set(parts.map(f => f.rfilename))
  const tensors = parts.filter(f => weights.test(f.rfilename))
  if (!tensors.length || !names.has('config.json') ||
      !['tokenizer.json', 'tokenizer.model', 'vocab.json'].some(f => names.has(f))) {
    throw new Error('Choose a complete Hugging Face checkpoint with model.safetensors or its shards, config.json and a tokenizer.')
  }
  if (parts.length !== names.size || parts.length > 1024 || parts.some(f =>
    !Number.isSafeInteger(f.size) || f.size < 0 || f.size > (weights.test(f.rfilename) ? 2 ** 40 : 512 * 1024 ** 2))) {
    throw new Error('Invalid checkpoint file list.')
  }
  if (names.has('model.safetensors')) {
    if (tensors.length !== 1 || names.has('model.safetensors.index.json')) throw new Error('Ambiguous checkpoint. Choose one set of weights.')
  } else {
    if (!names.has('model.safetensors.index.json')) throw new Error('Missing SafeTensors shard index.')
    for (let i = 1; i <= tensors.length; i++) {
      if (!names.has('model-' + String(i).padStart(5, '0') + '-of-' + String(tensors.length).padStart(5, '0') + '.safetensors')) {
        throw new Error('Incomplete SafeTensors shard set.')
      }
    }
  }
  return parts
}

export async function inspectGguf(file: string, input: boolean) {
  if (path.extname(file).toLowerCase() !== '.gguf' || isMultipartGGUF(file)) {
    throw new Error('Choose a single full-precision GGUF file.')
  }
  const { readGgufFileInfo } = await nlc()
  const info = await readGgufFileInfo(file, { sourceType: 'filesystem', spliceSplitFiles: false,
    logWarnings: false, signal: AbortSignal.timeout(30_000) })
  const bytes = (await fs.stat(file)).size
  const tensors = info.tensorInfo
  if (!info.metadata.general.architecture || !tensors?.length || tensors.some(t => Number(t.fileOffset) >= bytes)) {
    throw new Error('Incomplete GGUF model.')
  }
  if (input && tensors.some(t => ![0, 1, 30].includes(t.ggmlType))) {
    throw new Error('Choose an F32, F16 or BF16 GGUF. Quantizing compressed weights again can reduce quality.')
  }
  const parameters = tensors.reduce((n, t) => n + t.dimensions.reduce<number>((size, d) => size * Number(d), 1), 0)
  return { bytes, parameters }
}

/** Read just the bounded JSON header. Folder names and config dtype are often stale. */
async function countParameters(file: string, bytes: number) {
  const handle = await fs.open(file, 'r')
  try {
    const prefix = Buffer.alloc(8)
    await handle.read(prefix, 0, 8, 0)
    const length = Number(prefix.readBigUInt64LE())
    if (!length || length > 32 * 1024 ** 2 || length + 8 >= bytes) {
      throw new Error('Invalid SafeTensors header. Check that all weights are downloaded.')
    }
    const header = Buffer.alloc(length)
    await handle.read(header, 0, length, 8)
    const tensors = JSON.parse(header.toString()) as Record<string, { dtype: string; data_offsets: number[] }>
    let total = 0
    for (const [name, tensor] of Object.entries(tensors)) {
      if (name === '__metadata__') continue
      const width = tensor.dtype === 'F32' ? 4 : ['F16', 'BF16'].includes(tensor.dtype) ? 2 : 0
      if (!width) throw new Error('Choose unquantized FP16, BF16 or FP32 SafeTensors weights.')
      const [start, end] = tensor.data_offsets
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start ||
        end > bytes - length - 8 || (end - start) % width !== 0) throw new Error('Incomplete SafeTensors weights.')
      total += (end - start) / width
    }
    if (!total || total > bytes / 2) throw new Error('Invalid SafeTensors weights.')
    return total
  } finally {
    await handle.close()
  }
}

export async function inspectCheckpoint(kind: SourceKind, location: string): Promise<Checkpoint> {
  if (kind === 'gguf') return { kind, location, parts: [], ...await inspectGguf(location, true) }
  let parts: Part[]
  let revision: string | undefined
  let total: number | undefined
  if (kind === 'hf') {
    const repo = await hfFetch('https://huggingface.co/api/models/' + location + '?blobs=true') as {
      sha: string; siblings: Part[]; safetensors?: { total?: number; parameters?: Record<string, number> }
    }
    if (!/^[a-f0-9]{40}$/.test(repo.sha) || !Array.isArray(repo.siblings)) throw new Error('Missing Hugging Face revision or files.')
    revision = repo.sha
    parts = checkpointFiles(repo.siblings)
    if (parts.some(f => (f.lfs || weights.test(f.rfilename)) && !/^[a-f0-9]{64}$/.test(f.lfs?.sha256 ?? ''))) {
      throw new Error('Missing Hugging Face weight checksum.')
    }
    total = repo.safetensors?.total
    if (Object.keys(repo.safetensors?.parameters ?? {}).some(k => !['BF16', 'F16', 'F32'].includes(k))) {
      throw new Error('Choose unquantized FP16, BF16 or FP32 SafeTensors weights.')
    }
  } else {
    const files = (await fs.readdir(location)).filter(allowed)
    parts = checkpointFiles(await Promise.all(files.map(async rfilename => {
      const stat = await fs.stat(path.join(location, rfilename))
      if (!stat.isFile()) throw new Error('Invalid checkpoint file.')
      return { rfilename, size: stat.size }
    })))
    await readConfig(location)
    total = 0
    for (const part of parts) {
      if (weights.test(part.rfilename)) total += await countParameters(path.join(location, part.rfilename), part.size)
    }
  }
  const bytes = parts.reduce((n, f) => n + f.size, 0)
  const parameters = total && Number.isSafeInteger(total) && total > 0 && total <= bytes ? total : Math.ceil(bytes / 2)
  return { kind, location, revision, parts, bytes, parameters }
}

async function readConfig(dir: string) {
  const filename = path.join(dir, 'config.json')
  if ((await fs.stat(filename)).size > 8 * 1024 ** 2) throw new Error('Invalid config.json size.')
  const config = JSON.parse(await fs.readFile(filename, 'utf8'))
  if (!config?.model_type || config.quantization_config) throw new Error('Expected an unquantized Transformers checkpoint.')
}

export async function stageCheckpoint(input: Checkpoint, dir: string, report: Report, signal: AbortSignal, reserved = 0) {
  await fs.mkdir(dir)
  const remote = input.kind === 'hf'
  const headers = remote ? await hfHeaders() : undefined
  let transferred = 0
  // Stage only model data, never repository Python, pickle files or executable helpers.
  for (const part of [...input.parts].sort((a, b) => Number(weights.test(a.rfilename)) - Number(weights.test(b.rfilename)))) {
    signal.throwIfAborted()
    const name = part.rfilename
    const dest = path.join(dir, name)
    if (remote) {
      const url = 'https://huggingface.co/' + input.location + '/resolve/' + input.revision + '/' + name
      const bytes = await fetchFile(url, dest, signal, part.size, part.lfs?.sha256,
        n => report('Downloading ' + name, (transferred + n) / input.bytes), headers)
      if (bytes !== part.size) throw new Error('Incomplete download for ' + name)
    } else {
      report('Preparing ' + name, transferred / input.bytes)
      const src = await fs.realpath(path.join(input.location, name))
      if (weights.test(name)) await linkOrCopy(src, dest, signal, reserved)
      else await fs.copyFile(src, dest)
    }
    transferred += part.size
    if (name === 'config.json') await readConfig(dir)
    if (name === 'model.safetensors.index.json') {
      if (part.size > 64 * 1024 ** 2) throw new Error('Invalid shard index size.')
      const index = JSON.parse(await fs.readFile(dest, 'utf8'))
      const files = new Set(input.parts.filter(f => weights.test(f.rfilename)).map(f => f.rfilename))
      const mapped = new Set(Object.values(index.weight_map ?? {}))
      if (mapped.size !== files.size || [...files].some(file => !mapped.has(file))) throw new Error('Invalid SafeTensors shard index.')
    }
  }
}
