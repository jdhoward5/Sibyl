import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { ConversionManager } from './conversion'
import { checkpointFiles, inspectCheckpoint, stageCheckpoint } from './conversionSource'
import { ConversionTools, fetchFile } from './conversionTools'
import { importLocalModel } from './store'
import { hfFetch } from './hf'

let dir: string
const read = vi.hoisted(() => vi.fn())
vi.mock('./store', () => ({
  getModelsDir: async () => dir,
  importLocalModel: vi.fn(async (file: string) => ({ id: 'local-test', filename: path.basename(file), sizeBytes: 256 }))
}))
vi.mock('./hf', () => ({ hfFetch: vi.fn(), hfHeaders: async () => ({}) }))
vi.mock('./llama', () => ({ nlc: async () => ({ readGgufFileInfo: read }) }))

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), 'sibyl-convert-'))
  vi.clearAllMocks()
  read.mockResolvedValue({
    metadata: { general: { architecture: 'llama' } },
    tensorInfo: [{ fileOffset: 32, dimensions: [8, 8], ggmlType: 30 }]
  })
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await fs.rm(dir, { recursive: true, force: true })
})

const parts = (...files: string[]) => files.map(rfilename => ({ rfilename, size: 256 }))
const metadata = ['config.json', 'tokenizer.json']
const indexed = [...metadata, 'model.safetensors.index.json', 'model-00001-of-00002.safetensors']

