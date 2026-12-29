import { Capacitor } from '@capacitor/core'

export const isNative = () => Capacitor.isNativePlatform()
/** Web calls its own origin (proxied); the Android app calls the API host directly. */
export const apiBase = () => (isNative() ? (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '') : '')

const KEY = 'session'
let cached: string | null | undefined
/* The module, never the plugin itself: a Capacitor plugin answers to every name, `then` included,
   so returning it from an async function makes JavaScript wait on it forever. */
const storage = () => import('@aparajita/capacitor-secure-storage')

/** Android only. The token is encrypted with a Keystore key; the web uses an HttpOnly cookie. */
export async function getToken(): Promise<string | null> {
  if (!isNative()) return null
  if (cached === undefined) cached = ((await (await storage()).SecureStorage.get(KEY)) as string | null) ?? null
  return cached
}
export async function setToken(token: string | null) {
  if (!isNative()) return
  cached = token
  const { SecureStorage } = await storage()
  if (token) await SecureStorage.set(KEY, token)
  else await SecureStorage.remove(KEY)
}
