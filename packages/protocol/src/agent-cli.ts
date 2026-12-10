import { z } from 'zod'
import { AgentKind } from './agent'
import { Terminal } from './terminal'

export const AgentCliStatus = z.object({
  agent: AgentKind,
  revision: z.number().int().nonnegative().default(0),
  currentVersion: z.string().nullable(),
  latestVersion: z.string().nullable(),
  path: z.string().nullable(),
  channel: z.enum(['npm', 'pnpm', 'bun', 'homebrew', 'native', 'desktop', 'unknown']),
  availability: z.enum(['current', 'available', 'managed', 'unknown', 'missing']),
  canUpgrade: z.boolean(),
  phase: z.enum(['idle', 'checking', 'starting', 'running', 'succeeded', 'unchanged', 'error', 'cancelled']),
  error: z.string().nullable(),
  checkedAt: z.number().nullable(),
  terminalId: z.string().nullable(),
  blockers: z.array(z.string()),
  upgradeCommand: z.string().nullable().optional(),
  // Set while the installed release, or else the latest, is newer than the one Antumi was checked
  // with: that release, and the command going back to it where core can prove the installation.
  compatibility: z.object({ checkedVersion: z.string(), newer: z.enum(['current', 'latest']), rollbackCommand: z.string().nullable() }).nullable().optional()
})
export type AgentCliStatus = z.infer<typeof AgentCliStatus>
export const AgentCliUpgrade = z.object({ status: AgentCliStatus, terminal: Terminal.nullable() })
export type AgentCliUpgrade = z.infer<typeof AgentCliUpgrade>

export function initialAgentCliStatus(agent: z.infer<typeof AgentKind>): AgentCliStatus {
  return { agent, revision: 0, currentVersion: null, latestVersion: null, path: null, channel: 'unknown', availability: 'unknown', canUpgrade: false, phase: 'idle', error: null, checkedAt: null, terminalId: null, blockers: [], upgradeCommand: null, compatibility: null }
}

// Built-in agent download: one row of the downloadable catalog, its status, and progress.
export const AgentCliCatalogEntry = z.object({
  agent: AgentKind,
  label: z.string(),
  package: z.string(),
  native: z.boolean(),
  aliasOf: AgentKind.nullable(),
  installed: z.boolean(),
  /** 装在 Antumi 私有 prefix 里（可由本功能卸载） */
  installedInPrefix: z.boolean(),
  /** 只被维护服务在系统 PATH/安装目录里探测到（不归本功能管理） */
  systemDetected: z.boolean(),
  version: z.string().nullable(),
  status: z.enum(['not-installed', 'installing', 'installed', 'broken']),
  platformSupported: z.boolean()
})
export type AgentCliCatalogEntry = z.infer<typeof AgentCliCatalogEntry>

export const AgentCliCatalog = z.object({
  entries: z.array(AgentCliCatalogEntry),
  prefix: z.string(),
  registry: z.string()
})
export type AgentCliCatalog = z.infer<typeof AgentCliCatalog>

export const AgentCliDownloadResult = z.object({
  ok: z.boolean(),
  code: z.string(),
  agent: AgentKind,
  version: z.string().optional(),
  message: z.string().optional()
})
export type AgentCliDownloadResult = z.infer<typeof AgentCliDownloadResult>

export const AgentCliDownloadProgress = z.object({
  agent: AgentKind,
  phase: z.enum(['resolving', 'install', 'verify', 'done', 'failed', 'cancelled']),
  status: z.enum(['started', 'completed', 'failed']),
  step: z.number().int().min(0).max(4),
  package: z.string().optional(),
  version: z.string().optional(),
  message: z.string().optional(),
  log: z.string().optional(),
  registry: z.string().optional(),
  executable: z.string().optional()
})
export type AgentCliDownloadProgress = z.infer<typeof AgentCliDownloadProgress>
