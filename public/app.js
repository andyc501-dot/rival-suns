import { ask, isLoggedIn, isSetUp, logIn, logOut } from './server.js'

const main = document.getElementById('main')
const nav = document.getElementById('nav')
const message = document.getElementById('message')
let home = null
let screen = 'home'
let clockOffset = 0
let refreshed = 0

// ---- Small helpers ----

/** Makes a piece of the page. Text is always added as text, so names can't smuggle in code. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k === 'style') for (const [name, value] of Object.entries(v)) node.style.setProperty(name, value)
    else if (k in node && k !== 'list') node[k] = v
    else node.setAttribute(k, v)
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false))
  return node
}
const section = (title, ...children) => el('section', {}, el('h2', {}, title), ...children)
const number = (n, places = 0) => n.toLocaleString('en-GB', { maximumFractionDigits: places })
const time = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const field = (label, props) => el('label', {}, label, el('input', props))
const choice = (label, name, options, value) =>
  el('label', {}, label, el('select', { name }, options.map(([v, t]) => el('option', { value: v, selected: v === value }, t))))

let messageTimer
function say(text, bad = false) {
  clearTimeout(messageTimer)
  message.textContent = text
  message.className = bad ? 'bad' : ''
  messageTimer = setTimeout(() => { message.textContent = '' }, bad ? 8000 : 5000)
}

/** Runs something that takes time: turns the button off while it works, and shows any problem. */
async function busy(button, work) {
  if (button) { button.disabled = true; message.textContent = '' }
  try { await work() } catch (e) {
    say(e.message, true)
    if (e.status === 401) { home = null; draw() }
  } finally { if (button) button.disabled = false }
}
const press = (text, work, main = false) => el('button', { type: 'button', className: main ? 'main' : '', onclick: (e) => busy(e.currentTarget, work) }, text)
const form = (button, work, ...fields) => el('form', {
  onsubmit: (e) => { e.preventDefault(); const f = e.currentTarget; busy(e.submitter, () => work(Object.fromEntries(new FormData(f)), f)) },
}, ...fields, el('button', { className: 'main' }, button))

// ---- Moving between screens ----

async function load() {
  home = await ask('home')
  refreshed = Date.now()
  if (home.now) clockOffset = new Date(home.now) - Date.now()
}

const SCREENS = { home: ['Home', drawHome], battle: ['Battle tester', drawBattle], owner: ['Owner', drawOwner] }

function draw() {
  nav.replaceChildren()
  if (!isSetUp()) return main.replaceChildren(section('Nearly ready', el('p', {}, "The game isn't connected to its server yet.")))
  if (!isLoggedIn() || !home) return drawLogIn()
  if (home.me.mustChangePassword) return drawChoosePassword()
  if (home.me.isOwner) {
    nav.append(...Object.entries(SCREENS).map(([id, [name]]) => el('button', {
      type: 'button', ...(id === screen && { 'aria-current': 'page' }), onclick: () => { screen = id; draw() },
    }, name)))
  }
  SCREENS[screen][1]()
}

// ---- Logging in and passwords ----