describe('checkpoint validation', () => {
  it('only stages the complete, root-level model and never code or pickle', () => {
    expect(checkpointFiles(parts(...metadata, 'model.safetensors', '../model.safetensors', 'model.py', 'pytorch_model.bin')))
      .toEqual(parts(...metadata, 'model.safetensors'))
    expect(() => checkpointFiles(parts(...indexed))).toThrow(/Incomplete/)
    expect(() => checkpointFiles(parts(...metadata, 'adapter_model.safetensors'))).toThrow(/complete/)
    expect(() => checkpointFiles(parts(...metadata, 'model.safetensors', 'model-00001-of-00001.safetensors'))).toThrow(/Ambiguous/)
  })

  it('translates Gemma 4 per-layer settings and Transformers 5 tokens only in staging', async () => {
    const full = { head_dim: 512, num_key_value_heads: 4 }
    const config = JSON.stringify({
      model_type: 'gemma4',
      text_config: {
        head_dim: 256, num_key_value_heads: 16,
        layer_types: ['sliding_attention', 'full_attention', 'full_attention'],
        per_layer_config: { '01': full, '02': full }
      },
      vision_config: { global_head_dim: 72 }
    })
    const tokenizer = JSON.stringify({
      extra_special_tokens: ['<video>'], additional_special_tokens: ['<other>'],
      model_specific_special_tokens: { image_token: '<image>' }, eos_token: '<turn|>'
    })
    const files = { 'config.json': config, 'tokenizer_config.json': tokenizer }
    const stage = path.join(dir, 'stage')
    for (const [name, data] of Object.entries(files)) await fs.writeFile(path.join(dir, name), data)
    await stageCheckpoint({ kind: 'folder', location: dir, parts: parts(...Object.keys(files)), bytes: 512, parameters: 20 },
      stage, vi.fn(), new AbortController().signal)
    for (const [name, data] of Object.entries(files)) expect(await fs.readFile(path.join(dir, name), 'utf8')).toBe(data)
    expect(JSON.parse(await fs.readFile(path.join(stage, 'config.json'), 'utf8'))).toMatchObject({
      text_config: { global_head_dim: 512, num_global_key_value_heads: 4, head_dim: 256, num_key_value_heads: 16 },
      vision_config: { global_head_dim: 72 }
    })
    expect(JSON.parse(await fs.readFile(path.join(stage, 'tokenizer_config.json'), 'utf8'))).toEqual({
      additional_special_tokens: ['<other>', '<video>'], extra_special_tokens: { image_token: '<image>' }, eos_token: '<turn|>'
    })
  })

  it('bounds tokenizer metadata before parsing it in the main process', async () => {
    const file = path.join(dir, 'tokenizer_config.json')
    await fs.writeFile(file, '{}')
    await fs.truncate(file, 32 * 1024 ** 2 + 1)
    await expect(stageCheckpoint({ kind: 'folder', location: dir, parts: parts('tokenizer_config.json'), bytes: 256, parameters: 20 },
      path.join(dir, 'stage'), vi.fn(), new AbortController().signal)).rejects.toThrow(/tokenizer_config.json size/)
  })

  it('rejects incompatible Gemma 4 layer layouts instead of guessing a dimension', async () => {
    await fs.writeFile(path.join(dir, 'config.json'), JSON.stringify({
      model_type: 'gemma4_text', head_dim: 256, num_key_value_heads: 16,
      layer_types: ['full_attention', 'full_attention'],
      per_layer_config: { '0': { head_dim: 512 }, '1': { head_dim: 256 } }
    }))
    await expect(stageCheckpoint({ kind: 'folder', location: dir, parts: parts('config.json'), bytes: 256, parameters: 20 },
      path.join(dir, 'stage'), vi.fn(), new AbortController().signal)).rejects.toThrow(/different full attention/)
  })

  it('keeps legacy Gemma 4 metadata and named tokens byte-for-byte', async () => {
    const files = {
      'config.json': '{"model_type": "gemma4", "text_config": {"global_head_dim":512}}',
      'tokenizer_config.json': '{"extra_special_tokens": {"image_token":"<image>"}}'
    }
    const stage = path.join(dir, 'stage')
    for (const [name, data] of Object.entries(files)) await fs.writeFile(path.join(dir, name), data)
    await stageCheckpoint({ kind: 'folder', location: dir, parts: parts(...Object.keys(files)), bytes: 512, parameters: 20 },
      stage, vi.fn(), new AbortController().signal)
    for (const [name, data] of Object.entries(files)) expect(await fs.readFile(path.join(stage, name), 'utf8')).toBe(data)
  })

  it('rejects shard index references outside the selected set before reading weights', async () => {
    const files = checkpointFiles(parts(...indexed, 'model-00002-of-00002.safetensors'))
    await fs.writeFile(path.join(dir, 'config.json'), '{"model_type":"llama"}')
    await fs.writeFile(path.join(dir, 'tokenizer.json'), '{}')
    await fs.writeFile(path.join(dir, 'model.safetensors.index.json'), '{"weight_map":{"x":"../outside"}}')
    await expect(stageCheckpoint({ kind: 'folder', location: dir, parts: files, bytes: 100, parameters: 50 },
      path.join(dir, 'stage'), vi.fn(), new AbortController().signal)).rejects.toThrow(/index/)
  })

  it('pins HF downloads to a commit and verifies size and digest', async () => {
    const bytes = Buffer.from('{"model_type":"llama"}')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const sha = 'a'.repeat(40)
    const siblings = parts(...metadata, 'model.safetensors').map(f => ({ ...f, size: bytes.length, lfs: { sha256 } }))
    vi.mocked(hfFetch).mockResolvedValue({ siblings, sha })
    const fetch = vi.fn(async () => new Response(bytes))
    vi.stubGlobal('fetch', fetch)
    const checkpoint = await inspectCheckpoint('hf', 'owner/name')
    const signal = new AbortController().signal
    await stageCheckpoint(checkpoint, path.join(dir, 'stage'), vi.fn(), signal)
    expect(fetch).toHaveBeenCalledWith('https://huggingface.co/owner/name/resolve/' + sha + '/model.safetensors', expect.anything())
    await expect(fetchFile('test', path.join(dir, 'bad'), signal, bytes.length, '0'.repeat(64), vi.fn())).rejects.toThrow(/SHA-256/)
    await expect(fetchFile('test', path.join(dir, 'long'), signal, 1, undefined, vi.fn())).rejects.toThrow(/expected size/)
  })

  it('refuses already quantized inputs regardless of their name', async () => {
    const file = path.join(dir, 'original-F16.gguf')
    await fs.writeFile(file, Buffer.alloc(256))
    read.mockResolvedValueOnce({ metadata: { general: { architecture: 'llama' } },
      tensorInfo: [{ fileOffset: 32, ggmlType: 12 }] })
    await expect(inspectCheckpoint('gguf', file)).rejects.toThrow(/compressed/)
  })

  it('checks local tensor types and ranges before starting the converter', async () => {
    await fs.writeFile(path.join(dir, 'config.json'), '{"model_type":"llama"}')
    await fs.writeFile(path.join(dir, 'tokenizer.json'), '{}')
    const write = async (dtype: string, end: number) => {
      const header = Buffer.from(JSON.stringify({ weights: { dtype, data_offsets: [0, end] } }))
      const size = Buffer.alloc(8)
      size.writeBigUInt64LE(BigInt(header.length))
      await fs.writeFile(path.join(dir, 'model.safetensors'), Buffer.concat([size, header, Buffer.alloc(128)]))
    }
    await write('I8', 128)
    await expect(inspectCheckpoint('folder', dir)).rejects.toThrow(/unquantized/)
    await write('F16', 256)
    await expect(inspectCheckpoint('folder', dir)).rejects.toThrow(/Incomplete/)
    await write('F32', 128)
    expect((await inspectCheckpoint('folder', dir)).parameters).toBe(32)
  })
})

