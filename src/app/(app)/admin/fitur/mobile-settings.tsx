"use client"

import { useTransition } from "react"
import { BellRing, Loader2, Smartphone } from "lucide-react"
import { toast } from "sonner"
import type { ActionResult } from "@/lib/action-result"
import type { MobileConfig } from "@/lib/mobile/version"
import type { FcmState } from "@/lib/mobile/settings"
import { ActionForm, FormField } from "@/components/forms/action-form"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { removeFcmCredentials, saveFcmCredentials, saveMobileSettings, testFcmCredentials } from "./actions"

const dateFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" })

/**
 * Pengaturan aplikasi mobile (Super Admin): force update, mode perawatan, dan kredensial
 * Firebase untuk notifikasi push. Menggantikan env MOBILE_* / FCM_CREDENTIALS tanpa restart.
 */
export function MobileSettingsCard({ config, saved, fcm, topicPrefix }: { config: MobileConfig; saved: boolean; fcm: FcmState; topicPrefix: string }) {
  const [pending, startTransition] = useTransition()

  const run = (fn: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const r = await fn()
      if (r.ok) toast.success(r.message)
      else toast.error(r.error)
    })

  const remove = () => {
    if (!confirm("Hapus kredensial Firebase yang diunggah? Notifikasi push berhenti (kecuali FCM_CREDENTIALS diisi di env server).")) return
    run(removeFcmCredentials)
  }

  const fcmActive = !!fcm.source && !fcm.problem

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone className="size-4" aria-hidden />
          Aplikasi mobile
        </CardTitle>
        <CardDescription>
          Berlaku seketika untuk aplikasi Android/iOS (API <code className="font-mono">/api/v1/mobile</code>), tanpa restart server.
          {!saved && " Belum pernah disimpan dari halaman ini: nilai di bawah diambil dari env MOBILE_* server."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ActionForm action={saveMobileSettings} submitLabel="Simpan pengaturan aplikasi">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField name="minVersion" label="Versi minimum" hint="Aplikasi di bawah versi ini wajib update. Kosong = tidak ada paksaan.">
              <Input id="minVersion" name="minVersion" defaultValue={config.minVersion ?? ""} placeholder="1.0.0" className="font-mono" autoComplete="off" />
            </FormField>
            <FormField name="latestVersion" label="Versi terbaru" hint="Aplikasi di bawah versi ini disarankan update (tidak dipaksa).">
              <Input id="latestVersion" name="latestVersion" defaultValue={config.latestVersion ?? ""} placeholder="1.2.0" className="font-mono" autoComplete="off" />
            </FormField>
            <FormField name="androidUrl" label="Tautan Google Play">
              <Input id="androidUrl" name="androidUrl" type="url" defaultValue={config.storeUrl.android ?? ""} placeholder="https://play.google.com/store/apps/details?id=…" />
            </FormField>
            <FormField name="iosUrl" label="Tautan App Store">
              <Input id="iosUrl" name="iosUrl" type="url" defaultValue={config.storeUrl.ios ?? ""} placeholder="https://apps.apple.com/app/…" />
            </FormField>
          </div>
          <label className="flex items-start gap-3 rounded-xl border p-3">
            <input type="checkbox" name="maintenance" defaultChecked={config.maintenance} className="mt-0.5 size-4 accent-primary" />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">Mode perawatan</span>
              <span className="text-xs text-muted-foreground">
                Aplikasi menolak permintaan baru (503) dan menampilkan pesan di bawah. Peserta yang sedang ujian tetap bisa menyimpan dan mengumpulkan jawaban. Situs web tidak terpengaruh.
              </span>
            </span>
          </label>
          <FormField name="message" label="Pesan untuk pengguna aplikasi" hint="Ditampilkan saat mode perawatan. Maksimal 500 karakter.">
            <Textarea id="message" name="message" rows={2} maxLength={500} defaultValue={config.message ?? ""} placeholder="Aplikasi sedang diperbarui. Silakan coba lagi pukul 14.00." />
          </FormField>
        </ActionForm>

        <Separator />

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <BellRing className="size-4" aria-hidden />
              Notifikasi push (Firebase Cloud Messaging)
            </h3>
            <p className="text-xs text-muted-foreground">
              Unggah berkas service account JSON dari Firebase Console → Project settings → Service accounts → Generate new private key. Berkas disimpan terenkripsi dan isinya
              tidak pernah ditampilkan lagi. Awalan topik: <code className="font-mono">{topicPrefix}</code> (env FCM_TOPIC_PREFIX).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-sm">
            {fcmActive ? <Badge>Aktif</Badge> : fcm.problem ? <Badge variant="destructive">Bermasalah</Badge> : <Badge variant="outline">Nonaktif</Badge>}
            {fcm.source ? (
              <span className="flex min-w-0 flex-col">
                <span>
                  Proyek <code className="font-mono">{fcm.projectId ?? "?"}</code>
                  <span className="text-muted-foreground"> · {fcm.source === "admin" ? "diunggah di halaman ini" : "dari env FCM_CREDENTIALS"}</span>
                  {fcm.savedAt && <span className="text-muted-foreground"> · {dateFmt.format(new Date(fcm.savedAt))}</span>}
                </span>
                {fcm.clientEmail && <span className="truncate font-mono text-xs text-muted-foreground">{fcm.clientEmail}</span>}
              </span>
            ) : (
              <span className="text-muted-foreground">Belum ada kredensial: aplikasi tetap berjalan, hanya notifikasi yang tidak dikirim.</span>
            )}
            <span className="ml-auto flex gap-2">
              {fcmActive && (
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(testFcmCredentials)}>
                  {pending && <Loader2 className="animate-spin" aria-hidden />}
                  Uji koneksi
                </Button>
              )}
              {fcm.source === "admin" && (
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={remove}>
                  Hapus
                </Button>
              )}
            </span>
          </div>
          {fcm.problem && <p className="text-xs text-destructive">{fcm.problem}</p>}

          <ActionForm action={saveFcmCredentials} submitLabel={fcm.source === "admin" ? "Ganti kredensial" : "Unggah kredensial"}>
            <FormField name="credentials" label="Berkas service account (.json)" hint="Perangkat yang sudah terpasang mulai menerima notifikasi setelah aplikasinya dibuka kembali.">
              <Input id="credentials" name="credentials" type="file" accept="application/json,.json" />
            </FormField>
          </ActionForm>
        </div>
      </CardContent>
    </Card>
  )
}
