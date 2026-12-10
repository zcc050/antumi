// AgentCliDownloadService：下载队列 / 进度推送 / 取消 / 卸载 / 目录视图。
// 安装与卸载共用一把 prefix 锁，且卸载/重装前经 guard 查会话占用。
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { AgentKind, AgentCliStatus, AgentCliCatalog, AgentCliCatalogEntry } from '@antumi/protocol'
import { AGENT_NPM_CATALOG, DOWNLOADABLE_AGENTS, npmEntryOf, isDownloadable } from './agent-cli-catalog'
import { installAgent, uninstallAgent, resolveBinaryPath, resolveInstallPrefix, isSupportedPlatform, DEFAULT_REGISTRY, type DownloadProgress } from './agent-cli-download'

type Job = { agent: AgentKind; cancelled: boolean; controller: AbortController }
type Result = { ok: boolean; code: string; agent: AgentKind; version?: string; message?: string }
type SessionLike = { exited: boolean; agent?: AgentKind; io?: string }
type Guard = {
  /** Reserve the agent so no new session starts while it is being changed. */
  reserve?: (agent: AgentKind) => () => void
  /** Live daemon sessions, to refuse removing/reinstalling a CLI that is in use. */
  sessions?: () => Promise<readonly SessionLike[]>
}

export class AgentCliDownloadService {
  private readonly jobs = new Map<AgentKind, Job>()
  private readonly removing = new Set<AgentKind>()
  private installing = false

  constructor(
    private readonly notify: (event: DownloadProgress) => void,
    private readonly refreshEnvironment: () => Promise<unknown>,
    private readonly guard: Guard = {},
  ) {}

  isInstalling(agent: AgentKind): boolean { return this.jobs.has(agent) }

  /** 可下载安装目录 + 当前状态；别名行（与别的 agent 共用同一个 npm 包）不单独列，避免误装/误卸。 */
  catalog(statuses: AgentCliStatus[]): AgentCliCatalog {
    const byAgent = new Map(statuses.map((s) => [s.agent, s]))
    const platform = isSupportedPlatform()
    const prefix = resolveInstallPrefix()
    const entries: AgentCliCatalogEntry[] = DOWNLOADABLE_AGENTS
      .filter((agent) => !AGENT_NPM_CATALOG[agent]?.aliasOf)
      .map((agent) => {
        const entry = AGENT_NPM_CATALOG[agent]!
        const status = byAgent.get(agent)
        const bin = resolveBinaryPath(agent)
        const installedInPrefix = Boolean(bin && existsSync(bin))
        const packageJson = path.join(prefix, 'lib', 'node_modules', entry.package, 'package.json')
        const packagePresent = existsSync(packageJson)
        const systemDetected = !installedInPrefix && Boolean(status?.path) && !status!.path!.startsWith(prefix + path.sep)
        const broken = !installedInPrefix && packagePresent
        let row: AgentCliCatalogEntry['status'] = 'not-installed'
        if (this.jobs.has(agent)) row = 'installing'
        else if (installedInPrefix) row = 'installed'
        else if (broken) row = 'broken'
        const version = installedInPrefix ? prefixVersion(packageJson) ?? status?.currentVersion ?? null : status?.currentVersion ?? null
        const platformSupported = platform && (!entry.native || ['x64', 'arm64'].includes(process.arch))
        return {
          agent,
          label: entry.label,
          package: entry.package,
          native: entry.native,
          aliasOf: null,
          installed: installedInPrefix,
          installedInPrefix,
          systemDetected,
          version,
          status: row,
          platformSupported,
        }
      })
    return { entries, prefix, registry: DEFAULT_REGISTRY }
  }

