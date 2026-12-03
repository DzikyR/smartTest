// Unit test fungsi murni SmartTest: impor teks/Word, validasi baris Excel, pengacakan,
// pengamanan (IP/SEB), tata tertib. Jalankan: npm run test:unit
const src = (p: string) => new URL(`../src/lib/${p}`, import.meta.url).href
const { parseQuestionImport, splitQuestionBlocks, parseDifficulty } = await import(src("exam/import.ts"))
const { buildQuestion, revalidateImported, normalizeType } = await import(src("exam/question-build.ts"))
const { buildLayout, applyLayout } = await import(src("exam/layout.ts"))
const { ipAllowed, parseIpList, sebKeyHash, sebHashValid } = await import(src("exam/security.ts"))
const { examRules, parseCustomRules, customRulesError } = await import(src("exam/rules.ts"))
const { autoGradeQuiz, quizPercent } = await import(src("exam/grading.ts"))
const { reopenedStartedAt } = await import(src("exam/reopen.ts"))
const cidr = await import(src("network/cidr.ts"))
const sret = await import(src("exam/submit-retry.ts"))
const fg = await import(src("exam/focus-guard.ts"))

let pass = 0, fail = 0
const check = (n: string, ok: boolean, x: unknown = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${!ok ? "  — " + JSON.stringify(x) : ""}`) }

// ---- Pengumpulan ujian: klasifikasi hasil & jeda coba ulang ----
check(
  "classifySubmit: ok / sudah terkumpul / sibuk & koneksi putus / ditolak",
  sret.classifySubmit({ ok: true }) === "ok" &&
    sret.classifySubmit({ ok: false, error: sret.SUBMIT_MSG.done }) === "finished" &&
    sret.classifySubmit({ ok: false, error: sret.SUBMIT_MSG.gone }) === "finished" &&
    sret.classifySubmit({ ok: false, error: sret.SUBMIT_MSG.throttled }) === "retry" &&
    sret.classifySubmit("thrown") === "retry" &&
    sret.classifySubmit(undefined) === "retry" &&
    sret.classifySubmit({ ok: false, error: "Akses hanya dari jaringan kampus." }) === "stop"
)
const delays = [0, 1, 2, 3, 4, 9].map((n) => [sret.retryDelayMs(n, 0), sret.retryDelayMs(n, 1)])
check("retryDelayMs: membesar 1–2, 2–4, 4–8, 8–16 dtk, lalu tertahan 15–30 dtk", JSON.stringify(delays) === JSON.stringify([[1000, 2000], [2000, 4000], [4000, 8000], [8000, 16000], [15000, 30000], [15000, 30000]]), delays)
const spread = new Set(Array.from({ length: 50 }, () => sret.retryDelayMs(2)))
check("retryDelayMs: acak (peserta tidak mencoba ulang serentak) & dalam rentang", spread.size > 10 && [...spread].every((d) => d >= 4000 && d <= 8000))

// ---- Deteksi meninggalkan ujian: tab tersembunyi / jendela tidak fokus (monitor kedua) ----
{
  const run = (samples: { visible: boolean; focused: boolean; now: number }[]) => {
    let st = fg.AWAY_INITIAL, counts = 0, returns = 0
    for (const x of samples) { const r = fg.stepAway(st, x); st = r.state; counts += +r.count; returns += +r.returned }
    return { counts, returns, away: st.away }
  }
  const V = (focused: boolean, now: number) => ({ visible: true, focused, now })
  check("Fokus: klik aplikasi di monitor kedua (tab tetap terlihat) > tenggang = 1 pelanggaran, lalu kembali",
    JSON.stringify(run([V(true, 0), V(false, 100), V(false, 600), V(false, 1400), V(false, 5000), V(true, 6000)])) === JSON.stringify({ counts: 1, returns: 1, away: false }))
  check("Fokus: hilang sesaat (< tenggang) tidak dihitung", run([V(false, 0), V(false, 800), V(true, 1000)]).counts === 0 && run([V(false, 0), V(true, 1000)]).returns === 0)
  check("Tab tersembunyi langsung dihitung; tersembunyi lalu tidak fokus tetap satu episode",
    JSON.stringify(run([{ visible: false, focused: false, now: 0 }, V(false, 3000), V(false, 9000), V(true, 9500)])) === JSON.stringify({ counts: 1, returns: 1, away: false }))
  check("Dua episode terpisah = dua pelanggaran", run([V(false, 0), V(false, 2000), V(true, 2500), V(false, 4000), V(false, 6000), V(true, 7000)]).counts === 2)
  check("screenExtended: Chrome/Edge true/false, browser lain tidak diketahui",
    fg.screenExtended({ isExtended: true }) === true && fg.screenExtended({ isExtended: false }) === false && fg.screenExtended({}) === undefined && fg.screenExtended(null) === undefined)
}
const fsRules = examRules({ workType: "QUIZ", maxAttempts: 1, passingScore: null, token: null, dueAt: null, endAt: null, _count: { questions: 5 }, timed: true, durationMinutes: 60, requireFullscreen: true, blockCopyPaste: false, lockDevice: false, maxLeaves: 3, blockMultiScreen: true, allowedIps: null, requireSeb: false, rules: null } as never)
check("Tata tertib: aturan satu monitor & klik jendela lain tercantum", JSON.stringify(fsRules).includes("Wajib satu monitor") && JSON.stringify(fsRules).includes("monitor kedua"), fsRules)

// ---- Impor teks: mode bernomor (Word) & campuran ----
const word = "Templat Soal SmartTest\n\nPetunjuk: hapus bagian ini\n\n1. Ibukota Indonesia adalah ...\n\nA. Bandung\n\n*B. Jakarta\n\nC. Surabaya\n\nKesulitan: Mudah\n\n2. Jelaskan konsep rekursi\n\ndengan contoh singkat.\n\nPoin: 10\n\n3. Python case-sensitive.\n\nKunci: Benar"
let r = parseQuestionImport(word)
check("Word (tiap paragraf dipisah baris kosong): 3 soal, judul/petunjuk diabaikan", r.questions.length === 3 && r.errors.length === 0, r)
check("Word: PG kunci B & kesulitan Mudah", r.questions[0].answerKey.optionId === "b" && r.questions[0].difficulty === 1, r.questions[0])
check("Word: esai dua paragraf tetap satu soal, poin 10", r.questions[1].type === "ESSAY" && r.questions[1].prompt.includes("contoh singkat") && r.questions[1].points === 10, r.questions[1])
const mixed = "1. Soal bernomor satu?\nA. ya\n*B. tidak\n\nSoal tanpa nomor ini benar.\nKunci: Salah\n\n2. Soal nomor dua apa?\nKunci: x | y"
r = parseQuestionImport(mixed)
check("Campuran bernomor & tanpa nomor: 3 soal terpisah", r.questions.length === 3 && r.questions.map((q: { type: string }) => q.type).join() === "MULTIPLE_CHOICE,TRUE_FALSE,SHORT_ANSWER", r)
check("Tanpa nomor sama sekali: dipisah baris kosong", splitQuestionBlocks("Soal satu?\nA. a\n*B. b\n\nSoal dua?\nKunci: Benar").length === 2)
check("Kesulitan tidak dikenal → error", parseQuestionImport("Soal apa ini ya?\nKesulitan: ekstrem").errors.length === 1)
check("parseDifficulty: teks/angka/kosong", parseDifficulty("Sulit") === 3 && parseDifficulty("1") === 1 && parseDifficulty("") === 2 && parseDifficulty("??") === null)

// ---- Validasi baris Excel / editor massal ----
const ok1 = buildQuestion({ type: "PG", prompt: "Ibukota Indonesia?", options: ["Bandung", "", "Jakarta"], key: "C", points: "2", topic: "Umum", difficulty: "Mudah" })
check("PG dengan pilihan B kosong: id dipadatkan, kunci tetap menunjuk 'Jakarta'", ok1.question?.options.length === 2 && ok1.question.options[1].text === "Jakarta" && ok1.question.answerKey.optionId === "b" && ok1.question.points === 2, ok1)
check("PG kunci menunjuk pilihan kosong → error", !!buildQuestion({ type: "PG", prompt: "Ibukota Indonesia?", options: ["A", "", "C"], key: "B" }).error)
check("Jenis tidak dikenal → error", !!buildQuestion({ type: "Matching", prompt: "Pasangkan berikut ini" }).error)
check("Alias jenis: 'Pilihan Ganda', 'b/s', 'uraian'", normalizeType("Pilihan Ganda") === "MULTIPLE_CHOICE" && normalizeType("b/s") === "TRUE_FALSE" && normalizeType("Uraian") === "ESSAY")
check("BS kunci 'salah' / Isian 'a | b' / Esai", buildQuestion({ type: "BS", prompt: "Bumi itu datar.", key: "salah" }).question?.answerKey.value === false && buildQuestion({ type: "Isian", prompt: "Kata kunci fungsi?", key: "def | define" }).question?.answerKey.accepted.length === 2 && buildQuestion({ type: "Esai", prompt: "Jelaskan rekursi!" }).question?.type === "ESSAY")
check("Poin di luar 0,5–100 → error", !!buildQuestion({ type: "Esai", prompt: "Jelaskan rekursi!", points: 500 }).error)
check("Poin desimal berkoma '2,5'", buildQuestion({ type: "Esai", prompt: "Jelaskan rekursi!", points: "2,5" }).question?.points === 2.5)

// ---- Validasi ulang data pratinjau dari klien ----
check("Revalidasi: data utuh lolos", !!revalidateImported(ok1.question).question)
check("Revalidasi: kunci dimanipulasi ke pilihan yang tidak ada → ditolak", !!revalidateImported({ ...ok1.question, answerKey: { optionId: "z" } }).error)
check("Revalidasi: jenis palsu → ditolak", !!revalidateImported({ type: "HACK", prompt: "xxxxxx" }).error)
check("Revalidasi: poin dimanipulasi 9999 → ditolak", !!revalidateImported({ ...ok1.question, points: 9999 }).error)

// ---- Koreksi & pengacakan ----
const qs = [
  { id: "a", type: "MULTIPLE_CHOICE", points: 2, answerKey: { optionId: "b" } },
  { id: "b", type: "TRUE_FALSE", points: 1, answerKey: { value: false } },
  { id: "c", type: "ESSAY", points: 5, answerKey: null },
]
const g = autoGradeQuiz(qs, { a: "b", b: "false", c: "esai" })
check("Koreksi otomatis PG+BS, esai menunggu", g.scores.a === 2 && g.scores.b === 1 && g.pendingEssay)
check("Persentase (2+1+4)/8 = 87.5", quizPercent(qs, { a: 2, b: 1, c: 4 }) === 87.5)

// ---- Reset lunak: sisa waktu dikembalikan ----
const t0 = new Date("2026-11-04T08:00:00Z"), now = new Date("2026-11-04T10:00:00Z"), min = (m: number) => new Date(t0.getTime() + m * 60_000)
check("Reset lunak: terpakai 20 mnt (simpan terakhir) → mulai = sekarang − 20 mnt", reopenedStartedAt({ startedAt: t0, lastSavedAt: min(20), extraMinutes: 0 }, { durationMinutes: 90 }, now).getTime() === now.getTime() - 20 * 60_000)
check("Reset lunak: belum pernah tersimpan → waktu penuh", reopenedStartedAt({ startedAt: t0, lastSavedAt: null, extraMinutes: 0 }, { durationMinutes: 90 }, now).getTime() === now.getTime())
check("Reset lunak: terpakai dibatasi durasi + tambahan", reopenedStartedAt({ startedAt: t0, lastSavedAt: min(200), extraMinutes: 10 }, { durationMinutes: 90 }, now).getTime() === now.getTime() - 100 * 60_000)
let seed = 11
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
const lq = Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, options: [{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "c", text: "C" }] }))
const layout = buildLayout(lq, { shuffleQuestions: true, shuffleOptions: true }, rand)
check("Acak: permutasi lengkap & tersimpan", [...layout.questions].sort().join() === lq.map((q) => q.id).join() && applyLayout(lq, layout).map((q: { id: string }) => q.id).join() === layout.questions.join())

// ---- Pengamanan ----
check("IP: CIDR lab /24", ipAllowed("10.1.2.3", "10.1.2.0/24") && !ipAllowed("10.1.3.3", "10.1.2.0/24") && ipAllowed("::ffff:10.1.2.9", "10.1.2.0/24"))
check("IP: daftar tidak valid dilaporkan", parseIpList("1.2.3.4/40, abc").invalid.length === 2)
const KEY = "f".repeat(64), URL1 = "https://ujian.kampus.ac.id/ujian/x1"
check("SEB: hash Config Key cocok / URL lain ditolak", sebHashValid([sebKeyHash(URL1, KEY)], [URL1], [KEY]) && !sebHashValid([sebKeyHash(URL1 + "2", KEY)], [URL1], [KEY]))

// ---- Tata tertib ----
const rules = examRules({ durationMinutes: 90, endAt: null, maxAttempts: 1, token: "X", showScore: false, passingScore: 70, requireFullscreen: true, blockCopyPaste: true, lockDevice: true, maxLeaves: 3, allowedIps: "10.0.0.0/8", requireSeb: true, rules: "1. Kamera menyala\n- Dilarang mencontek", _count: { questions: 40 } })
const text = rules.map((r: { text: string }) => r.text).join(" | ")
check("Aturan otomatis sesuai pengaturan", ["40 soal", "90 menit", "Nilai minimal lulus: 70", "Token", "Safe Exam Browser", "jaringan", "layar penuh", "setelah 3×", "Salin", "perangkat yang sama", "diumumkan"].every((k) => text.includes(k)), text)
check("Aturan tambahan: bullet/nomor dibuang, di akhir", rules.at(-1).source === "author" && rules.at(-1).text === "Dilarang mencontek" && parseCustomRules("  \n• satu").join() === "satu")
check("Aturan > 20 baris → error", !!customRulesError(Array.from({ length: 21 }, () => "x").join("\n")))

// ---- Kontrol fitur (feature toggle) ----
const { resolveFeature, FEATURE_KEYS, FEATURES } = await import(src("features/registry.ts"))
check("Fitur: tanpa override = bawaan (role berhak aktif, role lain ditolak)", resolveFeature("bank-soal.impor", "DOSEN", {}) && !resolveFeature("bank-soal.impor", "PESERTA", {}))
check("Fitur: SUPER_ADMIN selalu lolos walau dimatikan global", resolveFeature("bank-soal.impor", "SUPER_ADMIN", { "bank-soal.impor": { enabled: false, roles: {} } }))
check("Fitur: saklar role mati hanya untuk role itu", !resolveFeature("bank-soal.impor", "DOSEN", { "bank-soal.impor": { enabled: true, roles: { DOSEN: false } } }) && resolveFeature("bank-soal.impor", "ADMIN", { "bank-soal.impor": { enabled: true, roles: { DOSEN: false } } }))
check("Fitur: saklar global mati menimpa saklar role aktif", !resolveFeature("hasil.lihat", "PESERTA", { "hasil.lihat": { enabled: false, roles: { PESERTA: true } } }))
check("Fitur: override tidak bisa menambah akses ke role tak berhak", !resolveFeature("admin.kelompok", "DOSEN", { "admin.kelompok": { enabled: true, roles: { DOSEN: true } } }))
check("Fitur: registry tidak pernah menyebut SUPER_ADMIN", FEATURE_KEYS.every((k: string) => !FEATURES[k].roles.includes("SUPER_ADMIN")))

// ---- Tampilan situs: tema, teks, aset ----
const { parseTheme, themeCss, contrast, pickForeground, contrastWarnings } = await import(src("site/theme.ts"))
const { sniffImage } = await import(src("site/branding.ts"))
const { mergeTexts, fill, textError, DEFAULT_TEXTS } = await import(new URL("../src/content/texts.ts", import.meta.url).href)
check("Tema: data DB rusak/berbahaya → diabaikan (bawaan)", JSON.stringify(parseTheme({ light: { primary: "red}body{display:none" }, dark: {} })) === JSON.stringify({ light: {}, dark: {} }) && Object.keys(parseTheme(null).light).length === 0)
check("Tema: key asing ditolak, hex dinormalisasi huruf kecil", parseTheme({ light: { primary: "#AABBCC", evil: "#000000" }, dark: {} }).light.primary === undefined && parseTheme({ light: { primary: "#AABBCC" }, dark: {} }).light.primary === "#aabbcc")
const css = themeCss({ light: { primary: "#0f766e" }, dark: { background: "#000000" } })
check("Tema: CSS per mode dengan selector (0,2,0), token turunan ikut", css.startsWith(":root:not(.dark){") && css.includes("--ring:#0f766e") && css.includes("--sidebar-primary:#0f766e") && css.includes(":root.dark{--background:#000000;--foreground:"), css)
check("Tema: tanpa override → tidak ada CSS", themeCss({ light: {}, dark: {} }) === "")
check("Kontras: putih/hitam 21:1, warna sama 1:1", Math.round(contrast("#ffffff", "#000000")) === 21 && contrast("#5b4fe9", "#5b4fe9") === 1)
check("Foreground otomatis: primary terang → teks gelap, gelap → putih", pickForeground("#fde047", ["#ffffff", "#15131f"]) === "#15131f" && pickForeground("#1e3a8a", ["#ffffff", "#15131f"]) === "#ffffff")
check("Peringatan kontras untuk warna tengah yang sulit dibaca", contrastWarnings("light", { primary: "#777777" }).length === 1 && contrastWarnings("light", { primary: "#1e3a8a" }).length === 0)
check("Teks: override digabung, key asing & kosong diabaikan", mergeTexts({ "app.name": "UjianKu", "x.y": "z", "login.cta": "  " })["app.name"] === "UjianKu" && mergeTexts({ "login.cta": "  " })["login.cta"] === DEFAULT_TEXTS["login.cta"] && !("x.y" in mergeTexts({ "x.y": "z" })))
check("Teks: placeholder diisi", fill("Ada {n} esai, {x} tetap", { n: 3 }) === "Ada 3 esai, {x} tetap")
check("Teks: validasi panjang, baris, placeholder", !!textError("app.name", "x".repeat(41)) && !!textError("login.cta", "a\nb") && !!textError("dashboard.staff.toGrade", "Ada {jumlah}") && textError("dashboard.staff.toGrade", "Tersisa {n} esai") === null && !!textError("login.title", "Halo {n}"))
check("Aset: format dikenali dari isi berkas, SVG/HTML ditolak", sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) === "image/png" && sniffImage(new TextEncoder().encode("<svg onload=alert(1)>")) === null && sniffImage(new Uint8Array([0, 0, 1, 0, 1])) === "image/x-icon")

// ---- Menu navigasi: label dari CMS ----
type NavOut = { title?: string; items: { href: string; label: string; textKey?: string }[] }[]
const { navFor } = await import(new URL("../src/components/shell/nav.ts", import.meta.url).href)
const pesertaNav: NavOut = navFor("PESERTA", [], { "nav.ujian": "Tes Saya", "nav.section.akun": "" })
const labels = pesertaNav.flatMap((s) => s.items.map((i) => i.label))
check("Menu: label ubahan dipakai, kosong → bawaan, fitur nonaktif → menu hilang", labels.includes("Tes Saya") && !labels.includes("Hasil Ujian") && pesertaNav.some((s) => s.title === "Akun"), labels)
const saItems = (navFor("SUPER_ADMIN", [], {}) as NavOut).flatMap((s) => s.items).filter((i) => ["/admin/fitur", "/admin/situs", "/admin/log"].includes(i.href))
check("Menu: item khusus Super Admin tidak bisa diganti labelnya", saItems.length === 3 && saItems.every((i) => !i.textKey))

// ---- Kode kelas (Class Code) ----
const { normalizeCode, formatCode, sanitizeCodeInput, CODE_ALPHABET } = await import(src("classes/code-format.ts"))
check("Kode: huruf kecil, spasi & strip dinormalisasi", normalizeCode(" k7m-qx2p ") === "K7MQX2P" && normalizeCode("K7M QX2P") === "K7MQX2P")
check("Kode: karakter ambigu (0/O/1/I/L) & panjang salah ditolak sebelum ke DB", [normalizeCode("K7MQX2O"), normalizeCode("K7M0X2P"), normalizeCode("ABC12"), normalizeCode("ABCDEFGHJ"), normalizeCode("ILLEGAL"), normalizeCode(42), normalizeCode("x".repeat(500))].every((v) => v === null))
check("Kode: tanpa karakter ambigu di alfabet (31 karakter)", CODE_ALPHABET.length === 31 && !/[01OIL]/.test(CODE_ALPHABET))
check("Kode: injeksi SQL/HTML ditolak", normalizeCode("' OR 1=1--") === null && normalizeCode("<script>") === null)
check("Kode: tampilan berkelompok & input dibersihkan", formatCode("K7MQX2P") === "K7M-QX2P" && sanitizeCodeInput("k7m-qx2p!@#") === "K7M-QX2P")

// ---- Berkas jawaban Tugas ----
const { sniffSubmission, safeFileName, attachmentHeader } = await import(src("submissions/files.ts"))
const enc = (s: string) => new TextEncoder().encode(s)
const PK = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])
check("Berkas: PDF/DOCX/PNG dikenali dari isi + ekstensi", sniffSubmission(enc("%PDF-1.7 ..."), "laporan.pdf") === "application/pdf" && sniffSubmission(PK, "tugas.DOCX")?.includes("wordprocessingml") && sniffSubmission(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "a.png") === "image/png")
check("Berkas: HTML/SVG/EXE menyamar sebagai .pdf/.docx ditolak", sniffSubmission(enc("<html><script>alert(1)</script>"), "x.pdf") === null && sniffSubmission(enc("<svg onload=alert(1)>"), "x.png") === null && sniffSubmission(enc("MZ\x90\x00"), "x.docx") === null)
check("Berkas: isi & ekstensi tidak cocok ditolak (PDF bernama .png, ZIP bernama .exe)", sniffSubmission(enc("%PDF-1.4"), "x.png") === null && sniffSubmission(PK, "x.exe") === null)
check("Berkas: nama dibersihkan dari path & karakter berbahaya", safeFileName("../../etc/passwd.pdf") === "passwd.pdf" && safeFileName('C:\\Users\\a\\"tugas"<1>.pdf') === "tugas1.pdf" && safeFileName("..") === "berkas" && safeFileName("x".repeat(300) + ".pdf").length <= 121 && safeFileName("x".repeat(300) + ".pdf").endsWith(".pdf"))
check("Berkas: Content-Disposition attachment aman untuk nama non-ASCII", attachmentHeader('Laporan "akhir" é.pdf') === `attachment; filename="Laporan _akhir_ _.pdf"; filename*=UTF-8''Laporan%20%22akhir%22%20%C3%A9.pdf`)

// ---- Daftar NIM (roster) ----
const { parseRoster } = await import(src("classes/roster.ts"))
const ros = parseRoster("NIM\tNama\n2401001\tAndi Pratama\n2401002, Bunga\n\n2401003;Citra Maharani\n2401001 \nBAD NIM!!\n24A-01.x")
check("Roster: tab/koma/titik koma, baris judul & kosong dilewati, NIM huruf kecil, duplikat digabung", ros.entries.length === 4 && ros.entries[0].studentId === "2401001" && ros.entries.find((e: { studentId: string }) => e.studentId === "2401003")?.name === "Citra Maharani" && ros.entries.some((e: { studentId: string }) => e.studentId === "24a-01.x"), ros)
check("Roster: baris tidak valid dilaporkan", ros.invalid.length === 1 && ros.invalid[0] === "BAD NIM!!", ros.invalid)

check("Peringatan: primary terlalu pucat untuk dipakai sebagai teks (mis. #e3f2fd di mode terang)", contrastWarnings("light", { primary: "#e3f2fd" }).some((w: { label: string }) => w.label.includes("teks")) && !contrastWarnings("light", { primary: "#1e3a8a" }).some((w: { label: string }) => w.label.includes("teks")))

// ---- Login & daftar dengan Google (keputusan murni) ----
const { decideGoogleLogin } = await import(src("auth/google.ts"))
const ON = { googleLogin: true, registrationOpen: true }
const NONE = { byGoogleId: null, byEmail: null }
const gp = { sub: "g-123", email: " Andi@Gmail.com ", email_verified: true, name: "Andi Pratama" }
let gd = decideGoogleLogin(gp, ON, NONE)
check("Google: email belum terdaftar → buat akun (email dinormalisasi, nama dari Google)", gd.action === "create" && gd.email === "andi@gmail.com" && gd.name === "Andi Pratama", gd)
check("Google: tanpa nama → nama dari bagian depan email", decideGoogleLogin({ ...gp, name: "" }, ON, NONE).name === "andi")
check("Google: email belum diverifikasi Google → ditolak (cegah ambil alih akun)", decideGoogleLogin({ ...gp, email_verified: false }, ON, NONE).error === "google_unverified" && decideGoogleLogin({ ...gp, email_verified: undefined }, ON, NONE).error === "google_unverified")
gd = decideGoogleLogin(gp, ON, { byGoogleId: null, byEmail: { id: "u1", isActive: true, googleId: null } })
check("Google: email sudah terdaftar (akun lama) → masuk & ditautkan", gd.action === "login" && gd.userId === "u1" && gd.link === true, gd)
gd = decideGoogleLogin(gp, ON, { byGoogleId: { id: "u1", isActive: true, googleId: "g-123" }, byEmail: null })
check("Google: sudah tertaut → masuk tanpa tautan ulang (walau email Google berubah)", gd.action === "login" && gd.link === false, gd)
check("Google: email sudah tertaut ke akun Google lain → ditolak", decideGoogleLogin(gp, ON, { byGoogleId: null, byEmail: { id: "u1", isActive: true, googleId: "g-LAIN" } }).error === "google_conflict")
check("Google: akun dinonaktifkan → ditolak", decideGoogleLogin(gp, ON, { byGoogleId: null, byEmail: { id: "u1", isActive: false, googleId: null } }).error === "google_inactive")
check("Google: pendaftaran ditutup → akun baru ditolak, akun lama tetap bisa masuk", decideGoogleLogin(gp, { googleLogin: true, registrationOpen: false }, NONE).error === "google_closed" && decideGoogleLogin(gp, { googleLogin: true, registrationOpen: false }, { byGoogleId: null, byEmail: { id: "u1", isActive: true, googleId: null } }).action === "login")
check("Google: dimatikan Super Admin → ditolak", decideGoogleLogin(gp, { googleLogin: false, registrationOpen: true }, NONE).error === "google_disabled")

// ---- Monitoring ujian: status koneksi & format waktu ----
const { liveState, formatAgo, formatRemaining, countAnswered } = await import(src("exam/monitoring.ts"))
const T = 1_000_000_000
check("Monitoring: sinyal 30 dtk lalu → online", liveState({ lastSeen: T - 30_000, expired: false }, T) === "online")
check("Monitoring: 2 mnt tanpa sinyal → tersendat", liveState({ lastSeen: T - 120_000, expired: false }, T) === "lambat")
check("Monitoring: 5 mnt tanpa sinyal → terputus", liveState({ lastSeen: T - 300_000, expired: false }, T) === "putus")
check("Monitoring: lewat batas waktu → waktu habis (meski online)", liveState({ lastSeen: T, expired: true }, T) === "habis")
check("Monitoring: format sinyal terakhir", formatAgo(3_000) === "baru saja" && formatAgo(45_000) === "45 dtk lalu" && formatAgo(130 * 60_000) === "2 j 10 mnt lalu")
check("Monitoring: format sisa waktu", formatRemaining(Infinity) === "tanpa batas" && formatRemaining(-1) === "habis" && formatRemaining(30_000) === "< 1 mnt" && formatRemaining(90 * 60_000) === "1 j 30 mnt")
check("Monitoring: jawaban kosong tidak dihitung", countAnswered({ a: "b", b: "", c: "  ", d: "teks" }) === 2 && countAnswered(null) === 0)

// ---- Rekap nilai kelas (Penilaian & Rekap) ----
const { gradeCell, averageScore, toPoints } = await import(src("classes/gradebook-math.ts"))
const NOW = new Date("2026-11-19T12:00:00Z"), PAST = new Date("2026-11-18T12:00:00Z"), FUTURE = new Date("2026-11-20T12:00:00Z")
const at = (status: string, score: number | null, extra = {}) => ({ status, score, submittedAt: PAST, isLate: false, feedback: null, ...extra })
let cell = gradeCell([at("GRADED", 60), at("GRADED", 85.555, { feedback: "bagus" }), at("SUBMITTED", null)], PAST, NOW)
check("Rekap: beberapa percobaan dinilai → nilai terbaik + feedback-nya", cell.state === "graded" && cell.score === 85.56 && cell.feedback === "bagus", cell)
cell = gradeCell([at("SUBMITTED", null, { isLate: true, submissionUrl: "https://x.id" })], PAST, NOW)
check("Rekap: diserahkan belum dinilai → perlu dinilai, tanpa nilai", cell.state === "pending" && cell.score === null && cell.isLate && cell.submissionUrl === "https://x.id", cell)
check("Rekap: tidak mengumpulkan & tenggat lewat → 0", gradeCell([], PAST, NOW).state === "missing" && gradeCell([], PAST, NOW).score === 0)
check("Rekap: tenggat belum lewat / tanpa tenggat → belum ada nilai", gradeCell([], FUTURE, NOW).state === "none" && gradeCell([], null, NOW).score === null)
const cells = [gradeCell([at("GRADED", 80)], PAST, NOW), gradeCell([], PAST, NOW), gradeCell([at("SUBMITTED", null)], PAST, NOW), gradeCell([], FUTURE, NOW)]
check("Rekap: rata-rata menghitung 0 (tidak mengumpulkan), mengabaikan 'perlu dinilai' & 'belum'", averageScore(cells) === 40, averageScore(cells))
check("Rekap: rata-rata tanpa nilai → null", averageScore([gradeCell([], null, NOW)]) === null)
check("Rekap: konversi ke poin Tugas", toPoints(80, 50) === 40 && toPoints(75, null) === 75 && toPoints(null, 50) === null)

// ---- Postingan kelas: multi-lampiran & Gunakan kembali ----
const posts = await import(src("classes/posts.ts"))
check("YouTube: watch?v= / youtu.be / shorts / embed → ID", ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?t=3", "https://youtube.com/shorts/dQw4w9WgXcQ", "https://m.youtube.com/embed/dQw4w9WgXcQ"].every((u) => posts.youtubeId(u) === "dQw4w9WgXcQ"))
check("YouTube: host palsu / ID tidak valid → null", posts.youtubeId("https://youtube.com.evil.id/watch?v=dQw4w9WgXcQ") === null && posts.youtubeId("https://youtu.be/abc") === null && posts.youtubeId("javascript:alert(1)") === null)
let link = posts.linkAttachment(" https://youtu.be/dQw4w9WgXcQ ", "")
check("Tautan YouTube → tipe YOUTUBE, judul bawaan", link?.type === "YOUTUBE" && link.name === "Video YouTube", link)
link = posts.linkAttachment("https://drive.google.com/file/d/1", "  Slide\u0007 Bab 1 ")
check("Tautan biasa → LINK, judul dibersihkan", link?.type === "LINK" && link.name === "Slide Bab 1" && link.url === "https://drive.google.com/file/d/1", link)
check("Tautan non-http ditolak", posts.linkAttachment("javascript:alert(1)") === null && posts.linkAttachment("ftp://x.id/a") === null && posts.linkAttachment("bukan url") === null)
let pl = posts.parseLinks(["https://a.id/1", "", "https://a.id/1", "https://youtu.be/dQw4w9WgXcQ"], ["A", "", "dupe", ""])
check("parseLinks: baris kosong diabaikan, duplikat digabung, tipe campur", !pl.error && pl.links.length === 2 && pl.links[1].type === "YOUTUBE", pl)
check("parseLinks: tautan buruk → error (tidak dibuang diam-diam)", !!posts.parseLinks(["https://ok.id", "data:text/html,x"], []).error)
check("parseLinks: > batas tautan → error", !!posts.parseLinks(Array.from({ length: 11 }, (_, i) => `https://a.id/${i}`), []).error)
const MB = 1024 * 1024
check("Batch berkas: 3 × 10 MB lolos", posts.checkFileBatch([{ name: "a", size: 10 * MB }, { name: "b", size: 10 * MB }, { name: "c", size: 10 * MB }]) === null)
check("Batch berkas: satu > 20 MB / total > 50 MB / > 10 berkas / > 20 lampiran → error", !!posts.checkFileBatch([{ name: "a", size: 21 * MB }]) && !!posts.checkFileBatch(Array.from({ length: 3 }, () => ({ name: "x", size: 18 * MB }))) && !!posts.checkFileBatch(Array.from({ length: 11 }, () => ({ name: "x", size: 1 }))) && !!posts.checkFileBatch([{ name: "x", size: 1 }], 20))
check("orphanKeys: berkas yang masih dipakai salinan kelas lain TIDAK dihapus", JSON.stringify(posts.orphanKeys(["k1", "k2", null, "k1"], ["k2"])) === JSON.stringify(["k1"]))
check("reusableDueAt: tenggat lampau dibuang, mendatang dipertahankan", posts.reusableDueAt(PAST, NOW) === null && posts.reusableDueAt(FUTURE, NOW) === FUTURE && posts.reusableDueAt(null, NOW) === null)
check("Jenis postingan ↔ workType ujian", posts.WORK_TYPE_OF.TUGAS === "ASSIGNMENT" && posts.WORK_TYPE_OF.TUGAS_KUIS === "QUIZ" && posts.WORK_TYPE_OF.PERTANYAAN === "QUESTION" && !posts.isWorkPost("MATERI"))

// ---- Aplikasi mobile: token, versi, paket soal ----
const tok = await import(src("mobile/token.ts"))
const ver = await import(src("mobile/version.ts"))
const pkgm = await import(src("mobile/package.ts"))
const fcmc = await import(src("mobile/fcm-credentials.ts"))
const MKEY = tok.deriveKey("rahasia-uji", "access-token/v1")
const T0 = 1_800_000_000_000
const msigned = tok.signAccessToken({ sub: "u1", fam: "f1", aat: T0 - 5000 }, MKEY, T0)
check("Access token: sah & klaim utuh", tok.verifyAccessToken(msigned.token, MKEY, T0 + 1000)?.sub === "u1" && msigned.expiresIn === 900)
check("Access token: kedaluwarsa setelah 15 menit", tok.verifyAccessToken(msigned.token, MKEY, T0 + 901_000) === null)
check("Access token: kunci lain / tujuan lain ditolak", tok.verifyAccessToken(msigned.token, tok.deriveKey("rahasia-lain", "access-token/v1"), T0) === null && tok.verifyAccessToken(msigned.token, tok.deriveKey("rahasia-uji", "exam-package/v1"), T0) === null)
const [jwtHead, jwtBody, jwtSig] = msigned.token.split(".")
const mforged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(jwtBody, "base64url").toString()), sub: "admin" })).toString("base64url")
check("Access token: payload diubah → ditolak", tok.verifyAccessToken(`${jwtHead}.${mforged}.${jwtSig}`, MKEY, T0) === null)
const noneHead = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url")
check("Access token: alg 'none' / header lain ditolak", tok.verifyAccessToken(`${noneHead}.${jwtBody}.`, MKEY, T0) === null && tok.verifyAccessToken(`${noneHead}.${jwtBody}.${jwtSig}`, MKEY, T0) === null)
check("Refresh token: acak & hash stabil", tok.newRefreshToken() !== tok.newRefreshToken() && tok.hashToken("x") === tok.hashToken("x") && tok.hashToken("x").length === 64)
check("Bearer: format sah / sampah ditolak", tok.bearer(`Bearer ${msigned.token}`) === msigned.token && tok.bearer("Basic abc") === null && tok.bearer("Bearer a b") === null && tok.bearer(null) === null)
check("Versi: 1.2.10 > 1.2.9, suffix build diabaikan", ver.versionLess("1.2.9", "1.2.10") && !ver.versionLess("1.2.10", "1.2.9") && !ver.versionLess("1.3.0+45", "1.3.0") && ver.versionLess("1.3.0-beta", "1.3.1"))
check("Versi: tanpa header / tidak sah dianggap paling lama; minimum tidak sah diabaikan", ver.versionLess(null, "1.0.0") && ver.versionLess("abc", "1.0.0") && !ver.versionLess("1.0.0", "bukan-versi"))
const mcfg = ver.mobileConfig({ MOBILE_MIN_VERSION: "1.2.0", MOBILE_LATEST_VERSION: "x", MOBILE_MAINTENANCE: "1" })
check("mobileConfig: dari env, versi tidak sah → null", mcfg.minVersion === "1.2.0" && mcfg.latestVersion === null && mcfg.maintenance && mcfg.storeUrl.android === null)
const msaved = ver.mobileConfig({ MOBILE_MIN_VERSION: "1.2.0", MOBILE_MAINTENANCE: "1" }, { minVersion: "2.0.0", androidUrl: "https://play.google.com/x", iosUrl: "javascript:alert(1)", maintenance: "true", message: "  " })
check("mobileConfig: tersimpan menggantikan env seluruhnya; URL non-http & maintenance non-boolean dibuang", msaved.minVersion === "2.0.0" && !msaved.maintenance && msaved.storeUrl.android === "https://play.google.com/x" && msaved.storeUrl.ios === null && msaved.message === null, msaved)
check("mobileConfig: tersimpan kosong {} → semua kosong (env diabaikan)", ver.mobileConfig({ MOBILE_MIN_VERSION: "1.2.0" }, {}).minVersion === null)
check("normalizeMobileSettings: sampah → bawaan aman", JSON.stringify(ver.normalizeMobileSettings("x")) === JSON.stringify({ minVersion: null, latestVersion: null, androidUrl: null, iosUrl: null, maintenance: false, message: null }))
const SA = JSON.stringify({ type: "service_account", project_id: "smarttest-app", client_email: "fcm@smarttest-app.iam.gserviceaccount.com", private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n" })
const psa = fcmc.parseServiceAccount("﻿" + SA)
check("Service account: JSON sah (BOM diabaikan)", psa.ok && psa.account.project_id === "smarttest-app" && psa.json === SA, psa)
check(
  "Service account: bukan JSON / tipe lain / tanpa private_key / terlalu besar → ditolak",
  !fcmc.parseServiceAccount("{bukan json").ok &&
    !fcmc.parseServiceAccount(JSON.stringify({ ...JSON.parse(SA), type: "authorized_user" })).ok &&
    !fcmc.parseServiceAccount(JSON.stringify({ ...JSON.parse(SA), private_key: "x" })).ok &&
    !fcmc.parseServiceAccount(JSON.stringify({ ...JSON.parse(SA), client_email: "orang@gmail.com" })).ok &&
    !fcmc.parseServiceAccount(" ".repeat(10) + SA + " ".repeat(20_000) + "x").ok
)
const FKEY = fcmc.credentialsKey("rahasia-uji")
const fbox = fcmc.encryptSecret(SA, FKEY)
check("Kredensial FCM: terenkripsi, tidak memuat isi asli, dapat dibuka dengan kunci yang sama", !fbox.includes("PRIVATE") && !fbox.includes("smarttest-app") && fcmc.decryptSecret(fbox, FKEY) === SA && fcmc.encryptSecret(SA, FKEY) !== fbox)
const ftamper = fbox.slice(0, -2) + (fbox.endsWith("A") ? "B" : "A") + fbox.slice(-1)
check("Kredensial FCM: kunci lain / data diubah / format asing → null", fcmc.decryptSecret(fbox, fcmc.credentialsKey("rahasia-lain")) === null && fcmc.decryptSecret(ftamper, FKEY) === null && fcmc.decryptSecret("v2.a.b.c", FKEY) === null && fcmc.decryptSecret("", FKEY) === null)
check("Kredensial FCM: kunci berbeda dari kunci token", !FKEY.equals(tok.deriveKey("rahasia-uji", "access-token/v1")) && fcmc.credentialsFingerprint(SA) === fcmc.credentialsFingerprint(SA) && fcmc.credentialsFingerprint(SA).length === 16)
const PKG_KEY = tok.deriveKey("rahasia-uji", "exam-package/v1")
const pq = [
  { id: "q1", type: "MULTIPLE_CHOICE", prompt: "Ibukota?", options: [{ id: "a", text: "Jakarta" }], points: 1 },
  { id: "q2", type: "ESSAY", prompt: "Jelaskan", options: null, points: 5 },
]
const msealed = pkgm.sealPackage("ex1", pq, PKG_KEY)
const mopened = pkgm.openPackage(msealed.blob, msealed.key)
check("Paket soal: terenkripsi & dapat dibuka dengan kuncinya", mopened.v === msealed.version && mopened.questions.length === 2 && mopened.questions[0].options[0].text === "Jakarta" && !msealed.blob.includes(Buffer.from("Ibukota")))
check(
  "Paket soal: versi & kunci deterministik, berubah bila soal diedit",
  pkgm.sealPackage("ex1", pq, PKG_KEY).version === msealed.version && pkgm.packageKey(PKG_KEY, "ex1", msealed.version).equals(msealed.key) && pkgm.sealPackage("ex1", [{ ...pq[0], prompt: "Ibukota RI?" }, pq[1]], PKG_KEY).version !== msealed.version
)
const mthrows = (fn: () => unknown) => { try { fn(); return false } catch { return true } }
const tampered = Buffer.from(msealed.blob)
tampered[20] ^= 1
check("Paket soal: kunci ujian lain / isi diubah → gagal dibuka (GCM)", mthrows(() => pkgm.openPackage(msealed.blob, pkgm.packageKey(PKG_KEY, "ex2", msealed.version))) && mthrows(() => pkgm.openPackage(tampered, msealed.key)))
const withKey = pkgm.sealPackage("ex1", [{ ...pq[0], answerKey: { optionId: "a" } }], PKG_KEY)
check("Paket soal: field di luar daftar (mis. kunci jawaban) tidak ikut", !JSON.stringify(pkgm.openPackage(withKey.blob, withKey.key)).includes("answerKey"))

// ---- Jaringan kampus tepercaya: IP/CIDR & kunci rate limit ----
const nl = cidr.parseNetworkList("114.141.59.182  # gedung A\n114.141.60.7/24, 2001:db8:10::/48\n114.141.59.182\n10.0.0.300\n1.2.3.4/33\nhalo")
check("Daftar jaringan: dibakukan, duplikat dibuang, komentar diabaikan, entri salah dilaporkan", nl.networks.join() === "114.141.59.182/32,114.141.60.0/24,2001:db8:10::/48" && nl.invalid.join() === "10.0.0.300,1.2.3.4/33,halo", nl)
const nets = nl.networks.map((n: string) => cidr.parseNetwork(n))
check("IPv4 di dalam/luar jaringan", cidr.ipInNetworks("114.141.60.250", nets) && cidr.ipInNetworks("114.141.59.182", nets) && !cidr.ipInNetworks("114.141.59.183", nets) && !cidr.ipInNetworks("114.141.61.1", nets))
check("IPv4 lewat soket IPv6 (::ffff:) dikenali", cidr.ipInNetworks("::ffff:114.141.59.182", nets) && cidr.ipKey("::ffff:114.141.59.182") === "114.141.59.182")
check("IPv6 di dalam/luar /48", cidr.ipInNetworks("2001:db8:10:ab::1", nets) && !cidr.ipInNetworks("2001:db8:11::1", nets) && !cidr.ipInNetworks("unknown", nets))
check("Kunci rate limit: IPv4 per alamat, IPv6 per /64", cidr.ipKey("1.2.3.4") === "1.2.3.4" && cidr.ipKey("2001:db8:1:2:aaaa::1") === cidr.ipKey("2001:db8:1:2:ffff:ffff:ffff:ffff") && cidr.ipKey("2001:db8:1:2::1") === "2001:db8:1:2::/64" && cidr.ipKey("2001:db8:1:3::1") !== cidr.ipKey("2001:db8:1:2::1") && cidr.ipKey("unknown") === "unknown")
check("CIDR: /0 & tulisan baku IPv6", cidr.parseNetwork("0.0.0.0/0")?.prefix === 0 && cidr.formatNetwork(cidr.parseNetwork("2001:DB8:0:0:1::1")) === "2001:db8::1:0:0:1/128" && cidr.parseNetwork("1.2.3.4/") === null)

console.log(`\n${pass} lulus, ${fail} gagal`)
if (fail) process.exit(1)
