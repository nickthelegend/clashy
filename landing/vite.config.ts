import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import QRCode from 'qrcode'

// The Android APK: apk.json holds the published GitHub release; VITE_CLASHY_APK_URL / _SIZE override it at build time.
// virtual:apk serves the link plus a QR code of it, drawn here at build time as one SVG path (no QR service, no runtime lib).
function apk(env: Record<string, string>): Plugin {
  const id = 'virtual:apk'
  return {
    name: 'clashy-apk',
    resolveId: (s) => (s === id ? '\0' + id : null),
    load(s) {
      if (s !== '\0' + id) return null
      const file = JSON.parse(readFileSync(new URL('./apk.json', import.meta.url), 'utf8')) as { url: string; size: string; version: string }
      const url = env.VITE_CLASHY_APK_URL || file.url
      const size = env.VITE_CLASHY_APK_SIZE || file.size
      const m = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules
      let d = ''
      for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(y, x)) d += `M${x} ${y}h1v1h-1z`
      return `export const APK_URL = ${JSON.stringify(url)}
export const APK_SIZE = ${JSON.stringify(size)}
export const APK_VERSION = ${JSON.stringify(file.version)}
export const QR = { n: ${m.size}, d: ${JSON.stringify(d)} }`
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), apk(loadEnv(mode, process.cwd(), 'VITE_'))],
}))
