"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"

/**
 * Hitung mundur ruang tunggu. Tiap ±20 detik hanya status ringan yang ditanyakan
 * (/api/v1/sesi/[id]/status); halaman dimuat ulang HANYA bila status/jadwal berubah
 * (pengawas menghentikan/melanjutkan sesi, jadwal digeser) dan saat waktu mulai tiba,
 * sehingga tombol "Masuk ruang ujian" muncul tanpa peserta menekan reload. Semuanya
 * diberi jeda acak agar ratusan peserta tidak bertanya pada detik yang sama.
 */
const POLL_MS = 20_000
const POLL_JITTER_MS = 5_000
const START_SPREAD_MS = 3_000

export function LobbyCountdown({ sessionId, state, target }: { sessionId: string; state: string; target: number | null }) {
  const router = useRouter()
  const [now, setNow] = useState<number | null>(null) // null di server → tanpa hydration mismatch
  const refreshedAtTarget = useRef(false)
  // Di luar efek per-detik: bila disimpan di cleanup efek itu, jeda acak terbatal sebelum sempat jalan.
  const startTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(startTimer.current), [])

  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    let poll: ReturnType<typeof setTimeout>
    let stopped = false
    const check = async () => {
      try {
        const res = await fetch(`/api/v1/sesi/${encodeURIComponent(sessionId)}/status`, { cache: "no-store" })
        // 401/403/404 (sesi login habis, dikeluarkan dari sesi): halaman penuh yang menjelaskan/mengalihkan.
        if (res.status === 401 || res.status === 403 || res.status === 404) return router.refresh()
        if (!res.ok) return // server sibuk: jangan menambah beban, coba lagi di putaran berikutnya
        const s = (await res.json()) as { state: string; startsAt: number | null }
        if (s.state !== state || s.startsAt !== target) router.refresh()
      } catch {
        // offline sementara: coba lagi di putaran berikutnya
      }
    }
    const next = () => {
      poll = setTimeout(async () => {
        await check()
        if (!stopped) next()
      }, POLL_MS + (Math.random() * 2 - 1) * POLL_JITTER_MS)
    }
    next()
    return () => {
      stopped = true
      clearTimeout(first)
      clearInterval(tick)
      clearTimeout(poll)
    }
  }, [router, sessionId, state, target])

  useEffect(() => {
    if (target && now !== null && now >= target && !refreshedAtTarget.current) {
      refreshedAtTarget.current = true
      startTimer.current = setTimeout(() => router.refresh(), Math.random() * START_SPREAD_MS)
    }
  }, [now, target, router])

  if (!target || now === null) return null
  const left = Math.max(0, Math.round((target - now) / 1000))
  const pad = (n: number) => String(n).padStart(2, "0")
  return (
    <p className="font-mono text-5xl font-bold tracking-wider text-primary tabular-nums sm:text-6xl" role="timer" aria-label="Waktu menuju mulai">
      {left >= 86400 && `${Math.floor(left / 86400)}h `}
      {pad(Math.floor((left % 86400) / 3600))}:{pad(Math.floor((left % 3600) / 60))}:{pad(left % 60)}
    </p>
  )
}
