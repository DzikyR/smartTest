import "server-only"
import { db } from "@/lib/db"
import { examWindow } from "@/lib/data/access"
import { sessionWindow } from "./access"

export type LobbyState = "waiting" | "stopped" | "open" | "running" | "done" | "closed"

/**
 * Status ruang tunggu sesi untuk satu peserta. Satu sumber kebenaran untuk halaman
 * /sesi/[id] dan endpoint ringan /api/v1/sesi/[id]/status yang di-poll ruang tunggu.
 */
export function lobbyState(
  input: {
    session: { isActive: boolean; opensAt: Date | null; closesAt: Date | null }
    exam: { startAt: Date | null; endAt: Date | null }
    attemptStatus: string | null
  },
  now = new Date()
): { state: LobbyState; startsAt: Date | null } {
  const { session: s, exam, attemptStatus } = input
  const sw = sessionWindow(s, now)
  const ew = examWindow(exam, now)
  // Waktu mulai efektif: yang paling akhir antara pembukaan sesi dan jadwal ujian.
  const startsAt = [s.opensAt, exam.startAt].filter((d): d is Date => !!d && d > now).sort((a, b) => b.getTime() - a.getTime())[0] ?? null
  const state: LobbyState =
    attemptStatus === "IN_PROGRESS"
      ? "running"
      : attemptStatus
        ? "done"
        : sw === "stopped"
          ? "stopped"
          : sw === "closed" || ew === "closed"
            ? "closed"
            : sw === "upcoming" || ew === "upcoming"
              ? "waiting"
              : "open"
  return { state, startsAt }
}

/** Versi hemat untuk polling: dua query sempit, tanpa soal/tata tertib/relasi lain. null = bukan peserta. */
export async function lobbyStatus(sessionId: string, userId: string) {
  const p = await db.sessionParticipant.findUnique({
    where: { sessionId_userId: { sessionId, userId } },
    select: {
      status: true,
      session: { select: { isActive: true, opensAt: true, closesAt: true, exam: { select: { id: true, publishedAt: true, startAt: true, endAt: true } } } },
    },
  })
  if (!p || p.status !== "ACTIVE" || !p.session.exam.publishedAt) return null
  const attempt = await db.attempt.findFirst({ where: { examId: p.session.exam.id, userId }, orderBy: { attemptNo: "desc" }, select: { status: true } })
  const { state, startsAt } = lobbyState({ session: p.session, exam: p.session.exam, attemptStatus: attempt?.status ?? null })
  return { state, startsAt: startsAt?.getTime() ?? null }
}
