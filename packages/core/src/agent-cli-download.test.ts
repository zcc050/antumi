import { describe, expect, it } from 'vitest'
import { installAgent } from './agent-cli-download'

type Call = { file: string; args: string[] }

const okExec = (calls: Call[]) => async (file: string, args: readonly string[]) => {
  calls.push({ file, args: [...args] })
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
    expect(install!.args).toContain('@google/gemini-cli')
    // 装到私有 prefix，绝不全局
    expect(install!.args).not.toContain('--global=true')
  })

  it('fails verification when --version prints nothing', async () => {
    const exec = async (_file: string, _args: readonly string[]) => ({ stdout: '', stderr: '' })
    const res = await installAgent('gemini', { platform: 'linux', arch: 'x64', libc: 'glibc', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('VERIFICATION_FAILED')
  })

  it('refuses Windows and non-npm agents', async () => {
    const exec = async () => ({ stdout: '', stderr: '' })
    const win = await installAgent('gemini', { platform: 'win32', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(win.ok).toBe(false)
    if (!win.ok) expect(win.code).toBe('UNSUPPORTED_PLATFORM')
    const cursor = await installAgent('cursor', { platform: 'linux', prefix: '/tmp/x', execFileImpl: exec as never })
    expect(cursor.ok).toBe(false)
    if (!cursor.ok) expect(cursor.code).toBe('UNSUPPORTED_AGENT')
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
})
