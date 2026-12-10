import { SupportActions } from './ContactAuthor'
import { getLocale, t, tr } from '../i18n'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { AGENT_KINDS, AUTO_BACKEND, agentDescriptor, agentReadiness, backendChoice, backendChoices, type AgentCliInstallation, type AgentCliCatalogEntry, type AgentCliDownloadProgress, type AgentKind, type DetectedAgent, type EnvironmentCheck } from '@antumi/protocol'
import { refreshAgentCli, upgradeAgentCli, cancelAgentCliUpgrade, selectConversation, installAgentCli, refreshEnvironment, showTerminal, setChatSettings, useCore } from '../core-store'
import { cliStatusText, cliErrorText, cliBackendOutdated, cliChannelText, cliCompatibilityText } from '../agent-cli-text'
import { checkStatusText } from '../environment-text'
import { agentLabel, reasonText } from '../labels'
import { setPreference, usePreferences } from '../preferences'
import { CopyButton } from './CopyButton'
import { AgentIcon, RefreshIcon } from './icons'
import { Segmented, Toggle } from './SettingsControls'
import { agentReadinessText } from '../agent-readiness-text'
import { useProviderProbes } from '../provider-probes'
import { IntegrationHelp } from './IntegrationHelp'

// Turning one off takes it out of every choice of agent for new work; the last one on stays on.
function setEnabled(kind: AgentKind, enabled: boolean): void {
  const { disabledAgents } = usePreferences.getState()
  setPreference('disabledAgents', enabled ? disabledAgents.filter((each) => each !== kind) : [...new Set([...disabledAgents, kind])])
}

// What to type to put it right, copyable: an install for one that is not there, a sign-in for one
// with no account.
function Fix({ label, command }: { label: string; command: string }) {
  return (
    <p className="environment-fix">
      <span>{label}</span>
      <code>{command}</code>
      <CopyButton text={command} label={t('InstalledAgentsSettings.copyCommand')} />
    </p>
  )
}

// For an agent with more than one backend: which new conversations run on (agent-backend.ts).
function BackendControl({ kind, active }: { kind: AgentKind; active?: string | null }) {
  const labelId = useId()
  const settings = useCore((s) => s.chatSettings)
  // An older core keeps no choice.
  if (!settings?.agentBackends) return null
  const { backendNames } = agentDescriptor(kind, getLocale())
  const name = (backend: string) => backend === AUTO_BACKEND ? t('InstalledAgentsSettings.backendAuto') : backendNames?.[backend] ?? backend
  return (
    <div>
      <div className="agent-install-actions">
        <span id={labelId} className="settings-row-description">{t('InstalledAgentsSettings.backend')}</span>
        <Segmented<string>
          labelId={labelId}
          value={backendChoice(settings, kind) ?? AUTO_BACKEND}
          options={backendChoices(kind).map((value) => ({ value, label: name(value) }))}
          onChange={(next) => void setChatSettings({ agentBackends: { [kind]: next } })}
        />
      </div>
      <p className="settings-row-description">
        {active ? t('InstalledAgentsSettings.backendActive', { active: name(active) }) : t('InstalledAgentsSettings.backendHint')}
      </p>
    </div>
  )
}

