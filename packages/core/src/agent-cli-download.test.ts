import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { installAgent, resolveBinaryPath } from './agent-cli-download'

type Call = { file: string; args: string[]; options?: { signal?: AbortSignal; env?: NodeJS.ProcessEnv } }

const okExec = (calls: Call[]) => async (file: string, args: readonly string[], options?: { signal?: AbortSignal; env?: NodeJS.ProcessEnv }) => {
  calls.push({ file, args: [...args], options })
  if (args.includes('install')) return { stdout: 'added 1 package', stderr: '' }
  if (args.includes('--version')) return { stdout: '1.2.3\n', stderr: '' }
  return { stdout: '', stderr: '' }
}

describe('installAgent (acceptance)', () => {
  it('installs a pure-npm agent into the private prefix and verifies --version', async () => {
    const calls: Call[] = []
    const res = await installAgent('gemini', {
      platform: 'linux', arch: 'x64', libc: 'glibc',
      prefix: '/tmp/antumi-test-prefix',
      execFileImpl: okExec(calls) as never,
    })
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.version).toBe('1.2.3')
    const install = calls.find((c) => c.args.includes('install'))
    expect(install).toBeTruthy()
    expect(install!.args).toContain('--ignore-scripts')
    expect(install!.args).toContain('--prefix')
    expect(install!.args).toContain('/tmp/antumi-test-prefix')
    expect(install!.args).toContain('--registry')
    expect(install!.args).toContain('--userconfig')
    expect(install!.args).toContain('@google/gemini-cli')
    expect(install!.args).not.toContain('--global=true')
  })

  it('fails verification when --version prints nothing', async () => {
    const exec = async (_file: string, _args: readonly string[]) => ({ stdout: '', stderr: '' })
    const res = await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('VERIFICATION_FAILED')
  })

  it('refuses Windows and non-npm agents, and aliases of shared packages', async () => {
    const exec = async () => ({ stdout: '', stderr: '' })
    const win = await installAgent('gemini', { platform: 'win32', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(win.ok).toBe(false)
    if (!win.ok) expect(win.code).toBe('UNSUPPORTED_PLATFORM')
    const cursor = await installAgent('cursor', { platform: 'linux', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(cursor.ok).toBe(false)
    if (!cursor.ok) expect(cursor.code).toBe('UNSUPPORTED_AGENT')
    const alias = await installAgent('workbuddy', { platform: 'linux', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(alias.ok).toBe(false)
    if (!alias.ok) expect(alias.code).toBe('UNSUPPORTED_AGENT')
  })

  it('cancels a running install through the AbortSignal', async () => {
    const ac = new AbortController()
    const exec = async (_file: string, args: readonly string[]) => {
      if (args.includes('install')) {
        ac.abort()
        const error = new Error('aborted')
        ;(error as { name?: string }).name = 'AbortError'
        throw error
      }
      return { stdout: '', stderr: '' }
    }
    const res = await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', signal: ac.signal, execFileImpl: exec as never })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('CANCELLED')
  })

  it('reports a missing npm clearly instead of a bare ENOENT', async () => {
    const exec = async (_file: string, args: readonly string[]) => {
      if (args.length === 1 && args[0] === '--version') {
        throw Object.assign(new Error('spawn npm ENOENT'), { code: 'ENOENT' })
      }
      return { stdout: '', stderr: '' }
    }
    const res = await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('NPM_MISSING')
  })

  it('passes the abort signal down to execFile', async () => {
    const calls: Call[] = []
    const controller = new AbortController()
    await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', signal: controller.signal, execFileImpl: okExec(calls) as never })
    const install = calls.find((c) => c.args.includes('install'))
    expect(install?.options?.signal).toBe(controller.signal)
  })

  it('cleans npm/node environment overrides but keeps registry credentials', async () => {
    const calls: Call[] = []
    const before = { NODE_OPTIONS: process.env.NODE_OPTIONS, NPM_CONFIG_PREFIX: process.env.NPM_CONFIG_PREFIX, AUTH: process.env['npm_config_//registry.npmjs.org/:_authToken'] }
    process.env.NODE_OPTIONS = '--require /evil.js'
    process.env.NPM_CONFIG_PREFIX = '/evil'
    process.env['npm_config_//registry.npmjs.org/:_authToken'] = 'secret-token'
    try {
      await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', execFileImpl: okExec(calls) as never })
      const env = calls.find((c) => c.args.includes('install'))?.options?.env ?? {}
      expect(env.NODE_OPTIONS).toBeUndefined()
      expect(env.NPM_CONFIG_PREFIX).toBeUndefined()
      expect(env['npm_config_//registry.npmjs.org/:_authToken']).toBe('secret-token')
    } finally {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it('resolves codebuddy to prefix/bin/codebuddy (bin key, not the value path)', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-bin-'))
    try {
      const pkg = path.join(dir, 'lib', 'node_modules', '@tencent-ai', 'codebuddy-code')
      mkdirSync(pkg, { recursive: true })
      writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ bin: { cbc: 'bin/codebuddy', codebuddy: 'bin/codebuddy' } }))
      expect(resolveBinaryPath('codebuddy', { prefix: dir, platform: 'linux', arch: 'x64', libc: 'glibc' }))
        .toBe(path.join(dir, 'bin', 'codebuddy'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('treats a cancel during the npm preflight as CANCELLED', async () => {
    const exec = async (_file: string, args: readonly string[]) => {
      if (args.length === 1 && args[0] === '--version') {
        const error = new Error('aborted')
        ;(error as { name?: string }).name = 'AbortError'
        throw error
      }
      return { stdout: '', stderr: '' }
    }
    const controller = new AbortController()
    const res = await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', signal: controller.signal, execFileImpl: exec as never })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('CANCELLED')
  })
})
