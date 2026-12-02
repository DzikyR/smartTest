/**
 * Pengumpulan ujian yang tahan gangguan — fungsi murni (dipakai server & lembar ujian).
 *
 * Di akhir waktu ratusan peserta mengumpulkan pada menit yang sama. Bila server sibuk
 * atau koneksi putus, lembar ujian mencoba lagi dengan jeda yang MEMBESAR dan ACAK
 * (exponential backoff + jitter), bukan tiap detik serentak, agar server tidak makin terbebani.
 */

/** Pesan server yang dikenali lembar ujian. Ubah di sini, bukan di tempat pemakaian. */
export const SUBMIT_MSG = {
  throttled: "Terlalu banyak pengiriman. Coba lagi sebentar lagi.",
  gone: "Ujian tidak ditemukan atau sudah dikumpulkan.",
  done: "Ujian sudah dikumpulkan.",
} as const

/**
 * ok        → terkumpul
 * finished  → sudah terkumpul sebelumnya (mis. percobaan sebelumnya sampai tetapi jawabannya hilang di jalan)
 * retry     → gangguan sementara (koneksi/server sibuk): coba lagi otomatis
 * stop      → ditolak dengan alasan yang perlu dibaca peserta (jaringan/SEB/format)
 */
export type SubmitOutcome = "ok" | "finished" | "retry" | "stop"

export function classifySubmit(result: { ok: true } | { ok: false; error: string } | "thrown" | undefined | null): SubmitOutcome {
  if (!result || result === "thrown") return "retry"
  if (result.ok) return "ok"
  if (result.error === SUBMIT_MSG.done || result.error === SUBMIT_MSG.gone) return "finished"
  if (result.error === SUBMIT_MSG.throttled) return "retry"
  return "stop"
}

export const SUBMIT_RETRY = { max: 8, baseMs: 2_000, capMs: 30_000 } as const

/**
 * Jeda sebelum percobaan ulang ke-(n+1): separuh tetap + separuh acak dari min(cap, base·2ⁿ).
 * n=0 → 1–2 dtk, 1 → 2–4, 2 → 4–8, 3 → 8–16, ≥4 → 15–30 dtk.
 */
export function retryDelayMs(n: number, rand = Math.random()) {
  const ceil = Math.min(SUBMIT_RETRY.capMs, SUBMIT_RETRY.baseMs * 2 ** Math.max(0, n))
  return Math.round(ceil / 2 + (Math.min(1, Math.max(0, rand)) * ceil) / 2)
}
