// AgentCliDownloadService：下载队列 / 进度推送 / 取消 / 卸载 / 目录视图。
// 全局限一个安装（避免 npm 争用私有 prefix）；进度经 notify 广播到客户端。
import { existsSync } from 'node:fs'
import type { AgentKind, AgentCliStatus, AgentCliCatalog, AgentCliCatalogEntry } from '@antumi/protocol'
import { AGENT_NPM_CATALOG, DOWNLOADABLE_AGENTS, npmEntryOf, isDownloadable } from './agent-cli-catalog'
import { installAgent, uninstallAgent, resolveBinaryPath, resolveInstallPrefix, isSupportedPlatform, DEFAULT_REGISTRY, type DownloadProgress } from './agent-cli-download'

type Job = { agent: AgentKind; cancelled: boolean; controller: AbortController }

export class AgentCliDownloadService {
  private readonly jobs = new Map<AgentKind, Job>()
  private installing = false

  constructor(
    private readonly notify: (event: DownloadProgress) => void,
    private readonly refreshEnvironment: () => Promise<unknown>,
  ) {}

  isInstalling(agent: AgentKind): boolean { return this.jobs.has(agent) }

  /** 可下载安装目录 + 当前状态（合并 maintenance 的状态与私有 prefix 里的实际二进制）。 */
  catalog(statuses: AgentCliStatus[]): AgentCliCatalog {
    const byAgent = new Map(statuses.map((s) => [s.agent, s]))
    const platformSupported = isSupportedPlatform()
    const entries: AgentCliCatalogEntry[] = DOWNLOADABLE_AGENTS.map((agent) => {
      const entry = AGENT_NPM_CATALOG[agent]!
      const status = byAgent.get(agent)
      const bin = resolveBinaryPath(agent)
      const binaryPresent = Boolean(bin && existsSync(bin))
      let row: AgentCliCatalogEntry['status'] = 'not-installed'
      if (this.jobs.has(agent)) row = 'installing'
      else if (binaryPresent || (status?.path ?? null)) row = 'installed'
      return {
        agent,
        label: entry.label,
        package: entry.package,
        native: entry.native,
        aliasOf: entry.aliasOf ?? null,
        installed: row === 'installed',
        version: status?.currentVersion ?? null,
        status: row,
        platformSupported,
      }
    })
    return { entries, prefix: resolveInstallPrefix(), registry: DEFAULT_REGISTRY }
  }

  async start(agent: AgentKind): Promise<{ ok: boolean; code: string; agent: AgentKind; version?: string; message?: string }> {
    if (!isDownloadable(agent)) throw new Error('该 agent 不是 npm 可分发')
    const entry = npmEntryOf(agent)!
    if (entry.aliasOf) throw new Error(`请安装 ${entry.aliasOf}（同一 npm 包）`)
    if (this.jobs.has(agent)) return { ok: false, code: 'ALREADY_RUNNING', agent }
    if (this.installing) return { ok: false, code: 'BUSY', agent }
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

  cancel(agent: AgentKind): { code: string } {
    const job = this.jobs.get(agent)
    if (!job) return { code: 'NOT_RUNNING' }
    job.cancelled = true
    job.controller.abort()
    return { code: 'CANCELLING' }
  }

  async remove(agent: AgentKind): Promise<{ ok: boolean; code: string }> {
    const result = await uninstallAgent(agent)
    if (result.ok) await this.refreshEnvironment()
    return { ok: result.ok, code: result.code }
  }
}
