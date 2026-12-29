import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

// A stand-in for the Android side of the secure storage plugin.
test('the Android app saves and reads its session without hanging', async () => {
  const stored = new Map<string, unknown>()
  const methods = ['internalGetItem', 'internalSetItem', 'internalRemoveItem']
  vi.stubGlobal('androidBridge', { postMessage: () => {} })
  vi.stubGlobal('Capacitor', {
    PluginHeaders: [{ name: 'SecureStorage', methods: methods.map(name => ({ name, rtype: 'promise' })) }],
    nativePromise: async (_: string, method: string, o: { prefixedKey: string; data?: unknown }) => {
      if (method === 'internalSetItem') stored.set(o.prefixedKey, o.data)
      if (method === 'internalRemoveItem') stored.delete(o.prefixedKey)
      return { data: stored.get(o.prefixedKey) ?? null, success: true }
    },
  })
  const inTime = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('hung')), 2000))])

  const first = await import('./platform')
  expect(await inTime(first.getToken())).toBeNull()
  await inTime(first.setToken('sample-session'))
  vi.resetModules() // as if the app were closed and opened again
  const again = await import('./platform')
  expect(await inTime(again.getToken())).toBe('sample-session')
  await inTime(again.setToken(null))
  expect(stored.size).toBe(0)
})
