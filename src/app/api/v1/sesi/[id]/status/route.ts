import { getCurrentUser } from "@/lib/auth/dal"
import { lobbyStatus } from "@/lib/sessions/lobby"

const noStore = { "Cache-Control": "no-store" }

/**
 * GET /api/v1/sesi/[id]/status → { state, startsAt }
 * Di-poll ruang tunggu sesi sebagai pengganti memuat ulang seluruh halaman: halaman
 * baru dimuat ulang bila status berubah (dibuka, dihentikan, jadwal digeser).
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/v1/sesi/[id]/status">) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: "UNAUTHENTICATED" }, { status: 401, headers: noStore })
  if (user.role !== "PESERTA") return Response.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
  const { id } = await params
  const status = await lobbyStatus(id, user.id)
  if (!status) return Response.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
  return Response.json(status, { headers: noStore })
}
