// Talks to the game's server and looks after the login.
import { PUBLIC_KEY, SERVER } from './config.js'

const SAVED = 'rival-suns-login'
let login = JSON.parse(localStorage.getItem(SAVED) || 'null')
let renewing = null

export const isSetUp = () => Boolean(SERVER && PUBLIC_KEY)
export const isLoggedIn = () => Boolean(login)

export class ServerError extends Error {
  constructor(message, status) { super(message); this.status = status }
}

function keep(answer) {
  login = answer && { access: answer.access_token, refresh: answer.refresh_token, until: Date.now() + answer.expires_in * 1000 }
  if (login) localStorage.setItem(SAVED, JSON.stringify(login))
  else localStorage.removeItem(SAVED)
}

async function post(path, body, token) {
  let response
  try {
    response = await fetch(SERVER + path, {
      method: 'POST',
      headers: { apikey: PUBLIC_KEY, 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
    })
  } catch {
    throw new ServerError("Can't reach the server. Check your connection and try again.", 0)
  }
  return { status: response.status, answer: await response.json().catch(() => ({})) }
}

export async function logIn(username, password) {
  const name = username.trim().toLowerCase()
  const { status, answer } = await post('/auth/v1/token?grant_type=password', { email: `${name}@rival-suns.invalid`, password })
  if (status === 200) return keep(answer)
  if (status === 400) throw new ServerError('Wrong username or password.', status)
  if (status === 429) throw new ServerError('Too many tries. Wait a few minutes, then try again.', status)
  throw new ServerError('The login service is not answering. Please try again.', status)
}

export async function logOut() {
  const token = login?.access
  keep(null)
  // "local" ends the login on this phone only.
  if (token) await post('/auth/v1/logout?scope=local', {}, token).catch(() => {})
}

async function renew() {
  // Another open copy of the page may have renewed the login already, so look again first.
  const saved = JSON.parse(localStorage.getItem(SAVED) || 'null')
  if (saved && saved.access !== login?.access && saved.until > Date.now() + 60000) { login = saved; return }
  const { status, answer } = await post('/auth/v1/token?grant_type=refresh_token', { refresh_token: login.refresh })
  if (status === 200) return keep(answer)
  if (status >= 400 && status < 500 && status !== 429) { keep(null); throw new ServerError('Please log in again.', 401) }
  throw new ServerError('The login service is not answering. Please try again.', status)
}

/** Asks the game to do something. */
export async function ask(action, details = {}) {
  if (!login) throw new ServerError('Please log in.', 401)
  if (login.until < Date.now() + 60000) await (renewing ??= renew().finally(() => { renewing = null }))
  const { status, answer } = await post('/functions/v1/game', { action, ...details }, login.access)
  if (status === 200) return answer
  if (status === 401) keep(null)
  throw new ServerError(answer.error || 'The server had a problem. Please try again.', status)
}
