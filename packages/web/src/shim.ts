// Browser shim for the Electron preload bridge (window.antumi). Only the handful of methods the
// renderer calls are real; everything else resolves to undefined so pages that use them degrade
// quietly instead of crashing. getCoreEndpoint supplies the token the gateway checks.
const TOKEN_KEY = 'antumi.web.token'

function token(): string {
  const fromQuery = new URLSearchParams(window.location.search).get('token')
  if (fromQuery) {
    localStorage.setItem(TOKEN_KEY, fromQuery)
    return fromQuery
  }
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

const noop = async (): Promise<undefined> => undefined
const subscription = (): (() => void) => () => {}

const known: Record<string, unknown> = {
  platform: 'linux',
  desktopPetSupported: false,
  getCoreEndpoint: async (): Promise<{ port: number; token: string; pid: number; protocolVersion: number } | null> => {
    const value = token()
    return value ? { port: 1, token: value, pid: 0, protocolVersion: 20 } : null
  },
  setBadge: noop,
  setLoginItem: noop,
  setUpdateAutomatic: noop,
  requestPopupMode: noop,
  wallpaperSetFile: noop,
  wallpaperSetBytes: noop,
  onNotificationClick: subscription,
  onFullScreenChange: subscription,
  onVoiceInstallState: subscription,
}

const shim = new Proxy(known, {
  get(target, property) {
    if (property in target) return target[property as string]
    // Unknown Electron IPC: a no-op async function keeps callers that await it working.
    return async () => undefined
  },
})

;(window as unknown as { antumi: unknown }).antumi = shim
