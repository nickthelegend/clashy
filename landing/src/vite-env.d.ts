/// <reference types="vite/client" />

declare module 'virtual:apk' {
  export const APK_URL: string
  export const APK_SIZE: string
  export const APK_VERSION: string
  export const QR: { n: number; d: string }
}