describe('conversion jobs', () => {
  async function fixture() {
    const file = path.join(dir, 'original.gguf')
    await fs.writeFile(file, Buffer.alloc(256))
    const tools = new ConversionTools(dir)
    vi.spyOn(tools, 'setup').mockResolvedValue()
    const quantize = vi.spyOn(tools, 'quantize').mockImplementation(async (_src, output) => fs.writeFile(output, Buffer.alloc(256)))
    const job = new ConversionManager(tools, vi.fn())
    await job.inspect('gguf', file)
    return { job, id: job.status().source!.id, quantize }
  }

  it('publishes once and refuses stale requests, concurrent runs and existing destinations', async () => {
    const { job, id, quantize } = await fixture()
    expect(() => job.start('stale', 'Q5_K_M')).toThrow()
    job.start(id, 'Q5_K_M')
    expect(() => job.start(id, 'Q5_K_M')).toThrow()
    await vi.waitFor(() => expect(job.status().result?.id).toBe('local-test'))
    job.start(id, 'Q5_K_M')
    await vi.waitFor(() => expect(job.status().error).toMatch(/exists/))
    expect(importLocalModel).toHaveBeenCalledTimes(1)
    expect(quantize).toHaveBeenCalledTimes(1)
    expect((await fs.readdir(dir)).sort()).toEqual(['converted-original-Q5_K_M.gguf', 'original.gguf'])
  })

  it('cleans canceled jobs and resets the selected source on lock', async () => {
    const { job, id, quantize } = await fixture()
    quantize.mockImplementation((_src, _dest, _precision, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    job.start(id, 'Q6_K')
    await vi.waitFor(() => expect(quantize).toHaveBeenCalled())
    await job.cancel()
    expect(job.status().stage).toMatch(/canceled/)
    await job.reset()
    expect(job.status().source).toBeUndefined()
    expect(await fs.readdir(dir)).toEqual(['original.gguf'])
    expect(importLocalModel).not.toHaveBeenCalled()
  })

  it('rolls back a new file when the library write fails', async () => {
    const { job, id } = await fixture()
    vi.mocked(importLocalModel).mockRejectedValueOnce(new Error('Registry unavailable'))
    job.start(id, 'Q4_K_M')
    await vi.waitFor(() => expect(job.status().error).toMatch(/Registry/))
    expect(await fs.readdir(dir)).toEqual(['original.gguf'])
  })
})
