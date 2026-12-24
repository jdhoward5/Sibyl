import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { ConversionState } from '@shared/conversion'

export type Report = (stage: string, progress?: number) => void

/** Prefer an atomic hard link. External disks may require a separate, exclusive copy. */
export async function linkOrCopy(src: string, dest: string, signal: AbortSignal, extraNeeded = 0) {
  signal.throwIfAborted()
  try {
    await fs.link(src, dest)
    return
  } catch (err) {
    if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EXDEV', 'EINVAL'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
  }
  const stats = await fs.statfs(path.dirname(dest))
  if (stats.bavail * stats.bsize < (await fs.stat(src)).size + extraNeeded) {
    throw new Error('This drive requires a separate copy. Free up more space in the models folder.')
  }
  const handle = await fs.open(dest, 'wx')
  try {
    await pipeline(createReadStream(src), handle.createWriteStream(), { signal })
  } catch (err) {
    await handle.close()
    await fs.unlink(dest)
    throw err
  }
}

/** Stream bounded downloads into a private staging directory. Never pass HF credentials to a tool. */
export async function fetchFile(
  url: string, file: string, signal: AbortSignal, limit: number, digest: string | undefined,
  onBytes: (bytes: number) => void, headers?: Record<string, string>
) {
  const timer = new AbortController()
  const timeout = setTimeout(() => timer.abort(), 90_000)
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.any([signal, timer.signal]) })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new Error('Download failed (HTTP ' + response.status + '). Check access and your connection.')
    }
    const hash = createHash('sha256')
    let bytes = 0
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        timeout.refresh()
        bytes += chunk.length
        if (bytes > limit) throw new Error('Download exceeded its expected size.')
        hash.update(chunk)
        onBytes(bytes)
        yield chunk
      }
    }, createWriteStream(file, { flags: 'wx' }), { signal })
    if (digest && hash.digest('hex') !== digest) throw new Error('Downloaded file failed SHA-256 verification.')
    return bytes
  } finally {
    clearTimeout(timeout)
  }
}

const win = process.platform === 'win32'
const release = 'https://github.com/ggml-org/llama.cpp/releases/download/b9616/llama-b9616-bin-'
const uvRelease = 'https://github.com/astral-sh/uv/releases/download/0.8.22/uv-'
const quantizer = win
  ? [release + 'win-cpu-x64.zip', 'ebc52099ea2fb9dbf5a4a5f58b3a486c92d290a1e83ac2556a6bd5d7b6bd63e3']
  : [release + 'macos-arm64.tar.gz', '901a4d0f7579c56559e0148702ea4f678373c214e933911898b15cb8683995d6']
const uv = win
  ? [uvRelease + 'x86_64-pc-windows-msvc.zip', '5049375aa2a5162f132b2c1cb992e25d42d47d934cab8c174dbe6f60973dcc12']
  : [uvRelease + 'aarch64-apple-darwin.tar.gz', '3f61099e261e449527141dbf125629fab33ad696468c8c90cebbac40185a306c']
const source = ['https://codeload.github.com/ggml-org/llama.cpp/tar.gz/refs/tags/b9616',
  'e7160b475db532f3d26dbe847eefbab06c4fb854bd59e1ba5dc82c712f013f6b']

function run(executable: string, args: string[], cwd: string, signal: AbortSignal, failure: string) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const env: NodeJS.ProcessEnv = {
      HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', HF_HOME: path.join(cwd, 'hf'),
      UV_PYTHON_INSTALL_DIR: path.join(cwd, 'python'), UV_CACHE_DIR: path.join(cwd, 'cache'),
      UV_LINK_MODE: 'copy', UV_NO_PROGRESS: '1', TOKENIZERS_PARALLELISM: 'false'
    }
    for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PATH']) {
      if (process.env[key]) env[key] = process.env[key]
    }
    const child = spawn(executable, args, { cwd, windowsHide: true, env, stdio: 'ignore' })
    const stop = () => child.kill('SIGKILL')
    signal.addEventListener('abort', stop, { once: true })
    child.on('error', () => reject(new Error(failure)))
    child.on('close', code => {
      signal.removeEventListener('abort', stop)
      if (code === 0 && !signal.aborted) resolve()
      else reject(new Error(failure))
    })
  })
}

export class ConversionTools {
  private readonly root: string
  private readonly quantizeExe: string
  private readonly python: string
  private readonly script: string
  constructor(userData: string) {
    this.root = path.join(userData, 'converter-b9616')
    this.quantizeExe = path.join(this.root, 'bin', win ? 'llama-quantize.exe' : 'llama-b9616/llama-quantize')
    this.python = path.join(this.root, 'venv', win ? 'Scripts/python.exe' : 'bin/python')
    this.script = path.join(this.root, 'llama.cpp-b9616', 'convert_hf_to_gguf.py')
  }