function CliMaintenance({ kind, check }: { kind: AgentKind; check: EnvironmentCheck }) {
  const supported = useCore((s) => s.rpc?.features.includes('agent-cli-maintenance') ?? false)
  const status = useCore((s) => supported ? s.agentCli[kind] : undefined)
  const conversations = useCore((s) => s.conversations)
  const terminals = useCore((s) => s.terminals)
  const [opening, setOpening] = useState(false)
  const busy = opening || status?.phase === 'checking' || status?.phase === 'starting' || status?.phase === 'running'
  const running = status?.phase === 'running' || status?.phase === 'starting'
  const upgrade = async () => {
    if (opening) return
    setOpening(true)
    try { await upgradeAgentCli(kind) } finally { setOpening(false) }
  }
  const terminal = terminals.find((each) => each.id === status?.terminalId)
  const blockers = Object.values(conversations).filter((each) => each.sessionId && status?.blockers.includes(each.sessionId))
  const backendOutdated = cliBackendOutdated(status?.error ?? null)
  const operationVisible = status && status.phase !== 'idle' && !backendOutdated
  const updateAvailable = status?.availability === 'available'
  const error = status?.error && !backendOutdated ? cliErrorText(status.error) : null
  const path = check.path ?? status?.path
  const channelText = cliChannelText(status?.channel)
  // Only core proves how a CLI was installed; a guessed command could install a second copy.
  const upgradeCommand = status?.upgradeCommand ?? null
  const settled = status !== undefined && status.checkedAt !== null
  const canUpgradeInApp = Boolean(status?.canUpgrade && !backendOutdated)
  const compatibility = running ? null : status?.compatibility ?? null
  // An update Antumi cannot run itself shows what to type beside it, not only under details.
  const manualUpdate = updateAvailable && !operationVisible && !canUpgradeInApp && !backendOutdated ? upgradeCommand : null

  const upgradeButton = canUpgradeInApp && status?.availability !== 'current' && (
    <button type="button" className="button" disabled={busy} onClick={() => void upgrade()}>
      {opening ? t('agentCli.starting') : updateAvailable ? t('agentCli.upgrade') : t('agentCli.checkUpgrade')}
    </button>
  )
  return (
    <div className="agent-cli-maintenance">
      {(operationVisible || updateAvailable) && (
        <div className="agent-cli-summary" role="status">
          <span className="settings-row-description">
            {operationVisible ? cliStatusText(status) : status?.latestVersion ? t('agentCli.updateTo', { version: status.latestVersion }) : t('agentCli.available')}
          </span>
          {running ? (
            <button type="button" className="button" onClick={() => void cancelAgentCliUpgrade(kind)}>
              {t('agentCli.cancel')}
            </button>
          ) : (
            canUpgradeInApp && updateAvailable && upgradeButton
          )}
        </div>
      )}
      {manualUpdate && <Fix label={t('agentCli.upgradeUnavailableInApp')} command={manualUpdate} />}
      {compatibility && (
        <>
          <p className="settings-row-description">
            {cliCompatibilityText(compatibility, status?.latestVersion ?? null)}
            {!compatibility.rollbackCommand && t('agentCli.rollbackTo', { checked: compatibility.checkedVersion })}
          </p>
          {compatibility.rollbackCommand && <Fix label={t('agentCli.rollback')} command={compatibility.rollbackCommand} />}
        </>
      )}
      {operationVisible && error && <p className="settings-row-description" role="status">{error}<SupportActions error={error} /></p>}
      {blockers.map((conversation) => (
        <button key={conversation.id} type="button" className="button ghost" onClick={() => selectConversation(conversation.id)}>
          {t('agentCli.openConversation', { title: conversation.title })}
        </button>
      ))}
      {terminal && (
        <button type="button" className="button ghost" onClick={() => showTerminal(terminal.id)}>
          {t('agentCli.output')}
        </button>
      )}
      <details className="agent-cli-details">
        <summary>{t('InstalledAgentsSettings.details')}</summary>
        {check.signedIn === null && !agentDescriptor(kind).environment.verifyNativeModels && <p className="settings-row-description">{t('InstalledAgentsSettings.signInUnknown')}</p>}
        {(channelText || path) && (
          <p className="settings-row-description mono agent-row-where" title={path ?? undefined}>
            {channelText ? (path ? `${channelText} · ${path}` : channelText) : path}
          </p>
        )}
        {supported && <p className="settings-row-description">{status ? cliStatusText(status) : t('agentCli.checking')}</p>}
        {!operationVisible && error && <p className="settings-row-description">{error}<SupportActions error={error} /></p>}
        {settled && (canUpgradeInApp ? (
          <>
            <div className="agent-install-actions">
              {!running && !updateAvailable && upgradeButton}
              <button type="button" className="button ghost" disabled={busy} onClick={() => void refreshAgentCli(kind, true)}>
                {t('agentCli.check')}
              </button>
              {status.availability === 'managed' && (
                <span className="settings-row-description">{t('agentCli.checkUpgradeHint')}</span>
              )}
            </div>
            {upgradeCommand && <Fix label={t('agentCli.orRunInTerminal')} command={upgradeCommand} />}
          </>
        ) : (
          <>
            {manualUpdate ? null : upgradeCommand ? (
              <Fix
                label={backendOutdated ? t('agentCli.backendOutdatedUpgradeHint') : t('agentCli.upgradeUnavailableInApp')}
                command={upgradeCommand}
              />
            ) : status.channel !== 'desktop' && status.phase === 'idle' && status.availability !== 'missing' && status.error !== 'agent-cli-source-unknown' && (
              <p className="settings-row-description">{t('agentCli.manual')}</p>
            )}
            {!backendOutdated && (
              <div className="agent-install-actions">
                <button type="button" className="button ghost" disabled={busy} onClick={() => void refreshAgentCli(kind, true)}>
                  {t('agentCli.check')}
                </button>
              </div>
            )}
          </>
        ))}
      </details>
    </div>
  )
}

