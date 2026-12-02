"use server"

import { refresh, updateTag } from "next/cache"
import { z } from "zod"
import { db } from "@/lib/db"
import { audit } from "@/lib/audit"
import { requireRole } from "@/lib/auth/dal"
import { FEATURES_TAG } from "@/lib/features/access"
import { getTexts, SITE_TAGS } from "@/lib/site/config"
import { roleLabels } from "@/content/texts"
import { FEATURES, featureEligible, isFeatureKey, TOGGLEABLE_ROLES, type FeatureKey } from "@/lib/features/registry"
import { fail, ok, type ActionResult } from "@/lib/action-result"
import { parseNetwork, parseNetworkList } from "@/lib/network/cidr"
import { getNetworkSettings, invalidateNetworkSettings, MULTIPLIER_RANGE, NETWORK_SETTING_KEY } from "@/lib/network/trusted"
import { isHttpUrl, MOBILE_LIMITS, normalizeMobileSettings, parseVersion, versionLess } from "@/lib/mobile/version"
import { credentialsKey, encryptSecret, MAX_CREDENTIALS_BYTES, parseServiceAccount } from "@/lib/mobile/fcm-credentials"
import { FCM_SETTING_KEY, fcmSecret, getFcmCredentials, getMobileSettingsState, invalidateMobileSettings, MOBILE_SETTING_KEY, type StoredFcm } from "@/lib/mobile/settings"
import { verifyFcmCredentials } from "@/lib/mobile/push"

const roleSchema = z.enum(TOGGLEABLE_ROLES)

/** Status fitur berubah → cache semua instance halaman langsung kedaluwarsa. */
function invalidate() {
  updateTag(FEATURES_TAG)
  refresh()
}

const severity = (key: FeatureKey, enabled: boolean) => ("critical" in FEATURES[key] && !enabled ? "WARNING" : "INFO")

/** Saklar satu fitur untuk satu role. */
export async function setFeatureRole(key: string, role: string, enabled: boolean): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  const parsedRole = roleSchema.safeParse(role)
  if (!isFeatureKey(key) || !parsedRole.success || typeof enabled !== "boolean") return fail("Permintaan tidak valid.")
  const r = parsedRole.data
  const label = roleLabels(await getTexts())[r]
  if (!featureEligible(key, r)) return fail(`${label} memang tidak memiliki akses ke fitur ini.`)

  await db.$transaction([
    db.feature.upsert({ where: { key }, create: { key }, update: {} }),
    db.featureRoleAccess.upsert({ where: { featureKey_role: { featureKey: key, role: r } }, create: { featureKey: key, role: r, enabled }, update: { enabled } }),
  ])
  await audit("FEATURE_TOGGLED", { userId: actor.id, entity: "Feature", entityId: key, severity: severity(key, enabled), metadata: { role: r, enabled } })
  invalidate()
  return ok(`${FEATURES[key].name} ${enabled ? "diaktifkan" : "dinonaktifkan"} untuk ${label}.`)
}

/** Saklar global: mematikan fitur untuk semua role tanpa menghapus pengaturan per role. */
export async function setFeatureGlobal(key: string, enabled: boolean): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  if (!isFeatureKey(key) || typeof enabled !== "boolean") return fail("Permintaan tidak valid.")
  await db.feature.upsert({ where: { key }, create: { key, enabled }, update: { enabled } })
  await audit("FEATURE_TOGGLED", { userId: actor.id, entity: "Feature", entityId: key, severity: severity(key, enabled), metadata: { role: "ALL", enabled } })
  invalidate()
  return ok(`${FEATURES[key].name} ${enabled ? "diaktifkan" : "dinonaktifkan"} untuk semua role.`)
}

/** Hapus override → kembali ke perilaku bawaan (aktif untuk semua role yang berhak). */
export async function resetFeature(key: string): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  if (!isFeatureKey(key)) return fail("Permintaan tidak valid.")
  await db.feature.deleteMany({ where: { key } })
  await audit("FEATURE_RESET", { userId: actor.id, entity: "Feature", entityId: key })
  invalidate()
  return ok(`${FEATURES[key].name} dikembalikan ke pengaturan bawaan.`)
}

// ---------------------------------------------------------------------------
// Akses publik: pendaftaran mandiri & login Google
// ---------------------------------------------------------------------------

const AUTH_KEYS = ["registrationOpen", "googleLogin"] as const

