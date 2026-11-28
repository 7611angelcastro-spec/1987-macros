// Envío de teclas y clics en Windows mediante SendInput (user32.dll).
// Usa scancodes para que funcione dentro de juegos como Minecraft.

let api = null

function load() {
  if (api !== null) return api
  if (process.platform !== 'win32') { api = false; return api }
  const koffi = require('koffi')
  const user32 = koffi.load('user32.dll')
  const winmm = koffi.load('winmm.dll')

  const MOUSEINPUT = koffi.struct('MOUSEINPUT', {
    dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t'
  })
  const KEYBDINPUT = koffi.struct('KEYBDINPUT', {
    wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t'
  })
  const HARDWAREINPUT = koffi.struct('HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' })
  const INPUT_UNION = koffi.union('INPUT_UNION', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT })
  const INPUT = koffi.struct('INPUT', { type: 'uint32', u: INPUT_UNION })

  const SendInput = user32.func('uint32 __stdcall SendInput(uint32 cInputs, INPUT *pInputs, int cbSize)')
  const GetForegroundWindow = user32.func('void * __stdcall GetForegroundWindow()')
  const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void *hWnd, _Out_ uint8_t *lpString, int nMaxCount)')
  const timeBeginPeriod = winmm.func('uint32 __stdcall timeBeginPeriod(uint32 uPeriod)')
  timeBeginPeriod(1)

  api = { koffi, INPUT, SendInput, GetForegroundWindow, GetWindowTextW, size: koffi.sizeof(INPUT) }
  return api
}

const KEYEVENTF_EXTENDEDKEY = 0x0001
const KEYEVENTF_KEYUP = 0x0002
const KEYEVENTF_SCANCODE = 0x0008

const MOUSE_FLAGS = {
  1: { down: 0x0002, up: 0x0004 }, // izquierdo
  2: { down: 0x0008, up: 0x0010 }, // derecho
  3: { down: 0x0020, up: 0x0040 }  // medio
}
const MOUSEEVENTF_WHEEL = 0x0800

function send(input) {
  const a = load()
  if (!a) return
  a.SendInput(1, [input], a.size)
}

// keycode = código uiohook (scancode set 1, con 0x0E00 para teclas extendidas)
function key(keycode, down) {
  const extended = (keycode & 0xff00) !== 0
  let flags = KEYEVENTF_SCANCODE
  if (extended) flags |= KEYEVENTF_EXTENDEDKEY
  if (!down) flags |= KEYEVENTF_KEYUP
  send({ type: 1, u: { ki: { wVk: 0, wScan: keycode & 0xff, dwFlags: flags, time: 0, dwExtraInfo: 0 } } })
}

function mouse(button, down) {
  const f = MOUSE_FLAGS[button]
  if (!f) return
  send({ type: 0, u: { mi: { dx: 0, dy: 0, mouseData: 0, dwFlags: down ? f.down : f.up, time: 0, dwExtraInfo: 0 } } })
}

function wheel(rotation) {
  // uiohook: rotation positiva = hacia abajo; Windows: positivo = hacia arriba
  const delta = (-rotation * 120) >>> 0
  send({ type: 0, u: { mi: { dx: 0, dy: 0, mouseData: delta, dwFlags: MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } } })
}

function foregroundTitle() {
  const a = load()
  if (!a) return ''
  const hwnd = a.GetForegroundWindow()
  if (!hwnd) return ''
  const buf = Buffer.alloc(512)
  const n = a.GetWindowTextW(hwnd, buf, 256)
  return buf.toString('utf16le', 0, n * 2)
}

module.exports = { key, mouse, wheel, foregroundTitle, available: () => !!load() }