type NativeModelsCheck = { state: 'idle' } | { state: 'checking' } | { state: 'listed'; count: number } | { state: 'unavailable'; detail?: string }

function nativeModelsBadge(check: NativeModelsCheck): { text: string; level?: 'ok' | 'warning' } {
  if (check.state === 'listed') return { text: t('InstalledAgentsSettings.nativeModelsListed', { count: check.count }), level: 'ok' }
  if (check.state === 'unavailable') return { text: t('InstalledAgentsSettings.nativeModelsUnavailable'), level: 'warning' }
  return { text: t(check.state === 'checking' ? 'InstalledAgentsSettings.nativeModelsChecking' : 'InstalledAgentsSettings.nativeModelsUnchecked') }
}

function AgentRow({ kind, check, enabled, last }: { kind: AgentKind; check: EnvironmentCheck; enabled: boolean; last: boolean }) {
  const labelId = useId()
  const environment = useCore((s) => s.environment)
  const rpc = useCore((s) => s.rpc)
  const providers = useCore((s) => s.modelProviders)
  const disabled = usePreferences((s) => s.disabledAgents)
  const probes = useProviderProbes((s) => s.probes)
  const readiness = agentReadiness(kind, environment, disabled, providers, probes)
  const [nativeModels, setNativeModels] = useState<NativeModelsCheck>({ state: 'idle' })
  const checkNative = enabled && check.status === 'ok' && !check.problem && agentDescriptor(kind).environment.verifyNativeModels
  const canVerifyNative = rpc?.features.includes('chat-catalog-refresh') ?? false
  const nativeBadge = checkNative && readiness.state === 'unknown-auth'
  const nativeStatus = nativeModelsBadge(nativeModels)
  const nativeHelp = t('InstalledAgentsSettings.nativeModelsHelp', { agent: agentLabel(kind) })
  const badge = nativeBadge ? nativeStatus : {
    text: agentReadinessText(readiness, kind), level: readiness.state === 'ready' ? 'ok' : 'warning'
  }
  const verifyNative = async () => {
    if (!rpc || !canVerifyNative || nativeModels.state === 'checking') return
    setNativeModels({ state: 'checking' })
    try {
      const catalog = await rpc.call('conversations.chatCatalog', { agent: kind, refresh: true })
      if (catalog?.models.length) {
        setNativeModels({ state: 'listed', count: catalog.models.length })
        return
      }
      const problem = await rpc.call('conversations.chatCatalogProblem', { agent: kind })
      setNativeModels({ state: 'unavailable', detail: problem ? reasonText(problem.reason, problem.message) : undefined })
    } catch {
      setNativeModels({ state: 'unavailable' })
    }
  }
  const currentVersion = useCore((s) => {
    const cli = s.agentCli[kind]
    return cli?.path === check.path ? cli.currentVersion : null
  })
  const version = check.requiresStandaloneCli ? null : currentVersion ?? check.version ?? (check.status === 'unknown' ? t('InstalledAgentsSettings.versionUnknown') : null)
  return (
    <div className="settings-row agent-row" data-off={!enabled || undefined}>
      <span className="agent-row-icon" aria-hidden="true"><AgentIcon agent={kind} /></span>
      <div className="settings-row-text">
        <div className="agent-row-head">
          <span id={labelId} className="settings-row-label">{agentLabel(kind)}</span>
          {version && <span className="agent-row-version mono" title={check.path ?? undefined}>{version}</span>}
          {!enabled && <span className="agent-row-pill">{t('InstalledAgentsSettings.disabled')}</span>}
          {enabled && (
            <span className="environment-pill" data-level={badge.level} aria-live={nativeBadge ? 'polite' : undefined}>
              {badge.text}
            </span>
          )}
        </div>
        {readiness.state === 'ready' && readiness.via === 'account' && readiness.authSource === 'native-provider' && <p className="settings-row-description">{t('InstalledAgentsSettings.nativeProviderHint')}</p>}
        {check.requiresStandaloneCli ? (
          <Fix label={checkStatusText(check)} command={agentDescriptor(kind, getLocale()).environment.install} />
        ) : check.status === 'unknown' && <p className="settings-row-description">{tr('InstalledAgentsSettings.checkWhetherTheCliCanStart', { value1: checkStatusText(check), value2: agentDescriptor(kind, getLocale()).environment.outdated?.hint ?? '' })}</p>}
        {checkNative ? (
          <div className="agent-install-actions">
            {canVerifyNative && (
              <button type="button" className="button" onClick={() => void verifyNative()} disabled={nativeModels.state === 'checking'}>
                {t(nativeModels.state === 'idle' || nativeModels.state === 'checking' ? 'InstalledAgentsSettings.verifyNativeModels' : 'InstalledAgentsSettings.verifyNativeModelsAgain')}
              </button>
            )}
            {!nativeBadge && nativeModels.state !== 'idle' && <span className="environment-pill" data-level={nativeStatus.level} aria-live="polite">{nativeStatus.text}</span>}
            <span className="settings-row-description" aria-live="polite">
              {nativeModels.state === 'unavailable' ? nativeModels.detail ?? nativeHelp : canVerifyNative ? t('InstalledAgentsSettings.nativeModelsHint') : nativeHelp}
            </span>
          </div>
        ) : (readiness.state === 'needs-account' || readiness.state === 'needs-provider' || readiness.state === 'unknown-auth' || readiness.state === 'authorize-on-use') && <Fix label={t('InstalledAgentsSettings.signIn')} command={agentDescriptor(kind, getLocale()).environment.signIn} />}
        {backendChoices(kind).length > 0 && <BackendControl kind={kind} active={check.runtime?.active} />}
        <CliMaintenance kind={kind} check={check} />
      </div>
      <div className="settings-row-control">
        <Toggle
          labelId={labelId}
          checked={enabled}
          disabled={enabled && last}
          title={enabled && last ? t('InstalledAgentsSettings.keepAtLeastOneAgentEnabled') : undefined}
          onChange={(next) => setEnabled(kind, next)}
        />
      </div>
    </div>
  )
}