export async function setAuthSetting(key: string, enabled: boolean): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  if (!(AUTH_KEYS as readonly string[]).includes(key) || typeof enabled !== "boolean") return fail("Permintaan tidak valid.")
  const row = await db.siteSetting.findUnique({ where: { key: "auth" }, select: { value: true } })
  const value = { ...((row?.value as Record<string, boolean> | null) ?? {}), [key]: enabled }
  await db.siteSetting.upsert({ where: { key: "auth" }, create: { key: "auth", value }, update: { value } })
  await audit("AUTH_SETTING_CHANGED", { userId: actor.id, entity: "SiteSetting", entityId: "auth", severity: "WARNING", metadata: { [key]: enabled } })
  updateTag(SITE_TAGS.auth)
  refresh()
  return ok(`${key === "registrationOpen" ? "Pendaftaran mandiri" : "Masuk dengan Google"} ${enabled ? "dibuka" : "ditutup"}.`)
}

// ---------------------------------------------------------------------------
// Jaringan kampus tepercaya: batas per IP dikalikan untuk IP publik kampus (NAT)
// ---------------------------------------------------------------------------

const MAX_NETWORKS = 50
/** Jaringan terlalu luas = praktis mematikan batas per IP untuk siapa saja. */
const MIN_PREFIX = { 4: 16, 6: 32 } as const

export async function saveTrustedNetworks(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  const { networks, invalid } = parseNetworkList(String(formData.get("networks") ?? "").slice(0, 10_000))
  const multiplier = Number(formData.get("multiplier"))
  const errors: Record<string, string> = {}
  if (invalid.length) errors.networks = `Bukan IP/CIDR yang sah: ${invalid.slice(0, 5).join(", ")}${invalid.length > 5 ? ", …" : ""}`
  else if (networks.length > MAX_NETWORKS) errors.networks = `Maksimal ${MAX_NETWORKS} jaringan`
  else {
    const broad = networks.filter((n) => {
      const p = parseNetwork(n)!
      return p.prefix < MIN_PREFIX[p.version]
    })
    if (broad.length) errors.networks = `Terlalu luas (minimal /${MIN_PREFIX[4]} untuk IPv4, /${MIN_PREFIX[6]} untuk IPv6): ${broad.join(", ")}`
  }
  if (!Number.isInteger(multiplier) || multiplier < MULTIPLIER_RANGE.min || multiplier > MULTIPLIER_RANGE.max)
    errors.multiplier = `Isi bilangan bulat ${MULTIPLIER_RANGE.min}–${MULTIPLIER_RANGE.max}`
  if (Object.keys(errors).length) return fail("Periksa kembali isian yang ditandai.", errors)

  const before = await getNetworkSettings()
  const value = { networks, multiplier }
  await db.siteSetting.upsert({ where: { key: NETWORK_SETTING_KEY }, create: { key: NETWORK_SETTING_KEY, value }, update: { value } })
  invalidateNetworkSettings()
  await audit("TRUSTED_NETWORKS_CHANGED", { userId: actor.id, entity: "SiteSetting", entityId: NETWORK_SETTING_KEY, severity: "WARNING", metadata: { before, after: value } })
  refresh()
  return ok(networks.length ? `${networks.length} jaringan tepercaya disimpan (batas per IP ×${multiplier}).` : "Daftar jaringan tepercaya dikosongkan; semua IP memakai batas bawaan.")
}

// ---------------------------------------------------------------------------
// Aplikasi mobile: force update, mode perawatan, kredensial notifikasi (FCM)
// ---------------------------------------------------------------------------

