import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { deriveKey } from "./token"

/**
 * Kredensial Firebase (service account JSON) yang diunggah Super Admin — fungsi murni agar mudah diuji.
 *
 * Disimpan di site_settings TERENKRIPSI (AES-256-GCM). Kuncinya diturunkan dari AUTH_SECRET
 * server, jadi isi database/backup saja tidak cukup untuk memakai kredensial ini.
 */

export const MAX_CREDENTIALS_BYTES = 16 * 1024

export type ServiceAccount = { type: "service_account"; project_id: string; client_email: string; private_key: string }

export type ParsedAccount = { ok: true; account: ServiceAccount; json: string } | { ok: false; error: string }

const HOW_TO = "Unduh dari Firebase Console → Project settings → Service accounts → Generate new private key."

export function parseServiceAccount(text: string): ParsedAccount {
  const json = text.replace(/^﻿/, "").trim()
  if (!json) return { ok: false, error: `Berkas kosong. ${HOW_TO}` }
  if (Buffer.byteLength(json) > MAX_CREDENTIALS_BYTES) return { ok: false, error: "Berkas terlalu besar untuk sebuah service account JSON." }
  let v: Record<string, unknown>
  try {
    v = JSON.parse(json)
  } catch {
    return { ok: false, error: `Bukan berkas JSON yang sah. ${HOW_TO}` }
  }
  if (!v || typeof v !== "object" || v.type !== "service_account") return { ok: false, error: `Bukan berkas service account (type harus "service_account"). ${HOW_TO}` }
  if (typeof v.project_id !== "string" || !/^[a-z][a-z0-9-]{4,62}$/.test(v.project_id)) return { ok: false, error: "project_id tidak ada atau tidak sah." }
  if (typeof v.client_email !== "string" || !/^[^@\s]+@[^@\s]+\.gserviceaccount\.com$/.test(v.client_email)) return { ok: false, error: "client_email tidak ada atau bukan akun layanan Google." }
  if (typeof v.private_key !== "string" || !v.private_key.includes("-----BEGIN PRIVATE KEY-----")) return { ok: false, error: "private_key tidak ada atau tidak sah." }
  return { ok: true, account: v as unknown as ServiceAccount, json }
}

/** Sidik jari pendek: membedakan kredensial lama/baru (cache klien FCM) tanpa membuka isinya. */
export const credentialsFingerprint = (json: string) => createHash("sha256").update(json).digest("hex").slice(0, 16)

export const credentialsKey = (secret: string) => deriveKey(secret, "fcm-credentials/v1")

const ALG = "aes-256-gcm"

export function encryptSecret(plain: string, key: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALG, key, iv)
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".")
}

/** null bila kunci salah, data rusak, atau format tidak dikenal. */
export function decryptSecret(box: string, key: Buffer): string | null {
  const [v, iv, tag, data] = box.split(".")
  if (v !== "v1" || !iv || !tag || data === undefined) return null
  try {
    const decipher = createDecipheriv(ALG, key, Buffer.from(iv, "base64url"))
    decipher.setAuthTag(Buffer.from(tag, "base64url"))
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}