function drawLogIn() {
  main.replaceChildren(section('Log in',
    form('Log in', async (f) => { await logIn(f.username, f.password); await load(); screen = 'home'; draw(); keepDevice() },
      field('Username', { name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true }),
      field('Password', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    el('p', { className: 'quiet', style: { 'margin': '.75rem 0 0' } }, "Forgotten your password? Ask the game's owner for a new one.")))
}

const passwordForm = () => form('Save my password', async (f) => {
  if (f.password !== f.again) throw new Error("Those passwords don't match.")
  await ask('change_password', { password: f.password })
  // Changing a password ends every login, so log straight back in.
  await logIn(home.me.username, f.password)
  await load()
  draw()
  say('Password saved.')
},
  el('input', { type: 'text', name: 'username', autocomplete: 'username', value: home.me.username, hidden: true }),
  field('New password (at least 10 characters)', { name: 'password', type: 'password', autocomplete: 'new-password', minLength: 10, required: true }),
  field('Type it again', { name: 'again', type: 'password', autocomplete: 'new-password', required: true }))

function drawChoosePassword() {
  main.replaceChildren(section('Choose your own password',
    el('p', {}, `Welcome, ${home.me.username}. Pick a password that only you know. You can't play until you do.`), passwordForm()))
}

// ---- Home ----

const serverNow = () => Date.now() + clockOffset
function countdown() {
  const s = Math.max(0, Math.round((new Date(home.clock.next) - serverNow()) / 1000))
  const pad = (n) => String(n).padStart(2, '0')
  return s === 0 ? 'Any moment now' : `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

function drawHome() {
  const { clock, notifications, me } = home
  main.replaceChildren(
    section(`Tick ${number(clock.tick)}`,
      clock.paused ? el('p', { className: 'big' }, 'Paused') : el('p', { className: 'big', id: 'countdown' }, countdown()),
      el('p', { className: 'quiet' }, clock.paused ? 'The game will carry on from this tick.' : `until the next tick. One tick is ${clock.minutes === 60 ? '1 hour' : `${clock.minutes} minutes`}.`)),
    section('Notifications', ...drawNotifications(notifications)),
    section(`Logged in as ${me.username}`,
      el('details', {}, el('summary', {}, 'Change my password'), el('div', { style: { 'margin-top': '.75rem' } }, passwordForm())),
      el('p', {}), press('Log out', async () => { await forgetDevice(); await logOut(); home = null; draw() })),
  )
}

setInterval(() => {
  const spot = document.getElementById('countdown')
  if (!spot || document.hidden) return
  spot.textContent = countdown()
  // Once a tick is due, look again every 10 seconds until it has happened.
  if (new Date(home.clock.next) < serverNow() && Date.now() - refreshed > 10000) refresh()
}, 1000)

async function refresh() {
  refreshed = Date.now()
  try { await load() } catch (e) { if (e.status === 401) { home = null; draw(); say(e.message, true) } return }
  // Leave the screen alone if someone is part way through typing.
  const typing = ['INPUT', 'SELECT'].includes(document.activeElement?.tagName)
  if (home.me.mustChangePassword || (screen === 'home' && !typing)) draw()
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && home && Date.now() - refreshed > 10000) refresh() })

// ---- Notifications ----

const canNotify = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const isApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const worker = canNotify() ? navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready) : null
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const sameKey = (buffer, key) => { const a = new Uint8Array(buffer ?? 0), b = bytes(key); return a.length === b.length && a.every((x, i) => x === b[i]) }
const currentDevice = async () => worker && (await worker).pushManager.getSubscription()

function drawNotifications(n) {
  if (!canNotify()) {
    return [el('p', {}, isApple
      ? 'On an iPhone, first add the game to your home screen: tap Share, then "Add to Home Screen". Then open it from there.'
      : "This browser can't show notifications. Try Chrome.")]
  }
  const status = el('p', { className: 'quiet' }, 'Checking this phone…')
  const buttons = el('div')
  currentDevice().then((device) => {
    const on = device && Notification.permission === 'granted' && sameKey(device.options.applicationServerKey, n.publicKey) && n.devices > 0
    if (on) {
      status.className = 'good'
      status.textContent = 'On for this phone.'
      buttons.append(
        el('div', { className: 'row' }, press('Send a test', async () => {
          await ask('test_notification')
          say('On its way in 1 to 2 minutes. Close the game now to check it arrives.')
        }), press('Turn off', async () => { await forgetDevice(); await load(); draw() })),
        el('div', { className: 'row' }, el('span', {}, 'Tell me when the next tick happens'),
          press(n.tickAlert ? 'Cancel' : 'Tell me', async () => { await ask('tick_alert', { on: !n.tickAlert }); await load(); draw() })))
    } else if (Notification.permission === 'denied') {
      status.textContent = "Blocked for this page. Allow notifications for it in your browser's site settings, then come back."
    } else {
      status.textContent = 'Off for this phone.'
      buttons.append(press('Turn on notifications', turnOn, true))
    }
  }).catch(() => { status.textContent = "This phone wouldn't say whether notifications are on." })
  return [status, buttons]
}

async function turnOn() {
  if (await Notification.requestPermission() !== 'granted') { draw(); throw new Error('Notifications were not allowed.') }
  const push = (await worker).pushManager
  let device = await push.getSubscription()
  const key = home.notifications.publicKey
  if (device && !sameKey(device.options.applicationServerKey, key)) { await device.unsubscribe(); device = null }
  try { device ??= await push.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }) } catch {
    throw new Error("This phone's notification service didn't answer. Please try again.")
  }
  await ask('add_device', { subscription: device.toJSON() })
  await load()
  draw()
  say('Notifications are on.')
}

/** After logging in, links this phone to whoever is now playing on it. */
async function keepDevice() {
  try {
    if (!home?.notifications || Notification.permission !== 'granted') return
    const device = await currentDevice()
    if (!device || !sameKey(device.options.applicationServerKey, home.notifications.publicKey)) return
    await ask('add_device', { subscription: device.toJSON() })
    await load()
    draw()
  } catch { /* they can still turn it on by hand */ }
}

async function forgetDevice() {
  const device = await currentDevice().catch(() => null)
  if (!device) return
  await ask('remove_device', { endpoint: device.endpoint }).catch(() => {})
  await device.unsubscribe().catch(() => {})
}

// ---- Battle tester ----

const fleets = {
  attacker: { order: 'engage', ships: { fighter: 20, destroyer: 5 } },
  defender: { order: 'engage', ships: { fighter: 20, destroyer: 3 }, defence: 'outpost' },
}
let rules = null
let lastBattle = null

async function drawBattle() {
  if (!rules) {
    main.replaceChildren(el('p', { className: 'quiet' }, 'Loading…'))
    await busy(null, async () => { rules = await ask('battle_rules') })
    if (!rules || screen !== 'battle') return
  }
  const costs = Object.fromEntries([...rules.ships, ...rules.defences].map((u) => [u.id, u.cost]))
  const side = (id, title) => {
    const fleet = fleets[id]
    const total = el('p', { className: 'quiet' })
    const add = () => {
      total.textContent = `Fleet cost: ${number(Object.entries(fleet.ships).reduce((t, [u, n]) => t + costs[u] * n, 0))}`
    }
    add()
    return el('div', { className: 'fleet', oninput: (e) => {
      const { name, value } = e.target
      if (name === 'order' || name === 'defence') fleet[name] = value
      else fleet.ships[name] = Math.min(9999, Math.max(0, Math.floor(Number(value)) || 0))
      add()
    } },
      el('h3', {}, title), choice('Order', 'order', rules.orders.map((o) => [o.id, o.name]), fleet.order),
      rules.ships.map((u) => field(u.name + (u.id === 'dreadnought' ? ' (later)' : ''), { name: u.id, type: 'number', inputMode: 'numeric', min: 0, max: 9999, value: fleet.ships[u.id] || '', placeholder: '0' })),
      id === 'defender' && choice('Defences', 'defence', [['', 'None'], ...rules.defences.map((d) => [d.id, d.name])], fleet.defence),
      total)
  }
  const result = el('div')
  main.replaceChildren(
    section('Battle tester', el('p', { className: 'quiet' }, 'Pick two fleets. The server fights one battle in full, then 200 more to show how much luck matters.'),
      el('div', { className: 'two' }, side('attacker', 'Attacker'), side('defender', 'Defender')),
      press('Fight', async () => {
        lastBattle = await ask('battle_test', fleets)
        result.replaceChildren(...drawResult(lastBattle))
        result.scrollIntoView({ behavior: 'smooth' })
      }, true)),
    result)
  if (lastBattle) result.replaceChildren(...drawResult(lastBattle))
}

const OUTCOMES = {
  attacker: 'Only the attacker can still fight', defender: 'Only the defender can still fight',
  both: 'Both sides can still fight', neither: 'Neither side can still fight',
}
const STEPS = { long: 'Long range', medium: 'Medium range', short: 'Short range' }

function drawResult({ one, many }) {
  const name = (id) => [...rules.ships, ...rules.defences].find((u) => u.id === id).name
  const sides = ['Attacker', 'Defender']
  const steps = Object.keys(STEPS).map((step) => {
    const lines = [0, 1].flatMap((s) => {
      const lost = one.losses.filter((l) => l.step === step && l.side === s).map((l) => `${number(l.lost)} ${name(l.unit)}${l.lost === 1 ? '' : 's'}`)
      const shot = one.shotDown.find((d) => d.step === step && d.side === s)
      return [
        el('li', {}, `${sides[s]} loses ${lost.join(', ') || 'nothing'}.`),
        shot && shot.damage >= 1 && el('li', { className: 'quiet' }, `${sides[s]}'s guns shoot down ${number(shot.damage)} damage of Torpedoes and Drones.`),
      ]
    })
    return [el('h3', {}, STEPS[step]), el('ul', { style: { margin: 0, 'padding-left': '1.25rem' } }, lines.filter(Boolean))]
  })
  const table = el('div', { className: 'table' }, el('table', {},
    el('tr', {}, el('th', {}, ''), el('th', { className: 'n' }, 'Start'), el('th', { className: 'n' }, 'Left'), el('th', { className: 'n' }, 'Left on average')),
    one.sides.flatMap((stacks, s) => stacks.map((x, i) => el('tr', {}, el('td', {}, `${sides[s]}: ${name(x.unit)}`),
      el('td', { className: 'n' }, number(x.started)), el('td', { className: 'n' }, number(x.left)), el('td', { className: 'n' }, number(many.averageLeft[s][i], 1)))))))
  const happened = Object.entries(many.outcomes).filter(([, n]) => n > 0)
  return [
    section('This battle', el('p', {}, el('strong', {}, `${OUTCOMES[one.outcome]}.`)), ...steps.flat(),
      el('h3', {}, 'Ships left'), table,
      el('p', { className: 'quiet', style: { margin: '.75rem 0 0' } }, `Value of ships lost: attacker ${number(one.lostValue[0])}, defender ${number(one.lostValue[1])}. Defences recover after a battle, so they don't count.`)),
    section(`The same battle ${number(many.times)} times`,
      el('div', { className: 'bar', 'aria-hidden': 'true' }, happened.map(([id, n]) => el('span', { className: id, style: { flex: `${n} 0 0` } }))),
      happened.map(([id, n]) => el('div', { className: 'key', style: { '--colour': { attacker: '#e8705f', defender: '#f5b942', both: '#5d6884', neither: '#333b50' }[id] } },
        `${OUTCOMES[id]}: ${number((n / many.times) * 100, 1)}%`)),
      el('p', { style: { margin: '.75rem 0 0' } }, ...[0, 1].flatMap((s) => [`${sides[s]} loses ships worth ${number(many.lost[s].average)} on average (from ${number(many.lost[s].least)} to ${number(many.lost[s].most)}).`, el('br')]))),
  ]
}