export async function saveMobileSettings(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  const text = (key: string) => String(formData.get(key) ?? "").trim()
  const input = {
    minVersion: text("minVersion"),
    latestVersion: text("latestVersion"),
    androidUrl: text("androidUrl"),
    iosUrl: text("iosUrl"),
    maintenance: formData.get("maintenance") === "on",
    message: text("message"),
  }
  const errors: Record<string, string> = {}
  for (const key of ["minVersion", "latestVersion"] as const)
    if (input[key] && (input[key].length > MOBILE_LIMITS.version || !parseVersion(input[key]))) errors[key] = "Format versi: angka.angka.angka, mis. 1.4.2"
  if (!errors.minVersion && !errors.latestVersion && input.minVersion && input.latestVersion && versionLess(input.latestVersion, input.minVersion))
    errors.latestVersion = "Versi terbaru tidak boleh lebih lama dari versi minimum"
  for (const key of ["androidUrl", "iosUrl"] as const)
    if (input[key] && (input[key].length > MOBILE_LIMITS.url || !isHttpUrl(input[key]))) errors[key] = "Isi tautan lengkap yang diawali https://"
  if (input.message.length > MOBILE_LIMITS.message) errors.message = `Maksimal ${MOBILE_LIMITS.message} karakter`
  if (Object.keys(errors).length) return fail("Periksa kembali isian yang ditandai.", errors)

  const before = (await getMobileSettingsState()).config
  const value = normalizeMobileSettings(input)
  await db.siteSetting.upsert({ where: { key: MOBILE_SETTING_KEY }, create: { key: MOBILE_SETTING_KEY, value }, update: { value } })
  invalidateMobileSettings()
  const risky = value.maintenance !== before.maintenance || value.minVersion !== before.minVersion
  await audit("MOBILE_SETTINGS_CHANGED", { userId: actor.id, entity: "SiteSetting", entityId: MOBILE_SETTING_KEY, severity: risky ? "WARNING" : "INFO", metadata: { before, after: value } })
  refresh()
  return ok(value.maintenance ? "Disimpan. Mode perawatan AKTIF: aplikasi mobile menolak permintaan baru." : "Pengaturan aplikasi mobile disimpan.")
}

export async function saveFcmCredentials(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  const file = formData.get("credentials")
  if (!(file instanceof File) || file.size === 0) return fail("Pilih berkas service account JSON.", { credentials: "Belum ada berkas yang dipilih" })
  if (file.size > MAX_CREDENTIALS_BYTES) return fail("Periksa kembali isian yang ditandai.", { credentials: "Berkas terlalu besar untuk sebuah service account JSON" })
  const parsed = parseServiceAccount(await file.text())
  if (!parsed.ok) return fail("Periksa kembali isian yang ditandai.", { credentials: parsed.error })
  const secret = fcmSecret()
  if (!secret) return fail("AUTH_SECRET server belum diisi, kredensial tidak dapat dienkripsi.")

  const value: StoredFcm = {
    box: encryptSecret(parsed.json, credentialsKey(secret)),
    projectId: parsed.account.project_id,
    clientEmail: parsed.account.client_email,
    savedAt: new Date().toISOString(),
  }
  await db.siteSetting.upsert({ where: { key: FCM_SETTING_KEY }, create: { key: FCM_SETTING_KEY, value }, update: { value } })
  invalidateMobileSettings()
  await audit("FCM_CREDENTIALS_CHANGED", {
    userId: actor.id,
    entity: "SiteSetting",
    entityId: FCM_SETTING_KEY,
    severity: "WARNING",
    metadata: { projectId: value.projectId, clientEmail: value.clientEmail },
  })
  refresh()
  return ok(`Kredensial Firebase proyek ${value.projectId} disimpan. Gunakan “Uji koneksi” untuk memastikan Firebase menerimanya.`)
}

export async function removeFcmCredentials(): Promise<ActionResult> {
  const actor = await requireRole("SUPER_ADMIN")
  const { count } = await db.siteSetting.deleteMany({ where: { key: FCM_SETTING_KEY } })
  if (!count) return fail("Tidak ada kredensial yang diunggah dari halaman ini.")
  invalidateMobileSettings()
  await audit("FCM_CREDENTIALS_REMOVED", { userId: actor.id, entity: "SiteSetting", entityId: FCM_SETTING_KEY, severity: "WARNING" })
  refresh()
  const { fcm } = await getMobileSettingsState()
  return ok(fcm.source === "env" ? "Kredensial dihapus. Server kembali memakai FCM_CREDENTIALS dari env." : "Kredensial dihapus. Notifikasi push nonaktif.")
}

export async function testFcmCredentials(): Promise<ActionResult> {
  await requireRole("SUPER_ADMIN")
  const creds = await getFcmCredentials()
  if (!creds) return fail("Belum ada kredensial Firebase yang dapat dipakai.")
  const problem = await verifyFcmCredentials(creds.json)
  return problem ? fail(`Firebase menolak kredensial ini — ${problem}`) : ok("Terhubung: Firebase menerima kredensial ini (uji tanpa mengirim notifikasi).")
}
