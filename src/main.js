const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('path')
const fs = require('fs')
const input = require('./input-win')

let uIOhook = null
let UiohookKey = {}
try {
  ;({ uIOhook, UiohookKey } = require('uiohook-napi'))
} catch (e) {
  console.error('uiohook no disponible:', e.message)
}

// ── Nombres de teclas ────────────────────────────────────────────────────────
const KEY_NAMES = {}
for (const [name, code] of Object.entries(UiohookKey)) {
  if (KEY_NAMES[code] === undefined) KEY_NAMES[code] = name
}
const keyName = (code) => KEY_NAMES[code] || `0x${code.toString(16)}`
const BTN_NAMES = { 1: 'Clic izq.', 2: 'Clic der.', 3: 'Clic medio' }

// ── Datos ────────────────────────────────────────────────────────────────────
const dataFile = () => path.join(app.getPath('userData'), 'macros.json')
const DEFAULT_SETTINGS = {
  recordKey: 0x0042, // F8
  playKey: 0x0043,   // F9
  stopKey: 0x0044,   // F10
  onlyMinecraft: true,
  recordMouse: true
}
let db = { macros: [], settings: { ...DEFAULT_SETTINGS }, selected: null }

function loadDb() {
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile(), 'utf8'))
    db = { ...db, ...raw, settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) } }
  } catch { /* primer inicio */ }
}
function saveDb() {
  fs.mkdirSync(path.dirname(dataFile()), { recursive: true })
  fs.writeFileSync(dataFile(), JSON.stringify(db, null, 2))
}

// ── Estado ───────────────────────────────────────────────────────────────────
let win = null
let state = 'idle' // idle | recording | playing
let recording = []
let recStart = 0
let pressed = new Set()
let captureCb = null
let playToken = 0
let held = { keys: new Set(), buttons: new Set() }

const emit = (ch, payload) => { if (win && !win.isDestroyed()) win.webContents.send(ch, payload) }
const setState = (s, extra = {}) => { state = s; emit('state', { state: s, ...extra }) }

function describe(ev) {
  switch (ev.type) {
    case 'kd': return { label: keyName(ev.code), action: 'Pulsar' }
    case 'ku': return { label: keyName(ev.code), action: 'Soltar' }
    case 'md': return { label: BTN_NAMES[ev.button] || `Botón ${ev.button}`, action: 'Pulsar' }
    case 'mu': return { label: BTN_NAMES[ev.button] || `Botón ${ev.button}`, action: 'Soltar' }
    case 'wh': return { label: 'Rueda', action: ev.rotation > 0 ? 'Abajo' : 'Arriba' }
  }
  return { label: '?', action: '' }
}

function isHotkey(code) {
  const s = db.settings
  return code === s.recordKey || code === s.playKey || code === s.stopKey
}

// ── Grabación ────────────────────────────────────────────────────────────────
function startRecording() {
  if (state !== 'idle') return false
  recording = []
  recStart = Date.now()
  setState('recording', { startedAt: recStart })
  return true
}
function stopRecording() {
  if (state !== 'recording') return null
  const events = recording
  recording = []
  setState('idle')
  emit('recorded', { events: events.map((e) => ({ ...e, ...describe(e) })), duration: events.length ? events[events.length - 1].t : 0 })
  return events
}
function pushEvent(ev) {
  ev.t = Date.now() - recStart
  recording.push(ev)
  emit('rec-event', { ...ev, ...describe(ev), index: recording.length - 1 })
}

// ── Reproducción ─────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitUntil(target, token) {
  for (;;) {
    if (token !== playToken) return false
    const left = target - performance.now()
    if (left <= 0) return true
    await sleep(left > 20 ? left - 10 : Math.max(0, left - 1))
  }
}

function releaseAll() {
  for (const k of held.keys) input.key(k, false)
  for (const b of held.buttons) input.mouse(b, false)
  held = { keys: new Set(), buttons: new Set() }
}

function minecraftFocused() {
  if (!db.settings.onlyMinecraft || process.platform !== 'win32') return true
  return /minecraft/i.test(input.foregroundTitle())
}

async function play(id, opts = {}) {
  if (state !== 'idle') return { ok: false, error: 'Ocupado' }
  const macro = db.macros.find((m) => m.id === id)
  if (!macro || !macro.events.length) return { ok: false, error: 'Macro vacía' }
  if (!input.available()) return { ok: false, error: 'La reproducción solo funciona en Windows' }

  const repeat = opts.loop ? Infinity : Math.max(1, opts.repeat || macro.repeat || 1)
  const speed = Math.max(0.1, opts.speed || macro.speed || 1)
  const token = ++playToken
  setState('playing', { id, name: macro.name })

  try {
    for (let i = 0; i < repeat; i++) {
      emit('play-progress', { id, loop: i + 1, total: repeat })
      const base = performance.now()
      for (const ev of macro.events) {
        if (!(await waitUntil(base + ev.t / speed, token))) return { ok: true, stopped: true }
        if (!minecraftFocused()) continue
        if (ev.type === 'kd') { input.key(ev.code, true); held.keys.add(ev.code) }
        else if (ev.type === 'ku') { input.key(ev.code, false); held.keys.delete(ev.code) }
        else if (ev.type === 'md') { input.mouse(ev.button, true); held.buttons.add(ev.button) }
        else if (ev.type === 'mu') { input.mouse(ev.button, false); held.buttons.delete(ev.button) }
        else if (ev.type === 'wh') input.wheel(ev.rotation)
      }
      releaseAll()
      if (token !== playToken) break
      if (macro.gap) await waitUntil(performance.now() + macro.gap, token)
    }
  } finally {
    releaseAll()
    if (token === playToken) setState('idle')
  }
  return { ok: true }
}
function stopPlayback() {
  playToken++
  releaseAll()
  if (state === 'playing') setState('idle')
}

