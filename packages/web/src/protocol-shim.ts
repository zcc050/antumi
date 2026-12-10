// Web build of @antumi/protocol: everything is the real package, except coreUrl, which must reach
// the gateway's same-origin /rpc (the browser cannot open ws://127.0.0.1 on the NAS).
export * from '../../protocol/src/index'
import type { CoreEndpoint } from '../../protocol/src/index'

export function coreUrl(endpoint: Pick<CoreEndpoint, 'port' | 'token'>): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/rpc?token=${encodeURIComponent(endpoint.token)}`
}
