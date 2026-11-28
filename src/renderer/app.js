const $ = (s) => document.querySelector(s)
const $$ = (s) => document.querySelectorAll(s)
const api = window.api

let S = { macros: [], settings: {}, selected: null, state: 'idle', keyNames: {}, playingId: null }
let pending = null // { events, duration } de la última grabación
let liveCount = { events: 0, keys: 0, clicks: 0 }
let timerRaf = null
let recStartedAt = 0

const keyName = (c) => (c == null ? '—' : S.keyNames[c] || `0x${Number(c).toString(16)}`)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
function fmt(ms, withMs = true) {
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, r = Math.floor(ms % 1000)
  const base = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return withMs ? `${base}<small>.${String(r).padStart(3, '0')}</small>` : base
}
const fmtShort = (ms) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`)
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show')
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200)
}

// ── Navegación ───────────────────────────────────────────────────────────────
function show(view) {
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view))
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`))
}
$$('.nav-item').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)))
$('#btn-min').onclick = () => api.minimize()
$('#btn-close').onclick = () => api.close()
$('#btn-new').onclick = () => show('record')

// ── Estado global ────────────────────────────────────────────────────────────
function renderStatus() {
  const dot = $('#status-dot'), txt = $('#status-text')
  dot.className = 'dot' + (S.state === 'recording' ? ' rec' : S.state === 'playing' ? ' play' : '')
  txt.textContent = S.state === 'recording' ? 'Grabando…' : S.state === 'playing' ? 'Reproduciendo' : 'Listo'
  $('#hk-record').textContent = keyName(S.settings.recordKey)
  $('#hk-play').textContent = keyName(S.settings.playKey)
  $('#hk-stop').textContent = keyName(S.settings.stopKey)
  $$('.keybtn[data-hk]').forEach((b) => (b.textContent = keyName(S.settings[b.dataset.hk])))
  $('#macro-count').textContent = S.macros.length
  document.body.classList.toggle('recording', S.state === 'recording')
}

// ── Grabación ────────────────────────────────────────────────────────────────
const timeline = $('#timeline')
function clearTimeline() {
  timeline.querySelectorAll('.ev').forEach((e) => e.remove())
  $('#timeline-empty').style.display = ''
  liveCount = { events: 0, keys: 0, clicks: 0 }
  renderCounts()
}
function renderCounts() {
  $('#stat-events').textContent = liveCount.events
  $('#stat-keys').textContent = liveCount.keys
  $('#stat-clicks').textContent = liveCount.clicks
}
function addEvent(ev) {
  $('#timeline-empty').style.display = 'none'
  const row = document.createElement('div')
  row.className = 'ev'
  const cls = ev.type === 'wh' ? 'wheel' : ev.type.endsWith('d') ? 'down' : 'up'
  row.innerHTML = `<span class="t">${(ev.t / 1000).toFixed(3)}s</span><span class="a ${cls}">${esc(ev.action)}</span><span class="k"><kbd>${esc(ev.label)}</kbd></span>`
  timeline.appendChild(row)
  timeline.scrollTop = timeline.scrollHeight
  liveCount.events++
  if (ev.type === 'kd') liveCount.keys++
  if (ev.type === 'md') liveCount.clicks++
  renderCounts()
}
function tick() {
  $('#rec-timer').innerHTML = fmt(Date.now() - recStartedAt)
  timerRaf = requestAnimationFrame(tick)
}
function setPendingUi(on) {
  $('#macro-name').disabled = !on
  $('#btn-save').disabled = !on
  $('#btn-discard').disabled = !on
  $('#btn-clear').disabled = !on
  if (on) { $('#macro-name').focus() }
}

$('#rec-btn').onclick = async () => {
  if (S.state === 'recording') return api.stopRecording()
  if (S.state !== 'idle') return
  await api.startRecording()
}
$('#btn-discard').onclick = $('#btn-clear').onclick = () => {
  pending = null; clearTimeline(); setPendingUi(false)
  $('#rec-timer').innerHTML = fmt(0); $('#macro-name').value = ''
  $('#rec-label').innerHTML = `Pulsa el botón o <kbd>${esc(keyName(S.settings.recordKey))}</kbd> dentro del juego`
}
$('#btn-save').onclick = async () => {
  if (!pending) return
  const name = $('#macro-name').value.trim() || `Macro ${S.macros.length + 1}`
  S.macros = await api.saveMacro({ name, events: pending.events })
  if (!S.selected && S.macros[0]) S.selected = S.macros[0].id
  $('#btn-discard').onclick()
  renderMacros(); renderStatus()
  toast(`“${name}” guardada`)
  show('macros')
}
$('#macro-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-save').click() })

api.on('state', (d) => {
  const prev = S.state
  S.state = d.state
  S.playingId = d.state === 'playing' ? d.id : null
  if (d.state === 'recording') {
    pending = null; clearTimeline(); setPendingUi(false)
    recStartedAt = d.startedAt || Date.now()
    $('#rec-label').innerHTML = `Grabando… pulsa <kbd>${esc(keyName(S.settings.recordKey))}</kbd> o el botón para parar`
    cancelAnimationFrame(timerRaf); tick()
    show('record')
  } else if (prev === 'recording') {
    cancelAnimationFrame(timerRaf)
  }
  renderStatus(); renderMacros()
})
api.on('rec-event', addEvent)
api.on('recorded', (d) => {
  $('#rec-timer').innerHTML = fmt(d.duration)
  if (!d.events.length) {
    $('#rec-label').textContent = 'No se grabó ningún evento'
    return
  }
  pending = d
  $('#rec-label').textContent = `${d.events.length} eventos · ${fmtShort(d.duration)} — ponle nombre y guárdala`
  setPendingUi(true)
})