  get status(): ConversionState['tools'] {
    if (!existsSync(this.quantizeExe) || !existsSync(path.join(this.root, 'bin.ready'))) return 'none'
    return existsSync(this.python) && existsSync(this.script) && existsSync(path.join(this.root, 'python.ready'))
      ? 'complete' : 'quantizer'
  }

  async setup(needsPython: boolean, report: Report, signal: AbortSignal) {
    if (!(win && process.arch === 'x64') && !(process.platform === 'darwin' && process.arch === 'arm64')) {
      throw new Error('Conversion supports Windows x64 and Apple Silicon.')
    }
    if (this.status === 'complete' || (!needsPython && this.status === 'quantizer')) return
    const root = this.root
    await fs.mkdir(root, { recursive: true })
    const tar = win ? path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe') : '/usr/bin/tar'
    const unpack = async ([url, hash]: string[], dir: string, files: string[] = []) => {
      const archive = path.join(root, 'download.tmp')
      await fs.rm(archive, { force: true })
      await fetchFile(url, archive, signal, 300 * 1024 ** 2, hash, () => {})
      await fs.mkdir(dir, { recursive: true })
      await run(tar, ['-xf', archive, '-C', dir, ...files], root, signal, 'Cannot extract conversion tools. Check disk space and tar.')
      await fs.unlink(archive)
    }
    if (this.status === 'none') {
      report('Installing llama.cpp quantizer')
      await unpack(quantizer, path.join(root, 'bin'))
      await fs.access(this.quantizeExe)
      await fs.writeFile(path.join(root, 'bin.ready'), '')
    }
    if (!needsPython) return
    report('Installing SafeTensors converter')
    const base = 'llama.cpp-b9616/'
    await unpack(source, root, ['convert_hf_to_gguf.py', 'conversion', 'gguf-py'].map(f => base + f))
    // Several b9616 tokenizers opt into repo code. Never grant that permission.
    const dir = path.join(root, base, 'conversion')
    for (const file of await fs.readdir(dir)) {
      if (!file.endsWith('.py')) continue
      const target = path.join(dir, file)
      const code = await fs.readFile(target, 'utf8')
      if (code.includes('trust_remote_code=True')) {
        await fs.writeFile(target, code.replaceAll('trust_remote_code=True', 'trust_remote_code=False'))
      }
    }
    await unpack(uv, root)
    const installer = path.join(root, win ? 'uv.exe' : 'uv-aarch64-apple-darwin/uv')
    const install = (args: string[]) => run(installer, ['--no-config', ...args], root, signal,
      'Could not install conversion dependencies. Check your network and disk space, then retry.')
    report('Preparing isolated Python 3.12')
    await install(['venv', '--clear', '--python', '3.12.11', '--managed-python', 'venv'])
    report('Installing CPU PyTorch and tokenizer tools')
    const torch = win
      ? 'https://download-r2.pytorch.org/whl/cpu/torch-2.11.0%2Bcpu-cp312-cp312-win_amd64.whl#sha256=1abeaa46fa7532ed35ed79146f4de5d7a9d4b30462c98052ea4ddfe781ea3eca'
      : 'torch==2.11.0'
    await install(['pip', 'install', '--only-binary', ':all:', '--python', this.python,
      torch, 'numpy==1.26.4', 'sentencepiece==0.2.1',
      'transformers==4.57.6', 'protobuf==4.25.8', 'pyyaml', 'tqdm', 'requests', 'packaging'])
    await this.convert(['--help'], signal)
    await fs.writeFile(path.join(root, 'python.ready'), '')
    await fs.rm(path.join(root, 'cache'), { recursive: true, force: true })
  }

  convert(args: string[], signal: AbortSignal) {
    // Isolated Python ignores user packages, PYTHONPATH and the current directory.
    // Windows venv launchers spawn a second process that can outlive cancellation.
    const executable = win ? path.join(this.root, 'python/cpython-3.12.11-windows-x86_64-none/python.exe') : this.python
    return run(executable, ['-I', '-B', '-c',
      'import sys,runpy,os,site; sys.argv.pop(0); ' + (win ? 'site.addsitedir("venv/Lib/site-packages"); ' : '') +
      'sys.path.insert(0,os.path.dirname(sys.argv[0])); runpy.run_path(sys.argv[0],run_name="__main__")',
      this.script, ...args], this.root, signal,
    'Conversion failed. Check that llama.cpp b9616 supports the architecture and tokenizer, and that the checkpoint is complete.')
  }

  quantize(input: string, output: string, precision: string, signal: AbortSignal) {
    return run(this.quantizeExe, [input, output, precision], this.root, signal,
      'Quantization failed. Check disk space and the source GGUF format.')
  }
}