// ── Hook global ──────────────────────────────────────────────────────────────
function startHook() {
  if (!uIOhook) return
  uIOhook.on('keydown', (e) => {
    const code = e.keycode
    if (captureCb) { const cb = captureCb; captureCb = null; cb(code); return }
    if (pressed.has(code)) return // auto-repetición
    pressed.add(code)
    const s = db.settings
    if (code === s.stopKey) { if (state === 'recording') stopRecording(); else stopPlayback(); return }
    if (code === s.recordKey) { state === 'recording' ? stopRecording() : startRecording(); return }
    if (code === s.playKey) { if (state === 'idle' && db.selected) play(db.selected); return }
    if (state === 'recording') return pushEvent({ type: 'kd', code })
    if (state === 'idle') {
      const m = db.macros.find((x) => x.bind === code)
      if (m) play(m.id)
    }
  })
  uIOhook.on('keyup', (e) => {
    const code = e.keycode
    pressed.delete(code)
    if (state === 'recording' && !isHotkey(code)) pushEvent({ type: 'ku', code })
  })
  uIOhook.on('mousedown', (e) => {
    if (state === 'recording' && db.settings.recordMouse && !overApp()) pushEvent({ type: 'md', button: e.button })
  })
  uIOhook.on('mouseup', (e) => {
    if (state === 'recording' && db.settings.recordMouse && !overApp()) pushEvent({ type: 'mu', button: e.button })
  })
  uIOhook.on('wheel', (e) => {
    if (state === 'recording' && db.settings.recordMouse && !overApp()) pushEvent({ type: 'wh', rotation: e.rotation > 0 ? 1 : -1 })
  })
  uIOhook.start()
}
// No grabar los clics que se hacen sobre la propia ventana de 1987 Macros
const overApp = () => !!(win && win.isFocused())

// ── IPC ──────────────────────────────────────────────────────────────────────
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

ipcMain.handle('init', () => ({
  macros: db.macros.map(summary), settings: db.settings, selected: db.selected, state,
  keyNames: KEY_NAMES, platform: process.platform, hook: !!uIOhook
}))
ipcMain.handle('rec:start', () => startRecording())
ipcMain.handle('rec:stop', () => !!stopRecording())
ipcMain.handle('macro:save', (_e, m) => {
  const events = (m.events || []).map(({ type, code, button, rotation, t }) => ({ type, code, button, rotation, t }))
  const macro = {
    id: m.id || uid(), name: (m.name || 'Macro sin nombre').slice(0, 40), events,
    repeat: m.repeat || 1, speed: m.speed || 1, gap: m.gap || 0, bind: m.bind ?? null,
    created: m.created || Date.now()
  }
  const i = db.macros.findIndex((x) => x.id === macro.id)
  if (i >= 0) db.macros[i] = { ...db.macros[i], ...macro, events: m.events ? events : db.macros[i].events }
  else db.macros.unshift(macro)
  if (!db.selected) db.selected = macro.id
  saveDb()
  return db.macros.map(summary)
})
ipcMain.handle('macro:update', (_e, id, patch) => {
  const m = db.macros.find((x) => x.id === id)
  if (m) Object.assign(m, patch)
  saveDb()
  return db.macros.map(summary)
})
ipcMain.handle('macro:delete', (_e, id) => {
  db.macros = db.macros.filter((x) => x.id !== id)
  if (db.selected === id) db.selected = db.macros[0]?.id || null
  saveDb()
  return { macros: db.macros.map(summary), selected: db.selected }
})
ipcMain.handle('macro:get', (_e, id) => {
  const m = db.macros.find((x) => x.id === id)
  return m ? { ...m, events: m.events.map((e) => ({ ...e, ...describe(e) })) } : null
})
ipcMain.handle('macro:select', (_e, id) => { db.selected = id; saveDb(); return id })
ipcMain.handle('play', (_e, id, opts) => play(id, opts))
ipcMain.handle('stop', () => stopPlayback())
ipcMain.handle('settings:set', (_e, patch) => { db.settings = { ...db.settings, ...patch }; saveDb(); return db.settings })
ipcMain.handle('capture-key', () => new Promise((resolve) => {
  captureCb = (code) => resolve({ code, name: keyName(code) })
  setTimeout(() => { if (captureCb) { captureCb = null; resolve(null) } }, 8000)
}))
ipcMain.on('win:min', () => win?.minimize())
ipcMain.on('win:close', () => win?.close())

function summary(m) {
  return {
    id: m.id, name: m.name, count: m.events.length, duration: m.events.length ? m.events[m.events.length - 1].t : 0,
    repeat: m.repeat, speed: m.speed, gap: m.gap, bind: m.bind, bindName: m.bind != null ? keyName(m.bind) : null, created: m.created
  }
}

// ── Ventana ──────────────────────────────────────────────────────────────────
function createWindow() {
  win = new BrowserWindow({
    width: 1040, height: 680, minWidth: 900, minHeight: 600,
    frame: false, backgroundColor: '#050506', show: false,
    title: '1987 Macros',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  })
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
  win.once('ready-to-show', () => win.show())
}

app.whenReady().then(() => {
  loadDb()
  createWindow()
  startHook()
})
app.on('window-all-closed', () => {
  stopPlayback()
  try { uIOhook && uIOhook.stop() } catch {}
  app.quit()
})