// ── Mis macros ───────────────────────────────────────────────────────────────
const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z" class="fill"/></svg>'
const ICON_STOP = '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" class="fill"/></svg>'
function renderMacros() {
  const grid = $('#macro-grid')
  if (!S.macros.length) {
    grid.innerHTML = `<div class="card grid-empty"><strong>Todavía no tienes macros</strong>Ve a “Grabar” para crear la primera.</div>`
    return
  }
  grid.innerHTML = S.macros.map((m) => {
    const playing = S.playingId === m.id
    const date = new Date(m.created).toLocaleDateString('es', { day: '2-digit', month: 'short' })
    return `
    <div class="card macro ${playing ? 'playing' : ''}" data-id="${m.id}">
      <div class="macro-top">
        <div class="macro-icon"><svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10h1M11 10h1M15 10h2M7 14h10"/></svg></div>
        <div class="macro-title"><strong>${esc(m.name)}</strong><span>Creada ${date}</span></div>
        <button class="icon-btn star ${S.selected === m.id ? 'on' : ''}" data-act="select" title="Principal (${esc(keyName(S.settings.playKey))})">
          <svg viewBox="0 0 24 24"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>
        </button>
      </div>
      <div class="chips">
        <span class="chip">${m.count} eventos</span>
        <span class="chip">${fmtShort(m.duration)}</span>
        ${m.bindName ? `<span class="chip">Tecla: ${esc(m.bindName)}</span>` : ''}
      </div>
      <div class="macro-opts">
        <label>Repetir<input type="number" min="1" max="9999" value="${m.repeat || 1}" data-opt="repeat" /></label>
        <label>Velocidad<select data-opt="speed">
          ${[0.5, 0.75, 1, 1.5, 2].map((v) => `<option value="${v}" ${Number(m.speed || 1) === v ? 'selected' : ''}>${v}x</option>`).join('')}
        </select></label>
        <label>Tecla<button class="keybtn" data-act="bind">${m.bindName ? esc(m.bindName) : 'Asignar'}</button></label>
      </div>
      <div class="macro-actions">
        <button class="primary" data-act="${playing ? 'stop' : 'play'}" ${S.state !== 'idle' && !playing ? 'disabled' : ''}>
          ${playing ? ICON_STOP + ' Detener' : ICON_PLAY + ' Reproducir'}
        </button>
        <button class="icon-btn" data-act="loop" title="Repetir sin fin (detener con ${esc(keyName(S.settings.stopKey))})" ${S.state !== 'idle' ? 'disabled' : ''}>
          <svg viewBox="0 0 24 24"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 014-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 01-4 4H4"/></svg>
        </button>
        <button class="icon-btn danger" data-act="delete" title="Eliminar">
          <svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
        </button>
      </div>
    </div>`
  }).join('')
}

$('#macro-grid').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]')
  if (!btn) return
  const id = btn.closest('.macro').dataset.id
  const act = btn.dataset.act
  if (act === 'play' || act === 'loop') {
    const r = await api.play(id, { loop: act === 'loop' })
    if (r && !r.ok) toast(r.error)
  } else if (act === 'stop') {
    api.stop()
  } else if (act === 'select') {
    S.selected = await api.selectMacro(id); renderMacros()
  } else if (act === 'delete') {
    const m = S.macros.find((x) => x.id === id)
    if (!confirm(`¿Eliminar “${m.name}”?`)) return
    const r = await api.deleteMacro(id)
    S.macros = r.macros; S.selected = r.selected
    renderMacros(); renderStatus(); toast('Macro eliminada')
  } else if (act === 'bind') {
    btn.classList.add('listening'); btn.textContent = 'Pulsa…'
    const k = await api.captureKey()
    if (k && k.code === S.settings.stopKey) {
      S.macros = await api.updateMacro(id, { bind: null }); toast('Tecla quitada')
    } else if (k) {
      S.macros = await api.updateMacro(id, { bind: k.code }); toast(`Tecla ${k.name} asignada`)
    }
    renderMacros()
  }
})
$('#macro-grid').addEventListener('change', async (e) => {
  const el = e.target.closest('[data-opt]')
  if (!el) return
  const id = el.closest('.macro').dataset.id
  const val = el.dataset.opt === 'repeat' ? Math.max(1, parseInt(el.value) || 1) : parseFloat(el.value)
  S.macros = await api.updateMacro(id, { [el.dataset.opt]: val })
})

// ── Ajustes ──────────────────────────────────────────────────────────────────
$$('.keybtn[data-hk]').forEach((b) => b.addEventListener('click', async () => {
  b.classList.add('listening'); b.textContent = 'Pulsa…'
  const k = await api.captureKey()
  b.classList.remove('listening')
  if (k) { S.settings = await api.setSettings({ [b.dataset.hk]: k.code }); toast(`Tecla ${k.name} asignada`) }
  renderStatus(); renderMacros()
}))
$('#opt-mc').onchange = async (e) => { S.settings = await api.setSettings({ onlyMinecraft: e.target.checked }) }
$('#opt-mouse').onchange = async (e) => { S.settings = await api.setSettings({ recordMouse: e.target.checked }) }

// ── Inicio ───────────────────────────────────────────────────────────────────
;(async () => {
  const d = await api.init()
  Object.assign(S, d)
  $('#opt-mc').checked = !!S.settings.onlyMinecraft
  $('#opt-mouse').checked = !!S.settings.recordMouse
  $('#rec-label').innerHTML = `Pulsa el botón o <kbd>${esc(keyName(S.settings.recordKey))}</kbd> dentro del juego`
  renderStatus(); renderMacros()
  if (!d.hook) toast('Aviso: no se pudo iniciar el teclado global')
})()
