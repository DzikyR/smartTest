/**
 * Versi aplikasi mobile & force update — fungsi murni agar mudah diuji.
 * Versi berformat semver sederhana "1.4.2" (suffix build "+12" / "-beta" diabaikan).
 */

export function parseVersion(v: string | null | undefined): [number, number, number] | null {
  const m = /^(\d{1,4})\.(\d{1,4})\.(\d{1,6})(?:[-+].*)?$/.exec((v ?? "").trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** true bila `a` lebih lama dari `b`. Versi tidak sah dianggap paling lama. */
export function versionLess(a: string | null | undefined, b: string) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!y) return false
  if (!x) return true
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]
  return false
}

export type MobileConfig = {
  minVersion: string | null
  latestVersion: string | null
  storeUrl: { android: string | null; ios: string | null }
  maintenance: boolean
  message: string | null
}

/** Bentuk yang disimpan Super Admin di site_settings (key `mobile`). */
export type MobileSettings = {
  minVersion: string | null
  latestVersion: string | null
  androidUrl: string | null
  iosUrl: string | null
  maintenance: boolean
  message: string | null
}

export const MOBILE_LIMITS = { version: 32, url: 500, message: 500 } as const

export function isHttpUrl(s: string) {
  try {
    const u = new URL(s)
    return u.protocol === "https:" || u.protocol === "http:"
  } catch {
    return false
  }
}

/** Nilai tidak sah dibuang (→ null), bukan dilempar: pengaturan rusak tidak boleh mematikan API. */
export function normalizeMobileSettings(raw: unknown): MobileSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const str = (x: unknown, max: number) => (typeof x === "string" && x.trim() && x.trim().length <= max ? x.trim() : null)
  const ver = (x: unknown) => {
    const s = str(x, MOBILE_LIMITS.version)
    return s && parseVersion(s) ? s : null
  }
  const url = (x: unknown) => {
    const s = str(x, MOBILE_LIMITS.url)
    return s && isHttpUrl(s) ? s : null
  }
  return {
    minVersion: ver(o.minVersion),
    latestVersion: ver(o.latestVersion),
    androidUrl: url(o.androidUrl),
    iosUrl: url(o.iosUrl),
    maintenance: o.maintenance === true,
    message: str(o.message, MOBILE_LIMITS.message),
  }
}

/** Pengaturan lama dari environment (MOBILE_*), dipakai selama Super Admin belum pernah menyimpan. */
export function envMobileSettings(env: Record<string, string | undefined> = process.env): MobileSettings {
  return normalizeMobileSettings({
    minVersion: env.MOBILE_MIN_VERSION,
    latestVersion: env.MOBILE_LATEST_VERSION,
    androidUrl: env.MOBILE_ANDROID_URL,
    iosUrl: env.MOBILE_IOS_URL,
    maintenance: env.MOBILE_MAINTENANCE === "1" || env.MOBILE_MAINTENANCE === "true",
    message: env.MOBILE_MESSAGE,
  })
}

/**
 * Konfigurasi efektif. `saved` = nilai tersimpan dari Kontrol Fitur; bila ada, env MOBILE_*
 * diabaikan seluruhnya (bukan per kolom) agar mengosongkan isian benar-benar mengosongkan.
 */
export function mobileConfig(env: Record<string, string | undefined> = process.env, saved?: unknown): MobileConfig {
  const s = saved != null ? normalizeMobileSettings(saved) : envMobileSettings(env)
  return {
    minVersion: s.minVersion,
    latestVersion: s.latestVersion,
    storeUrl: { android: s.androidUrl, ios: s.iosUrl },
    maintenance: s.maintenance,
    message: s.message,
  }
}
