import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import QRCode from 'qrcode'

// The Android APK: apk.json holds the published GitHub release (and an optional note on what that build can't do); VITE_CLASHY_APK_URL / _SIZE override it at build time.
// virtual:apk serves the link plus a QR code of it, drawn here at build time as one SVG path (no QR service, no runtime lib).
function apk(env: Record<string, string>): Plugin {
  const id = 'virtual:apk'
  return {
    name: 'clashy-apk',
    resolveId: (s) => (s === id ? '\0' + id : null),
    load(s) {
      if (s !== '\0' + id) return null
      const file = JSON.parse(readFileSync(new URL('./apk.json', import.meta.url), 'utf8')) as { url: string; size: string; version: string; note?: string }
      const url = env.VITE_CLASHY_APK_URL || file.url
      const size = env.VITE_CLASHY_APK_SIZE || file.size
      const m = QRCode.create(url, { errorCorrectionLevel: 'M' }).modules
      let d = ''
      for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(y, x)) d += `M${x} ${y}h1v1h-1z`
      return `export const APK_URL = ${JSON.stringify(url)}
export const APK_SIZE = ${JSON.stringify(size)}
export const APK_VERSION = ${JSON.stringify(file.version)}
export const APK_NOTE = ${JSON.stringify(file.note ?? '')}
export const QR = { n: ${m.size}, d: ${JSON.stringify(d)} }`
    },
  }
}

// One HTML file per subpage (dist/sponsors/index.html…) with that page's <title>, description, canonical and share
// tags from src/pages.ts; vercel.json rewrites each path to its own file. The bundle is the same as the home page's.
function pages(): Plugin {
  return {
    name: 'clashy-pages',
    apply: 'build',
    async closeBundle() {
      const { PAGES } = (await import(new URL('./src/pages.ts', import.meta.url).href)) as typeof import('./src/pages')
      const dist = new URL('./dist/', import.meta.url)
      const home = readFileSync(new URL('index.html', dist), 'utf8')
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
      for (const [path, p] of Object.entries(PAGES)) {
        const url = `https://www.clashy.fun${path}`
        const html = home
          .replace(/<title>[^<]*<\/title>/, `<title>${esc(p.title)}</title>`)
          .replace(/(<meta name="description" content=")[^"]*"/, `$1${esc(p.desc)}"`)
          .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${url}"`)
          .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${url}"`)
          .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${esc(p.title)}"`)
          .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${esc(p.desc)}"`)
          .replace(/(<meta name="twitter:title" content=")[^"]*"/, `$1${esc(p.title)}"`)
          .replace(/(<meta name="twitter:description" content=")[^"]*"/, `$1${esc(p.desc)}"`)
        if (!html.includes(`<title>${esc(p.title)}</title>`) || !html.includes(`content="${url}"`)) throw new Error(`pages: index.html lost a tag ${path} needs`)
        const dir = new URL(`.${path}/`, dist)
        mkdirSync(dir, { recursive: true })
        writeFileSync(new URL('index.html', dir), html)
      }
      // unknown addresses: Vercel serves 404.html with a real 404 status, and App.tsx shows the not-found page
      writeFileSync(new URL('404.html', dist), home.replace(/<title>[^<]*<\/title>/, '<title>No clash here · Clashy</title><meta name="robots" content="noindex" />'))
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), apk(loadEnv(mode, process.cwd(), 'VITE_')), pages()],
}))
