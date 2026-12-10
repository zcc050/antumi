// Antumi Web gateway: serves the browser client and proxies its WebSocket to core.
// core binds 127.0.0.1 and requires the token from <home>/core.json; this gateway is the only
// thing exposed (0.0.0.0), checks the same token, and forwards the handshake with it injected.
import http from 'node:http'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const publicDir = path.join(here, 'dist')
const HOST = process.env.WEB_HOST ?? '0.0.0.0'
const PORT = Number(process.env.WEB_PORT ?? 4780)
const home = process.env.ANTUMI_HOME ?? path.join(os.homedir(), '.antumi')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

function core() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(home, 'core.json'), 'utf8'))
    if (typeof raw.port === 'number' && typeof raw.token === 'string') return raw
  } catch { /* core not started yet */ }
  return null
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && timingSafeEqual(left, right)
}

function reject(socket, status, message) {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

// Transparent forward of the WebSocket handshake to core, token injected server-side.
function forward(req, socket, head) {
  const endpoint = core()
  if (!endpoint) return reject(socket, 503, 'core-not-running')
  const url = new URL(req.url, 'http://gateway')
  if (!safeEqual(url.searchParams.get('token') ?? '', endpoint.token)) return reject(socket, 401, 'bad-token')
  const upstream = net.connect(endpoint.port, '127.0.0.1', () => {
    const headers = { ...req.headers }
    headers.host = `127.0.0.1:${endpoint.port}`
    const lines = [`GET /?token=${encodeURIComponent(endpoint.token)} HTTP/1.1`]
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue
      if (Array.isArray(value)) for (const each of value) lines.push(`${key}: ${each}`)
      else lines.push(`${key}: ${value}`)
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head?.length) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://gateway')
  // Inside a packaged app the user opens the app entry with no token; hand the browser the core
  // token once (same origin, this host only) so the real UI loads without a paste step.
  if (url.pathname === '/' && process.env.WEB_AUTO_TOKEN === '1' && !url.searchParams.get('token')) {
    const endpoint = core()
    if (endpoint) {
      res.writeHead(302, { location: `/?port=${endpoint.port}&token=${encodeURIComponent(endpoint.token)}` })
      res.end()
      return
    }
  }
  if (url.pathname === '/health') {
    const endpoint = core()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, core: endpoint ? { port: endpoint.port, protocolVersion: endpoint.protocolVersion } : null }))
    return
  }
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '')
  const file = path.resolve(publicDir, rel)
  if (!file.startsWith(publicDir + path.sep) && file !== path.join(publicDir, 'index.html')) {
    res.writeHead(403).end()
    return
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      // Single-page app: unknown paths fall back to index.html.
      fs.readFile(path.join(publicDir, 'index.html'), (fallbackError, html) => {
        if (fallbackError) res.writeHead(404).end('not found')
        else res.writeHead(200, { 'content-type': MIME['.html'] }).end(html)
      })
      return
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    res.end(data)
  })
})

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://gateway')
  if (url.pathname !== '/rpc') return reject(socket, 404, 'not-found')
  forward(req, socket, head)
})

server.listen(PORT, HOST, () => {
  console.log(`[antumi-web] http://${HOST}:${PORT}  (core home ${home})`)
})