// One Antumi can run but this machine does not have: dimmed, with what to type to install it.
function MissingAgentRow({ kind, installation }: { kind: AgentKind; installation?: AgentCliInstallation }) {
  const environment = agentDescriptor(kind, getLocale()).environment
  const windows = useCore((s) => s.rpc?.home?.windows)
  // An installation is offered without the application too, for a runtime Antumi downloads itself.
  const appFound = useCore((s) => s.environment?.detectedAgents?.some((each) => each.id === kind && each.locations.some((location) => location.source === 'application')) ?? false)
  const [opening, setOpening] = useState(false)
  const terminal = useCore((s) => installation ? s.terminals.findLast((each) => !each.conversationId && each.command === installation.command) : undefined)
  const running = terminal && !terminal.exited
  const failed = terminal?.exited && terminal.exitCode !== 0
  const install = async () => {
    if (opening) return
    if (running) { showTerminal(terminal.id); return }
    setOpening(true)
    try { await installAgentCli(kind) } finally { setOpening(false) }
  }
  return (
    <div className="settings-row agent-row" data-off>
      <span className="agent-row-icon" aria-hidden="true"><AgentIcon agent={kind} /></span>
      <div className="settings-row-text">
        <div className="agent-row-head">
          <span className="settings-row-label">{agentLabel(kind)}</span>
          <span className="agent-row-pill">{environment.missing?.status ?? (appFound ? t('InstalledAgentsSettings.cliNotFound') : t('AgentPicker.notInstalled'))}</span>
        </div>
        <p className="settings-row-description">{environment.missing?.hint ?? (appFound ? t('InstalledAgentsSettings.appDetectedInstallItsCliToUseIt', { value1: agentLabel(kind) }) : environment.role)}</p>
        {backendChoices(kind).length > 0 && <BackendControl kind={kind} active={null} />}
        {!installation && <Fix label={t('InstalledAgentsSettings.install')} command={environment.install} />}
        {installation && (
          <div className="agent-install-actions">
            <button type="button" className="button" disabled={opening} onClick={() => void install()}>
              {opening ? t('InstalledAgentsSettings.openingTerminal') : running ? t('InstalledAgentsSettings.viewInstallationProgress') : failed ? t('InstalledAgentsSettings.retryInstallation') : t('InstalledAgentsSettings.installInTerminal')}
            </button>
            {terminal?.exited && <button type="button" className="button ghost" onClick={() => showTerminal(terminal.id)}>{t('InstalledAgentsSettings.viewInstallationOutput')}</button>}
            {terminal?.exited && <span className="settings-row-description">{failed ? t('InstalledAgentsSettings.installationFailedExitCodeReviewOutputAndRetry', { value1: terminal.exitCode ?? t('InstalledAgentsSettings.unknown') }) : t('InstalledAgentsSettings.installationCommandFinishedIfCliIsStillMissing')}</span>}
          </div>
        )}
        {installation && (
          <details className="agent-cli-details">
            <summary>{t('InstalledAgentsSettings.details')}</summary>
            <Fix label={t('agentCli.orRunInTerminal')} command={installation.command} />
          </details>
        )}
        {kind === 'zcode' && windows && (
          <details className="agent-cli-details">
            <summary>{t('InstalledAgentsSettings.zcodeCustomInstall')}</summary>
            <p className="settings-row-description">{t('InstalledAgentsSettings.zcodeJunctionHelp')}</p>
            <Fix label={t('InstalledAgentsSettings.zcodeJunctionCommand')} command={String.raw`mklink /J "%LOCALAPPDATA%\Programs\ZCode" "D:\Apps\ZCode"`} />
          </details>
        )}
      </div>
    </div>
  )
}