// ---- Owner ----

async function drawOwner() {
  main.replaceChildren(el('p', { className: 'quiet' }, 'Loading…'))
  let info
  await busy(null, async () => { info = await ask('owner_screen') })
  if (!info || screen !== 'owner') return
  const again = async (text) => { await load(); await drawOwner(); say(text) }
  const quietFor = info.lastHeartbeat ? (serverNow() - new Date(info.lastHeartbeat)) / 1000 : Infinity
  const check = (ok, yes, no) => el('p', { className: ok ? 'good' : 'bad' }, ok ? `✓ ${yes}` : `✗ ${no}`)
  const rows = (heads, list) => list.length
    ? el('div', { className: 'table' }, el('table', {}, el('tr', {}, heads.map((h) => el('th', {}, h))), list.map((r) => el('tr', {}, r.map((c) => el('td', {}, c))))))
    : el('p', { className: 'quiet' }, 'Nothing yet.')
  const { clock } = home
  main.replaceChildren(
    section('Checks',
      check(info.signupsOff, 'Public sign-ups are off.', info.signupsOff === null ? "Couldn't check whether public sign-ups are off." : 'Public sign-ups are ON. Turn them off in Supabase.'),
      check(quietFor < 150, 'The scheduler is running.', "The scheduler hasn't run in the last two minutes.")),
    section('Players', rows(['Name', 'Password'], info.players.map((p) => [p.username + (p.isOwner ? ' (owner)' : ''), p.mustChange ? 'Waiting for them to choose one' : 'Their own'])),
      el('details', { style: { 'margin-top': '.75rem' } }, el('summary', {}, 'Add a player'), el('div', { style: { 'margin-top': '.75rem' } },
        form('Add player', async (f) => { await ask('create_player', f); await again(`Added ${f.username}. Give them the password yourself.`) },
          field('Username (3 to 20 letters or numbers)', { name: 'username', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, pattern: '[A-Za-z0-9_]{3,20}', required: true }),
          field('First password (at least 10 characters)', { name: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, minLength: 10, required: true })))),
      info.players.length > 1 && el('details', { style: { 'margin-top': '.75rem' } }, el('summary', {}, 'Reset a password'), el('div', { style: { 'margin-top': '.75rem' } },
        form('Reset password', async (f) => { await ask('reset_password', f); await again(`Reset ${f.username}'s password. They'll choose their own when they log in.`) },
          choice('Player', 'username', info.players.filter((p) => !p.isOwner).map((p) => [p.username, p.username])),
          field('New password (at least 10 characters)', { name: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, minLength: 10, required: true }))))),
    section('Clock',
      form('Save clock', async (f) => { await ask('set_clock', { minutes: Number(f.minutes), paused: f.paused === 'yes' }); await again('Clock saved.') },
        field('Minutes in a tick', { name: 'minutes', type: 'number', inputMode: 'numeric', min: 1, max: 1440, value: clock.minutes, required: true }),
        choice('Game', 'paused', [['no', 'Running'], ['yes', 'Paused']], clock.paused ? 'yes' : 'no'))),
    section('Latest ticks', rows(['Tick', 'Due', 'Finished'], info.ticks.map((t) => [number(t.tick), time(t.due), `${number((new Date(t.finished) - new Date(t.due)) / 1000)} seconds later`]))),
    section('Latest notifications', rows(['Player', 'Message', 'Result'], info.notifications.map((n) => [n.username, n.title,
      !n.sent ? 'Waiting' : /(^|; )2/.test(n.result) ? `Sent ${time(n.sent)}` : n.result]))),
    section('Account record', rows(['When', 'Player', 'What'], info.log.map((l) => [time(l.at), l.username, l.event]))),
  )
}

// ---- Start ----

if (isSetUp() && isLoggedIn()) {
  try { await load() } catch (e) { say(e.message, true) }
  if (!home && isLoggedIn()) {
    main.replaceChildren(section("Can't reach the server", press('Try again', async () => { await load(); draw() }, true)))
  } else draw()
} else draw()
