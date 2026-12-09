// AgentKind → npm 包 / 是否原生包。只列 npm 可分发的子集；
// curl/native 脚本类（cursor/kiro/omp/trae/codearts/antigravity/qoder*/hermes）不在内。
import type { AgentKind } from '@antumi/protocol'

export type AgentNpmEntry = {
  /** npm 包名（固定写死，调用方从不传包名，杜绝任意包安装） */
  readonly package: string
  /** 原生包：需要平台原生可选依赖，安装后必须做 native-layout 校验（claude/opencode） */
  readonly native: boolean
  /** 与另一个 agent 共用同一个 npm 包；已装则复用（workbuddy↔codebuddy） */
  readonly aliasOf?: AgentKind
  /** package.json 里主入口 bin 的名字（避免靠键序取错，如 codebuddy 首键是 cbc） */
  readonly bin?: string
  readonly label: string
}

export const AGENT_NPM_CATALOG: Partial<Record<AgentKind, AgentNpmEntry>> = {
  claude: { package: '@anthropic-ai/claude-code', native: true, label: 'Claude Code' },
  codex: { package: '@openai/codex', native: false, label: 'OpenAI Codex' },
  opencode: { package: '@opencode/cli', native: true, label: 'OpenCode' },
  gemini: { package: '@google/gemini-cli', native: false, label: 'Gemini CLI' },
  kimi: { package: '@moonshot-ai/kimi-code', native: false, label: 'Kimi Code' },
  codebuddy: { package: '@tencent-ai/codebuddy-code', native: false, label: 'CodeBuddy Code', bin: 'codebuddy' },
  workbuddy: { package: '@tencent-ai/codebuddy-code', native: false, label: 'WorkBuddy', aliasOf: 'codebuddy', bin: 'codebuddy' },
  dsh: { package: '@deepseek-ai/dsh', native: false, label: 'DeepSeek Harness' },
  pi: { package: '@earendil-works/pi-coding-agent', native: false, label: 'Pi' },
  mcode: { package: '@minimax-ai/code', native: false, label: 'MiniMax Code' },
  zcode: { package: 'zcode-app-cli', native: false, label: 'ZCode' },
}

export const DOWNLOADABLE_AGENTS = Object.keys(AGENT_NPM_CATALOG) as AgentKind[]

export function npmEntryOf(agent: AgentKind): AgentNpmEntry | undefined {
  return AGENT_NPM_CATALOG[agent]
}

export function isDownloadable(agent: AgentKind): boolean {
  return Object.hasOwn(AGENT_NPM_CATALOG, agent)
}
