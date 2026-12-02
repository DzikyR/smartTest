# Panduan: Mengaktifkan Notifikasi Push (Firebase) SmartTest

Dicatat: 2 Desember 2026. Berlaku untuk produksi main 13e922d ke atas.

Tujuan: aplikasi mobile SmartTest menerima notifikasi saat pengajar menerbitkan Materi, Tugas,
Tugas Kuis, atau Pertanyaan baru. Server mengirim lewat **Firebase Cloud Messaging (FCM)**.
Tanpa kredensial Firebase, aplikasi tetap berjalan normal, hanya notifikasinya yang tidak terkirim.

Yang dibutuhkan:
- Akun Google (sebaiknya akun prodi, bukan akun pribadi, agar tidak hilang saat pergantian pengurus).
- Akun **Super Admin** SmartTest.
- Package name aplikasi Android (dan Bundle ID iOS bila ada), dari pengembang aplikasi mobile.

Perkiraan waktu: 15–20 menit.

---

## Langkah 1 — Buat project Firebase

1. Buka <https://console.firebase.google.com> dan login dengan akun Google prodi.
2. Klik **Create a project** (atau *Add project*).
3. Nama project, misalnya `SmartTest TSU`. Perhatikan **Project ID** yang muncul di bawahnya
   (huruf kecil, angka, tanda minus; misalnya `smarttest-tsu`). Project ID tidak bisa diubah nanti.
4. Google Analytics: boleh **dimatikan** (tidak dipakai SmartTest).
5. Klik **Create project**, tunggu selesai, lalu **Continue**.

## Langkah 2 — Pastikan Cloud Messaging API (V1) aktif

1. Di project tadi, klik ikon roda gigi ⚙ di samping *Project Overview* → **Project settings**.
2. Buka tab **Cloud Messaging**.
3. Pada bagian **Firebase Cloud Messaging API (V1)** statusnya harus **Enabled**.
   - Bila tertulis *Disabled*: klik menu ⋮ di bagian itu → **Manage API in Google Cloud Console** →
     klik **Enable**. Kembali ke Firebase dan muat ulang halaman.
   - Bagian *Cloud Messaging API (Legacy)* **tidak** diperlukan; biarkan saja.

## Langkah 3 — Daftarkan aplikasi mobile (untuk pengembang aplikasi)

Langkah ini menghasilkan berkas konfigurasi yang dipasang **di dalam aplikasi mobile**, bukan di server.

**Android**
1. Project settings → tab **General** → bagian *Your apps* → klik ikon **Android**.
2. Isi **Android package name** sesuai aplikasi (misalnya `id.ac.tsu.smarttest`; tanyakan ke pengembang).
   Nickname bebas. SHA-1 boleh dikosongkan.
3. Klik **Register app** → unduh **`google-services.json`** → serahkan ke pengembang aplikasi.
   Langkah SDK berikutnya cukup klik *Next* sampai selesai.

**iOS (bila ada aplikasi iPhone)**
1. *Add app* → ikon **iOS** → isi **Bundle ID** → unduh **`GoogleService-Info.plist`** → serahkan ke pengembang.
2. Wajib agar iPhone menerima notifikasi: di tab **Cloud Messaging** → *Apple app configuration* →
   **APNs Authentication Key** → *Upload* berkas `.p8` dari akun Apple Developer (Key ID dan Team ID
   tertera di Apple Developer → Certificates, IDs & Profiles → Keys). Tanpa ini notifikasi iOS tidak sampai.

## Langkah 4 — Unduh kunci service account (untuk server)

1. Project settings → tab **Service accounts**.
2. Pastikan terpilih **Firebase Admin SDK**, lalu klik **Generate new private key** → **Generate key**.
3. Browser mengunduh berkas JSON bernama seperti `smarttest-tsu-firebase-adminsdk-xxxxx-1234abcd.json`.

> ⚠️ **Berkas ini rahasia.** Siapa pun yang memegangnya bisa mengirim notifikasi atas nama aplikasi.
> Jangan dikirim lewat WhatsApp/email, jangan diunggah ke GitHub/Drive bersama, dan jangan
> disamakan dengan `google-services.json` (yang itu memang untuk aplikasi dan tidak rahasia).

