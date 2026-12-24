import { describe, expect, it } from 'vitest'
import { conversionOptions, conversionSizes, parsePrecision, type ConversionSource } from './conversion'

const gb = 1024 ** 3
const hardware = {
  contextSize: 8192, gpuLayers: -1, gpuEnabled: true,
  resources: { systemMemoryTotalBytes: 64 * gb, systemMemoryFreeBytes: 48 * gb,
    vramTotalBytes: 32 * gb, vramUsedBytes: 3 * gb }
}
const source: ConversionSource = {
  id: 'source', name: 'Test', kind: 'hf', outputBase: 'converted-Test', parameters: 31e9,
  bytes: 62e9, freeBytes: 200 * gb
}

describe('conversion planning', () => {
  it('reserves room for downloads and intermediate weights only when needed', () => {
    const remote = conversionSizes(source, 'Q5_K_M')
    const local = conversionSizes({ ...source, kind: 'folder' }, 'Q5_K_M')
    const gguf = conversionSizes({ ...source, kind: 'gguf' }, 'Q5_K_M')
    expect(remote.filename).toBe('converted-Test-Q5_K_M.gguf')
    expect(remote.required - local.required).toBe(source.bytes)
    expect(local.required - gguf.required).toBeGreaterThan(60e9)
    expect(conversionSizes(source, 'BF16').required).toBeLessThan(remote.required)
  })

  it('recommends a fitting quant for a 31B model and higher precision for a small model', () => {
    expect(conversionOptions(source, hardware).recommended).toBe('Q5_K_M')
    expect(conversionOptions({ ...source, parameters: 3e9 }, hardware).recommended).toBe('Q8_0')
    expect(conversionOptions({ ...source, freeBytes: gb }, hardware).recommended).toBeUndefined()
    expect(conversionOptions(source, null).recommended).toBe('Q5_K_M')
  })

  it('only accepts known precision values', () => {
    expect(parsePrecision('Q6_K')).toBe('Q6_K')
    for (const value of ['--help', '../output', null, ['F16']]) expect(() => parsePrecision(value)).toThrow()
  })
})
