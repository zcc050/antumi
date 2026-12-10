// 私有 prefix 的 npm 安装器 —— 移植自 AgentHub `server/harness-installer.mjs`，改成 Antumi 风格。
// 固定 allowlist；execFile(argv) 无 shell；装进私有 prefix；--ignore-scripts；原生包校验；结构化进度。
import { execFile as nodeExecFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import type { AgentKind } from '@antumi/protocol'
import { antumiHome } from '@antumi/protocol/node'
import { npmEntryOf, isDownloadable, type AgentNpmEntry } from './agent-cli-catalog'

const execFile = promisify(nodeExecFile)

type ExecImpl = (file: string, args: readonly string[], options: { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv; windowsHide: boolean; shell: boolean; signal?: AbortSignal }) => Promise<{ stdout: string; stderr: string }>

export const DEFAULT_REGISTRY = 'https://registry.npmmirror.com'

export type DownloadProgress = {
  agent: AgentKind
  phase: 'resolving' | 'install' | 'verify' | 'done' | 'failed' | 'cancelled'
  status: 'started' | 'completed' | 'failed'
  step: number
  package?: string
  version?: string
  message?: string
  log?: string
  registry?: string
  executable?: string
}

export type InstallResult =
  | { ok: true; code: 'INSTALLED'; agent: AgentKind; package: string; prefix: string; executable: string; version: string }
  | { ok: false; code: string; agent: AgentKind; message: string; exitCode?: number | null; log?: string }

const emit = (onProgress: ((e: DownloadProgress) => void) | undefined, event: DownloadProgress) => {
  if (typeof onProgress !== 'function') return
  try { onProgress(event) } catch { /* 进度消费者出错不得中断安装 */ }
}

export function isSupportedPlatform(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'linux' || platform === 'darwin'
}

const runtimeLibc = (): 'musl' | 'glibc' => {
  const header = (process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header
  return process.platform === 'linux' && !header?.glibcVersionRuntime ? 'musl' : 'glibc'
}

// Computed once: catalog() resolves every agent on the settings page, and getReport() is not cheap.
const TARGET = { platform: process.platform, arch: process.arch, libc: runtimeLibc() }

export function resolveInstallPrefix(home: string = antumiHome()): string {
  return path.join(home, 'npm-global')
}

function buildEnv(): NodeJS.ProcessEnv {
  const poisoned = new Set([
    'npm_config_prefix', 'npm_config_global', 'npm_config_cache',
    'npm_config_userconfig', 'npm_config_globalconfig', 'npm_config_local_prefix',
    'npm_config_proxy', 'npm_config_https_proxy', 'npm_config_noproxy', 'npm_config_nginx_proxy',
    // A node process would load these before any package: npm itself runs on node.
    'node_options', 'node_path',
  ])
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (poisoned.has(key.toLowerCase())) continue
    env[key] = value
  }
  return { ...env, npm_config_ignore_scripts: 'true', npm_config_update_notifier: 'false', NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
}

const redactRegistry = (registry: string): string => {
  try {
    const url = new URL(registry)
    if (!url.username && !url.password) return registry
    url.username = url.username ? '***' : ''
    url.password = url.password ? '***' : ''
    return url.toString()
  } catch { return registry }
}

type LayoutOpts = { prefix: string; platform: NodeJS.Platform; arch: string; libc: 'musl' | 'glibc' }

function nativeLayout(entry: AgentNpmEntry, opts: LayoutOpts) {
  if (!entry.native) return null
  const { prefix, platform, arch, libc } = opts
  if (!['linux', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) return undefined
  const pkgBase = entry.package
  const opencode = pkgBase === '@opencode/cli'
  const baseline = opencode && arch === 'x64' ? '-baseline' : ''
  const suffix = platform === 'linux' && libc === 'musl' ? '-musl' : ''
  const pkg = `${pkgBase}-${platform}-${arch}${baseline}${suffix}`
  const modules = path.join(prefix, 'lib', 'node_modules')
  const wrapper = path.join(modules, pkgBase)
  const candidates = [path.join(modules, pkg), path.join(wrapper, 'node_modules', pkg)]
  const directory = candidates.find((dir) => fs.existsSync(path.join(dir, 'package.json'))) ?? candidates[0] ?? path.join(modules, pkg)
  const binName = opencode ? 'opencode' : 'claude'
  const executable = path.join(directory, ...(opencode ? ['bin'] : []), binName)
  return { pkg, wrapper, directory, executable }
}

export function resolveBinaryPath(agent: AgentKind, opts: Partial<LayoutOpts> = {}): string | null {
  const entry = npmEntryOf(agent)
  if (!entry) return null
  const platform = opts.platform ?? TARGET.platform
  if (!isSupportedPlatform(platform)) return null
  const prefix = opts.prefix ?? resolveInstallPrefix()
  if (!path.isAbsolute(prefix)) return null
  const arch = opts.arch ?? TARGET.arch
  const libc = opts.libc ?? TARGET.libc
  const native = nativeLayout(entry, { prefix, platform, arch, libc })
  if (native === undefined) return null
  if (native) return native.executable
  const pkgJsonPath = path.join(prefix, 'lib', 'node_modules', entry.package, 'package.json')
  try {
    const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { bin?: string | Record<string, string> }
    const binField = pkgJson.bin
    const fallback = path.basename(entry.package)
    const binName = typeof binField === 'string'
      ? fallback
      : binField
        ? (entry.bin ? binField[entry.bin] : undefined) ?? Object.keys(binField)[0] ?? fallback
        : fallback
    return path.join(prefix, 'bin', binName)
  } catch {
    return path.join(prefix, 'bin', path.basename(entry.package))
  }
}

function verifyNative(entry: AgentNpmEntry, opts: LayoutOpts): void {
  const native = nativeLayout(entry, opts)
  if (!native) return
  const root = fs.realpathSync(opts.prefix) + path.sep
  for (const file of [path.join(native.wrapper, 'package.json'), path.join(native.directory, 'package.json'), native.executable]) {
    if (!fs.realpathSync(file).startsWith(root) || !fs.statSync(file).isFile()) throw new Error('Native package must stay inside the private prefix.')
  }
  const wrapper = JSON.parse(fs.readFileSync(path.join(native.wrapper, 'package.json'), 'utf8')) as { name?: string; version?: string; optionalDependencies?: Record<string, string> }
  const installed = JSON.parse(fs.readFileSync(path.join(native.directory, 'package.json'), 'utf8')) as { name?: string; version?: string }
  if (wrapper.name !== entry.package || installed.name !== native.pkg || !installed.version
    || installed.version !== wrapper.version || wrapper.optionalDependencies?.[native.pkg] !== installed.version) {
    throw new Error('Native package identity/version does not match the allowlisted wrapper dependency.')
  }
}

function scrub(registry: string, value: unknown): string {
  let text = String(value ?? '')
  try {
    const url = new URL(registry)
    for (const secret of [url.username, url.password].filter(Boolean)) {
      text = text.split(secret).join('***')
      try { text = text.split(decodeURIComponent(secret)).join('***') } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return text.replace(/https:\/\/[^\s]+/gi, redactRegistry)
}

export async function installAgent(agent: AgentKind, options: {
  prefix?: string
  registry?: string
  npmPath?: string
  timeout?: number
  dryRun?: boolean
  platform?: NodeJS.Platform
  arch?: string
  libc?: 'musl' | 'glibc'
  onProgress?: (e: DownloadProgress) => void
  /** 取消信号：npm 子进程收到 abort 即被 kill。 */
  signal?: AbortSignal
  /** 测试用：替换真实 execFile（同一 argv/env 契约），避免走网络。 */
  execFileImpl?: ExecImpl
} = {}): Promise<InstallResult> {
  const platform = options.platform ?? process.platform
  const prefix = options.prefix ?? resolveInstallPrefix()
  const registry = options.registry ?? DEFAULT_REGISTRY
  const npmPath = options.npmPath ?? process.env.ANTUMI_NPM_PATH ?? 'npm'
  const timeout = options.timeout ?? 180_000
  const arch = options.arch ?? process.arch
  const libc = options.libc ?? runtimeLibc()

  const entry = npmEntryOf(agent)
  if (!entry || !isDownloadable(agent) || entry.aliasOf) {
    return { ok: false, code: 'UNSUPPORTED_AGENT', agent, message: entry?.aliasOf ? `请安装 ${entry.aliasOf}（同一 npm 包）` : '该 agent 不是 npm 可分发' }
  }
  if (!isSupportedPlatform(platform)) {
    return { ok: false, code: 'UNSUPPORTED_PLATFORM', agent, message: '仅支持 Linux/macOS；Windows 不提供一键安装。' }
  }
  try {
    if (new URL(registry).protocol !== 'https:') throw new Error()
  } catch {
    return { ok: false, code: 'INVALID_REGISTRY', agent, message: 'registry 必须是 https URL' }
  }
  if (!path.isAbsolute(prefix)) return { ok: false, code: 'PRIVATE_PREFIX_REQUIRED', agent, message: 'prefix 必须是绝对路径' }

  const args = [
    'install', '--global', '--ignore-scripts', '--prefix', prefix,
    '--registry', registry, '--cache', path.join(prefix, '.npm-cache'),
    '--userconfig', '/dev/null', '--no-audit', '--no-fund', entry.package,
  ]
  const exec: ExecImpl = options.execFileImpl ?? (execFile as unknown as ExecImpl)
  const run = (file: string, argv: string[]) => exec(file, argv, {
    timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024, shell: false, env: buildEnv(), signal: options.signal,
  })

  // A desktop user often has no npm; say so instead of failing with a bare ENOENT later.
  try {
    await run(npmPath, ['--version'])
  } catch (error) {
    const code = (error as { code?: string }).code
    const missing = code === 'ENOENT' || code === 'ENOTFOUND' || code === 'EACCES'
    emit(options.onProgress, { agent, phase: 'failed', status: 'failed', step: 1, message: missing ? '未找到 npm' : 'npm 无法运行' })
    return { ok: false, code: missing ? 'NPM_MISSING' : 'NPM_UNAVAILABLE', agent, message: missing ? '未找到 npm：请先安装 Node.js/npm，或设置 ANTUMI_NPM_PATH' : 'npm 无法运行' }
  }

  emit(options.onProgress, { agent, phase: 'install', status: 'started', step: 1, package: entry.package, registry: redactRegistry(registry), message: `安装 ${entry.package}` })
  try {
    const out = await run(npmPath, args)
    emit(options.onProgress, { agent, phase: 'install', status: 'completed', step: 2, log: scrub(registry, out.stdout) })
  } catch (error) {
    const err = error as { message?: string; name?: string; code?: number | string; killed?: boolean; stdout?: string; stderr?: string }
    const aborted = err.name === 'AbortError' || err.code === 'ABORT_ERR'
    if (aborted) {
      emit(options.onProgress, { agent, phase: 'cancelled', status: 'failed', step: 1, message: '已取消' })
      return { ok: false, code: 'CANCELLED', agent, message: '已取消' }
    }
    const timedOut = err.killed === true || err.code === 'ETIMEDOUT'
    const log = scrub(registry, `${err.stdout ?? ''}\n${err.stderr ?? ''}`)
    emit(options.onProgress, { agent, phase: 'failed', status: 'failed', step: 1, message: scrub(registry, err.message), log })
    return { ok: false, code: timedOut ? 'INSTALL_TIMEOUT' : 'INSTALL_FAILED', agent, message: scrub(registry, err.message), exitCode: typeof err.code === 'number' ? err.code : null, log }
  }

  emit(options.onProgress, { agent, phase: 'verify', status: 'started', step: 3, package: entry.package })
  try {
    verifyNative(entry, { prefix, platform, arch, libc })
    const executable = resolveBinaryPath(agent, { prefix, platform, arch, libc })
    if (!executable) throw new Error('无法解析二进制路径')
    const verified = await run(executable, ['--version'])
    const version = scrub(registry, verified.stdout).trim() || scrub(registry, verified.stderr).trim()
    if (!version) {
      emit(options.onProgress, { agent, phase: 'failed', status: 'failed', step: 3, message: '版本命令无输出' })
      return { ok: false, code: 'VERIFICATION_FAILED', agent, message: 'CLI 版本命令无输出' }
    }
    if (options.signal?.aborted) {
      emit(options.onProgress, { agent, phase: 'cancelled', status: 'failed', step: 4, message: '已取消' })
      return { ok: false, code: 'CANCELLED', agent, message: '已取消' }
    }
    emit(options.onProgress, { agent, phase: 'done', status: 'completed', step: 4, version, executable })
    return { ok: true, code: 'INSTALLED', agent, package: entry.package, prefix, executable, version }
  } catch (error) {
    const err = error as { message?: string; name?: string; code?: string; stdout?: string; stderr?: string }
    if (err.name === 'AbortError' || err.code === 'ABORT_ERR') {
      emit(options.onProgress, { agent, phase: 'cancelled', status: 'failed', step: 3, message: '已取消' })
      return { ok: false, code: 'CANCELLED', agent, message: '已取消' }
    }
    emit(options.onProgress, { agent, phase: 'failed', status: 'failed', step: 3, message: scrub(registry, err.message) })
    return { ok: false, code: 'VERIFICATION_FAILED', agent, message: scrub(registry, err.message), log: scrub(registry, `${err.stdout ?? ''}\n${err.stderr ?? ''}`) }
  }
}

export async function uninstallAgent(agent: AgentKind, options: {
  prefix?: string; npmPath?: string; timeout?: number; platform?: NodeJS.Platform
} = {}): Promise<{ ok: boolean; code: string; agent: AgentKind; message?: string }> {
  const platform = options.platform ?? process.platform
  const prefix = options.prefix ?? resolveInstallPrefix()
  const npmPath = options.npmPath ?? process.env.ANTUMI_NPM_PATH ?? 'npm'
  const timeout = options.timeout ?? 180_000
  const entry = npmEntryOf(agent)
  if (!entry) return { ok: false, code: 'UNSUPPORTED_AGENT', agent, message: '不在 catalog' }
  if (!isSupportedPlatform(platform)) return { ok: false, code: 'UNSUPPORTED_PLATFORM', agent, message: '仅 Linux/macOS' }
  const args = ['uninstall', '--global', '--prefix', prefix, entry.package]
  try {
    await execFile(npmPath, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024, shell: false, env: buildEnv() })
    return { ok: true, code: 'UNINSTALLED', agent }
  } catch (error) {
    return { ok: false, code: 'UNINSTALL_FAILED', agent, message: String((error as { message?: string }).message ?? error) }
  }
}