## Langkah 5 — Unggah ke SmartTest

1. Login ke <https://smarttest.informatikatsu.my.id> sebagai **Super Admin**.
2. Buka **Kontrol Fitur** → kartu **Aplikasi mobile** → bagian **Notifikasi push (Firebase Cloud Messaging)**.
3. Pada **Berkas service account (.json)** pilih berkas dari Langkah 4 → klik **Unggah kredensial**.
4. Status berubah menjadi **Aktif**, disertai Project ID dan alamat `...@...iam.gserviceaccount.com`.
5. Klik **Uji koneksi**. Hasil yang benar:
   *"Terhubung: Firebase menerima kredensial ini (uji tanpa mengirim notifikasi)."*
6. **Hapus berkas JSON dari laptop** (dan dari folder Downloads/Recycle Bin). Server sudah menyimpannya
   terenkripsi. Bila ingin menyimpan cadangan, taruh di password manager, bukan di folder biasa.

## Langkah 6 — Uji dari ujung ke ujung

1. Pasang aplikasi mobile versi yang sudah memakai `google-services.json` dari Langkah 3.
2. Login sebagai mahasiswa di HP, buka aplikasi (izinkan notifikasi), pastikan tergabung di sebuah kelas.
3. Dari web, login sebagai pengajar kelas itu dan **terbitkan** sebuah Materi baru.
4. Dalam beberapa detik HP menerima notifikasi.

Catatan: notifikasi hanya dikirim saat postingan **pertama kali diterbitkan**; mengedit postingan
tidak mengirim ulang. HP yang sudah terpasang sebelum kredensial diunggah mulai menerima notifikasi
setelah aplikasinya **dibuka kembali** sekali.

## Pengaturan lain di kartu yang sama (opsional)

- **Versi minimum**: aplikasi di bawah versi ini wajib update. Kosongkan bila belum perlu.
- **Versi terbaru**: aplikasi di bawah versi ini hanya disarankan update.
- **Tautan Google Play / App Store**: tujuan tombol update di aplikasi.
- **Mode perawatan** + pesan: menutup aplikasi sementara dengan pesan yang Anda tulis.

Semua berlaku seketika tanpa restart server.

## Jika ada masalah

| Gejala | Penyebab & solusi |
|---|---|
| "Bukan berkas service account" / "Bukan berkas JSON yang sah" | Yang diunggah kemungkinan `google-services.json`. Unggah berkas dari **Langkah 4**. |
| Uji koneksi: "Firebase menolak kredensial ini" | API V1 belum aktif (Langkah 2), atau kunci sudah dihapus di Google Cloud. Buat kunci baru (Langkah 4) dan unggah ulang. |
| Status **Bermasalah** setelah server dipindah/diatur ulang | `AUTH_SECRET` server berubah sehingga kredensial tidak bisa dibuka. Unggah ulang berkasnya. |
| Android menerima, iPhone tidak | APNs Authentication Key belum diunggah (Langkah 3, iOS). |
| Tidak ada HP yang menerima | Aplikasi belum memakai `google-services.json` dari project yang **sama**, izin notifikasi HP ditolak, atau aplikasi belum dibuka ulang. |

## Ganti atau cabut kunci

- **Ganti**: buat kunci baru (Langkah 4) → di SmartTest klik **Ganti kredensial** → unggah → Uji koneksi.
- **Cabut kunci lama** (mis. bila berkas sempat tersebar): Google Cloud Console → *IAM & Admin* →
  *Service accounts* → akun `firebase-adminsdk-...` → tab **Keys** → hapus kunci lama.
- **Matikan notifikasi**: klik **Hapus** pada bagian Notifikasi push di kartu Aplikasi mobile.

Detail teknis: `docs/API-MOBILE.md` (bagian Notifikasi), kode `src/lib/mobile/push.ts` dan `src/lib/mobile/settings.ts`.