  async start(agent: AgentKind): Promise<Result> {
    if (!isDownloadable(agent)) return this.fail(agent, 'UNSUPPORTED_AGENT', '该 agent 不是 npm 可分发')
    const entry = npmEntryOf(agent)!
    if (entry.aliasOf) return this.fail(agent, 'ALIAS_AGENT', `与 ${entry.aliasOf} 共用同一个 npm 包，请安装 ${entry.aliasOf}`)
    if (this.jobs.has(agent)) return this.fail(agent, 'ALREADY_RUNNING', '该 Agent 正在安装')
    if (this.installing || this.removing.size) return this.fail(agent, 'BUSY', '已有另一个 Agent 在变更，请稍后')
    // Reinstalling overwrites files a running CLI may lazily load; make the user stop it first.
    if (this.installedInPrefix(agent) && await this.agentRunning(agent)) {
      return this.fail(agent, 'AGENT_RUNNING', '该 Agent 有正在运行的会话，请先停止再重装')
    }
    const job: Job = { agent, cancelled: false, controller: new AbortController() }
    this.jobs.set(agent, job)
    this.installing = true
    try {
      const result = await installAgent(agent, { signal: job.controller.signal, onProgress: (e) => this.notify(e) })
      if (result.ok) {
        await this.refreshBestEffort()
        return { ok: true, code: result.code, agent, version: result.version }
      }
      return { ok: false, code: result.code, agent, message: result.message }
    } finally {
      this.jobs.delete(agent)
      this.installing = false
    }
  }

  cancel(agent: AgentKind): { code: string } {
    const job = this.jobs.get(agent)
    if (!job) return { code: 'NOT_RUNNING' }
    job.cancelled = true
    job.controller.abort()
    return { code: 'CANCELLING' }
  }

  async remove(agent: AgentKind): Promise<{ ok: boolean; code: string; message?: string }> {
    const entry = npmEntryOf(agent)
    if (!entry) return { ok: false, code: 'UNSUPPORTED_AGENT', message: '不在 catalog' }
    if (entry.aliasOf) return { ok: false, code: 'ALIAS_AGENT', message: `与 ${entry.aliasOf} 共用同一个 npm 包，请在 ${entry.aliasOf} 上卸载` }
    if (this.jobs.has(agent)) return { ok: false, code: 'ALREADY_RUNNING', message: '该 Agent 正在安装，先等安装结束' }
    if (this.installing || this.removing.size) return { ok: false, code: 'BUSY', message: '已有另一个 Agent 在变更，请稍后' }
    const bin = resolveBinaryPath(agent)
    const packageJson = path.join(resolveInstallPrefix(), 'lib', 'node_modules', entry.package, 'package.json')
    if ((!bin || !existsSync(bin)) && !existsSync(packageJson)) {
      return { ok: false, code: 'NOT_IN_PREFIX', message: '它没有装在 Antumi 私有目录里（系统里装的请在对应包管理器卸载）' }
    }
    let release: (() => void) | undefined
    try { release = this.guard.reserve?.(agent) } catch {
      return { ok: false, code: 'MAINTENANCE_RUNNING', message: '该 Agent 正在升级/维护，请稍后再卸载' }
    }
    try {
      if (await this.agentRunning(agent)) {
        return { ok: false, code: 'AGENT_RUNNING', message: '该 Agent 有正在运行的会话，请先停止后再卸载' }
      }
      this.removing.add(agent)
      const result = await uninstallAgent(agent)
      if (result.ok) { /* refreshed after the reservation is released */ }
      return { ok: result.ok, code: result.code, message: result.message }
    } finally {
      this.removing.delete(agent)
      release?.()
    }
  }

  private installedInPrefix(agent: AgentKind): boolean {
    const bin = resolveBinaryPath(agent)
    return Boolean(bin && existsSync(bin))
  }

  private async agentRunning(agent: AgentKind): Promise<boolean> {
    if (!this.guard.sessions) return false
    try {
      const sessions = await this.guard.sessions()
      return sessions.some((s) => !s.exited && (s.agent === agent || (!s.agent && s.io === 'pipe')))
    } catch {
      return false
    }
  }

  private async refreshBestEffort(): Promise<void> {
    try { await this.refreshEnvironment() } catch { /* a failed re-check must not undo a completed change */ }
  }

  private fail(agent: AgentKind, code: string, message: string): Result {
    // The caller gets the reason as a result; do not emit a progress 'failed' here: for ALREADY_RUNNING
    // that would make the UI mark an install that is actually still running as failed.
    return { ok: false, code, agent, message }
  }
}

function prefixVersion(packageJson: string): string | null {
  try {
    const version = (JSON.parse(readFileSync(packageJson, 'utf8')) as { version?: string }).version
    return typeof version === 'string' && version ? version : null
  } catch { return null }
}