function DetectedAgentRow({ agent }: { agent: DetectedAgent }) {
  const cli = agent.cliCheck
  let cliLabel = t('InstalledAgentsSettings.appFoundAgentCommandNotFound')
  if (cli?.status === 'responded') cliLabel = t('InstalledAgentsSettings.commandResponded', { value1: cli.version ? ` · ${cli.version}` : t('InstalledAgentsSettings.versionNotRecognized') })
  else if (cli?.reason === 'windows-shim') cliLabel = t('InstalledAgentsSettings.commandFoundCannotVerifyVersionThroughWindowsCommand')
  else if (cli?.reason === 'probe-failed') cliLabel = t('InstalledAgentsSettings.commandFoundVersionCheckFailedMayNotStart')
  else if (agent.locations.some((location) => location.source === 'cli')) cliLabel = t('InstalledAgentsSettings.commandFoundVersionNotVerified')
  return (
    <div className="settings-row agent-row">
      <span className="agent-row-icon" aria-hidden="true"><AgentIcon agent={null} /></span>
      <div className="settings-row-text">
        <div className="agent-row-head">
          <span className="settings-row-label">{agent.name}</span>
          <span className="agent-row-pill">{t('InstalledAgentsSettings.notSupportedYet')}</span>
        </div>
        <p className="settings-row-description">{cliLabel}</p>
        {agent.locations.map(({ source, path }) => (
          <p key={`${source}:${path}`} className="settings-row-description mono agent-row-where" title={path}>
            {source === 'cli' ? t('chatTools.command') : t('InstalledAgentsSettings.app')} · {path}
          </p>
        ))}
      </div>
    </div>
  )
}

