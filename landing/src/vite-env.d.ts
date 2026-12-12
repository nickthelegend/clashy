/// <reference types="vite/client" />

declare module 'virtual:apk' {
  export const APK_URL: string
  export const APK_SIZE: string
  export const APK_VERSION: string
  /** What the published build can't do against the live program ('' when nothing) */
  export const APK_NOTE: string
  export const QR: { n: number; d: string }
}
