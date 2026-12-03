/**
 * Deteksi "meninggalkan ujian" di browser, termasuk yang tidak terlihat oleh
 * `visibilitychange`: di Windows dengan dua monitor, peserta dapat mengklik
 * aplikasi di monitor kedua sementara tab ujian tetap terlihat (dan tetap layar
 * penuh) di monitor pertama. Yang berubah hanyalah fokus jendela.
 *
 * Satu episode meninggalkan ujian (tab tersembunyi ATAU jendela tidak fokus)
 * dihitung satu pelanggaran. Jendela tidak fokus baru dihitung setelah masa
 * tenggang singkat, supaya kehilangan fokus sesaat (mis. notifikasi sistem) tidak
 * langsung dihitung.
 */

/** Jendela ujian tidak fokus selama ini (tab tetap terlihat) = meninggalkan ujian. */
export const BLUR_GRACE_MS = 1200
/** Interval cek fokus & monitor; cadangan bila event blur/focus/change tidak terkirim. */
export const FOCUS_POLL_MS = 500
/** Setelah mengklik input berkas, kehilangan fokus diabaikan sampai jendela fokus lagi (paling lama ini). */
export const FILE_PICKER_MAX_MS = 120_000

export type AwayState = { away: boolean; blurSince: number | null }
export type FocusSample = { visible: boolean; focused: boolean; now: number }
export type AwayStep = { state: AwayState; count: boolean; returned: boolean }

export const AWAY_INITIAL: AwayState = { away: false, blurSince: null }

export function stepAway(prev: AwayState, s: FocusSample, graceMs = BLUR_GRACE_MS): AwayStep {
  if (!s.visible) {
    const state = { away: true, blurSince: null }
    return { state, count: !prev.away, returned: false }
  }
  if (!s.focused) {
    const blurSince = prev.blurSince ?? s.now
    const away = prev.away || s.now - blurSince >= graceMs
    return { state: { away, blurSince }, count: away && !prev.away, returned: false }
  }
  return { state: AWAY_INITIAL, count: false, returned: prev.away }
}

type ScreenLike = { isExtended?: unknown }

/**
 * Window Management API (Chrome/Edge 100+, tanpa izin): true bila desktop
 * diperluas ke lebih dari satu layar (Windows + P → "Extend"). Mode "Duplicate"
 * tidak terdeteksi, dan tidak perlu karena tampilannya sama.
 * undefined = browser tidak mendukung (Firefox, Safari).
 */
export function screenExtended(screen: ScreenLike | null | undefined): boolean | undefined {
  return typeof screen?.isExtended === "boolean" ? screen.isExtended : undefined
}
