// Web entry: install the browser shim, ask for the core token if we have none, then load Antumi's
// real renderer unchanged.
import './shim'

const TOKEN_KEY = 'antumi.web.token'
const hasToken = (): boolean => Boolean(new URLSearchParams(location.search).get('token') || localStorage.getItem(TOKEN_KEY))

function showTokenPrompt(): void {
  const root = document.getElementById('root')
  if (!root) return
  root.innerHTML = ''
  const card = document.createElement('form')
  card.style.cssText = 'max-width:380px;margin:18vh auto;padding:28px;background:#0d0d0d;border:1px solid #1a1a1a;border-radius:12px;display:flex;flex-direction:column;gap:12px;color:#fff;font:14px/1.5 system-ui,sans-serif'
  const title = document.createElement('div')
  title.textContent = 'Antumi'
  title.style.cssText = 'color:#e0754c;font-size:28px'
  const hint = document.createElement('p')
  hint.textContent = '用 core 的 token 连接（~/.antumi/core.json 的 token）。'
  hint.style.cssText = 'margin:0;color:#aaa'
  const input = document.createElement('input')
  input.type = 'password'
  input.placeholder = 'core token'
  input.required = true
  input.style.cssText = 'padding:9px 11px;border:1px solid #202020;border-radius:8px;background:#000;color:#fff'
  const button = document.createElement('button')
  button.type = 'submit'
  button.textContent = '连接'
  button.style.cssText = 'padding:8px 12px;border-radius:8px;border:1px solid #e0754c;background:#e0754c;color:#1a0f0a;cursor:pointer'
  card.append(title, hint, input, button)
  card.onsubmit = (event) => {
    event.preventDefault()
    const value = input.value.trim()
    if (!value) return
    localStorage.setItem(TOKEN_KEY, value)
    location.reload()
  }
  root.append(card)
}

if (hasToken()) {
  void import('../../desktop/src/renderer/src/main')
} else {
  showTokenPrompt()
}