// collapsible: the user can close it. It starts open, so what can be installed is in view.
function Group({ title, count, collapsible = false, children }: { title: string; count: number; collapsible?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  if (count === 0) return null
  if (collapsible) return (
    <details className="agent-group" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="agent-group-head">
        <span className="agent-group-title">{title}</span>
        <span className="agent-list-count">{count}</span>
      </summary>
      {children}
    </details>
  )
  return (
    <div className="agent-group">
      <div className="agent-group-head">
        <span className="agent-group-title">{title}</span>
        <span className="agent-list-count">{count}</span>
      </div>
      {children}
    </div>
  )
}

// Every agent in one place, as core found them: the ones Antumi runs, each on until turned off (off,
// it is not offered for new tasks and conversations; what already runs on it carries on); the
// ones it runs that are not installed, with how to install them; and others it found but cannot
// run yet. Git, which is not an agent, is under 关于.
export function InstalledAgentsSettings() {
  const environment = useCore((s) => s.environment)
  const installationSupported = useCore((s) => s.rpc?.features.includes('agent-cli-installation') ?? false)
  const maintenanceSupported = useCore((s) => s.rpc?.features.includes('agent-cli-maintenance') ?? false)
  const cliStatuses = useCore((s) => s.agentCli)
  useEffect(() => { if (maintenanceSupported) void refreshAgentCli() }, [maintenanceSupported])
  const disabled = usePreferences((s) => s.disabledAgents)
  const [checking, setChecking] = useState(false)
  const checkOf = (kind: AgentKind) => environment?.checks.find((each) => each.tool === kind)
  const found = AGENT_KINDS.flatMap((kind) => {
    const check = checkOf(kind)
    return check && check.status !== 'missing' ? [{ kind, check }] : []
  })
  const missing = AGENT_KINDS.filter((kind) => checkOf(kind)?.status === 'missing')
  const other = environment?.detectedAgents?.filter((agent) => !AGENT_KINDS.some((kind) => kind === agent.id)) ?? []
  const enabledCount = found.filter(({ kind }) => !disabled.includes(kind)).length
  const recheck = async () => {
    setChecking(true)
    try {
      await Promise.all([refreshEnvironment(), ...(maintenanceSupported ? [refreshAgentCli(undefined, true)] : [])])
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="agent-list">
      <div className="agent-list-head">
        <span className="agent-list-title">{t('InstalledAgentsSettings.agentsOnThisComputer')}</span>
        <button type="button" className="button ghost agent-list-refresh" onClick={() => void recheck()} disabled={checking} title={t('InstalledAgentsSettings.scanAgainAfterInstallingOrSigningIn')}>
          <RefreshIcon />
          {checking ? t('InstalledAgentsSettings.scanning') : t('InstalledAgentsSettings.scanAgain')}
        </button>
      </div>
      {!environment && <p className="settings-row-description agent-list-note">{t('InstalledAgentsSettings.notScannedYet')}</p>}
      {maintenanceSupported && found.some(({ kind }) => cliBackendOutdated(cliStatuses[kind]?.error ?? null)) && (
        <div className="agent-cli-notice" role="status">
          <p className="settings-row-description">{t('agentCli.backendNotice')}</p>
          <details className="agent-cli-details">
            <summary>{t('InstalledAgentsSettings.details')}</summary>
            <p className="settings-row-description">{t('agentCli.backendNoticeDetails')}</p>
          </details>
        </div>
      )}
      <Group title={t('InstalledAgentsSettings.installed')} count={found.length}>
        {found.map(({ kind, check }) => (
          <AgentRow key={JSON.stringify([kind, check.path, check.version])} kind={kind} check={check} enabled={!disabled.includes(kind)} last={enabledCount <= 1} />
        ))}
      </Group>
      <Group title={t('InstalledAgentsSettings.availableToInstall')} count={missing.length} collapsible={found.length > 0}>
        {missing.map((kind) => <MissingAgentRow key={kind} kind={kind} installation={installationSupported ? environment?.cliInstallations?.find((each) => each.agent === kind) : undefined} />)}
      </Group>
      <Group title={t('InstalledAgentsSettings.notSupportedYet')} count={other.length}>
        <p className="settings-row-description agent-list-note">{t('InstalledAgentsSettings.foundOnThisComputerButCannotRunIn')}</p>
        {other.map((agent) => <DetectedAgentRow key={agent.id} agent={agent} />)}
      </Group>
      {environment && (
        <details className="environment-search-path">
          <summary>{tr('InstalledAgentsSettings.antumiSearchesTheseDirectoriesForCommands', { value1: environment.searchPath.length })}</summary>
          <p className="settings-row-description">{t('InstalledAgentsSettings.pathUsedByCoreAndAgentsPlusCommon')}</p>
          <ul className="mono">
            {environment.searchPath.map((dir) => (
              <li key={dir}>{dir}</li>
            ))}
          </ul>
        </details>
      )}
      <DownloadableAgents />
      <IntegrationHelp kind="agent" />
    </div>
  )
}

function downloadPhaseText(phase: AgentCliDownloadProgress['phase']): string {
  switch (phase) {
    case 'resolving': return '准备中'
    case 'install': return '下载安装中'
    case 'verify': return '校验中'
    case 'done': return '完成'
    case 'failed': return '失败'
    case 'cancelled': return '已取消'
    default: return String(phase)
  }
}

// Built-in agent download: the npm-distributable catalog, one-click install into a private prefix, with progress.
function DownloadableAgents() {
  const rpc = useCore((s) => s.rpc)
  const supported = rpc?.features.includes('agent-cli-download') ?? false
  const [entries, setEntries] = useState<AgentCliCatalogEntry[] | null>(null)
  const [prefix, setPrefix] = useState('')
  const [progress, setProgress] = useState<Partial<Record<AgentKind, AgentCliDownloadProgress>>>({})
  const [removing, setRemoving] = useState<Set<AgentKind>>(() => new Set())
  const [error, setError] = useState<Partial<Record<AgentKind, string>>>({})
  const [loadFailed, setLoadFailed] = useState(false)
  const clearProgress = (agent: AgentKind) => {
    setProgress((current) => {
      const next = { ...current }
      delete next[agent]
      return next
    })
  }
  const setAgentError = (agent: AgentKind, message: string) => setError((current) => ({ ...current, [agent]: message }))
  const load = async () => {
    if (!rpc) return
    try {
      const result = await rpc.call('system.agentCliCatalog', {})
      setEntries(result.entries)
      setPrefix(result.prefix)
      setLoadFailed(false)
    } catch {
      setEntries([])
      setLoadFailed(true)
    }
  }
  useEffect(() => { if (supported) void load() }, [supported, rpc])
  useEffect(() => {
    if (!rpc || !supported) return
    const off = rpc.on('system.agentCliDownloadProgress', (event) => {
      setProgress((current) => ({ ...current, [event.agent]: event }))
      if (event.phase === 'done') setAgentError(event.agent, '')
      if (event.phase === 'cancelled') clearProgress(event.agent)
      if (event.phase === 'failed') setAgentError(event.agent, event.message ?? '安装失败')
      if (event.phase === 'done' || event.phase === 'failed' || event.phase === 'cancelled') void load()
    })
    return off
  }, [rpc, supported])
  if (!supported) return null
  const platformOk = entries ? entries.some((entry) => entry.platformSupported) : true
  const start = async (agent: AgentKind) => {
    if (!rpc) return
    setAgentError(agent, '')
    setProgress((current) => ({ ...current, [agent]: { agent, phase: 'resolving', status: 'started', step: 0 } }))
    try {
      const result = await rpc.call('system.downloadAgentCli', { agent })
      // The install runs to completion before this returns; progress events drive the row in between.
      if (!result.ok) {
        clearProgress(agent)
        if (result.code !== 'CANCELLED') setAgentError(agent, result.message ?? result.code)
      }
    } catch (cause) {
      clearProgress(agent)
      setAgentError(agent, String((cause as { message?: string }).message ?? cause))
    } finally {
      // The job is gone by the time this returns, so this refresh never sees `installing`.
      void load()
    }
  }
  const cancel = async (agent: AgentKind) => {
    try {
      const result = await rpc?.call('system.cancelAgentCliDownload', { agent })
      if (result && result.code === 'NOT_RUNNING') {
        clearProgress(agent)
        void load()
      }
    } catch { /* ignore */ }
  }
  const remove = async (agent: AgentKind) => {
    if (!rpc) return
    setAgentError(agent, '')
    setRemoving((current) => new Set(current).add(agent))
    try {
      const result = await rpc.call('system.removeAgentCli', { agent })
      if (!result.ok) setAgentError(agent, result.message ?? result.code)
    } catch (cause) {
      setAgentError(agent, String((cause as { message?: string }).message ?? cause))
    } finally {
      setRemoving((current) => {
        const next = new Set(current)
        next.delete(agent)
        return next
      })
      void load()
    }
  }
  return (
    <Group title="可下载安装（内置下载 Agent）" count={entries === null || loadFailed ? 1 : entries.length}>
      {entries === null && !loadFailed && <p className="settings-row-description agent-list-note">加载中…</p>}
      {loadFailed && <p className="settings-row-description agent-list-note">无法读取可下载目录（core 可能不支持或连接异常）。</p>}
      {entries !== null && !platformOk && <p className="settings-row-description agent-list-note">当前平台不支持一键下载（仅 Linux/macOS）。</p>}
      {entries?.map((entry) => {
        if (entry.aliasOf) return null
        const live = progress[entry.agent]
        const installing = entry.status === 'installing' || (live !== undefined && ['resolving', 'install', 'verify'].includes(live.phase))
        const busyRemoving = removing.has(entry.agent)
        const lastError = error[entry.agent]
        const versionText = entry.installedInPrefix
          ? (entry.version ?? '已安装')
          : entry.systemDetected
            ? `系统安装${entry.version ? ` ${entry.version}` : ''}`
            : entry.package
        const canRemove = entry.installedInPrefix || entry.status === 'broken'
        return (
          <div key={entry.agent} className="settings-row agent-row">
            <span className="agent-row-icon" aria-hidden="true"><AgentIcon agent={entry.agent} /></span>
            <div className="settings-row-text">
              <div className="agent-row-head">
                <span className="settings-row-label">{entry.label}</span>
                <span className="agent-row-version mono">{versionText}</span>
              </div>
              {installing && live
                ? <p className="settings-row-description" role="status" aria-live="polite"><progress value={live.step} max={4} aria-label="安装进度" /> {downloadPhaseText(live.phase)}{live.version ? ` · ${live.version}` : ''}{live.message ? ` · ${live.message}` : ''}</p>
                : <p className="settings-row-description">{entry.installedInPrefix ? '已安装到私有目录' : entry.systemDetected ? '已在系统中安装（不由这里管理）' : entry.status === 'broken' ? '安装不完整，可卸载后重装' : '未安装'}</p>}
              {lastError && <p className="settings-row-description" style={{ color: 'var(--danger)' }} role="status">{lastError}</p>}
            </div>
            {busyRemoving
              ? <button type="button" className="button" disabled>卸载中…</button>
              : installing
                ? <button type="button" className="button" onClick={() => void cancel(entry.agent)}>取消</button>
                : canRemove
                  ? <button type="button" className="button" onClick={() => void remove(entry.agent)}>卸载</button>
                  : <button type="button" className="button" disabled={!platformOk} onClick={() => void start(entry.agent)}>安装</button>}
          </div>
        )
      })}
      <p className="settings-row-description agent-list-note">私有目录：{prefix || '（未连接）'}</p>
    </Group>
  )
}
