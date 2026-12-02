import "server-only"
import { readFileSync } from "node:fs"
import { db } from "@/lib/db"
import { credentialsFingerprint, credentialsKey, decryptSecret, parseServiceAccount } from "./fcm-credentials"
import { mobileConfig, type MobileConfig } from "./version"

/**
 * Pengaturan aplikasi mobile yang diatur Super Admin (Kontrol Fitur → Aplikasi mobile):
 *  - `mobile`     : force update, tautan toko, mode perawatan (menggantikan env MOBILE_*)
 *  - `mobile_fcm` : kredensial Firebase terenkripsi (menggantikan env FCM_CREDENTIALS)
 * Selama belum disimpan dari Super Admin, nilai env lama tetap dipakai.
 */

export const MOBILE_SETTING_KEY = "mobile"
export const FCM_SETTING_KEY = "mobile_fcm"

export type StoredFcm = { box: string; projectId: string; clientEmail: string; savedAt: string }

export type FcmState = {
  /** admin = diunggah di Kontrol Fitur; env = FCM_CREDENTIALS; null = belum ada */
  source: "admin" | "env" | null
  projectId: string | null
  clientEmail: string | null
  savedAt: string | null
  /** Ada tetapi tidak dapat dipakai (alasannya) */
  problem: string | null
}

type Loaded = { at: number; config: MobileConfig; saved: boolean; fcm: FcmState; creds: { json: string; fingerprint: string } | null }

const NONE: FcmState = { source: null, projectId: null, clientEmail: null, savedAt: null, problem: null }

/** Rahasia untuk mengenkripsi kredensial. AUTH_SECRET didahulukan: MOBILE_TOKEN_SECRET lebih mungkin dirotasi. */
export const fcmSecret = () => process.env.AUTH_SECRET || process.env.MOBILE_TOKEN_SECRET || null

function fromEnv(): Pick<Loaded, "fcm" | "creds"> {
  const path = process.env.FCM_CREDENTIALS
  if (!path) return { fcm: NONE, creds: null }
  let text: string
  try {
    text = readFileSync(path, "utf8")
  } catch {
    return { fcm: { ...NONE, source: "env", problem: "Berkas FCM_CREDENTIALS di server tidak dapat dibaca." }, creds: null }
  }
  const p = parseServiceAccount(text)
  if (!p.ok) return { fcm: { ...NONE, source: "env", problem: `FCM_CREDENTIALS: ${p.error}` }, creds: null }
  return {
    fcm: { source: "env", projectId: p.account.project_id, clientEmail: p.account.client_email, savedAt: null, problem: null },
    creds: { json: p.json, fingerprint: credentialsFingerprint(p.json) },
  }
}

function fromAdmin(raw: unknown): Pick<Loaded, "fcm" | "creds"> | null {
  const v = raw as Partial<StoredFcm> | null
  if (!v || typeof v !== "object" || typeof v.box !== "string") return null
  const meta = { source: "admin" as const, projectId: v.projectId ?? null, clientEmail: v.clientEmail ?? null, savedAt: v.savedAt ?? null }
  const secret = fcmSecret()
  const json = secret ? decryptSecret(v.box, credentialsKey(secret)) : null
  if (!json || !parseServiceAccount(json).ok)
    return { fcm: { ...meta, problem: "Kredensial tersimpan tidak dapat dibuka (AUTH_SECRET server berubah?). Unggah ulang berkasnya." }, creds: null }
  return { fcm: { ...meta, problem: null }, creds: { json, fingerprint: credentialsFingerprint(json) } }
}

// Cache di memori proses (dibaca di setiap permintaan API mobile). Disimpan di globalThis:
// Next memaketkan route handler & server action terpisah, variabel modul tidak dibagi.
// Disimpan → dihapus seketika di proses ini; proses lain (bila ada) paling lama basi TTL.
const TTL_MS = 30_000
const store = globalThis as unknown as { __mobileSettings?: Loaded | null }

export function invalidateMobileSettings() {
  store.__mobileSettings = null
}

async function load(): Promise<Loaded> {
  const cached = store.__mobileSettings
  if (cached && Date.now() - cached.at < TTL_MS) return cached
  try {
    const rows = await db.siteSetting.findMany({ where: { key: { in: [MOBILE_SETTING_KEY, FCM_SETTING_KEY] } }, select: { key: true, value: true } })
    const get = (key: string) => rows.find((r) => r.key === key)?.value ?? null
    const saved = get(MOBILE_SETTING_KEY)
    const loaded: Loaded = { at: Date.now(), saved: saved != null, config: mobileConfig(process.env, saved ?? undefined), ...(fromAdmin(get(FCM_SETTING_KEY)) ?? fromEnv()) }
    store.__mobileSettings = loaded
    return loaded
  } catch (e) {
    // DB bermasalah: tetap layani dengan pengaturan env (tanpa cache, dicoba lagi berikutnya).
    console.error("[mobile] gagal memuat pengaturan aplikasi mobile", e)
    return { at: 0, saved: false, config: mobileConfig(), ...fromEnv() }
  }
}

export async function getMobileConfig() {
  return (await load()).config
}

/** Untuk halaman Super Admin. Tidak pernah memuat isi kredensial. */
export async function getMobileSettingsState() {
  const { config, saved, fcm } = await load()
  return { config, saved, fcm }
}

/** Isi service account JSON yang berlaku (server saja), atau null bila notifikasi tidak aktif. */
export async function getFcmCredentials() {
  return (await load()).creds
}
