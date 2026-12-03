// Uji ujung-ke-ujung lewat HTTP (Server Action dipanggil seperti browser).
// Prasyarat: npm run build && npm run db:seed && MAIL_TRANSPORT=file npm start -- -p 3123 (server baru: rate limit login/reset disimpan di memori)
// Password akun demo dibaca dari .akun-demo.txt (hasil seed). Data uji berawalan "E2E" dihapus di akhir.
const ROOT = require("node:path").resolve(__dirname, "..")
const fs = require("node:fs")
require(`${ROOT}/node_modules/dotenv`).config({ path: `${ROOT}/.env`, quiet: true })
const { encodeReply } = require(`${ROOT}/node_modules/next/dist/compiled/react-server-dom-webpack/client.node.js`)
const { Client } = require(`${ROOT}/node_modules/pg`)
const ExcelJS = require(`${ROOT}/node_modules/exceljs`)
const manifest = require(`${ROOT}/.next/server/server-reference-manifest.json`).node
const BASE = process.env.TEST_BASE ?? "http://localhost:3123"

const pw = Object.fromEntries(
  fs.readFileSync(`${ROOT}/.akun-demo.txt`, "utf8").split("\n").slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/).slice(1))
)
let pass = 0, fail = 0
const check = (n, ok, x = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x && !ok ? "  — " + String(x).slice(0, 400) : ""}`) }
class Jar { c = new Map(); add(r) { for (const s of r.headers.getSetCookie()) { const [kv] = s.split(";"); const i = kv.indexOf("="); this.c.set(kv.slice(0, i), kv.slice(i + 1)) } } get header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join("; ") } }
async function login(identifier, password = pw[identifier]) {
  const jar = new Jar(); const r1 = await fetch(`${BASE}/api/auth/csrf`); jar.add(r1); const { csrfToken } = await r1.json()
  jar.add(await fetch(`${BASE}/api/auth/callback/credentials`, { method: "POST", redirect: "manual", headers: { cookie: jar.header, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrfToken, identifier, password }) }))
  return jar
}
const id = (n, f) => { const e = Object.entries(manifest).find(([, v]) => v.exportedName === n && v.filename.includes(f)); if (!e) throw new Error(`action ${n} ${f}?`); return e[0] }
const form = (o) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [].concat(v)) fd.append(k, x instanceof Blob ? x : String(x)); return fd }
const PREV = { ok: false, error: "" }
async function act(jar, page, file, name, args) {
  const body = await encodeReply(args)
  const res = await fetch(BASE + page, { method: "POST", redirect: "manual", headers: { cookie: jar.header, origin: BASE, "next-action": id(name, file), ...(typeof body === "string" ? { "content-type": "text/plain;charset=UTF-8" } : {}) }, body })
  jar.add(res)
  let result; for (const l of (await res.text()).split("\n")) { const m = l.match(/^[0-9a-f]+:(.*)$/); if (m) try { const v = JSON.parse(m[1]); if (v && typeof v.ok === "boolean") result = v } catch {} }
  return result
}
const get = async (jar, path) => fetch(BASE + path, { headers: { cookie: jar?.header ?? "" }, redirect: "manual" })
// Role tidak sesuai: dialihkan Proxy (3xx), atau oleh DAL halaman (200 berisi redirect ke dashboard, isi halaman tidak dikirim).
const redirected = async (res) => (res.status >= 300 && res.status < 400) || (res.status === 200 && /NEXT_REDIRECT;[a-z]+;\/dashboard;/.test(await res.clone().text()))
const html = async (jar, path) => (await get(jar, path)).text()
const K = "ujian-kelola/actions", B = "bank-soal/actions", P = "(app)/ujian/actions", U = "pengguna/actions", G = "kelompok/actions", F = "fitur/actions", S = "situs/actions", R = "auth/public-actions"

;(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect()
  const one = async (q, p = []) => (await pg.query(q, p)).rows[0]
  const all = async (q, p = []) => (await pg.query(q, p)).rows
  const algo = await one(`select id from subjects where code='IF101'`)
  const ifa = await one(`select id from groups where name='IF-1A'`)

  const admin = await login("admin"), rina = await login("dosen.rina"), budi = await login("dosen.budi")
  const p1 = await login("2401001"), p1b = await login("2401001"), p5 = await login("2401005")
  const T = (x) => `/ujian/${x}`
  let r, savedFeatures, sa, siteTouched = false, authBefore

  try {
    // ---------- RBAC dasar ----------
    let res = await get(p1, "/ujian-kelola")
    check("Peserta membuka /ujian-kelola → dialihkan", await redirected(res), res.status)
    res = await get(rina, "/admin/pengguna")
    check("Dosen membuka /admin/pengguna → dialihkan", await redirected(res), res.status)

    // ---------- Dosen: buat ujian (durasi diatur dosen) ----------
    const examForm = { subjectId: algo.id, title: "E2E Kuis Struktur Data", kind: "KUIS", durationMinutes: 30, maxAttempts: 1, questionsPerPage: 5, token: "abc12", lockDevice: "on", maxLeaves: 5, blockMultiScreen: "on", shuffleQuestions: "on", groupId: ifa.id }
    r = await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...examForm, durationMinutes: 0 })])
    check("Durasi 0 menit → ditolak", r?.ok === false && !!r.fieldErrors?.durationMinutes, JSON.stringify(r))
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form(examForm)])
    const exam = await one(`select * from exams where title='E2E Kuis Struktur Data'`)
    check("Ujian dibuat: durasi 30 mnt, 5 soal/halaman, token huruf besar, kelompok IF-1A", exam && exam.durationMinutes === 30 && exam.questionsPerPage === 5 && exam.token === "ABC12" && exam.blockMultiScreen === true && !!(await one(`select 1 from exam_groups where "examId"=$1`, [exam.id])))
    r = await act(budi, `/ujian-kelola/${exam.id}`, K, "setExamPublished", [exam.id, true])
    check("Dosen bukan pengelola mata uji → tidak bisa mengelola ujian", r?.ok === false)
    r = await act(rina, `/ujian-kelola/${exam.id}`, K, "setExamPublished", [exam.id, true])
    check("Terbitkan tanpa soal → ditolak", r?.ok === false && /soal/.test(r.error))

    // ---------- Buat soal massal (langsung ke bank + ujian) ----------
    const raws = [
      { type: "PG", prompt: "E2E Struktur LIFO adalah ...", options: ["Queue", "Stack", "Tree", ""], key: "B", points: "2", topic: "E2E", difficulty: "1" },
      { type: "BS", prompt: "E2E Queue bersifat FIFO.", options: [], key: "Benar", points: "1", topic: "E2E", difficulty: "1" },
      { type: "Esai", prompt: "E2E Jelaskan perbedaan stack dan queue!", options: [], key: "", points: "5", topic: "E2E", difficulty: "3" },
      { type: "PG", prompt: "E2E Soal rusak tanpa kunci", options: ["a", "b"], key: "", points: "1" },
    ]
    r = await act(rina, "/bank-soal/massal", B, "saveBulk", [algo.id, raws, exam.id])
    check("Simpan massal dengan 1 soal belum lengkap → ditolak, ditandai q3", r?.ok === false && !!r.fieldErrors?.q3, JSON.stringify(r))
    r = await act(rina, "/bank-soal/massal", B, "saveBulk", [algo.id, raws.slice(0, 3), exam.id])
    const bankE2E = (await one(`select count(*)::int n from questions where prompt like 'E2E%'`)).n
    check("Simpan massal 3 soal → masuk bank & ujian", r?.ok && bankE2E === 3 && (await one(`select count(*)::int n from exam_questions where "examId"=$1`, [exam.id])).n === 3, JSON.stringify(r))
    r = await act(budi, "/bank-soal/massal", B, "saveBulk", [algo.id, raws.slice(0, 1), null])
    check("Dosen lain menyimpan ke bank mata uji yang bukan miliknya → ditolak", r?.ok === false)

    // ---------- Pengajar mengelola mata uji sendiri, tanpa admin ----------
    const M = "mata-uji/actions", SC = "E2EMANDIRI"
    const budiUid = (await one(`select id from users where username='dosen.budi'`)).id
    const rinaUid = (await one(`select id from users where username='dosen.rina'`)).id
    const subjectForm = (o = {}) => form({ code: SC, name: "E2E Mata Uji Mandiri", type: "MATA_KULIAH", ...o })
    const lecturersOf = async (sid) => (await pg.query(`select "userId" from subject_lecturers where "subjectId"=$1`, [sid])).rows.map((x) => x.userId)
    r = await act(rina, "/mata-uji", M, "createSubject", [PREV, subjectForm({ lecturerId: budiUid })])
    const ownSubj = await one(`select id from subjects where code=$1`, [SC])
    check("Pengajar membuat mata uji sendiri", r?.ok && !!ownSubj, JSON.stringify(r))
    const ownLect = await lecturersOf(ownSubj.id)
    check("Pembuat otomatis pengelola; lecturerId sisipan diabaikan", ownLect.length === 1 && ownLect[0] === rinaUid, JSON.stringify(ownLect))
    check("Mata uji tampil untuk pembuatnya, tidak untuk pengajar lain", (await html(rina, "/mata-uji")).includes(SC) && !(await html(budi, "/mata-uji")).includes(SC))
    r = await act(rina, "/bank-soal/massal", B, "saveBulk", [ownSubj.id, raws.slice(0, 2), null])
    check("Pengajar langsung bisa membuat soal", r?.ok && Number((await one(`select count(*) n from questions where "subjectId"=$1`, [ownSubj.id])).n) === 2, JSON.stringify(r))
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...examForm, subjectId: ownSubj.id, title: "E2E Ujian Mandiri" })])
    const ownExam = await one(`select id from exams where title='E2E Ujian Mandiri' and "subjectId"=$1`, [ownSubj.id])
    check("Pengajar langsung bisa membuat ujian", !!ownExam)
    r = await act(budi, "/bank-soal/massal", B, "saveBulk", [ownSubj.id, raws.slice(0, 1), null])
    check("Pengajar lain tidak bisa menambah soal", r?.ok === false, JSON.stringify(r))
    r = await act(budi, "/mata-uji", M, "updateSubject", [ownSubj.id, PREV, subjectForm({ name: "E2E Dibajak" })])
    check("Pengajar lain tidak bisa mengubah", r?.ok === false && !(await one(`select 1 from subjects where name='E2E Dibajak'`)), JSON.stringify(r))
    r = await act(budi, "/mata-uji", M, "setSubjectActive", [ownSubj.id, false])
    check("Pengajar lain tidak bisa menonaktifkan", r?.ok === false && (await one(`select "isActive" from subjects where id=$1`, [ownSubj.id])).isActive === true, JSON.stringify(r))
    r = await act(budi, "/mata-uji", M, "deleteSubject", [ownSubj.id])
    check("Pengajar lain tidak bisa menghapus", r?.ok === false && !!(await one(`select 1 from subjects where id=$1`, [ownSubj.id])), JSON.stringify(r))
    r = await act(rina, "/mata-uji", M, "updateSubject", [ownSubj.id, PREV, subjectForm({ name: "E2E Mandiri Baru", lecturerId: budiUid })])
    const afterUpd = await lecturersOf(ownSubj.id)
    check("Pengajar mengubah miliknya, tanpa bisa mengubah daftar pengelola", r?.ok && afterUpd.length === 1 && afterUpd[0] === rinaUid && !!(await one(`select 1 from subjects where name='E2E Mandiri Baru'`)), JSON.stringify(r))
    r = await act(budi, "/mata-uji", M, "createSubject", [PREV, subjectForm()])
    check("Kode yang sudah dipakai ditolak per field", r?.ok === false && !!r.fieldErrors?.code, JSON.stringify(r))
    r = await act(rina, "/mata-uji", M, "deleteSubject", [ownSubj.id])
    check("Mata uji yang punya ujian tidak bisa dihapus", r?.ok === false && !!(await one(`select 1 from subjects where id=$1`, [ownSubj.id])), JSON.stringify(r))
    await pg.query(`delete from exams where id=$1`, [ownExam.id])
    await pg.query(`insert into subject_lecturers ("subjectId","userId") values ($1,$2)`, [ownSubj.id, budiUid])
    r = await act(rina, "/mata-uji", M, "deleteSubject", [ownSubj.id])
    check("Mata uji bersama tidak bisa dihapus pengajar", r?.ok === false && !!(await one(`select 1 from subjects where id=$1`, [ownSubj.id])), JSON.stringify(r))
    await pg.query(`delete from subject_lecturers where "subjectId"=$1 and "userId"=$2`, [ownSubj.id, budiUid])
    r = await act(rina, "/mata-uji", M, "deleteSubject", [ownSubj.id])
    check("Pengajar menghapus mata uji miliknya", r?.ok && !(await one(`select 1 from subjects where id=$1`, [ownSubj.id])), JSON.stringify(r))

    // ---------- Impor Excel: pratinjau lalu simpan ----------
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Soal")
    ws.addRow(["Jenis", "Pertanyaan", "A", "B", "C", "D", "E", "F", "Kunci", "Poin", "Topik", "Kesulitan"])
    ws.addRow(["PG", "E2E Excel: 2 + 2 = ...", "3", "4", "5", "", "", "", "B", 1, "E2E", "Mudah"])
    ws.addRow(["Isian", "E2E Excel: kata kunci fungsi Python?", "", "", "", "", "", "", "def | define", 1, "E2E", ""])
    const file = new File([await wb.xlsx.writeBuffer()], "soal.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    r = await act(rina, "/bank-soal/impor", B, "previewImport", [PREV, form({ source: "excel", file })])
    check("Pratinjau Excel: 2 soal, tanpa error", r?.ok && r.data?.questions?.length === 2 && r.data.errors.length === 0, JSON.stringify(r))
    const previewed = r?.data?.questions ?? []
    r = await act(rina, "/bank-soal/impor", B, "saveImported", [algo.id, exam.id, [{ ...previewed[0], answerKey: { optionId: "z" } }]])
    check("Simpan data pratinjau yang dimanipulasi → ditolak", r?.ok === false)
    r = await act(rina, "/bank-soal/impor", B, "saveImported", [algo.id, exam.id, previewed])
    check("Simpan impor Excel → 5 soal di ujian", r?.ok && (await one(`select count(*)::int n from exam_questions where "examId"=$1`, [exam.id])).n === 5, JSON.stringify(r))
    r = await act(rina, "/bank-soal/impor", B, "previewImport", [PREV, form({ source: "text", text: "1. E2E teks: ibukota?\nA. Bandung\n*B. Jakarta" })])
    check("Pratinjau tempel teks", r?.ok && r.data?.questions?.length === 1)
    res = await get(rina, "/bank-soal/templat/excel")
    check("Unduh templat Excel (dosen)", res.status === 200 && /spreadsheetml/.test(res.headers.get("content-type") ?? ""))
    res = await get(rina, "/bank-soal/templat/word")
    check("Unduh templat Word (dosen)", res.status === 200 && /wordprocessingml/.test(res.headers.get("content-type") ?? ""))

    // ---------- Terbit & peserta ----------
    r = await act(rina, `/ujian-kelola/${exam.id}`, K, "setExamPublished", [exam.id, true])
    check("Terbitkan ujian", r?.ok, JSON.stringify(r))
    check("Peserta kelompok lain (IF-1B) tidak melihat ujian", !(await html(p5, "/ujian")).includes("E2E Kuis Struktur Data"))
    r = await act(p5, T(exam.id), P, "startExam", [exam.id, PREV, form({ token: "ABC12" })])
    check("Peserta kelompok lain tidak bisa mulai", r?.ok === false)
    let page = await html(p1, T(exam.id))
    check("Peserta IF-1A: halaman ujian + tata tertib, soal belum terkirim", page.includes("E2E Kuis Struktur Data") && page.includes("Tata tertib") && !page.includes("E2E Struktur LIFO"))
    r = await act(p1, T(exam.id), P, "startExam", [exam.id, PREV, form({ token: "salah" })])
    check("Token salah → ditolak", r?.ok === false && !!r.fieldErrors?.token)
    r = await act(p1, T(exam.id), P, "startExam", [exam.id, PREV, form({ token: "abc12" })])
    let attempt = await one(`select * from attempts where "examId"=$1`, [exam.id])
    check("Mulai ujian: tata letak 5 soal, perangkat terikat", r?.ok && attempt?.layout?.questions?.length === 5 && !!attempt.deviceTokenHash, JSON.stringify(r))
    page = await html(p1, T(exam.id))
    check("Lembar ujian tampil tanpa kunci jawaban", page.includes("E2E Struktur LIFO") && !page.includes("answerKey") && !page.includes("optionId"))

    const qids = Object.fromEntries((await all(`select id, prompt from exam_questions where "examId"=$1`, [exam.id])).map((q) => [q.prompt.slice(4, 20), q.id]))
    const qOf = (needle) => Object.entries(qids).find(([k]) => k.includes(needle))?.[1]
    const answers = { [qOf("Struktur LIFO")]: "b", [qOf("Queue bersifat")]: "true", [qOf("Jelaskan perbe")]: "Stack LIFO, queue FIFO.", [qOf("Excel: 2 + 2")]: "b", [qOf("Excel: kata ku")]: "DEF" }
    r = await act(p1, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1])
    const firstDeadline = r?.data?.deadline
    check("Simpan otomatis", r?.ok && !!r.data?.savedAt, JSON.stringify(r))
    let msAt = (await one(`select "multiScreenAt" from attempts where id=$1`, [attempt.id])).multiScreenAt
    check("Tanpa laporan monitor ganda → tidak tercatat", msAt === null)
    const msSave = await act(p1, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1, undefined, true])
    msAt = (await one(`select "multiScreenAt" from attempts where id=$1`, [attempt.id])).multiScreenAt
    await act(p1, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1, undefined, true])
    const msAt2 = (await one(`select "multiScreenAt" from attempts where id=$1`, [attempt.id])).multiScreenAt
    check("Monitor ganda dilaporkan → waktu pertama tercatat & tidak tertimpa", msSave?.ok && msAt instanceof Date && msAt2?.getTime() === msAt.getTime(), JSON.stringify({ msSave, msAt, msAt2 }))

    // Tambah waktu oleh pengawas → batas waktu di klien ikut bertambah
    r = await act(rina, `/ujian-kelola/${exam.id}`, K, "extendTime", [attempt.id, PREV, form({ minutes: 10 })])
    const r2 = await act(p1, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1])
    check("Pengawas menambah 10 menit → batas waktu peserta +10 menit", r?.ok && r2?.data?.deadline - firstDeadline === 10 * 60_000, JSON.stringify({ r, d: r2?.data?.deadline - firstDeadline }))

    // Kunci perangkat
    r = await act(p1b, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1])
    check("Sesi/perangkat kedua akun yang sama → ditolak", r?.ok === false && /perangkat lain/.test(r.error))
    r = await act(rina, `/ujian-kelola/${exam.id}`, K, "resetDevice", [attempt.id])
    await act(p1b, T(exam.id), P, "startExam", [exam.id, PREV, form({})])
    r = await act(p1b, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1])
    const rOld = await act(p1, T(exam.id), P, "saveProgress", [attempt.id, answers, [], 1])
    check("Setelah reset perangkat: perangkat baru lanjut, perangkat lama ditolak", r?.ok && rOld?.ok === false)

    // Kumpulkan & koreksi esai
    r = await act(p1b, T(exam.id), P, "submitExam", [attempt.id, answers, []])
    attempt = await one(`select * from attempts where id=$1`, [attempt.id])
    check("Kumpul: PG/BS/isian dikoreksi otomatis (isian tidak peka huruf), esai menunggu", r?.ok && attempt.status === "SUBMITTED" && attempt.questionScores[qOf("Excel: kata ku")] === 1 && attempt.questionScores[qOf("Struktur LIFO")] === 2, JSON.stringify(attempt.questionScores))
    r = await act(p1b, T(exam.id), P, "startExam", [exam.id, PREV, form({ token: "ABC12" })])
    check("Kesempatan 1× habis → tidak bisa mulai lagi", r?.ok === false)
    r = await act(rina, `/ujian-kelola/${exam.id}/koreksi/${attempt.id}`, K, "gradeAttempt", [attempt.id, PREV, form({ [`essay_${qOf("Jelaskan perbe")}`]: 4, feedback: "Bagus" })])
    attempt = await one(`select * from attempts where id=$1`, [attempt.id])
    // Poin: 2 + 1 + 4 + 1 + 1 = 9 dari 2 + 1 + 5 + 1 + 1 = 10
    check("Nilai esai → GRADED, skor 90", r?.ok && attempt.status === "GRADED" && attempt.score === 90, JSON.stringify({ r, s: attempt.score }))
    r = await act(rina, `/ujian-kelola/${exam.id}`, K, "removeExamQuestions", [exam.id, [qOf("Excel: 2 + 2")]])
    check("Soal dikunci setelah ada yang mengumpulkan", r?.ok === false)

    // Rekap & ekspor
    page = await html(rina, `/ujian-kelola/${exam.id}?tab=hasil`)
    check("Tab hasil: statistik, sebaran nilai, analisis butir", page.includes("Sebaran nilai") && page.includes("Analisis butir soal") && page.includes("90"))
    res = await get(rina, `/ujian-kelola/${exam.id}/ekspor`)
    const xl = new ExcelJS.Workbook(); await xl.xlsx.load(await res.arrayBuffer())
    const rowsText = []; xl.getWorksheet("Nilai").eachRow((row) => rowsText.push(row.values.join("|")))
    const msPage = await html(rina, `/ujian-kelola/${exam.id}/koreksi/${attempt.id}`)
    const msTab = await html(rina, `/ujian-kelola/${exam.id}?tab=peserta`)
    check("Monitor ganda tampil di tab peserta, halaman koreksi & ekspor", msTab.includes("2 monitor") && msPage.includes("Monitor ganda") && rowsText.some((t) => t.includes("Monitor ganda")) && rowsText.some((t) => t.includes("2401001") && t.includes("Ya")), rowsText.slice(3, 5).join(" / "))
    check("Ekspor Excel: sheet Nilai berisi peserta & nilai 90", res.status === 200 && rowsText.some((t) => t.includes("2401001") && t.includes("90")) && !!xl.getWorksheet("Analisis Butir"), rowsText.slice(0, 6).join(" / "))
    res = await get(p1, `/ujian-kelola/${exam.id}/ekspor`)
    check("Ekspor oleh peserta → ditolak", res.status !== 200)
    page = await html(p1, "/hasil")
    check("Peserta melihat nilai di Hasil Ujian", page.includes("E2E Kuis Struktur Data") && page.includes("90"))

    // ---------- Admin: pengguna & kelompok ----------
    r = await act(admin, "/admin/pengguna", U, "createUser", [PREV, form({ name: "E2E Peserta Baru", email: "e2e.baru@smarttest.local", username: "e2e9001", role: "PESERTA", groupId: ifa.id })])
    check("Admin membuat peserta → password sementara dikembalikan", r?.ok && typeof r.data?.password === "string" && r.data.password.length >= 10, JSON.stringify(r))
    r = await act(admin, "/admin/pengguna", U, "createUser", [PREV, form({ name: "E2E Super", email: "e2e.super@smarttest.local", role: "SUPER_ADMIN" })])
    check("Admin tidak bisa membuat Super Admin", r?.ok === false)
    const uw = new ExcelJS.Workbook(); const us = uw.addWorksheet("Pengguna")
    us.addRow(["Nama", "Email", "Username/NIM", "Role", "Kelompok"])
    us.addRow(["E2E Impor Satu", "e2e.imp1@smarttest.local", "e2e9101", "Peserta", "IF-1A"])
    us.addRow(["E2E Impor Dua", "e2e.imp2@smarttest.local", "e2e9102", "Peserta", "Tidak Ada"])
    const ufile = new File([await uw.xlsx.writeBuffer()], "pengguna.xlsx")
    r = await act(admin, "/admin/pengguna", U, "importUsers", [PREV, form({ file: ufile })])
    check("Impor pengguna Excel: 1 dibuat, 1 ditolak (kelompok tidak ada)", r?.ok && r.data?.accounts?.length === 1 && r.data.errors.length === 1, JSON.stringify(r))
    r = await act(admin, `/admin/kelompok/${ifa.id}`, G, "addMembers", [ifa.id, PREV, form({ identifiers: "e2e9101\n2401005\ntidakada" })])
    check("Tambah anggota kelompok dari daftar NIM (yang tidak ada dilaporkan)", r?.ok && /tidak ditemukan: tidakada/.test(r.message), JSON.stringify(r))

    // ---------- Kontrol fitur (Super Admin) ----------
    // Pengaturan yang ada disimpan lalu dikosongkan lewat aksi (bukan SQL langsung) agar cache server ikut di-invalidate.
    sa = await login("superadmin")
    savedFeatures = { features: await all(`select * from features`), access: await all(`select * from feature_role_access`) }
    for (const f of savedFeatures.features) await act(sa, "/admin/fitur", F, "resetFeature", [f.key])
    const auditBefore = (await one(`select count(*)::int n from audit_logs where action in ('FEATURE_TOGGLED','FEATURE_RESET')`)).n
    const IMPOR_PAGE = "Periksa pratinjau sebelum disimpan", KELOMPOK_PAGE = "Kelompokkan peserta"
    res = await get(admin, "/admin/fitur")
    check("Admin membuka /admin/fitur → dialihkan (khusus Super Admin)", await redirected(res), res.status)
    r = await act(rina, "/admin/fitur", F, "setFeatureRole", ["bank-soal.impor", "DOSEN", false])
    check("Dosen memanggil aksi toggle langsung → ditolak", r?.ok !== true && !(await one(`select 1 from features`)), JSON.stringify(r))
    check("Super Admin melihat matriks fitur", (await html(sa, "/admin/fitur")).includes("Impor Soal Word/Excel"))

    r = await act(sa, "/admin/fitur", F, "setFeatureRole", ["bank-soal.impor", "DOSEN", false])
    check("Matikan Impor untuk Dosen", r?.ok, JSON.stringify(r))
    check("Dosen: halaman impor tidak tampil", !(await html(rina, "/bank-soal/impor")).includes(IMPOR_PAGE))
    r = await act(rina, "/bank-soal/impor", B, "previewImport", [PREV, form({ source: "text", text: "1. E2E fitur?\nA. a\n*B. b" })])
    check("Dosen: aksi pratinjau impor ditolak", r?.ok === false && /dinonaktifkan/.test(r.error), JSON.stringify(r))
    check("Dosen: unduh templat soal → 403", (await get(rina, "/bank-soal/templat/excel")).status === 403)
    const rinaBank = await html(rina, "/bank-soal")
    check("Dosen: tombol & menu impor hilang, Buat massal tetap ada", !rinaBank.includes("/bank-soal/impor") && rinaBank.includes("/bank-soal/massal"))
    check("Admin tidak terdampak (impor tetap bisa)", (await html(admin, "/bank-soal/impor")).includes(IMPOR_PAGE))
    r = await act(sa, "/admin/fitur", F, "setFeatureRole", ["admin.kelompok", "DOSEN", true])
    check("Toggle tidak bisa menambah akses ke role yang tidak berhak", r?.ok === false, JSON.stringify(r))

    r = await act(sa, "/admin/fitur", F, "setFeatureGlobal", ["admin.kelompok", false])
    check("Matikan Kelompok Peserta secara global", r?.ok, JSON.stringify(r))
    check("Admin: halaman kelompok tidak tampil & menu hilang", !(await html(admin, "/admin/kelompok")).includes(KELOMPOK_PAGE) && !(await html(admin, "/dashboard")).includes('href="/admin/kelompok"'))
    r = await act(admin, "/admin/kelompok", G, "createGroup", [PREV, form({ name: "E2E Fitur" })])
    check("Admin: aksi buat kelompok ditolak", r?.ok === false && !(await one(`select 1 from groups where name='E2E Fitur'`)), JSON.stringify(r))
    check("Super Admin tetap bisa membuka kelompok", (await html(sa, "/admin/kelompok")).includes(KELOMPOK_PAGE))

    r = await act(sa, "/admin/fitur", F, "setFeatureRole", ["ujian.mulai", "PESERTA", false])
    check("Matikan Memulai Ujian untuk Peserta", r?.ok, JSON.stringify(r))
    r = await act(p1, T(exam.id), P, "startExam", [exam.id, PREV, form({ token: "ABC12" })])
    check("Peserta: mulai ujian baru ditolak + info di Ujian Saya", r?.ok === false && /dinonaktifkan/.test(r.error) && (await html(p1, "/ujian")).includes("Memulai ujian baru sedang dinonaktifkan"), JSON.stringify(r))

    r = await act(sa, "/admin/fitur", F, "resetFeature", ["bank-soal.impor"])
    check("Reset ke bawaan → Dosen bisa impor lagi", r?.ok && (await html(rina, "/bank-soal/impor")).includes(IMPOR_PAGE), JSON.stringify(r))
    check("Perubahan fitur tercatat di log audit", (await one(`select count(*)::int n from audit_logs where action in ('FEATURE_TOGGLED','FEATURE_RESET')`)).n - auditBefore === 4)
    await act(sa, "/admin/fitur", F, "resetFeature", ["ujian.mulai"]) // pulihkan untuk skenario berikutnya

    // ---------- Tampilan situs: tema, teks, logo (Super Admin) ----------
    // Dilewati bila sudah ada pengaturan tampilan sungguhan, agar tidak tertimpa.
    const siteInUse = (await one(`select (select count(*) from site_settings where key <> 'auth') + (select count(*) from content_texts) + (select count(*) from brand_assets) n`)).n > 0
    if (siteInUse) console.log("SKIP  Tampilan situs: sudah ada pengaturan tampilan — uji dilewati")
    else {
      siteTouched = true
      r = await act(admin, "/admin/situs", S, "saveTheme", [{ light: { primary: "#0f766e" }, dark: {} }])
      check("Admin memanggil aksi tema langsung → ditolak", r?.ok !== true && !(await one(`select 1 from site_settings`)), JSON.stringify(r))
      r = await act(sa, "/admin/situs", S, "saveTheme", [{ light: { primary: "red}body{display:none" }, dark: {} }])
      check("Warna berisi CSS injection → ditolak", r?.ok === false, JSON.stringify(r))
      r = await act(sa, "/admin/situs", S, "saveTheme", [{ light: { primary: "#0F766E" }, dark: { background: "#0b1120" } }])
      let login = await html(null, "/login")
      check("Simpan tema → halaman masuk (statis) langsung memakai warna baru", r?.ok && login.includes('id="site-theme"') && login.includes("--primary:#0f766e") && login.includes(":root.dark{--background:#0b1120"), JSON.stringify(r))
      check("Tema juga tampil di halaman aplikasi", (await html(p1, "/dashboard")).includes("--primary:#0f766e"))

      r = await act(sa, "/admin/situs", S, "saveTexts", [{ "dashboard.staff.toGrade": "Ada {jumlah} esai" }])
      check("Teks dengan placeholder tak dikenal → ditolak per field", r?.ok === false && !!r.fieldErrors?.["dashboard.staff.toGrade"], JSON.stringify(r))
      r = await act(sa, "/admin/situs", S, "saveTexts", [{ "app.name": "UjianKu", "login.title": "Halo, peserta!", "login.cta": "Masuk" }])
      login = await html(null, "/login")
      check("Simpan teks → judul tab, nama, dan judul form berubah; teks = bawaan tidak disimpan", r?.ok && login.includes("<title>Masuk · UjianKu</title>") && login.includes("Halo, peserta!") && (await one(`select count(*)::int n from content_texts`)).n === 2, JSON.stringify(r))
      const version = async () => (await (await fetch(BASE + "/api/site/version")).json()).version
      const v1 = await version()
      check("Versi situs stabil selama tidak ada perubahan", typeof v1 === "string" && (await version()) === v1)
      r = await act(sa, "/admin/situs", S, "saveTexts", [{ "app.name": "UjianKu", "login.title": "Halo, peserta!", "nav.bank-soal": "Koleksi Soal" }])
      check("Simpan pengaturan → versi situs berubah (tab terbuka di-refresh)", r?.ok && (await version()) !== v1, JSON.stringify(r))
      const rinaDash = await html(rina, "/dashboard")
      check("Label menu ubahan tampil di sidebar staf", rinaDash.includes(">Koleksi Soal<") && !rinaDash.includes(">Bank Soal<"))

      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64")
      r = await act(sa, "/admin/situs", S, "uploadBrandAsset", ["LOGO_LIGHT", PREV, form({ file: new File(['<svg onload="alert(1)"/>'], "logo.png", { type: "image/png" }) })])
      check("SVG yang menyamar sebagai .png → ditolak (cek isi berkas)", r?.ok === false && !!r.fieldErrors?.file, JSON.stringify(r))
      r = await act(sa, "/admin/situs", S, "uploadBrandAsset", ["LOGO_LIGHT", PREV, form({ file: new File([png], "logo.png", { type: "image/png" }) })])
      const r2 = await act(sa, "/admin/situs", S, "uploadBrandAsset", ["FAVICON", PREV, form({ file: new File([png], "favicon.png", { type: "image/png" }) })])
      login = await html(null, "/login")
      const logoUrl = login.match(/\/branding\/logo-light\?v=[0-9a-f]+/)?.[0]
      check("Unggah logo & favicon → tampil di halaman masuk", r?.ok && r2?.ok && !!logoUrl && /rel="icon" href="\/branding\/favicon\?v=/.test(login), JSON.stringify([r, r2]))
      const asset = await fetch(BASE + logoUrl)
      check("Aset logo: publik, image/png, cache immutable, CSP sandbox", asset.status === 200 && asset.headers.get("content-type") === "image/png" && /immutable/.test(asset.headers.get("cache-control")) && /sandbox/.test(asset.headers.get("content-security-policy")) && Buffer.from(await asset.arrayBuffer()).equals(png))

      r = await act(sa, "/admin/situs", S, "resetTheme", [])
      await act(sa, "/admin/situs", S, "deleteBrandAsset", ["LOGO_LIGHT"])
      await act(sa, "/admin/situs", S, "deleteBrandAsset", ["FAVICON"])
      await act(sa, "/admin/situs", S, "saveTexts", [{ "app.name": "", "login.title": "", "nav.bank-soal": "" }])
      login = await html(null, "/login")
      check("Kembalikan bawaan → tanpa CSS tema, logo/teks bawaan", r?.ok && !login.includes('id="site-theme"') && !login.includes("/branding/") && login.includes("<title>Masuk · SmartTest</title>"))
      siteTouched = false
    }

    // ---------- Akun: daftar, lupa password, akun massal, hapus massal ----------
    authBefore = (await one(`select value from site_settings where key='auth'`))?.value ?? null
    await act(sa, "/admin/fitur", F, "setAuthSetting", ["registrationOpen", true])
    const sessionOf = async (jar) => (await (await fetch(`${BASE}/api/auth/session`, { headers: { cookie: jar.header } })).json())?.user ?? null
    const NEW = { name: "E2E Pendaftar", email: "e2e.daftar@smarttest.local", password: "Kuat12345abc" }
    let guest = new Jar()
    r = await act(guest, "/daftar", R, "registerAction", [PREV, form({ ...NEW, password: "pendek1", confirm: "pendek1" })])
    check("Daftar: password lemah → ditolak per field", r?.ok === false && !!r.fieldErrors?.password, JSON.stringify(r))
    r = await act(guest, "/daftar", R, "registerAction", [PREV, form({ ...NEW, confirm: NEW.password, website: "http://spam" })])
    check("Daftar: honeypot terisi (bot) → ditolak", r?.ok === false && !(await one(`select 1 from users where email=$1`, [NEW.email])), JSON.stringify(r))
    r = await act(guest, "/daftar", R, "registerAction", [PREV, form({ ...NEW, confirm: NEW.password })])
    const regUser = await one(`select id, role, "mustChangePassword" from users where email=$1`, [NEW.email])
    check("Daftar: akun peserta dibuat & langsung masuk", regUser?.role === "PESERTA" && !regUser.mustChangePassword && (await sessionOf(guest))?.email === NEW.email, JSON.stringify(r))
    r = await act(new Jar(), "/daftar", R, "registerAction", [PREV, form({ ...NEW, confirm: NEW.password })])
    check("Daftar: email sudah terdaftar → ditolak per field", r?.ok === false && !!r.fieldErrors?.email, JSON.stringify(r))
    res = await get(guest, "/daftar")
    check("Sudah masuk membuka /daftar → dialihkan ke dashboard", res.status >= 300 && res.status < 400, res.status)

    r = await act(sa, "/admin/fitur", F, "setAuthSetting", ["registrationOpen", false])
    const closedLogin = await html(null, "/login")
    const rc = await act(new Jar(), "/daftar", R, "registerAction", [PREV, form({ name: "E2E Tutup", email: "e2e.tutup@smarttest.local", password: NEW.password, confirm: NEW.password })])
    check("Pendaftaran ditutup Super Admin → form & aksi ditolak, tautan Daftar hilang", r?.ok && rc?.ok === false && /ditutup/.test(rc.error) && !closedLogin.includes('href="/daftar"') && (await html(null, "/daftar")).includes("sedang ditutup"), JSON.stringify(rc))
    r = await act(admin, "/admin/fitur", F, "setAuthSetting", ["registrationOpen", true])
    check("Admin (bukan Super Admin) mengubah akses publik → ditolak", r?.ok !== true && (await one(`select value from site_settings where key='auth'`))?.value?.registrationOpen === false)
    await act(sa, "/admin/fitur", F, "setAuthSetting", ["registrationOpen", true])
    check("Pendaftaran dibuka lagi → tautan Daftar tampil", (await html(null, "/login")).includes('href="/daftar"'))

    const OUTBOX = `${ROOT}/.mail-outbox`
    const mailTo = async (to, since) => {
      for (let i = 0; i < 30; i++) {
        const files = fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).filter((f) => Number(f.split("-")[0]) >= since).sort().reverse() : []
        for (const f of files) { const m = JSON.parse(fs.readFileSync(`${OUTBOX}/${f}`, "utf8")); if (m.to === to) return m }
        await new Promise((ok) => setTimeout(ok, 100))
      }
      return null
    }
    let since = Date.now()
    const rUnknown = await act(new Jar(), "/lupa-password", R, "requestPasswordReset", [PREV, form({ email: "tidak.ada@smarttest.local" })])
    r = await act(new Jar(), "/lupa-password", R, "requestPasswordReset", [PREV, form({ email: NEW.email.toUpperCase() })])
    check("Lupa password: email terdaftar & tidak terdaftar → pesan identik", r?.ok && rUnknown?.ok && r.message === rUnknown.message, JSON.stringify([r, rUnknown]))
    let mail = await mailTo(NEW.email, since)
    const token = mail?.text.match(/reset-password\?token=([A-Za-z0-9_-]{43})/)?.[1]
    check("Email reset terkirim berisi tautan ber-token (origin dari AUTH_URL)", !!token && mail.text.includes(`${new URL(process.env.AUTH_URL || "http://localhost:3000").origin}/reset-password?token=`) && !(await mailTo("tidak.ada@smarttest.local", since)), mail?.text)
    check("Token disimpan sebagai hash, bukan token asli", !(await one(`select 1 from password_reset_tokens where "tokenHash"=$1`, [token])) && !!(await one(`select 1 from password_reset_tokens where "userId"=$1 and "usedAt" is null`, [regUser.id])))
    check("Halaman reset: token salah → ditolak, token benar → form untuk email itu", (await html(null, "/reset-password?token=" + "x".repeat(43))).includes("tidak valid") && (await html(null, `/reset-password?token=${token}`)).includes(NEW.email))
    r = await act(new Jar(), "/reset-password", R, "resetPasswordWithToken", [token, PREV, form({ password: "lemah", confirm: "lemah" })])
    check("Reset: password lemah → ditolak, token belum terpakai", r?.ok === false && !!r.fieldErrors?.password && !!(await one(`select 1 from password_reset_tokens where "userId"=$1 and "usedAt" is null`, [regUser.id])), JSON.stringify(r))
    const NEW_PW = "BaruSekali2026x"
    await act(new Jar(), "/reset-password", R, "resetPasswordWithToken", [token, PREV, form({ password: NEW_PW, confirm: NEW_PW })])
    check("Reset berhasil → password baru bisa dipakai, password lama tidak", !!(await sessionOf(await login(NEW.email, NEW_PW))) && !(await sessionOf(await login(NEW.email, NEW.password))))
    check("Reset mencabut sesi lama di perangkat lain", !(await html(guest, "/profil")).includes(NEW.email))
    // Regresi: JWT lama + sesi dicabut dulu membuat /dashboard <-> /login saling mengalihkan tanpa henti
    check("Sesi dicabut: halaman terlindung mengarah ke /login?expired=1", (await html(guest, "/dashboard")).includes("/login?expired=1"))
    const staleLogin = await get(guest, "/login?expired=1")
    check("Sesi dicabut: /login?expired=1 tampil, tidak dialihkan balik (putus loop)", staleLogin.status === 200 && (await staleLogin.text()).includes("Sesi Anda telah berakhir"), staleLogin.status)
    check("Sesi aktif: /login biasa tetap dialihkan ke dashboard", (await get(await login(NEW.email, NEW_PW), "/login")).status === 307)
    r = await act(new Jar(), "/reset-password", R, "resetPasswordWithToken", [token, PREV, form({ password: "LagiLagi2026xyz", confirm: "LagiLagi2026xyz" })])
    check("Token yang sudah dipakai → ditolak", r?.ok === false && /tidak valid|kedaluwarsa|dipakai/.test(r.error), JSON.stringify(r))
    since = Date.now()
    await act(new Jar(), "/lupa-password", R, "requestPasswordReset", [PREV, form({ email: NEW.email })])
    const token2 = (await mailTo(NEW.email, since))?.text.match(/token=([A-Za-z0-9_-]{43})/)?.[1]
    await pg.query(`update password_reset_tokens set "expiresAt" = now() - interval '1 day' where "userId"=$1 and "usedAt" is null`, [regUser.id])
    r = await act(new Jar(), "/reset-password", R, "resetPasswordWithToken", [token2, PREV, form({ password: "LagiLagi2026xyz", confirm: "LagiLagi2026xyz" })])
    check("Token kedaluwarsa (lewat 30 menit) → ditolak", !!token2 && r?.ok === false, JSON.stringify(r))

    const GEN = { count: 3, prefix: "e2egen", start: 7, namePrefix: "E2E Gen", domain: "e2e.test", role: "PESERTA" }
    r = await act(admin, "/admin/pengguna", U, "generateAccounts", [PREV, form(GEN)])
    check("Admin (bukan Super Admin) buat akun massal → ditolak", r?.ok !== true && !(await one(`select 1 from users where username like 'e2egen%'`)), JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "generateAccounts", [PREV, form({ ...GEN, count: 301 })])
    check("Akun massal di atas batas 300 → ditolak", r?.ok === false && !!r.fieldErrors?.count, JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "generateAccounts", [PREV, form(GEN)])
    const gen = r?.data?.accounts ?? []
    check("Super Admin buat 3 akun berurutan dengan password acak", r?.ok && gen.map((a) => a.username).join() === "e2egen007,e2egen008,e2egen009" && gen[0].email === "e2egen007@e2e.test" && new Set(gen.map((a) => a.password)).size === 3, JSON.stringify(r))
    const genUser = await one(`select "mustChangePassword" from users where username='e2egen008'`)
    check("Akun massal bisa login & wajib ganti password", genUser?.mustChangePassword === true && (await sessionOf(await login("e2egen008", gen[1].password)))?.email === "e2egen008@e2e.test")
    r = await act(sa, "/admin/pengguna", U, "generateAccounts", [PREV, form({ ...GEN, start: 9 })])
    check("Bentrok username yang sudah ada → seluruh batch dibatalkan", r?.ok === false && !!r.fieldErrors?.prefix && (await one(`select count(*)::int n from users where username like 'e2egen%'`)).n === 3, JSON.stringify(r))

    const saUser = await one(`select id from users where username='superadmin'`)
    const p1User = await one(`select id from users where username='2401001'`)
    r = await act(admin, "/admin/pengguna", U, "previewDeleteUsers", [{ all: true, q: "e2egen" }])
    check("Admin (bukan Super Admin) hapus massal → ditolak", r?.ok !== true, JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "previewDeleteUsers", [{ ids: [saUser.id] }])
    check("Super Admin memilih akunnya sendiri → tidak bisa dihapus", r?.ok === false && /sendiri/.test(r.error), JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "previewDeleteUsers", [{ ids: [p1User.id, saUser.id] }])
    check("Pratinjau hapus: hasil ujian yang ikut terhapus terhitung, akun sendiri dikecualikan", r?.ok && r.data.count === 1 && r.data.results > 0 && r.data.selfExcluded, JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "previewDeleteUsers", [{ all: true, q: "e2egen" }])
    check("Pratinjau 'semua hasil filter' = 3 akun", r?.ok && r.data.count === 3 && r.data.results === 0, JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "deleteUsers", [{ all: true, q: "e2egen" }, 2])
    check("Jumlah berbeda dari pratinjau → tidak ada yang dihapus", r?.ok === false && (await one(`select count(*)::int n from users where username like 'e2egen%'`)).n === 3, JSON.stringify(r))
    r = await act(sa, "/admin/pengguna", U, "deleteUsers", [{ all: true, q: "e2egen" }, 3])
    check("Hapus semua hasil filter → 3 akun terhapus & tercatat CRITICAL", r?.ok && (await one(`select count(*)::int n from users where username like 'e2egen%'`)).n === 0 && !!(await one(`select 1 from audit_logs where action='USERS_DELETED' and severity='CRITICAL' and metadata->>'count'='3'`)), JSON.stringify(r))
    check("Label role DOSEN tampil sebagai 'Pengajar'", (await html(admin, "/admin/pengguna?role=dosen")).includes("Pengajar ("))
    // ---------- Fase 2: Kelas & Class Code ----------
    const KL = "kelas/actions"
    const join = (jar, code) => act(jar, "/kelas", KL, "joinClassAction", [code])
    const codeOf = async (groupId) => (await one(`select code from access_codes where "groupId"=$1 and status <> 'REVOKED' order by "createdAt" desc limit 1`, [groupId]))?.code
    const memberOf = async (groupId, username) => (await one(`select m.status, m."blockRejoin" from group_members m join users u on u.id=m."userId" where m."groupId"=$1 and u.username=$2`, [groupId, username])) ?? null
    const CLS = { name: "E2E Kelas Algoritma", subjectId: algo.id, term: "2026/2027 Ganjil", joinPolicy: "AUTO", requireStudentId: "on" }

    r = await act(p1, "/kelas", KL, "createClass", [PREV, form(CLS)])
    check("Peserta membuat kelas → ditolak", r?.ok !== true && !(await one(`select 1 from groups where name=$1`, [CLS.name])), JSON.stringify(r))
    r = await act(rina, "/kelas", KL, "createClass", [PREV, form(CLS)])
    const cls = await one(`select id, "ownerId" from groups where name=$1`, [CLS.name])
    const rinaId = (await one(`select id from users where username='dosen.rina'`)).id
    let code = await codeOf(cls?.id)
    check("Pengajar membuat kelas → kode 7 karakter otomatis (tanpa 0/O/1/I/L)", r?.ok && cls?.ownerId === rinaId && /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{7}$/.test(code ?? "") && r.data?.href === `/kelas/${cls.id}?tab=pengaturan`, JSON.stringify(r))
    check("Nama kelas bentrok → ditolak per field", (await act(rina, "/kelas", KL, "createClass", [PREV, form(CLS)]))?.fieldErrors?.name !== undefined)
    check("Pengajar lain (IDOR): halaman & aksi kelas orang lain → tidak ditemukan", !(await html(budi, `/kelas/${cls.id}`)).includes(CLS.name) && (await act(budi, `/kelas/${cls.id}`, KL, "rotateClassCode", [cls.id]))?.ok === false && (await codeOf(cls.id)) === code)

    const fmt = `${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase()
    r = await join(p1, ` ${fmt} `)
    check("Peserta gabung dengan kode huruf kecil + strip + spasi → masuk kelas", r?.ok && r.status === "ACTIVE" && !r.already && r.href === `/kelas/${cls.id}` && (await memberOf(cls.id, "2401001"))?.status === "ACTIVE", JSON.stringify(r))
    r = await join(p1, code)
    check("Gabung ulang → idempoten (already), kuota tidak bertambah", r?.ok && r.already && (await one(`select "usesCount" from access_codes where code=$1`, [code])).usesCount === 1, JSON.stringify(r))
    check("Anggota melihat kelas; bukan anggota → tidak ditemukan", (await html(p1, `/kelas/${cls.id}`)).includes(CLS.name) && !(await html(p5, `/kelas/${cls.id}`)).includes(CLS.name))
    const rInvalid = await join(p5, "ZZZZZZZ"), rFormat = await join(p5, "' OR 1=1--")
    check("Kode tidak ada / format berbahaya → INVALID (tanpa bocor detail)", rInvalid?.error === "INVALID" && rFormat?.error === "INVALID" && rInvalid.message === rFormat.message, JSON.stringify([rInvalid, rFormat]))
    check("Pengajar memakai kode kelas → ROLE", (await join(rina, code))?.error === "ROLE")

    const nimUser = await login(NEW.email, NEW_PW)
    r = await join(nimUser, code)
    check("Akun tanpa NIM → PROFILE_INCOMPLETE, belum terdaftar", r?.error === "PROFILE_INCOMPLETE" && r.missing?.includes("studentId") && !(await one(`select 1 from group_members where "groupId"=$1 and "userId"=$2`, [cls.id, regUser.id])), JSON.stringify(r))
    r = await act(nimUser, "/kelas", KL, "completeStudentId", ["2401001"])
    check("NIM milik akun lain → ditolak", r?.ok === false && !!r.fieldErrors?.studentId, JSON.stringify(r))
    r = await act(nimUser, "/kelas", KL, "completeStudentId", ["E2ENIM001"])
    const rJoinNim = await join(nimUser, code)
    check("Lengkapi NIM lalu gabung → berhasil; NIM tidak bisa diganti sendiri", r?.ok && rJoinNim?.ok && (await act(nimUser, "/kelas", KL, "completeStudentId", ["e2enim002"]))?.ok === false && (await one(`select username from users where id=$1`, [regUser.id])).username === "e2enim001", JSON.stringify([r, rJoinNim]))

    await pg.query(`insert into exam_groups ("examId", "groupId") values ($1, $2) on conflict do nothing`, [exam.id, cls.id])
    check("Ujian yang ditujukan ke kelas tampil untuk anggota", (await html(nimUser, `/kelas/${cls.id}`)).includes("E2E Kuis Struktur Data") && (await html(nimUser, "/ujian")).includes("E2E Kuis Struktur Data"))
    r = await act(budi, `/kelas/${cls.id}`, KL, "removeMember", [cls.id, regUser.id, false])
    check("IDOR: pengajar lain mengeluarkan anggota kelas ini → ditolak", r?.ok === false && (await memberOf(cls.id, "e2enim001"))?.status === "ACTIVE", JSON.stringify(r))
    r = await act(rina, `/kelas/${cls.id}`, KL, "removeMember", [cls.id, regUser.id, false])
    check("Dikeluarkan → ujian kelas & halaman kelas tidak terlihat lagi", r?.ok && !(await html(nimUser, "/ujian")).includes("E2E Kuis Struktur Data") && !(await html(nimUser, `/kelas/${cls.id}`)).includes(CLS.name), JSON.stringify(r))
    check("Dikeluarkan tanpa blokir → boleh gabung lagi", (await join(nimUser, code))?.ok === true && (await memberOf(cls.id, "e2enim001"))?.status === "ACTIVE")
    await act(rina, `/kelas/${cls.id}`, KL, "removeMember", [cls.id, regUser.id, true])
    r = await join(nimUser, code)
    check("Dikeluarkan + diblokir → tidak bisa gabung lagi", r?.error === "REMOVED", JSON.stringify(r))
    r = await act(rina, `/kelas/${cls.id}`, KL, "restoreMember", [cls.id, regUser.id])
    check("Pulihkan anggota → aktif lagi & blokir dicabut", r?.ok && (await memberOf(cls.id, "e2enim001"))?.status === "ACTIVE" && (await memberOf(cls.id, "e2enim001"))?.blockRejoin === false, JSON.stringify(r))

    const oldCode = code
    r = await act(rina, `/kelas/${cls.id}`, KL, "rotateClassCode", [cls.id])
    code = await codeOf(cls.id)
    const rOldCode = await join(p5, oldCode)
    check("Ganti kode (bocor): kode lama → INVALID (pesan sama seperti kode tak ada), anggota lama tetap", r?.ok && code !== oldCode && rOldCode?.error === "INVALID" && rOldCode.message === rInvalid.message && (await memberOf(cls.id, "2401001"))?.status === "ACTIVE", JSON.stringify(rOldCode))
    await act(rina, `/kelas/${cls.id}`, KL, "setClassCodeEnabled", [cls.id, false])
    check("Kode dinonaktifkan → DISABLED", (await join(p5, code))?.error === "DISABLED")
    await act(rina, `/kelas/${cls.id}`, KL, "setClassCodeEnabled", [cls.id, true])
    await act(rina, `/kelas/${cls.id}`, KL, "setClassCodeLimits", [cls.id, PREV, form({ expiresAt: "2020-01-01T08:00", maxUses: "" })])
    check("Kode kedaluwarsa → EXPIRED", (await join(p5, code))?.error === "EXPIRED")
    await act(rina, `/kelas/${cls.id}`, KL, "setClassCodeLimits", [cls.id, PREV, form({ expiresAt: "", maxUses: "1" })])
    r = await join(p5, code)
    const p3 = await login("2401007")
    const rFull = await join(p3, code)
    check("Kuota kode 1 → peserta pertama masuk, berikutnya FULL", r?.ok && rFull?.error === "FULL" && !(await memberOf(cls.id, "2401007")), JSON.stringify([r, rFull]))
    await act(rina, `/kelas/${cls.id}`, KL, "setClassCodeLimits", [cls.id, PREV, form({ expiresAt: "", maxUses: "" })])

    r = await act(rina, `/kelas/${cls.id}`, KL, "updateClass", [cls.id, PREV, form({ ...CLS, joinLocked: "on" })])
    check("Kelas dikunci → anggota baru LOCKED, anggota lama tetap bisa membuka", r?.ok && (await join(p3, code))?.error === "LOCKED" && (await join(p1, code))?.already === true, JSON.stringify(r))
    await act(rina, `/kelas/${cls.id}`, KL, "updateClass", [cls.id, PREV, form({ ...CLS, joinPolicy: "APPROVAL" })])
    r = await join(p3, code)
    check("Mode persetujuan → PENDING, belum melihat ujian kelas", r?.ok && r.status === "PENDING" && !(await html(p3, "/ujian")).includes("E2E Kuis Struktur Data") && (await html(p3, `/kelas/${cls.id}`)).includes("Menunggu persetujuan"), JSON.stringify(r))
    r = await act(rina, `/kelas/${cls.id}`, KL, "approveMember", [cls.id, (await one(`select id from users where username='2401007'`)).id])
    check("Pengajar menyetujui → ACTIVE & ujian kelas terlihat", r?.ok && (await memberOf(cls.id, "2401007"))?.status === "ACTIVE" && (await html(p3, "/ujian")).includes("E2E Kuis Struktur Data"), JSON.stringify(r))

    const api = (jar, body, headers = {}) => fetch(`${BASE}/api/v1/join`, { method: "POST", headers: { cookie: jar?.header ?? "", "content-type": "application/json", ...headers }, body: JSON.stringify(body) })
    const a1 = await api(p1, { code }), a2 = await api(null, { code }), a3 = await api(p1, { code }, { origin: "https://jahat.example" }), a4 = await api(p1, { code: "ZZZZZZZ" })
    check("API /api/v1/join: 200 (already) · 401 tanpa login · 403 origin asing · 404 kode salah", a1.status === 200 && (await a1.json()).already === true && a2.status === 401 && a3.status === 403 && a4.status === 404, [a1.status, a2.status, a3.status, a4.status].join())

    await act(sa, "/admin/fitur", F, "setFeatureRole", ["kelas.gabung", "PESERTA", false])
    check("Fitur 'Bergabung dengan Kode Kelas' dimatikan → FEATURE", (await join(p5, code))?.error === "FEATURE")
    await act(sa, "/admin/fitur", F, "resetFeature", ["kelas.gabung"])
    await act(rina, `/kelas/${cls.id}`, KL, "setClassArchived", [cls.id, true])
    check("Kelas diarsipkan → kode menolak anggota baru", /diarsipkan/.test((await join(await login("2401002"), code))?.message ?? ""))
    check("Rekap ujian tetap memuat anggota yang sudah mengerjakan walau kelasnya diarsipkan", (await html(rina, `/ujian-kelola/${exam.id}?tab=peserta`)).includes("Andi Pratama"))

    // Tujuan ujian: pengajar hanya boleh menujukan ujian ke kelasnya sendiri + kelompok administratif (anti-IDOR).
    const bdSubject = await one(`select id from subjects where code='IF102'`)
    const targetsOf = async (title) => (await all(`select g.name from exam_groups eg join exams e on e.id=eg."examId" join groups g on g.id=eg."groupId" where e.title=$1 order by 1`, [title])).map((x) => x.name)
    await act(budi, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...examForm, subjectId: bdSubject.id, title: "E2E Budi Target", groupId: [cls.id, ifa.id] })])
    check("Pengajar lain menujukan ujian ke kelas Rina (form dimodifikasi) → kelas itu diabaikan", (await targetsOf("E2E Budi Target")).join() === "IF-1A")
    check("Form ujian pengajar lain tidak menampilkan kelas Rina", !(await html(budi, "/ujian-kelola/baru")).includes(CLS.name))
    await act(rina, `/kelas/${cls.id}`, KL, "setClassArchived", [cls.id, false])
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...examForm, title: "E2E Rina Target", groupId: [cls.id] })])
    const rinaTargets = await targetsOf("E2E Rina Target")
    check("Pemilik kelas menujukan ujian ke kelasnya → berhasil", rinaTargets.join() === CLS.name, rinaTargets)
    const newForm = await html(rina, `/ujian-kelola/baru?kelas=${cls.id}`)
    check("Buat ujian dari halaman kelas (?kelas=) → kelas tercentang otomatis", (newForm.match(new RegExp(`<input[^>]*value="${cls.id}"[^>]*>`))?.[0] ?? "").includes("checked"), newForm.match(new RegExp(`<input[^>]*value="${cls.id}"[^>]*>`))?.[0] ?? "kelas tidak ada di form")
    // ---------- Classwork (tab Materi): + Buat, multi-lampiran, topik, Gunakan kembali ----------
    const MT = "kelas/material-actions", KP = `/kelas/${cls.id}?tab=materi`
    const matOf = async (title, gid = cls.id) => one(`select id, kind, status, "topicId", "sortOrder", "publishedAt", "examId" from materials where "groupId"=$1 and title=$2`, [gid, title])
    const attsOf = async (mid) => (await pg.query(`select id, type, name, url, "storageKey" from material_attachments where "materialId"=$1 order by "sortOrder"`, [mid])).rows
    const post = (jar, kind, fields, gid = cls.id) => act(jar, `/kelas/${gid}?tab=materi`, MT, "createPost", [gid, kind, PREV, form(fields)])
    const pdf = (name) => new File(["%PDF-1.4 e2e " + name], name)
    const fileOnDisk = (key) => fs.existsSync(`${ROOT}/uploads/${key}`)
    const matDir = `${ROOT}/uploads/materials/${cls.id}`, filesIn = () => { try { return fs.readdirSync(matDir).length } catch { return 0 } }
    r = await post(budi, "MATERI", { title: "E2E Materi Budi" })
    check("Classwork: pengajar lain (IDOR) membuat postingan di kelas Rina → ditolak", r?.ok === false && !(await matOf("E2E Materi Budi")), JSON.stringify(r))
    r = await post(p1, "MATERI", { title: "E2E Materi Peserta" })
    check("Classwork: peserta membuat postingan → ditolak", r?.ok !== true && !(await matOf("E2E Materi Peserta")), JSON.stringify(r))
    const before = filesIn()
    r = await post(rina, "MATERI", { title: "" })
    const rJs = await post(rina, "MATERI", { title: "E2E Tautan Jahat", linkUrl: "javascript:alert(1)" })
    const rFakePdf = await post(rina, "MATERI", { title: "E2E PDF Palsu", files: [pdf("asli.pdf"), new File(["<script>alert(1)</script>"], "modul.pdf")] })
    const rKind = await act(rina, KP, MT, "createPost", [cls.id, "HACK", PREV, form({ title: "E2E Jenis Liar" })])
    check("Classwork: judul kosong, tautan javascript:, PDF palsu di dalam batch, jenis tak dikenal → ditolak", !!r?.fieldErrors?.title && !!rJs?.fieldErrors?.attachments && !!rFakePdf?.fieldErrors?.attachments && rKind?.ok === false && !(await matOf("E2E PDF Palsu")), JSON.stringify([r, rJs, rFakePdf, rKind]))
    check("Classwork: batch ditolak → berkas sah di batch yang sama tidak tertinggal di disk", filesIn() === before, [before, filesIn()])

    r = await act(rina, KP, MT, "createTopic", [cls.id, PREV, form({ name: "E2E Pertemuan 1" })])
    const topic1 = await one(`select id from material_topics where "groupId"=$1 and name='E2E Pertemuan 1'`, [cls.id])
    check("Materi: buat topik; nama bentrok → ditolak per field", r?.ok && !!topic1 && !!(await act(rina, KP, MT, "createTopic", [cls.id, PREV, form({ name: "E2E Pertemuan 1" })]))?.fieldErrors?.name, JSON.stringify(r))
    await post(rina, "MATERI", { title: "E2E Bacaan Rekursi", content: "E2E isi bacaan rekursi", topicId: topic1.id, publish: "on" })
    await post(rina, "MATERI", { title: "E2E Video Rekursi", linkUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", linkTitle: "", topicId: topic1.id })
    r = await post(rina, "MATERI", { title: "E2E Modul PDF", content: "E2E paket modul", files: [pdf("modul-1.pdf"), pdf("modul-2.pdf")], linkUrl: ["https://drive.google.com/e2e", "https://youtu.be/dQw4w9WgXcQ"], linkTitle: ["E2E Folder Drive", ""], topicId: "__new__", newTopic: "E2E Pertemuan 2", publish: "on" })
    const [mText, mLink, mFile] = [await matOf("E2E Bacaan Rekursi"), await matOf("E2E Video Rekursi"), await matOf("E2E Modul PDF")]
    const fileAtts = await attsOf(mFile?.id), [fA, fB] = fileAtts.filter((a) => a.type === "FILE")
    const topic2 = await one(`select id from material_topics where "groupId"=$1 and name='E2E Pertemuan 2'`, [cls.id])
    check("Multi-lampiran: 2 berkas + tautan Drive + YouTube dalam SATU postingan; berkas di disk; topik baru dari form", r?.ok && fileAtts.length === 4 && !!fB && fileOnDisk(fA.storageKey) && fileOnDisk(fB.storageKey) && fileAtts.some((a) => a.type === "YOUTUBE") && fileAtts.some((a) => a.type === "LINK" && a.name === "E2E Folder Drive") && !!topic2 && mFile.topicId === topic2.id, JSON.stringify([r, fileAtts]))
    check("Materi teks (terbit) & video (draf, lampiran YOUTUBE) di topik", mText?.status === "PUBLISHED" && !!mText.publishedAt && mText.kind === "MATERI" && mLink?.status === "DRAFT" && mLink.topicId === topic1.id && (await attsOf(mLink.id))[0]?.type === "YOUTUBE", JSON.stringify([mText, mLink]))

    const pMat = await html(p1, KP)
    check("Materi: mahasiswa melihat postingan terbit per topik, draf tersembunyi", pMat.includes("E2E Pertemuan 1") && pMat.includes("E2E Bacaan Rekursi") && pMat.includes("E2E Modul PDF") && !pMat.includes("E2E Video Rekursi"))
    check("Materi: pengajar melihat draf & tombol + Buat", (await html(rina, KP)).includes("E2E Video Rekursi"))
    const outsider = await login("2401002")
    check("Materi: bukan anggota tidak melihat materi kelas", !(await html(outsider, KP)).includes("E2E Bacaan Rekursi"))
    const mDl = await get(p1, `/materi-berkas/${fA.id}`)
    check("Materi: anggota mengunduh lampiran berkas → attachment + CSP sandbox + nama asli", mDl.status === 200 && /modul-1\.pdf/.test(mDl.headers.get("content-disposition") ?? "") && /sandbox/.test(mDl.headers.get("content-security-policy") ?? ""), mDl.status)
    const [dlOut, dlDraft, dlBudi] = [await get(outsider, `/materi-berkas/${fA.id}`), await get(p1, `/materi-berkas/${(await attsOf(mLink.id))[0].id}`), await get(budi, `/materi-berkas/${fA.id}`)]
    check("Materi: unduhan oleh bukan anggota / pengajar lain / lampiran tautan → 404", dlOut.status === 404 && dlDraft.status === 404 && dlBudi.status === 404, [dlOut.status, dlDraft.status, dlBudi.status])
    const mDetail = await html(p1, `/kelas/${cls.id}/materi/${mFile.id}`)
    check("Detail: semua lampiran tampil (unduh berkas & buka tautan)", mDetail.includes(`/materi-berkas/${fA.id}`) && mDetail.includes(`/materi-berkas/${fB.id}`) && mDetail.includes("https://drive.google.com/e2e") && mDetail.includes("youtu.be"))

    r = await act(rina, KP, MT, "setMaterialPublished", [cls.id, mLink.id, true])
    check("Materi: terbitkan draf → mahasiswa melihatnya", r?.ok && (await html(p1, KP)).includes("E2E Video Rekursi"), JSON.stringify(r))
    await act(rina, KP, MT, "setMaterialPublished", [cls.id, mFile.id, false])
    check("Materi: dijadikan draf → lampirannya tidak bisa diunduh mahasiswa", (await get(p1, `/materi-berkas/${fA.id}`)).status === 404)
    r = await act(rina, KP, MT, "moveMaterial", [cls.id, mLink.id, "up"])
    check("Materi: atur urutan di dalam topik", r?.ok && (await matOf("E2E Video Rekursi")).sortOrder < (await matOf("E2E Bacaan Rekursi")).sortOrder, JSON.stringify(r))
    // Halaman detail materi: RBAC (anti-IDOR), progres "Selesai dibaca", diskusi
    const MD = (mid, gid = cls.id) => `/kelas/${gid}/materi/${mid}`
    check("Detail materi: anggota membuka materi terbit", (await html(p1, MD(mText.id))).includes("E2E isi bacaan rekursi"))
    const [dOut, dBudi, dDraft, dSwap] = await Promise.all([html(outsider, MD(mText.id)), html(budi, MD(mText.id)), html(p1, MD(mFile.id)), html(p1, MD(mText.id, ifa.id))])
    check("Detail materi: bukan anggota / pengajar lain / draf / id kelas ditukar → tidak ditemukan", ![dOut, dBudi, dSwap].some((h) => h.includes("E2E isi bacaan rekursi")) && !dDraft.includes("Tandai selesai"))
    r = await act(p1, MD(mText.id), MT, "setMaterialDone", [cls.id, mText.id, true])
    const rDoneOut = await act(outsider, MD(mText.id), MT, "setMaterialDone", [cls.id, mText.id, true])
    const rDoneDraft = await act(p1, MD(mFile.id), MT, "setMaterialDone", [cls.id, mFile.id, true])
    const doneRows = async (mid) => (await one(`select count(*)::int n from material_progress where "materialId"=$1`, [mid])).n
    check("Progres: anggota menandai selesai; bukan anggota & materi draf → ditolak", r?.ok && rDoneOut?.ok === false && rDoneDraft?.ok === false && (await doneRows(mText.id)) === 1 && (await doneRows(mFile.id)) === 0, JSON.stringify([r, rDoneOut, rDoneDraft]))
    check("Progres: tandai dua kali tetap satu baris (idempoten)", (await act(p1, MD(mText.id), MT, "setMaterialDone", [cls.id, mText.id, true]))?.ok && (await doneRows(mText.id)) === 1)
    const nStudents = (await one(`select count(*)::int n from group_members where "groupId"=$1 and role='STUDENT' and status='ACTIVE'`, [cls.id])).n
    const plain = async (jar, p) => (await html(jar, p)).replace(/<!-- -->/g, "")
    check("Progres: pengajar melihat jumlah & persentase mahasiswa yang selesai", (await plain(rina, MD(mText.id))).includes(`1 dari ${nStudents} mahasiswa aktif sudah menandai selesai dibaca (${Math.round(100 / nStudents)}%)`) && (await plain(rina, KP)).includes(`1/${nStudents} selesai`), nStudents)
    check("Progres: pengajar tidak bisa menandai selesai (khusus peserta)", (await act(rina, MD(mText.id), MT, "setMaterialDone", [cls.id, mText.id, true]))?.ok !== true && (await doneRows(mText.id)) === 1)
    r = await act(p1, MD(mText.id), MT, "addMaterialComment", [cls.id, mText.id, PREV, form({ body: "E2E Pak, contoh rekursi lain?" })])
    const rCOut = await act(outsider, MD(mText.id), MT, "addMaterialComment", [cls.id, mText.id, PREV, form({ body: "E2E penyusup" })])
    const rCEmpty = await act(p1, MD(mText.id), MT, "addMaterialComment", [cls.id, mText.id, PREV, form({ body: "  " })])
    const rCDraft = await act(p1, MD(mFile.id), MT, "addMaterialComment", [cls.id, mFile.id, PREV, form({ body: "E2E draf" })])
    check("Diskusi: anggota berkomentar; bukan anggota, komentar kosong, materi draf → ditolak", r?.ok && rCOut?.ok === false && !!rCEmpty?.fieldErrors?.body && rCDraft?.ok === false && (await one(`select count(*)::int n from material_comments where body like 'E2E%'`)).n === 1, JSON.stringify([r, rCOut, rCEmpty, rCDraft]))
    await act(rina, MD(mText.id), MT, "addMaterialComment", [cls.id, mText.id, PREV, form({ body: "E2E Coba Fibonacci." })])
    check("Diskusi: komentar pengajar & mahasiswa tampil untuk anggota lain", (await html(p5, MD(mText.id))).includes("E2E Coba Fibonacci.") && (await html(p5, MD(mText.id))).includes("E2E Pak, contoh rekursi lain?"))
    const cP1 = await one(`select id from material_comments where body like 'E2E Pak%'`)
    r = await act(p5, MD(mText.id), MT, "deleteMaterialComment", [cls.id, mText.id, cP1.id])
    check("Diskusi: anggota lain menghapus komentar orang → ditolak; pengajar (moderasi) → berhasil", r?.ok === false && (await act(rina, MD(mText.id), MT, "deleteMaterialComment", [cls.id, mText.id, cP1.id]))?.ok && !(await one(`select 1 from material_comments where id=$1`, [cP1.id])), JSON.stringify(r))
    r = await act(p1, MD(mText.id), MT, "setMaterialDone", [cls.id, mText.id, false])
    check("Progres: batalkan tanda selesai", r?.ok && (await doneRows(mText.id)) === 0, JSON.stringify(r))

    r = await act(budi, KP, MT, "setMaterialPublished", [cls.id, mFile.id, true])
    check("Materi: IDOR terbitkan/hapus oleh pengajar lain → ditolak", r?.ok === false && (await act(budi, KP, MT, "deleteMaterial", [cls.id, mFile.id]))?.ok === false && !!(await matOf("E2E Modul PDF")), JSON.stringify(r))

    r = await act(rina, KP, MT, "updatePost", [cls.id, mFile.id, PREV, form({ title: "E2E Modul PDF", topicId: topic1.id, keepAttachment: [fA.id], linkUrl: "https://example.com/modul" })])
    const after = await attsOf(mFile.id)
    check("Ubah: cabut 1 berkas + 2 tautan, tambah tautan, pindah topik; berkas yang dicabut dibersihkan dari disk", r?.ok && after.length === 2 && after.some((a) => a.id === fA.id) && after.some((a) => a.url === "https://example.com/modul") && (await matOf("E2E Modul PDF")).topicId === topic1.id && !fileOnDisk(fB.storageKey) && fileOnDisk(fA.storageKey), JSON.stringify([r, after]))

    // Gunakan kembali postingan → kelas paralel milik pengajar yang sama
    await act(rina, "/kelas", KL, "createClass", [PREV, form({ ...CLS, name: "E2E Kelas Algoritma B" })])
    const cls2 = await one(`select id from groups where name='E2E Kelas Algoritma B'`)
    const reuse = (jar, gid, sourceId) => act(jar, `/kelas/${gid}?tab=materi`, MT, "reusePost", [gid, PREV, form({ sourceId })])
    r = await reuse(rina, cls2.id, mFile.id)
    const reused = await matOf("E2E Modul PDF", cls2.id), rAtts = reused ? await attsOf(reused.id) : []
    check("Gunakan kembali: disalin sebagai draf ke kelas paralel, topik dibuat menurut nama, lampiran menunjuk berkas fisik yang SAMA", r?.ok && reused?.status === "DRAFT" && rAtts.length === 2 && rAtts.find((a) => a.type === "FILE")?.storageKey === fA.storageKey && !!(await one(`select 1 from material_topics where "groupId"=$1 and name='E2E Pertemuan 1'`, [cls2.id])), JSON.stringify([r, reused, rAtts]))
    const [rSame, rBudiReuse, rStudentReuse] = [await reuse(rina, cls.id, mFile.id), await reuse(budi, cls2.id, mFile.id), await reuse(p1, cls2.id, mFile.id)]
    check("Gunakan kembali: dari kelas yang sama / oleh pengajar lain / oleh peserta → ditolak", rSame?.ok === false && rBudiReuse?.ok === false && rStudentReuse?.ok !== true, JSON.stringify([rSame, rBudiReuse, rStudentReuse]))
    await act(rina, `/kelas/${cls2.id}?tab=materi`, MT, "setMaterialPublished", [cls2.id, reused.id, true])
    check("Gunakan kembali: unduhan dari salinan berizin menurut kelas salinan (bukan anggota kelas B → 404)", (await get(p1, `/materi-berkas/${rAtts.find((a) => a.type === "FILE").id}`)).status === 404)
    r = await act(rina, `/kelas/${cls2.id}?tab=materi`, MT, "deleteMaterial", [cls2.id, reused.id])
    check("Hapus salinan → berkas fisik TETAP ada (masih dipakai postingan asal)", r?.ok && fileOnDisk(fA.storageKey), JSON.stringify(r))

    r = await act(rina, KP, MT, "deleteTopic", [cls.id, topic1.id])
    check("Materi: hapus topik → postingannya pindah ke 'Tanpa topik', tidak terhapus", r?.ok && (await matOf("E2E Bacaan Rekursi"))?.topicId === null && !(await one(`select 1 from material_topics where id=$1`, [topic1.id])), JSON.stringify(r))
    r = await act(rina, KP, MT, "deleteMaterial", [cls.id, mText.id])
    check("Materi: hapus materi", r?.ok && !(await matOf("E2E Bacaan Rekursi")), JSON.stringify(r))
    r = await act(rina, KP, MT, "deleteMaterial", [cls.id, mFile.id])
    check("Hapus postingan asal (tidak ada lagi yang memakai) → berkas dihapus dari disk", r?.ok && !fileOnDisk(fA.storageKey), JSON.stringify(r))


    // ---------- Fase 3a: kategori dinamis, jenis pekerjaan, tenggat, tanpa durasi ----------
    const CT = "kategori/actions"
    const wib = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 16)
    r = await act(rina, "/admin/kategori", CT, "createCategory", [PREV, form({ name: "E2E Psikotes", kind: "UTS", sortOrder: 5 })])
    check("Pengajar membuat kategori → ditolak", r?.ok !== true && !(await one(`select 1 from exam_categories where name='E2E Psikotes'`)), JSON.stringify(r))
    r = await act(admin, "/admin/kategori", CT, "createCategory", [PREV, form({ name: "E2E Psikotes", kind: "UTS", sortOrder: 5 })])
    const cat = await one(`select id from exam_categories where name='E2E Psikotes'`)
    check("Admin membuat kategori dinamis", r?.ok && !!cat, JSON.stringify(r))

    const Q = { subjectId: algo.id, title: "E2E Pertanyaan Rekursi", kind: "KUIS", categoryId: cat.id, workType: "QUESTION", untimed: "on", durationMinutes: 5, maxAttempts: 1, questionsPerPage: 1, openToAll: "on" }
    r = await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...Q, dueAt: wib(Date.now() + 5 * 86400_000), endAt: wib(Date.now() + 2 * 86400_000) })])
    check("Tenggat setelah waktu tutup → ditolak per field", r?.ok === false && !!r.fieldErrors?.dueAt, JSON.stringify(r))
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...Q, dueAt: wib(Date.now() - 3600_000), endAt: wib(Date.now() + 2 * 86400_000) })])
    const qx = await one(`select id, kind, "workType", timed, "dueAt", "categoryId" from exams where title=$1`, [Q.title])
    check("Kategori menentukan perilaku dasar (kind kiriman klien diabaikan); Pertanyaan tanpa durasi tersimpan", qx?.kind === "UTS" && qx.workType === "QUESTION" && qx.timed === false && !!qx.dueAt && qx.categoryId === cat.id, JSON.stringify(qx))

    const qRaw = (prompt) => ({ type: "PG", prompt, options: ["Ya", "Tidak", "", ""], key: "A", points: "1", topic: "E2E", difficulty: "1" })
    await act(rina, "/bank-soal/massal", B, "saveBulk", [algo.id, [qRaw("E2E Rekursi memanggil dirinya sendiri?"), qRaw("E2E Soal kedua")], qx.id])
    r = await act(rina, `/ujian-kelola/${qx.id}`, K, "setExamPublished", [qx.id, true])
    check("Pertanyaan berisi 2 soal → tidak bisa diterbitkan", r?.ok === false && /tepat satu soal/.test(r.error), JSON.stringify(r))
    await pg.query(`delete from exam_questions where "examId"=$1 and prompt='E2E Soal kedua'`, [qx.id])
    r = await act(rina, `/ujian-kelola/${qx.id}`, K, "setExamPublished", [qx.id, true])
    check("Pertanyaan berisi 1 soal → terbit", r?.ok, JSON.stringify(r))
    const p5Ujian = await html(p5, "/ujian")
    check("Kartu peserta: nama kategori, jenis Pertanyaan, tanpa durasi, lewat tenggat", ["E2E Psikotes", "Pertanyaan", "Tanpa batas durasi", "Lewat tenggat"].every((t) => p5Ujian.includes(t)))

    r = await act(p5, T(qx.id), P, "startExam", [qx.id, PREV, form({})])
    const qAttempt = await one(`select id from attempts where "examId"=$1 and "userId"=(select id from users where username='2401005')`, [qx.id])
    const qq = await one(`select id from exam_questions where "examId"=$1`, [qx.id])
    const saved = await act(p5, T(qx.id), P, "saveProgress", [qAttempt?.id, { [qq.id]: "a" }, [], 0])
    // epoch dari SQL: driver pg membaca timestamp tanpa zona sebagai waktu lokal (WIB), Prisma menyimpan UTC
    const qEnd = Number((await one(`select (extract(epoch from "endAt") * 1000)::bigint ms from exams where id=$1`, [qx.id])).ms)
    check("Autosave ujian tanpa durasi → batas = jadwal tutup, bukan durasi 5 menit (tidak terkumpul otomatis di tengah jalan)", r?.ok && saved?.ok && saved.data?.deadline === qEnd, JSON.stringify({ start: r, saved, qEnd }))
    const rekapRunning = await html(rina, `/ujian-kelola/${qx.id}?tab=peserta`)
    check("Rekap pengawas saat peserta mengerjakan ujian tanpa durasi → tampil tanpa error", rekapRunning.includes("Bunga Lestari") || rekapRunning.includes("Mengerjakan"))
    r = qAttempt && await act(p5, T(qx.id), P, "submitExam", [qAttempt.id, { [qq.id]: "a" }, []])
    const qDone = qAttempt ? await one(`select "isLate", status, score from attempts where id=$1`, [qAttempt.id]) : {}
    check("Kumpul setelah tenggat → diterima, dinilai, ditandai terlambat", r?.ok && qDone.isLate === true && qDone.status === "GRADED" && qDone.score === 100, JSON.stringify(qDone))
    check("Rekap menampilkan tanda Terlambat", (await html(rina, `/ujian-kelola/${qx.id}?tab=peserta`)).includes("Terlambat"))

    r = await act(admin, "/admin/kategori", CT, "setCategoryActive", [cat.id, false])
    check("Kategori nonaktif: hilang dari form ujian baru, tetap ada di form ubah ujian yang memakainya", r?.ok && !(await html(rina, "/ujian-kelola/baru")).includes("E2E Psikotes") && (await html(rina, `/ujian-kelola/${qx.id}/ubah`)).includes("E2E Psikotes"))
    // ---------- Fase 3b: Tugas (ASSIGNMENT) — unggah berkas, serahkan, nilai manual ----------
    const AS = "ujian/assignment-actions"
    const TG = { subjectId: algo.id, title: "E2E Tugas Laporan Rekursi", categoryId: "cat_tes", workType: "ASSIGNMENT", instructions: "Unggah laporan PDF.", durationMinutes: 60, maxAttempts: 3, questionsPerPage: 1, openToAll: "on", dueAt: wib(Date.now() - 3600_000), endAt: wib(Date.now() + 2 * 86400_000) }
    r = await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form(TG)])
    check("Tugas tanpa poin maksimal → ditolak per field", r?.ok === false && !!r.fieldErrors?.maxPoints, JSON.stringify(r))
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...TG, maxPoints: 20 })])
    const tg = await one(`select id, "workType", timed, "maxAttempts", "maxPoints" from exams where title=$1`, [TG.title])
    r = await act(rina, `/ujian-kelola/${tg?.id}`, K, "setExamPublished", [tg?.id, true])
    check("Tugas tersimpan (tanpa durasi, 1× pengiriman, 20 poin) & terbit tanpa soal", tg?.workType === "ASSIGNMENT" && tg.timed === false && tg.maxAttempts === 1 && tg.maxPoints === 20 && r?.ok, JSON.stringify([tg, r]))

    const tgPage = await html(p5, `/ujian/${tg.id}`)
    check("Halaman Tugas peserta: instruksi, status Ditugaskan, lewat tenggat", tgPage.includes("Unggah laporan PDF.") && tgPage.includes("Ditugaskan") && tgPage.includes("Lewat tenggat"))
    check("Jalur kuis menolak Tugas (startExam)", /halaman tugas/.test((await act(p5, T(tg.id), P, "startExam", [tg.id, PREV, form({})]))?.error ?? ""))
    check("Serahkan kosong → ditolak", /minimal satu berkas/.test((await act(p5, T(tg.id), AS, "submitAssignment", [tg.id, "  "]))?.error ?? ""))
    r = await act(p5, T(tg.id), AS, "saveAssignmentText", [tg.id, "Jawaban draf saya"])
    const tgAttempt = await one(`select id, status, "submissionText" from attempts where "examId"=$1`, [tg.id])
    check("Simpan otomatis teks → draf dibuat", r?.ok && tgAttempt?.status === "IN_PROGRESS" && tgAttempt.submissionText === "Jawaban draf saya", JSON.stringify([r, tgAttempt]))

    const up = (jar, name, content) => act(jar, T(tg.id), AS, "uploadAssignmentFile", [tg.id, PREV, form({ file: new File([content], name) })])
    r = await up(p5, "laporan.pdf", "<html><script>alert(1)</script></html>")
    check("HTML yang dinamai .pdf → ditolak (cek isi berkas)", r?.ok === false && !!r.fieldErrors?.file, JSON.stringify(r))
    const PDF = "%PDF-1.4\n% E2E laporan\n%%EOF\n"
    r = await up(p5, "../../etc/laporan akhir.pdf", PDF)
    const tf = await one(`select id, "fileName", "storageKey", "mimeType" from submission_files where "attemptId"=$1`, [tgAttempt.id])
    const onDisk = tf && fs.existsSync(`${ROOT}/uploads/${tf.storageKey}`) ? fs.readFileSync(`${ROOT}/uploads/${tf.storageKey}`, "utf8") : null
    check("Unggah PDF → nama dibersihkan, path acak di uploads/, isi utuh", r?.ok && tf?.fileName === "laporan akhir.pdf" && tf.mimeType === "application/pdf" && new RegExp(`^submissions/${tg.id}/${tgAttempt.id}/[0-9a-f]{32}$`).test(tf.storageKey) && onDisk === PDF, JSON.stringify([r, tf]))

    const dl = (jar) => fetch(`${BASE}/berkas/${tf.id}`, { headers: { cookie: jar?.header ?? "" }, redirect: "manual" })
    const own = await dl(p5)
    check("Unduh oleh pemilik: lampiran, CSP sandbox, isi sama", own.status === 200 && /^attachment;/.test(own.headers.get("content-disposition")) && /sandbox/.test(own.headers.get("content-security-policy")) && (await own.text()) === PDF)
    const [other, teacher, otherTeacher, anon] = await Promise.all([dl(p1), dl(rina), dl(budi), dl(null)])
    check("Izin unduh: mahasiswa lain 404 · pengajar ujian 200 · pengajar lain 404 · tanpa login 401", other.status === 404 && teacher.status === 200 && otherTeacher.status === 404 && anon.status === 401, [other.status, teacher.status, otherTeacher.status, anon.status].join())

    r = await act(p5, T(tg.id), AS, "submitAssignment", [tg.id, "Jawaban final"])
    let tgA = await one(`select status, "isLate", "submissionText" from attempts where id=$1`, [tgAttempt.id])
    check("Serahkan setelah tenggat → diterima & ditandai terlambat", r?.ok && tgA.status === "SUBMITTED" && tgA.isLate === true && tgA.submissionText === "Jawaban final", JSON.stringify([r, tgA]))
    check("Setelah diserahkan: unggah ditolak, finishAttempts pengawas ditolak", (await up(p5, "b.pdf", PDF))?.ok === false && (await act(rina, `/ujian-kelola/${tg.id}`, K, "finishAttempts", [tg.id, "all"]))?.ok === false)
    r = await act(p5, T(tg.id), AS, "unsubmitAssignment", [tg.id])
    const rm = await act(p5, T(tg.id), AS, "removeAssignmentFile", [tg.id, tf.id])
    check("Batalkan pengiriman → draf lagi; hapus berkas → hilang dari DB & disk", r?.ok && rm?.ok && !(await one(`select 1 from submission_files where id=$1`, [tf.id])) && !fs.existsSync(`${ROOT}/uploads/${tf.storageKey}`), JSON.stringify([r, rm]))
    await up(p5, "laporan-v2.pdf", PDF)
    await act(p5, T(tg.id), AS, "submitAssignment", [tg.id, "Jawaban final v2"])
    check("IDOR: peserta lain menghapus berkas orang → ditolak", (await act(p1, T(tg.id), AS, "removeAssignmentFile", [tg.id, (await one(`select id from submission_files where "attemptId"=$1`, [tgAttempt.id])).id]))?.ok === false)

    r = await act(rina, `/ujian-kelola/${tg.id}/koreksi/${tgAttempt.id}`, K, "gradeAssignment", [tgAttempt.id, PREV, form({ points: "25", feedback: "" })])
    check("Poin melebihi maksimal → ditolak", r?.ok === false && !!r.fieldErrors?.points, JSON.stringify(r))
    check("Pengajar lain menilai → ditolak", (await act(budi, `/ujian-kelola/${tg.id}/koreksi/${tgAttempt.id}`, K, "gradeAssignment", [tgAttempt.id, PREV, form({ points: "1" })]))?.ok === false)
    const gradePage = await html(rina, `/ujian-kelola/${tg.id}/koreksi/${tgAttempt.id}`)
    check("Halaman penilaian Tugas: jawaban, berkas, terlambat", ["Jawaban final v2", "laporan-v2.pdf", "Terlambat"].every((t) => gradePage.includes(t)))
    r = await act(rina, `/ujian-kelola/${tg.id}/koreksi/${tgAttempt.id}`, K, "gradeAssignment", [tgAttempt.id, PREV, form({ points: "17,5", feedback: "Bagus, rapikan daftar pustaka." })])
    tgA = await one(`select status, score from attempts where id=$1`, [tgAttempt.id])
    check("Nilai 17,5 / 20 → skor 87,5 & GRADED", r?.ok && tgA.status === "GRADED" && tgA.score === 87.5, JSON.stringify([r, tgA]))
    const tgDone = await html(p5, `/ujian/${tg.id}`)
    check("Peserta melihat nilai & komentar; tidak bisa membatalkan setelah dinilai", tgDone.includes("17.5") && tgDone.includes("Bagus, rapikan daftar pustaka.") && (await act(p5, T(tg.id), AS, "unsubmitAssignment", [tg.id]))?.ok === false)
    check("Rekap pengajar: Terlambat & nilai", (await html(rina, `/ujian-kelola/${tg.id}?tab=peserta`)).includes("Terlambat"))
    // ---------- Langkah 3.5: + Buat → Tugas (mesin Tugas), jawaban tautan, Penilaian & Rekap, ekspor Excel ----------
    const TK = { title: "E2E Tugas Kelas Laporan 1", maxPoints: 50 }
    r = await post(rina, "TUGAS", { title: TK.title, content: "E2E Kerjakan laporan bab 1.", maxPoints: "50", dueAt: wib(Date.now() - 3600_000), files: [pdf("panduan.pdf")], linkUrl: "https://example.com/rubrik", publish: "on" })
    const tkMat = await one(`select id, kind, "examId", status from materials where "groupId"=$1 and title=$2`, [cls.id, TK.title])
    const tk = await one(`select id, "workType", "maxPoints", "publishedAt", "dueAt", "subjectId", timed, "maxAttempts" from exams where id=$1`, [tkMat?.examId ?? ""])
    check("+ Buat Tugas: postingan TUGAS + Tugas di mesin ujian (ASSIGNMENT, 50 poin, tenggat, terbit, ditujukan ke kelas) + 2 lampiran", r?.ok && tkMat?.kind === "TUGAS" && tk?.workType === "ASSIGNMENT" && tk.maxPoints === 50 && !!tk.publishedAt && !!tk.dueAt && tk.subjectId !== algo.id && !tk.timed && tk.maxAttempts === 1 && !!(await one(`select 1 from exam_groups where "examId"=$1 and "groupId"=$2`, [tk.id, cls.id])) && (await attsOf(tkMat.id)).length === 2, JSON.stringify([r, tkMat, tk]))
    const [rNoPts, rBudiTask] = [await post(rina, "TUGAS", { title: "E2E Tugas Tanpa Poin", maxPoints: "" }), await post(budi, "TUGAS", { title: "E2E Tugas Budi", maxPoints: "10" })]
    check("+ Buat Tugas: poin kosong → ditolak per field; pengajar lain → ditolak", !!rNoPts?.fieldErrors?.maxPoints && rBudiTask?.ok === false && !(await one(`select 1 from exams where title in ('E2E Tugas Tanpa Poin','E2E Tugas Budi')`)), JSON.stringify([rNoPts, rBudiTask]))
    const p1Mat = await html(p1, KP)
    check("Mahasiswa: kartu Tugas + status di Materi; detail postingan menautkan ke halaman Tugas", p1Mat.includes(TK.title) && p1Mat.includes("Lewat tenggat") && (await html(p1, `/kelas/${cls.id}/materi/${tkMat.id}`)).includes(`href="/ujian/${tk.id}"`))

    r = await act(p1, T(tk.id), AS, "saveAssignmentLink", [tk.id, "javascript:alert(1)"])
    check("Jawaban tautan: javascript: → ditolak", r?.ok === false, JSON.stringify(r))
    await act(p1, T(tk.id), AS, "saveAssignmentLink", [tk.id, "https://drive.google.com/e2e-laporan"])
    r = await act(p1, T(tk.id), AS, "submitAssignment", [tk.id, ""])
    const tkAtt = await one(`select id, status, "submissionUrl", "isLate" from attempts where "examId"=$1`, [tk.id])
    check("Jawaban tautan saja → bisa diserahkan (terlambat), tautan tersimpan", r?.ok && tkAtt?.status === "SUBMITTED" && tkAtt.submissionUrl === "https://drive.google.com/e2e-laporan" && tkAtt.isLate, JSON.stringify([r, tkAtt]))
    check("Halaman penilaian pengajar menampilkan tautan jawaban", (await html(rina, `/ujian-kelola/${tk.id}/koreksi/${tkAtt.id}`)).includes("https://drive.google.com/e2e-laporan"))
    check("Rekap: diserahkan belum dinilai → 'Perlu dinilai' di tab Penilaian & Rekap", (await html(rina, `/kelas/${cls.id}?tab=nilai`)).includes("Perlu dinilai"))
    await act(rina, `/ujian-kelola/${tk.id}/koreksi/${tkAtt.id}`, K, "gradeAssignment", [tkAtt.id, PREV, form({ points: "40", feedback: "E2E Analisis kurang dalam." })])
    check("Panel Tugas Anda: mahasiswa melihat nilai & feedback", (await html(p1, T(tk.id))).includes("E2E Analisis kurang dalam."))

    const xlsx = async (jar, path) => { const res = await get(jar, path); if (res.status !== 200) return { status: res.status }; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await res.arrayBuffer())); return { status: 200, ws: wb.worksheets[0] } }
    const rowsOf = (ws) => { const head = ws.getRow(4).values.slice(1); const out = []; ws.eachRow((row, n) => { if (n > 4 && typeof row.getCell(1).value === "number") out.push(Object.fromEntries(head.map((h, i) => [h, row.getCell(i + 1).value]))) }); return out }
    const rekap = await xlsx(rina, `/kelas/${cls.id}/ekspor`)
    const rk = rekap.ws ? rowsOf(rekap.ws) : []
    const colTk = Object.keys(rk[0] ?? {}).find((h) => h.startsWith(TK.title))
    const rkAndi = rk.find((x) => x["NIM/Username"] === "2401001"), rkOther = rk.find((x) => x["NIM/Username"] === "2401007")
    check("Ekspor rekap: kolom per Tugas + Rata-Rata Tugas; dinilai 40/50 → 80, tidak mengumpulkan → 0", rekap.status === 200 && !!colTk && rkAndi?.[colTk] === 80 && rkAndi["Rata-Rata Tugas"] === 80 && rkOther?.[colTk] === 0, JSON.stringify([rekap.status, colTk, rkAndi, rkOther]))
    const per = await xlsx(rina, `/kelas/${cls.id}/ekspor/${tk.id}`)
    const pr = per.ws ? rowsOf(per.ws) : []
    const prAndi = pr.find((x) => x["NIM/Username"] === "2401001"), prOther = pr.find((x) => x["NIM/Username"] === "2401007")
    check("Ekspor per tugas: semua mahasiswa kelas (termasuk yang belum), status/poin/tautan/feedback", per.status === 200 && pr.length === rk.length && prAndi?.Status === "Dinilai" && prAndi["Poin (maks. 50)"] === 40 && prAndi.Terlambat === "Ya" && prAndi["Tautan jawaban"] === "https://drive.google.com/e2e-laporan" && prAndi.Feedback === "E2E Analisis kurang dalam." && prOther?.Status === "Tidak mengumpulkan", JSON.stringify([per.status, prAndi, prOther]))
    const [eBudi, eStu, eForeign] = [await get(budi, `/kelas/${cls.id}/ekspor`), await get(p1, `/kelas/${cls.id}/ekspor/${tk.id}`), await get(rina, `/kelas/${cls.id}/ekspor/${tg.id}`)]
    check("Ekspor: pengajar lain → 404, mahasiswa → ditolak, tugas di luar kelas → 404", eBudi.status === 404 && eStu.status !== 200 && eForeign.status === 404, [eBudi.status, eStu.status, eForeign.status])
    check("Tab Penilaian & Rekap tidak terlihat oleh mahasiswa", !(await html(p1, `/kelas/${cls.id}?tab=nilai`)).includes("Rata-Rata Tugas"))

    // ---------- + Buat → Pertanyaan & Tugas Kuis ----------
    r = await post(rina, "PERTANYAAN", { title: "E2E Apa itu rekursi?", qType: "MULTIPLE_CHOICE", option_0: "Fungsi memanggil dirinya", option_1: "Perulangan for", correct: "0", maxPoints: "10", publish: "on" })
    const qm = await matOf("E2E Apa itu rekursi?")
    const qe = qm ? await one(`select "workType", "publishedAt", (select count(*)::int from exam_questions where "examId"=exams.id) n from exams where id=$1`, [qm.examId]) : null
    const rNoKey = await post(rina, "PERTANYAAN", { title: "E2E Pertanyaan satu pilihan", qType: "MULTIPLE_CHOICE", option_0: "a" })
    check("+ Buat Pertanyaan: pilihan ganda → ujian QUESTION dengan tepat 1 soal & terbit; pilihan kurang → ditolak", r?.ok && qm?.kind === "PERTANYAAN" && qe?.workType === "QUESTION" && qe.n === 1 && !!qe.publishedAt && !!rNoKey?.fieldErrors?.options, JSON.stringify([r, qe, rNoKey]))
    const quiz = await one(`select id, title from exams where title='E2E Kuis Struktur Data'`)
    r = await post(rina, "TUGAS_KUIS", { examId: quiz.id, publish: "on" })
    const km = await one(`select id, title, kind from materials where "groupId"=$1 and "examId"=$2`, [cls.id, quiz.id])
    const [rKDup, rKNotQuiz] = [await post(rina, "TUGAS_KUIS", { examId: quiz.id }), await post(rina, "TUGAS_KUIS", { examId: tk.id })]
    check("+ Buat Tugas Kuis: tautkan ujian CBT (judul kosong → judul ujian); tautan ganda & bukan kuis → ditolak", r?.ok && km?.kind === "TUGAS_KUIS" && km.title === quiz.title && rKDup?.ok === false && !!rKNotQuiz?.fieldErrors?.examId, JSON.stringify([r, km, rKDup, rKNotQuiz]))
    r = await act(rina, KP, MT, "deleteMaterial", [cls.id, km.id])
    check("Hapus postingan Tugas Kuis → ujian CBT tetap ada & tetap ditujukan ke kelas", r?.ok && !!(await one(`select 1 from exam_groups where "examId"=$1 and "groupId"=$2`, [quiz.id, cls.id])), JSON.stringify(r))
    r = await act(rina, KP, MT, "deleteMaterial", [cls.id, qm.id])
    check("Hapus Pertanyaan yang belum dijawab → ujiannya ikut terhapus", r?.ok && !(await one(`select 1 from exams where id=$1`, [qm.examId])), JSON.stringify(r))
    r = await act(rina, KP, MT, "deleteMaterial", [cls.id, tkMat.id])
    check("Hapus postingan Tugas yang sudah dinilai → Tugas & nilainya tetap ada", r?.ok && !!(await one(`select 1 from attempts where "examId"=$1 and status='GRADED'`, [tk.id])), JSON.stringify(r))


    // ---------- Ruang ajar + posting ke beberapa kelas (salinan per kelas, ala Google Classroom) ----------
    const uid = async (u) => (await one(`select id from users where username=$1`, [u])).id
    const rinaUidRA = await uid("dosen.rina"), budiUid2 = await uid("dosen.budi")
    const mkClass = async (jar, name) => { await act(jar, "/kelas", KL, "createClass", [PREV, form({ name, subjectId: "", term: "", joinPolicy: "AUTO" })]); return one(`select id from groups where name=$1`, [name]) }
    const [raA, raB, raC] = [await mkClass(rina, "E2E RA Kelas A"), await mkClass(rina, "E2E RA Kelas B"), await mkClass(rina, "E2E RA Kelas C")]
    const raBudi = await mkClass(budi, "E2E RA Kelas Budi")
    const enroll = (gid, u) => pg.query(`insert into group_members ("groupId","userId",role,status) values ($1,(select id from users where username=$2),'STUDENT','ACTIVE') on conflict do nothing`, [gid, u])
    await enroll(raA.id, "2401001"); await enroll(raB.id, "2401005")
    const copiesOf = async (title) => all(`select m.id mid, m."groupId", m."topicId", m."examId", e."subjectId", e."dueAt", e."workType", (select array_agg(eg."groupId") from exam_groups eg where eg."examId"=e.id) gids from materials m left join exams e on e.id=m."examId" where m.title=$1 and m."groupId" in ($2,$3,$4,$5) order by m."groupId"`, [title, raA.id, raB.id, raC.id, raBudi.id])
    const RT = "E2E RA Tugas Laporan"
    r = await post(rina, "TUGAS", { title: RT, content: "E2E kumpulkan laporan", maxPoints: "50", files: [pdf("rubrik-ra.pdf")], topicId: "__new__", newTopic: "E2E Minggu 1", targetGroupId: [raB.id, raC.id, raBudi.id], publish: "on" }, raA.id)
    const rtCopies = await copiesOf(RT)
    const space = await one(`select id, "isPersonalSpace", "ownerId", code from subjects where "ownerId"=$1`, [rinaUidRA])
    check("Ruang ajar: kelas TANPA mata uji bisa membuat Tugas; ruang ajar pembuat dibuat otomatis", r?.ok && space?.isPersonalSpace === true && /^RA-/.test(space.code) && rtCopies.length > 0 && rtCopies.every((c) => c.subjectId === space.id), JSON.stringify([r, space, rtCopies]))
    check("Posting ke beberapa kelas: 3 salinan terpisah (Exam & pengumpulan sendiri, tiap Exam hanya ditujukan ke kelasnya); kelas pengajar lain diabaikan", rtCopies.length === 3 && new Set(rtCopies.map((c) => c.examId)).size === 3 && rtCopies.every((c) => c.gids.length === 1 && c.gids[0] === c.groupId) && !rtCopies.some((c) => c.groupId === raBudi.id), JSON.stringify(rtCopies))
    const rtKeys = (await all(`select distinct a."storageKey" from material_attachments a where a."materialId" = any($1)`, [rtCopies.map((c) => c.mid)])).map((x) => x.storageKey)
    check("Posting ke beberapa kelas: lampiran diunggah SEKALI (semua salinan menunjuk berkas yang sama); topik dibuat per kelas menurut nama", rtKeys.length === 1 && fileOnDisk(rtKeys[0]) && (await one(`select count(*)::int n from material_topics where name='E2E Minggu 1' and "groupId" in ($1,$2,$3)`, [raA.id, raB.id, raC.id])).n === 3 && rtCopies.every((c) => !!c.topicId), JSON.stringify(rtKeys))
    const [cA, cB, cC] = [raA, raB, raC].map((g) => rtCopies.find((c) => c.groupId === g.id))
    r = await act(rina, `/kelas/${raA.id}?tab=materi`, MT, "updatePost", [raA.id, cA.mid, PREV, form({ title: RT, content: "E2E kumpulkan laporan", maxPoints: "50", dueAt: wib(Date.now() + 2 * 86400_000), topicId: cA.topicId, keepAttachment: (await attsOf(cA.mid)).map((x) => x.id) })])
    const [dA, dB] = [await one(`select "dueAt" from exams where id=$1`, [cA.examId]), await one(`select "dueAt" from exams where id=$1`, [cB.examId])]
    check("Tenggat per kelas: ubah tenggat Kelas A tidak mengubah Kelas B", r?.ok && !!dA.dueAt && dB.dueAt === null, JSON.stringify([r, dA, dB]))

    const RQ = "E2E RA Pertanyaan cepat"
    r = await post(rina, "PERTANYAAN", { title: RQ, qType: "ESSAY", maxPoints: "5", targetGroupId: [raB.id], publish: "on" }, raA.id)
    const rqCopies = await copiesOf(RQ)
    const rqN = await all(`select count(*)::int n from exam_questions where "examId" = any($1) group by "examId"`, [rqCopies.map((c) => c.examId)])
    check("Pertanyaan ke 2 kelas: 2 ujian QUESTION di ruang ajar, masing-masing tepat 1 soal", r?.ok && rqCopies.length === 2 && rqCopies.every((c) => c.workType === "QUESTION" && c.subjectId === space.id) && rqN.length === 2 && rqN.every((x) => x.n === 1), JSON.stringify([r, rqCopies, rqN]))
    const quizRA = await one(`select id from exams where title='E2E Kuis Struktur Data'`)
    r = await post(rina, "TUGAS_KUIS", { examId: quizRA.id, targetGroupId: [raB.id] }, raA.id)
    const kq = await all(`select "groupId" from materials where "examId"=$1 and "groupId" in ($2,$3)`, [quizRA.id, raA.id, raB.id])
    const rKq = await post(rina, "TUGAS_KUIS", { examId: quizRA.id, targetGroupId: [raC.id] }, raA.id)
    check("Tugas Kuis ke 2 kelas: ujian CBT yang SAMA ditautkan ke keduanya; sudah tertaut di salah satu tujuan → ditolak utuh", r?.ok && kq.length === 2 && rKq?.ok === false && !(await one(`select 1 from materials where "examId"=$1 and "groupId"=$2`, [quizRA.id, raC.id])), JSON.stringify([r, kq, rKq]))

    // Mahasiswa: hanya salinan kelasnya
    await act(p1, T(cA.examId), AS, "saveAssignmentLink", [cA.examId, "https://example.com/e2e-ra-a"])
    await act(p1, T(cA.examId), AS, "submitAssignment", [cA.examId, ""])
    await act(p5, T(cB.examId), AS, "saveAssignmentLink", [cB.examId, "https://example.com/e2e-ra-b"])
    await act(p5, T(cB.examId), AS, "submitAssignment", [cB.examId, ""])
    const [attA, attB] = [await one(`select id, status from attempts where "examId"=$1`, [cA.examId]), await one(`select id, status from attempts where "examId"=$1`, [cB.examId])]
    const rCross = await act(p1, T(cB.examId), AS, "submitAssignment", [cB.examId, "x"])
    check("Mahasiswa: mengumpulkan di salinan kelasnya; salinan kelas lain tidak terlihat & tidak bisa dikumpulkan", attA?.status === "SUBMITTED" && attB?.status === "SUBMITTED" && rCross?.ok !== true && !(await html(p1, T(cB.examId))).includes("e2e-ra-b") && (await one(`select count(*)::int n from attempts where "examId"=$1`, [cB.examId])).n === 1, JSON.stringify([attA, attB, rCross]))

    // Co-teacher Kelas B: hanya Kelas B; akses hilang begitu dicabut
    await act(rina, `/kelas/${raB.id}`, KL, "addCoTeacher", [raB.id, PREV, form({ identifier: "dosen.budi" })])
    const [budiB, budiA] = [await html(budi, `/ujian-kelola/${cB.examId}`), await html(budi, `/ujian-kelola/${cA.examId}`)]
    check("Co-teacher Kelas B membuka Tugas Kelas B (label 'Ruang ajar · kelas'); salinan Kelas A tidak ditemukan", budiB.includes(RT) && budiB.includes("Ruang ajar · E2E RA Kelas B") && !budiA.includes(RT))
    const gB = await act(budi, `/ujian-kelola/${cB.examId}/koreksi/${attB.id}`, K, "gradeAssignment", [attB.id, PREV, form({ points: "45", feedback: "E2E ok" })])
    const gA = await act(budi, `/ujian-kelola/${cA.examId}/koreksi/${attA.id}`, K, "gradeAssignment", [attA.id, PREV, form({ points: "1", feedback: "E2E bocor" })])
    const [xA, xB] = [await get(budi, `/ujian-kelola/${cA.examId}/ekspor`), await get(budi, `/ujian-kelola/${cB.examId}/ekspor`)]
    check("Co-teacher Kelas B: menilai Kelas B berhasil; menilai & mengekspor Kelas A → ditolak", gB?.ok && gA?.ok !== true && (await one(`select status from attempts where id=$1`, [attA.id])).status === "SUBMITTED" && xA.status === 404 && xB.status === 200, JSON.stringify([gB, gA, xA.status, xB.status]))
    check("Kelola Ujian co-teacher: hanya salinan Kelas B", ((h) => h.includes("Ruang ajar · E2E RA Kelas B") && !h.includes("Ruang ajar · E2E RA Kelas A"))(await html(budi, "/ujian-kelola")))
    // Gunakan kembali oleh co-teacher ke kelasnya sendiri → masuk ruang ajar PENYALIN
    r = await act(budi, `/kelas/${raBudi.id}?tab=materi`, MT, "reusePost", [raBudi.id, PREV, form({ sourceId: cB.mid })])
    const budiSpace = await one(`select id from subjects where "ownerId"=$1 and "isPersonalSpace"`, [budiUid2])
    const reusedRA = (await copiesOf(RT)).find((c) => c.groupId === raBudi.id)
    check("Gunakan kembali Tugas ruang ajar: salinan masuk ruang ajar penyalin & bisa dikelolanya", r?.ok && !!budiSpace && reusedRA?.subjectId === budiSpace.id && (await html(budi, `/ujian-kelola/${reusedRA.examId}`)).includes(RT), JSON.stringify([r, budiSpace, reusedRA]))
    await act(rina, `/kelas/${raB.id}`, KL, "removeCoTeacher", [raB.id, budiUid2])
    check("Co-teacher dicabut → Tugas Kelas B langsung tidak bisa dibuka/dinilai", !(await html(budi, `/ujian-kelola/${cB.examId}`)).includes(RT) && (await act(budi, `/ujian-kelola/${cB.examId}/koreksi/${attB.id}`, K, "gradeAssignment", [attB.id, PREV, form({ points: "2" })]))?.ok !== true)

    // ---------- Tahap 2: Bank soal saya (bank pribadi di ruang ajar) ----------
    let rb
    const bssOf = async (prompt) => one(`select id, "subjectId", type, options, "answerKey" from questions where prompt=$1`, [prompt])
    r = await act(rina, "/bank-soal?subject=saya", B, "createQuestion", ["saya", PREV, form({ type: "MULTIPLE_CHOICE", prompt: "E2E BSS Hasil 3 x 3 adalah ...", points: "2", option_0: "6", option_1: "9", correct: "1", difficulty: "1" })])
    const bMC = await bssOf("E2E BSS Hasil 3 x 3 adalah ...")
    await act(rina, "/bank-soal?subject=saya", B, "createQuestion", ["saya", PREV, form({ type: "SHORT_ANSWER", prompt: "E2E BSS Ibukota Jawa Barat?", points: "1", accepted: "Bandung\nbdg" })])
    const bSA = await bssOf("E2E BSS Ibukota Jawa Barat?")
    const longPrompt = "E2E BSS Esai panjang: " + "jelaskan konsep rekursi beserta contoh kasus dasar dan langkah rekursifnya. ".repeat(5).trim()
    await act(rina, "/bank-soal?subject=saya", B, "createQuestion", ["saya", PREV, form({ type: "ESSAY", prompt: longPrompt, points: "10" })])
    const bLong = await bssOf(longPrompt)
    check("Bank soal saya: tambah soal (PG/isian/esai) → masuk ruang ajar pemilik", r?.ok && [bMC, bSA, bLong].every((q) => q?.subjectId === space.id), JSON.stringify([r, bMC?.subjectId, space.id]))
    r = await act(rina, "/bank-soal/massal?subject=saya", B, "saveBulk", ["saya", [{ type: "BS", prompt: "E2E BSS Massal: bumi bulat.", options: [], key: "Benar", points: "1" }], null])
    const bBulk = await bssOf("E2E BSS Massal: bumi bulat.")
    rb = await act(rina, "/bank-soal/impor?subject=saya", B, "saveImported", ["saya", null, [{ ...previewed[0], prompt: "E2E BSS Impor: 2 + 2 = ..." }]])
    const bImp = await bssOf("E2E BSS Impor: 2 + 2 = ...")
    check("Bank soal saya: buat massal & impor ke \"saya\"", r?.ok && rb?.ok && bBulk?.subjectId === space.id && bImp?.subjectId === space.id, JSON.stringify([r, rb]))
    const [hRina, hBudi, hAdmin] = [await html(rina, "/bank-soal?subject=saya"), await html(budi, "/bank-soal?subject=saya"), await html(admin, `/bank-soal?subject=${space.id}`)]
    check("Bank soal saya tampil untuk pemilik; tidak terlihat dosen lain maupun Admin", hRina.includes("E2E BSS Ibukota") && !hBudi.includes("E2E BSS") && !hAdmin.includes("E2E BSS"))
    const denied = [
      await act(budi, "/bank-soal", B, "updateQuestion", [bMC.id, PREV, form({ type: "ESSAY", prompt: "E2E BSS dibajak", points: "1" })]),
      await act(admin, "/bank-soal", B, "updateQuestion", [bMC.id, PREV, form({ type: "ESSAY", prompt: "E2E BSS dibajak", points: "1" })]),
      await act(budi, "/bank-soal", B, "deleteQuestions", [[bMC.id]]),
      await act(admin, "/bank-soal", B, "deleteQuestions", [[bSA.id]]),
      await act(budi, "/bank-soal", B, "createQuestion", [space.id, PREV, form({ type: "ESSAY", prompt: "E2E BSS sisipan", points: "1" })]),
      await act(admin, "/bank-soal/massal", B, "saveBulk", [space.id, [{ type: "Esai", prompt: "E2E BSS sisipan admin", options: [], key: "", points: "1" }], null]),
    ]
    check("Bank pribadi: dosen lain & Admin tidak bisa mengubah/menghapus/menambah", denied.every((x) => x?.ok === false) && (await one(`select count(*)::int n from questions where "subjectId"=$1 and prompt like 'E2E BSS%'`, [space.id])).n === 5 && !(await one(`select 1 from questions where prompt like 'E2E BSS sisipan%' or prompt='E2E BSS dibajak'`)), JSON.stringify(denied))

    // + Buat → Pertanyaan dari Bank soal saya
    r = await post(rina, "PERTANYAAN", { bankId: bMC.id, publish: "on" }, raA.id)
    const pMC = await one(`select m.title, eq.type, eq.prompt, eq.options, eq."answerKey", eq.points, eq."sourceId" from materials m join exam_questions eq on eq."examId"=m."examId" where m."groupId"=$1 and m.title like 'E2E BSS Hasil 3%'`, [raA.id])
    check("Pertanyaan dari bank (PG): judul kosong → judul dari soal; soal disalin utuh dengan sourceId", r?.ok && pMC?.type === "MULTIPLE_CHOICE" && pMC.sourceId === bMC.id && JSON.stringify(pMC.answerKey) === JSON.stringify(bMC.answerKey) && JSON.stringify(pMC.options) === JSON.stringify(bMC.options) && pMC.points === 2, JSON.stringify([r, pMC]))
    r = await post(rina, "PERTANYAAN", { bankId: bSA.id, title: "E2E BSS Pertanyaan isian", maxPoints: "4" }, raA.id)
    const pSA = await one(`select eq.type, eq."answerKey", eq.points from materials m join exam_questions eq on eq."examId"=m."examId" where m.title='E2E BSS Pertanyaan isian'`)
    check("Pertanyaan dari bank (isian): kunci ikut, poin mengikuti form", r?.ok && pSA?.type === "SHORT_ANSWER" && pSA.answerKey?.accepted?.includes("Bandung") && pSA.points === 4, JSON.stringify([r, pSA]))
    const budiQ = await act(budi, "/bank-soal?subject=saya", B, "createQuestion", ["saya", PREV, form({ type: "ESSAY", prompt: "E2E BSS soal pribadi Budi", points: "1" })])
    const bBudi = await bssOf("E2E BSS soal pribadi Budi")
    r = await post(rina, "PERTANYAAN", { bankId: bBudi?.id ?? "x", title: "E2E BSS curi soal Budi" }, raA.id)
    check("Pertanyaan dari bank pribadi orang lain → ditolak", budiQ?.ok && bBudi?.subjectId === budiSpace.id && r?.ok === false && !!r.fieldErrors?.bankId && !(await one(`select 1 from materials where title='E2E BSS curi soal Budi'`)), JSON.stringify([budiQ, r]))

    // Soal bank > 150 karakter: judul dipotong, teks soal utuh; ubah tanpa ganti judul tidak memotong
    r = await post(rina, "PERTANYAAN", { bankId: bLong.id }, raA.id)
    const pLong = await one(`select m.id mid, m.title, m."topicId", m."examId", eq.prompt from materials m join exam_questions eq on eq."examId"=m."examId" where m."groupId"=$1 and eq."sourceId"=$2`, [raA.id, bLong.id])
    check("Pertanyaan dari soal panjang: judul ≤150, teks soal utuh", r?.ok && pLong?.title.length <= 150 && pLong.prompt === longPrompt, JSON.stringify([r, pLong?.title.length, pLong?.prompt?.length]))
    r = await act(rina, `/kelas/${raA.id}?tab=materi`, MT, "updatePost", [raA.id, pLong.mid, PREV, form({ title: pLong.title, content: "E2E BSS petunjuk baru", maxPoints: "10" })])
    const afterKeep = (await one(`select prompt from exam_questions where "examId"=$1`, [pLong.examId])).prompt
    rb = await act(rina, `/kelas/${raA.id}?tab=materi`, MT, "updatePost", [raA.id, pLong.mid, PREV, form({ title: "E2E BSS Judul esai diganti", content: "E2E BSS petunjuk baru", maxPoints: "10" })])
    const afterChange = (await one(`select prompt from exam_questions where "examId"=$1`, [pLong.examId])).prompt
    check("Ubah Pertanyaan: judul tetap → soal panjang utuh; judul diganti → soal ikut judul", r?.ok && afterKeep === longPrompt && rb?.ok && afterChange === "E2E BSS Judul esai diganti", JSON.stringify([r, rb, afterKeep?.length, afterChange]))

    // "Simpan juga ke Bank soal saya": satu soal bank, semua salinan kelas menunjuk ke sana
    r = await post(rina, "PERTANYAAN", { title: "E2E BSS Apa itu basis data?", qType: "ESSAY", maxPoints: "3", saveToBank: "on", targetGroupId: [raB.id] }, raA.id)
    const bankSaved = await all(`select id, "subjectId" from questions where prompt='E2E BSS Apa itu basis data?'`)
    const bankCopies = await all(`select m."groupId", m."examId", eq."sourceId" from materials m join exam_questions eq on eq."examId"=m."examId" where m.title='E2E BSS Apa itu basis data?'`)
    check("Simpan juga ke Bank soal saya: 1 soal bank, 2 salinan kelas ber-sourceId soal itu", r?.ok && bankSaved.length === 1 && bankSaved[0].subjectId === space.id && bankCopies.length === 2 && bankCopies.every((c) => c.sourceId === bankSaved[0].id), JSON.stringify([r, bankSaved, bankCopies]))

    // Tab Soal: batas 1 soal Pertanyaan, sumber "subject" ditolak untuk ruang ajar, "mine" untuk ujian biasa
    const qExam = bankCopies.find((c) => c.groupId === raA.id).examId
    r = await act(rina, `/ujian-kelola/${qExam}`, K, "addFromBank", [qExam, "mine", PREV, form({ bankId: [bSA.id] })])
    rb = await act(rina, `/ujian-kelola/${qExam}`, K, "addFromBank", [qExam, "subject", PREV, form({ count: "1" })])
    check("Pertanyaan tetap tepat 1 soal; ruang ajar tidak mengambil dari bank mata uji", r?.ok === false && /satu soal/.test(r.error) && rb?.ok === false && (await one(`select count(*)::int n from exam_questions where "examId"=$1`, [qExam])).n === 1, JSON.stringify([r, rb]))
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...examForm, title: "E2E BSS Kuis campuran", token: "" })])
    const mixExam = await one(`select id from exams where title='E2E BSS Kuis campuran'`)
    r = await act(rina, `/ujian-kelola/${mixExam.id}`, K, "addFromBank", [mixExam.id, "mine", PREV, form({ bankId: [bMC.id, bSA.id, bBudi.id] })])
    const mixQ = await all(`select "sourceId" from exam_questions where "examId"=$1`, [mixExam.id])
    check("Ujian mata uji: \"Dari Bank soal saya\" hanya mengambil soal milik sendiri", r?.ok && mixQ.length === 2 && mixQ.every((q) => [bMC.id, bSA.id].includes(q.sourceId)), JSON.stringify([r, mixQ]))
    // Celah lama: co-teacher tidak bisa mengambil dari bank ruang ajar pembuat pekerjaan
    r = await post(rina, "PERTANYAAN", { title: "E2E BSS Pertanyaan kelas B", qType: "ESSAY", targetGroupId: [raB.id] }, raA.id)
    const qB = (await all(`select m."examId" from materials m where m.title='E2E BSS Pertanyaan kelas B' and m."groupId"=$1`, [raB.id]))[0]
    await pg.query(`delete from exam_questions where "examId"=$1`, [qB.examId])
    await act(rina, `/kelas/${raB.id}`, KL, "addCoTeacher", [raB.id, PREV, form({ identifier: "dosen.budi" })])
    const coSubj = await act(budi, `/ujian-kelola/${qB.examId}`, K, "addFromBank", [qB.examId, "subject", PREV, form({ count: "1" })])
    const coMine = await act(budi, `/ujian-kelola/${qB.examId}`, K, "addFromBank", [qB.examId, "mine", PREV, form({ bankId: [bMC.id] })])
    const coOwn = await act(budi, `/ujian-kelola/${qB.examId}`, K, "addFromBank", [qB.examId, "mine", PREV, form({ bankId: [bBudi.id] })])
    const coQ = await all(`select "sourceId" from exam_questions where "examId"=$1`, [qB.examId])
    await act(rina, `/kelas/${raB.id}`, KL, "removeCoTeacher", [raB.id, budiUid2])
    check("Co-teacher: tidak bisa mengambil bank ruang ajar pembuat; hanya Bank soal saya miliknya sendiri", coSubj?.ok === false && coMine?.ok === false && coOwn?.ok && coQ.length === 1 && coQ[0].sourceId === bBudi.id, JSON.stringify([coSubj, coMine, coOwn, coQ]))

    // Ruang ajar tersembunyi dari daftar mata uji & form resmi
    const hidden = [await html(rina, "/mata-uji"), await html(admin, "/mata-uji"), await html(rina, "/ujian-kelola/baru"), await html(rina, "/kelas"), await html(rina, `/kelas/${raA.id}?tab=pengaturan`), await html(rina, "/bank-soal")]
    check("Ruang ajar tidak muncul di Mata Uji (dosen & admin), form ujian baru, form kelas, pengaturan kelas, Bank Soal", hidden.every((h) => !h.includes(space.code) && !h.includes("Ruang ajar — ")))
    check("Kelola Ujian pemilik: Tugas ruang ajar tampil berlabel kelas", (await html(rina, "/ujian-kelola")).includes("Ruang ajar · E2E RA Kelas A"))
    // Form Ubah ujian ruang ajar: mata uji, jenis, & kelas tujuan terkunci
    const editRA = await html(rina, `/ujian-kelola/${cA.examId}/ubah`)
    r = await act(rina, `/ujian-kelola/${cA.examId}/ubah`, K, "updateExam", [cA.examId, PREV, form({ subjectId: algo.id, title: RT, kind: "KUIS", workType: "QUIZ", durationMinutes: 30, maxAttempts: 1, questionsPerPage: 1, maxPoints: 50, openToAll: "on", groupId: [raB.id] })])
    const eA = await one(`select "subjectId", "workType", "openToAll", (select array_agg("groupId") from exam_groups where "examId"=exams.id) gids from exams where id=$1`, [cA.examId])
    check("Ubah ujian ruang ajar: form menampilkan label terkunci; kiriman mata uji/jenis/kelas/terbuka-semua diabaikan", editRA.includes("Ruang ajar · E2E RA Kelas A") && !editRA.includes(`value="${algo.id}"`) && eA.subjectId === space.id && eA.workType === "ASSIGNMENT" && eA.openToAll === false && eA.gids.join() === raA.id, JSON.stringify([r, eA]))
    const rMs = await act(rina, "/mata-uji", "mata-uji/actions", "setSubjectActive", [space.id, false]).catch(() => null)
    check("Ruang ajar tidak bisa diubah lewat menu Mata Uji", rMs?.ok !== true && (await one(`select "isActive" from subjects where id=$1`, [space.id])).isActive === true, JSON.stringify(rMs))


    // ---------- Fase 4: Sesi ujian publik (jalur umum) ----------
    const SS = "ujian-kelola/session-actions"
    const PUB = { subjectId: algo.id, title: "E2E Ujian Publik TPA", categoryId: "cat_tes", workType: "QUIZ", durationMinutes: 30, maxAttempts: 1, questionsPerPage: 1 }
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form(PUB)])
    const pub = await one(`select id from exams where title=$1`, [PUB.title])
    await act(rina, "/bank-soal/massal", B, "saveBulk", [algo.id, [qRaw("E2E Publik: 1 + 1 = 2?")], pub.id])
    r = await act(rina, `/ujian-kelola/${pub.id}`, K, "setExamPublished", [pub.id, true])
    check("Ujian tanpa kelas/sesi → tidak bisa terbit (sesi publik terhitung sebagai peserta)", r?.ok === false && /sesi publik/.test(r.error), JSON.stringify(r))
    r = await act(budi, `/ujian-kelola/${pub.id}`, SS, "createSession", [pub.id, PREV, form({ name: "E2E Liar" })])
    check("Pengajar lain membuat sesi di ujian orang → ditolak", r?.ok === false && !(await one(`select 1 from test_sessions where name='E2E Liar'`)), JSON.stringify(r))
    r = await act(rina, `/ujian-kelola/${pub.id}`, SS, "createSession", [pub.id, PREV, form({ name: "E2E Gelombang 1", opensAt: wib(Date.now() + 3600_000), capacity: "1" })])
    const ses = await one(`select id from test_sessions where name='E2E Gelombang 1'`)
    const scodeOf = async () => (await one(`select code from access_codes where "sessionId"=$1 and status='ACTIVE'`, [ses.id]))?.code
    let scode = await scodeOf()
    check("Sesi dibuat → kode 6 karakter (tanpa 0/O/1/I/L)", r?.ok && /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$/.test(scode ?? ""), JSON.stringify([r, scode]))

    const p6 = await login("2401006"), p8 = await login("2401008")
    r = await join(p6, scode)
    check("Kode sesi sebelum ujian diterbitkan → LOCKED", r?.error === "LOCKED" && /diterbitkan/.test(r.message), JSON.stringify(r))
    await act(rina, `/ujian-kelola/${pub.id}`, K, "setExamPublished", [pub.id, true])
    r = await join(p6, scode.toLowerCase())
    check("Kode sesi (huruf kecil) → masuk ruang tunggu, bukan halaman kelas", r?.ok && r.kind === "session" && r.href === `/sesi/${ses.id}` && !r.already, JSON.stringify(r))
    check("Gabung ulang ke sesi → idempoten", (await join(p6, scode))?.already === true)
    const lobbyWait = await html(p6, `/sesi/${ses.id}`)
    check("Ruang tunggu: hitung mundur, tanpa menu kelas; ujian muncul di Ujian Saya", lobbyWait.includes("Ujian dimulai dalam") && !lobbyWait.includes('href="/kelas"') && (await html(p6, "/ujian")).includes(PUB.title))
    check("Bukan peserta sesi: ruang tunggu & ujian tidak terlihat", !(await html(p8, `/sesi/${ses.id}`)).includes(PUB.title) && !(await html(p8, "/ujian")).includes(PUB.title))
    const lobbyApi = async (jar) => { const x = await get(jar, `/api/v1/sesi/${ses.id}/status`); return { http: x.status, cc: x.headers.get("cache-control"), ...(await x.json().catch(() => ({}))) } }
    let ls = await lobbyApi(p6)
    const lsGuest = await (await fetch(`${BASE}/api/v1/sesi/${ses.id}/status`)).status
    check("Status ruang tunggu (ringan): peserta menunggu → waiting + startsAt, no-store", ls.http === 200 && ls.state === "waiting" && typeof ls.startsAt === "number" && ls.startsAt > Date.now() && ls.cc === "no-store", JSON.stringify(ls))
    check("Status ruang tunggu: bukan peserta 404, pengajar 403, tanpa login 401", (await lobbyApi(p8)).http === 404 && (await lobbyApi(rina)).http === 403 && lsGuest === 401)
    r = await act(p6, T(pub.id), P, "startExam", [pub.id, PREV, form({})])
    check("Mulai sebelum sesi dibuka → ditolak di server", r?.ok === false && /belum dibuka/.test(r.error), JSON.stringify(r))
    r = await join(p8, scode)
    check("Kuota sesi 1 sudah terisi → FULL", r?.error === "FULL", JSON.stringify(r))

    r = await act(rina, `/ujian-kelola/${pub.id}`, SS, "updateSession", [ses.id, PREV, form({ name: "E2E Gelombang 1", opensAt: wib(Date.now() - 60_000), capacity: "" })])
    check("Ruang tunggu berubah menjadi tombol masuk saat sesi dibuka", r?.ok && (await html(p6, `/sesi/${ses.id}`)).includes("Masuk ruang ujian"), JSON.stringify(r))
    ls = await lobbyApi(p6)
    check("Status ruang tunggu mengikuti: sesi dibuka → open, startsAt null", ls.state === "open" && ls.startsAt === null, JSON.stringify(ls))
    r = await act(p6, T(pub.id), P, "startExam", [pub.id, PREV, form({})])
    check("Mulai saat sesi dibuka → percobaan tercatat dengan sesinya", r?.ok && (await one(`select "sessionId" from attempts where "examId"=$1`, [pub.id]))?.sessionId === ses.id, JSON.stringify(r))
    check("Kuota dilepas → peserta berikutnya bisa masuk", (await join(p8, scode))?.ok === true)

    await act(rina, `/ujian-kelola/${pub.id}`, SS, "setSessionActive", [ses.id, false])
    r = await act(p8, T(pub.id), P, "startExam", [pub.id, PREV, form({})])
    check("Sesi dihentikan pengawas → tidak bisa mulai & ruang tunggu memberi tahu", r?.ok === false && /dihentikan/.test(r.error) && (await html(p8, `/sesi/${ses.id}`)).includes("dihentikan"), JSON.stringify(r))
    check("Status ruang tunggu: dihentikan → stopped; yang sudah mulai → running", (await lobbyApi(p8)).state === "stopped" && (await lobbyApi(p6)).state === "running")
    await act(rina, `/ujian-kelola/${pub.id}`, SS, "setSessionActive", [ses.id, true])
    const p8Id = (await one(`select id from users where username='2401008'`)).id
    check("IDOR: pengajar lain mengeluarkan peserta sesi → ditolak", (await act(budi, `/ujian-kelola/${pub.id}`, SS, "removeSessionParticipant", [ses.id, p8Id]))?.ok === false)
    r = await act(rina, `/ujian-kelola/${pub.id}`, SS, "removeSessionParticipant", [ses.id, p8Id])
    check("Dikeluarkan dari sesi → ujian hilang & tidak bisa gabung lagi", r?.ok && !(await html(p8, "/ujian")).includes(PUB.title) && (await join(p8, scode))?.error === "REMOVED", JSON.stringify(r))

    const oldScode = scode
    await act(rina, `/ujian-kelola/${pub.id}`, SS, "rotateSessionCode", [ses.id])
    scode = await scodeOf()
    check("Ganti kode sesi → kode lama INVALID, peserta lama tetap terdaftar", scode !== oldScode && (await join(p6, oldScode))?.error === "INVALID" && (await join(p6, scode))?.already === true)
    const apiS = await fetch(`${BASE}/api/v1/join`, { method: "POST", headers: { cookie: p6.header, "content-type": "application/json" }, body: JSON.stringify({ code: scode }) })
    check("API /api/v1/join dengan kode sesi → 200 kind session", apiS.status === 200 && (await apiS.json()).kind === "session")
    await act(sa, "/admin/fitur", F, "setFeatureRole", ["sesi.gabung", "PESERTA", false])
    check("Fitur 'Bergabung ke Sesi Ujian Publik' dimatikan → FEATURE (kode kelas tidak terpengaruh)", (await join(p6, scode))?.error === "FEATURE")
    await act(sa, "/admin/fitur", F, "resetFeature", ["sesi.gabung"])
    const tabSesi = await html(rina, `/ujian-kelola/${pub.id}?tab=sesi`)
    check("Tab Sesi Publik pengajar: sesi, kode, & status peserta", tabSesi.includes("E2E Gelombang 1") && tabSesi.includes("Fajar Nugroho") && tabSesi.includes("Mengerjakan") && tabSesi.includes("Dikeluarkan"))
    // ---------- Fase 5: QR, co-teacher, daftar NIM, lampiran Tugas ----------
    const setPage = await html(rina, `/kelas/${cls.id}?tab=pengaturan`)
    check("QR kode kelas tampil (SVG data URL) + tombol unduh", setPage.includes("data:image/svg+xml;base64,") && setPage.includes("Unduh QR"))
    check("QR kode sesi tampil di tab Sesi Publik", (await html(rina, `/ujian-kelola/${pub.id}?tab=sesi`)).includes("data:image/svg+xml;base64,"))

    r = await act(budi, `/kelas/${cls.id}`, KL, "addCoTeacher", [cls.id, PREV, form({ identifier: "dosen.budi" })])
    check("Bukan pemilik menambah co-teacher → ditolak", r?.ok === false, JSON.stringify(r))
    r = await act(rina, `/kelas/${cls.id}`, KL, "addCoTeacher", [cls.id, PREV, form({ identifier: "2401001" })])
    check("Peserta tidak bisa dijadikan co-teacher", r?.ok === false && !!r.fieldErrors?.identifier, JSON.stringify(r))
    r = await act(rina, `/kelas/${cls.id}`, KL, "addCoTeacher", [cls.id, PREV, form({ identifier: "BUDI@smarttest.local" })])
    check("Pemilik menambah co-teacher (email, tidak peka huruf besar) → co-teacher bisa membuka & mengelola kelas", r?.ok && (await html(budi, `/kelas/${cls.id}`)).includes(CLS.name) && (await act(budi, `/kelas/${cls.id}`, KL, "setClassCodeEnabled", [cls.id, true]))?.ok !== undefined, JSON.stringify(r))
    check("Co-teacher tidak bisa menambah pengajar lain", (await act(budi, `/kelas/${cls.id}`, KL, "addCoTeacher", [cls.id, PREV, form({ identifier: "admin" })]))?.ok === false)
    check("Mahasiswa melihat co-teacher di daftar pengajar", (await html(p1, `/kelas/${cls.id}?tab=anggota`)).includes("Budi Hartono"))
    const budiId = (await one(`select id from users where username='dosen.budi'`)).id
    r = await act(rina, `/kelas/${cls.id}`, KL, "removeCoTeacher", [cls.id, budiId])
    check("Cabut co-teacher → akses hilang", r?.ok && !(await html(budi, `/kelas/${cls.id}`)).includes(CLS.name), JSON.stringify(r))

    r = await act(rina, `/kelas/${cls.id}`, KL, "saveRoster", [cls.id, PREV, form({ roster: "NIM, Nama\n2401001, Andi\nBAD NIM!!" })])
    check("Daftar NIM berisi baris tidak valid → ditolak", r?.ok === false && !!r.fieldErrors?.roster, JSON.stringify(r))
    r = await act(rina, `/kelas/${cls.id}`, KL, "saveRoster", [cls.id, PREV, form({ roster: "NIM\tNama\n2401001\tAndi Pratama\n2401004\tDimas Saputra", rosterOnly: "on" })])
    const clsR = await one(`select "rosterOnly", "requireStudentId", (select count(*)::int from class_rosters where "groupId"=$1) n from groups where id=$1`, [cls.id])
    check("Simpan daftar NIM (salinan Excel) + hanya NIM terdaftar", r?.ok && clsR.rosterOnly && clsR.requireStudentId && clsR.n === 2, JSON.stringify([r, clsR]))
    const ccode = await codeOf(cls.id)
    r = await join(p6, ccode)
    check("NIM di luar daftar → NOT_ON_ROSTER", r?.error === "NOT_ON_ROSTER" && /2401006/.test(r.message), JSON.stringify(r))
    const apiR = await fetch(`${BASE}/api/v1/join`, { method: "POST", headers: { cookie: p6.header, "content-type": "application/json" }, body: JSON.stringify({ code: ccode }) })
    check("API: NIM di luar daftar → 403", apiR.status === 403)
    const p4 = await login("2401004")
    r = await join(p4, ccode)
    check("NIM terdaftar → boleh bergabung", r?.ok === true, JSON.stringify(r))
    check("Kartu daftar NIM: anggota di luar daftar terdeteksi", (await html(rina, `/kelas/${cls.id}?tab=pengaturan`)).includes("anggota di luar daftar"))
    await act(rina, `/kelas/${cls.id}`, KL, "saveRoster", [cls.id, PREV, form({ roster: "" })])
    check("Kosongkan daftar → syarat daftar NIM nonaktif", (await one(`select "rosterOnly" from groups where id=$1`, [cls.id])).rosterOnly === false)

    const AT = "ujian-kelola/attachment-actions"
    const upAtt = (jar, examId, name, content) => act(jar, `/ujian-kelola/${examId}`, AT, "uploadExamAttachment", [examId, PREV, form({ file: new File([content], name) })])
    check("Lampiran HTML menyamar .pdf → ditolak; pengajar lain → ditolak", (await upAtt(rina, tg.id, "panduan.pdf", "<html>x</html>"))?.ok === false && (await upAtt(budi, tg.id, "panduan.pdf", PDF))?.ok === false)
    r = await upAtt(rina, tg.id, "Panduan Laporan.pdf", PDF)
    const att = await one(`select id, "storageKey" from exam_attachments where "examId"=$1`, [tg.id])
    check("Pengajar melampirkan panduan → tersimpan di uploads/attachments", r?.ok && !!att && att.storageKey.startsWith(`attachments/${tg.id}/`) && fs.existsSync(`${ROOT}/uploads/${att.storageKey}`), JSON.stringify(r))
    check("Mahasiswa melihat lampiran di halaman Tugas", (await html(p5, `/ujian/${tg.id}`)).includes("Panduan Laporan.pdf"))
    const dla = (jar) => fetch(`${BASE}/lampiran/${att.id}`, { headers: { cookie: jar?.header ?? "" }, redirect: "manual" })
    const [aStu, aOwn, aOther, aAnon] = await Promise.all([dla(p5), dla(rina), dla(budi), dla(null)])
    check("Izin unduh lampiran: peserta 200 · pengajar ujian 200 · pengajar lain 404 · tanpa login 401; selalu attachment + sandbox", aStu.status === 200 && aOwn.status === 200 && aOther.status === 404 && aAnon.status === 401 && /^attachment;/.test(aStu.headers.get("content-disposition")) && /sandbox/.test(aStu.headers.get("content-security-policy")), [aStu.status, aOwn.status, aOther.status, aAnon.status].join())
    r = await act(rina, `/ujian-kelola/${tg.id}`, AT, "removeExamAttachment", [tg.id, att.id])
    check("Hapus lampiran → hilang dari DB & disk", r?.ok && !(await one(`select 1 from exam_attachments where id=$1`, [att.id])) && !fs.existsSync(`${ROOT}/uploads/${att.storageKey}`), JSON.stringify(r))
    await act(rina, "/ujian-kelola/baru", K, "createExam", [PREV, form({ ...TG, title: "E2E Hapus Lampiran", maxPoints: 10 })])
    const delEx = await one(`select id from exams where title='E2E Hapus Lampiran'`)
    await upAtt(rina, delEx.id, "data.pdf", PDF)
    const delKey = (await one(`select "storageKey" from exam_attachments where "examId"=$1`, [delEx.id])).storageKey
    r = await act(rina, `/ujian-kelola/${delEx.id}`, K, "deleteExam", [delEx.id])
    check("Hapus ujian → berkas lampirannya ikut dibersihkan dari disk", r?.ok && !fs.existsSync(`${ROOT}/uploads/${delKey}`), JSON.stringify(r))
  } finally {
    if (authBefore !== undefined) {
      await act(sa, "/admin/fitur", F, "resetFeature", ["kelas.gabung"])
      await act(sa, "/admin/fitur", F, "resetFeature", ["sesi.gabung"])
      await act(sa, "/admin/fitur", F, "setAuthSetting", ["registrationOpen", authBefore?.registrationOpen ?? true])
      if (!authBefore) await pg.query(`delete from site_settings where key='auth'`) // nilai = bawaan, cache tetap konsisten
    }
    await pg.query(`delete from users where username like 'e2egen%'`)
    if (siteTouched) {
      await act(sa, "/admin/situs", S, "resetTheme", [])
      for (const kind of ["LOGO_LIGHT", "LOGO_DARK", "FAVICON"]) await act(sa, "/admin/situs", S, "deleteBrandAsset", [kind])
      await act(sa, "/admin/situs", S, "saveTexts", [Object.fromEntries((await all(`select key from content_texts`)).map((x) => [x.key, ""]))])
    }
    if (savedFeatures) {
      for (const key of ["bank-soal.impor", "admin.kelompok", "ujian.mulai"]) await act(sa, "/admin/fitur", F, "resetFeature", [key])
      for (const a of savedFeatures.access) await act(sa, "/admin/fitur", F, "setFeatureRole", [a.featureKey, a.role, a.enabled])
      for (const f of savedFeatures.features) if (!f.enabled) await act(sa, "/admin/fitur", F, "setFeatureGlobal", [f.key, false])
    }
    for (const f of await all(`select a."storageKey" from material_attachments a join materials m on m.id=a."materialId" join groups g on g.id=m."groupId" where g.name like 'E2E%' and a."storageKey" is not null`)) fs.rmSync(`${ROOT}/uploads/${f.storageKey}`, { force: true })
    await pg.query(`delete from groups where name like 'E2E%'`)
    for (const f of await all(`select sf."storageKey" from submission_files sf join attempts a on a.id=sf."attemptId" join exams e on e.id=a."examId" where e.title like 'E2E%'`)) fs.rmSync(`${ROOT}/uploads/${f.storageKey}`, { force: true })
    for (const f of await all(`select a."storageKey" from exam_attachments a join exams e on e.id=a."examId" where e.title like 'E2E%'`)) fs.rmSync(`${ROOT}/uploads/${f.storageKey}`, { force: true })
    await pg.query(`delete from exams where title like 'E2E%'`)
    await pg.query(`delete from subjects s where s."isPersonalSpace" and s."ownerId" in (select id from users where username in ('dosen.rina','dosen.budi')) and not exists (select 1 from exams e where e."subjectId"=s.id)`)
    await pg.query(`delete from questions where prompt like 'E2E%'`)
    await pg.query(`delete from exam_categories where name like 'E2E%'`)
    await pg.query(`delete from group_members where "groupId"=$1 and "userId"=(select id from users where username='2401005')`, [ifa.id])
    await pg.query(`delete from users where email like 'e2e.%'`)
    await pg.end()
  }
  console.log(`\n${pass} lulus, ${fail} gagal`)
  if (fail) process.exit(1)
})()
