// AgentCliDownloadService：下载队列 / 进度推送 / 取消 / 卸载 / 目录视图。
// 全局限一个安装（避免 npm 争用私有 prefix）；进度经 notify 广播到客户端。
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { AgentKind, AgentCliStatus, AgentCliCatalog, AgentCliCatalogEntry } from '@antumi/protocol'
import { AGENT_NPM_CATALOG, DOWNLOADABLE_AGENTS, npmEntryOf, isDownloadable } from './agent-cli-catalog'
import { installAgent, uninstallAgent, resolveBinaryPath, resolveInstallPrefix, isSupportedPlatform, DEFAULT_REGISTRY, type DownloadProgress } from './agent-cli-download'

type Job = { agent: AgentKind; cancelled: boolean; controller: AbortController }
type Result = { ok: boolean; code: string; agent: AgentKind; version?: string; message?: string }

export class AgentCliDownloadService {
  private readonly jobs = new Map<AgentKind, Job>()
  private installing = false

  constructor(
    private readonly notify: (event: DownloadProgress) => void,
    private readonly refreshEnvironment: () => Promise<unknown>,
  ) {}

  isInstalling(agent: AgentKind): boolean { return this.jobs.has(agent) }

  /** 可下载安装目录 + 当前状态；别名行（与别的 agent 共用同一个 npm 包）不单独列，避免误装/误卸。 */
  catalog(statuses: AgentCliStatus[]): AgentCliCatalog {
    const byAgent = new Map(statuses.map((s) => [s.agent, s]))
    const platformSupported = isSupportedPlatform()
    const prefix = resolveInstallPrefix()
    const entries: AgentCliCatalogEntry[] = DOWNLOADABLE_AGENTS
      .filter((agent) => !AGENT_NPM_CATALOG[agent]?.aliasOf)
      .map((agent) => {
        const entry = AGENT_NPM_CATALOG[agent]!
        const status = byAgent.get(agent)
        const bin = resolveBinaryPath(agent)
        const installedInPrefix = Boolean(bin && existsSync(bin))
        const systemDetected = !installedInPrefix && Boolean(status?.path)
        const packageDir = path.join(prefix, 'lib', 'node_modules', entry.package, 'package.json')
        const broken = !installedInPrefix && existsSync(packageDir)
        let row: AgentCliCatalogEntry['status'] = 'not-installed'
        if (this.jobs.has(agent)) row = 'installing'
        else if (installedInPrefix) row = 'installed'
        else if (broken) row = 'broken'
        return {
          agent,
          label: entry.label,
          package: entry.package,
          native: entry.native,
          aliasOf: null,
          installed: installedInPrefix,
          installedInPrefix,
          systemDetected,
          version: status?.currentVersion ?? null,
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
    if (this.installing) return this.fail(agent, 'BUSY', '已有另一个 Agent 在安装，请稍后')
    const job: Job = { agent, cancelled: false, controller: new AbortController() }
    this.jobs.set(agent, job)
    this.installing = true
    try {
      const result = await installAgent(agent, { signal: job.controller.signal, onProgress: (e) => this.notify(e) })
      if (result.ok) {
        await this.refreshEnvironment()
        return { ok: true, code: result.code, agent, version: result.version }
      }
      return { ok: false, code: result.code, agent, message: result.message }
    } finally {
      this.jobs.delete(agent)
      this.installing = false
    }
  }

  private fail(agent: AgentKind, code: string, message: string): Result {
    // The caller gets the reason as a result; do not emit a progress 'failed' here: for
    // ALREADY_RUNNING that would make the UI mark an install that is actually still running as failed.
    return { ok: false, code, agent, message }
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
    const bin = resolveBinaryPath(agent)
    if (!bin || !existsSync(bin)) {
      return { ok: false, code: 'NOT_IN_PREFIX', message: '它没有装在 Antumi 私有目录里（系统里装的请在对应包管理器卸载）' }
    }
    const result = await uninstallAgent(agent)
    if (result.ok) await this.refreshEnvironment()
    return { ok: result.ok, code: result.code }
  }
}
