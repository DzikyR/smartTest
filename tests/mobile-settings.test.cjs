// Uji pengaturan aplikasi mobile dari Super Admin (Kontrol Fitur → Aplikasi mobile):
// force update, mode perawatan, dan kredensial Firebase (FCM) terenkripsi.
// Prasyarat sama dengan e2e.test.cjs (server :3123 dengan DB uji). Mengubah site_settings
// key 'mobile' & 'mobile_fcm'; keduanya dihapus di awal dan akhir.
const ROOT = require("node:path").resolve(__dirname, "..")
const fs = require("node:fs")
require(`${ROOT}/node_modules/dotenv`).config({ path: `${ROOT}/.env`, quiet: true })
const { encodeReply } = require(`${ROOT}/node_modules/next/dist/compiled/react-server-dom-webpack/client.node.js`)
const { Client } = require(`${ROOT}/node_modules/pg`)
const manifest = require(`${ROOT}/.next/server/server-reference-manifest.json`).node
const BASE = process.env.TEST_BASE ?? "http://localhost:3123"
const API = `${BASE}/api/v1/mobile`

const pw = Object.fromEntries(fs.readFileSync(`${ROOT}/.akun-demo.txt`, "utf8").split("\n").slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/).slice(1)))
let pass = 0, fail = 0
const check = (n, ok, x = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${x && !ok ? "  — " + String(x).slice(0, 400) : ""}`) }
class Jar { c = new Map(); add(r) { for (const s of r.headers.getSetCookie()) { const [kv] = s.split(";"); const i = kv.indexOf("="); this.c.set(kv.slice(0, i), kv.slice(i + 1)) } } get header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join("; ") } }
async function login(identifier, password = pw[identifier]) {
  const jar = new Jar(); const r1 = await fetch(`${BASE}/api/auth/csrf`); jar.add(r1); const { csrfToken } = await r1.json()
  jar.add(await fetch(`${BASE}/api/auth/callback/credentials`, { method: "POST", redirect: "manual", headers: { cookie: jar.header, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrfToken, identifier, password }) }))
  return jar
}
const id = (n, f) => { const e = Object.entries(manifest).find(([, v]) => v.exportedName === n && v.filename.includes(f)); if (!e) throw new Error(`action ${n} ${f}?`); return e[0] }
const form = (o) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.append(k, v instanceof Blob ? v : String(v)); return fd }
const PREV = { ok: false, error: "" }
async function act(jar, name, args) {
  const body = await encodeReply(args)
  const res = await fetch(`${BASE}/admin/fitur`, { method: "POST", redirect: "manual", headers: { cookie: jar.header, origin: BASE, "next-action": id(name, "admin/fitur/actions"), ...(typeof body === "string" ? { "content-type": "text/plain;charset=UTF-8" } : {}) }, body })
  let result; for (const l of (await res.text()).split("\n")) { const m = l.match(/^[0-9a-f]+:(.*)$/); if (m) try { const v = JSON.parse(m[1]); if (v && typeof v.ok === "boolean") result = v } catch {} }
  return result
}
const file = (text, name = "sa.json") => new File([text], name, { type: "application/json" })
const DEVICE = `e2emset-${crypto.randomUUID()}`
const mcall = (method, path, { token, version = "1.0.0", body } = {}) =>
  fetch(`${API}${path}`, {
    method,
    headers: { "x-device-id": DEVICE, "x-platform": "android", "x-app-version": version, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body && JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }))

const PRIVATE = "-----BEGIN PRIVATE KEY-----\nbukan-kunci-asli-e2e\n-----END PRIVATE KEY-----\n"
const SA = JSON.stringify({ type: "service_account", project_id: "e2e-smarttest", private_key_id: "x", private_key: PRIVATE, client_email: "fcm-e2e@e2e-smarttest.iam.gserviceaccount.com" })

;(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect()
  const one = async (q, p = []) => (await pg.query(q, p)).rows[0]
  const clean = () => pg.query(`delete from site_settings where key in ('mobile','mobile_fcm')`)
  try {
    await clean()
    const sa = await login("superadmin"), admin = await login("admin")
    const save = (jar, o) => act(jar, "saveMobileSettings", [PREV, form(o)])

    // ---------- Pengaturan versi & perawatan ----------
    let r = await save(admin, { minVersion: "9.0.0" })
    check("Admin (bukan Super Admin) menyimpan pengaturan mobile → ditolak", r?.ok !== true && !(await one(`select 1 from site_settings where key='mobile'`)), JSON.stringify(r))
    r = await save(sa, { minVersion: "satu", latestVersion: "1.0.0", androidUrl: "javascript:alert(1)", iosUrl: "", message: "" })
    check("Versi & tautan tidak sah → ditolak per field", r?.ok === false && !!r.fieldErrors?.minVersion && !!r.fieldErrors?.androidUrl && !r.fieldErrors?.iosUrl, JSON.stringify(r))
    r = await save(sa, { minVersion: "2.0.0", latestVersion: "1.5.0" })
    check("Versi terbaru < versi minimum → ditolak", r?.ok === false && !!r.fieldErrors?.latestVersion, JSON.stringify(r))

    const ml = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-device-id": DEVICE, "x-platform": "android", "x-app-version": "1.0.0" }, body: JSON.stringify({ identifier: "2401001", password: pw["2401001"] }) }).then((x) => x.json())
    const token = ml.accessToken
    check("Peserta login aplikasi (sebelum pengaturan diubah)", !!token, JSON.stringify(ml).slice(0, 200))

    r = await save(sa, { minVersion: "1.2.0", latestVersion: "1.3.0", androidUrl: "https://play.google.com/store/apps/details?id=id.smarttest", iosUrl: "", message: "" })
    const row = await one(`select value from site_settings where key='mobile'`)
    check("Super Admin menyimpan → site_settings 'mobile' & log audit", r?.ok && row?.value?.minVersion === "1.2.0" && row.value.iosUrl === null && !!(await one(`select 1 from audit_logs where action='MOBILE_SETTINGS_CHANGED'`)), JSON.stringify([r, row]))
    let c = await mcall("GET", "/config")
    check("GET /config langsung memakai nilai baru (tanpa restart)", c.data?.minVersion === "1.2.0" && c.data.latestVersion === "1.3.0" && c.data.storeUrl?.android?.includes("id.smarttest") && c.data.maintenance === false, JSON.stringify(c.data))
    c = await mcall("GET", "/me", { token, version: "1.1.9" })
    check("Aplikasi di bawah versi minimum → 426 UPGRADE_REQUIRED + tautan toko", c.status === 426 && c.data?.error === "UPGRADE_REQUIRED" && c.data.minVersion === "1.2.0" && !!c.data.storeUrl?.android, JSON.stringify(c))
    c = await mcall("GET", "/me", { token, version: "1.2.0" })
    check("Aplikasi versi minimum → dilayani", c.status === 200, JSON.stringify(c).slice(0, 200))

    r = await save(sa, { minVersion: "", latestVersion: "", androidUrl: "", iosUrl: "", maintenance: "on", message: "Perawatan e2e sampai 14.00" })
    c = await mcall("GET", "/me", { token })
    const cfg = await mcall("GET", "/config")
    check("Mode perawatan → 503 MAINTENANCE dengan pesan admin; /config tetap terbuka", r?.ok && c.status === 503 && c.data?.error === "MAINTENANCE" && c.data.message === "Perawatan e2e sampai 14.00" && cfg.status === 200 && cfg.data.maintenance === true, JSON.stringify([r, c, cfg.data]))
    check("Mode perawatan: perubahan dicatat WARNING", !!(await one(`select 1 from audit_logs where action='MOBILE_SETTINGS_CHANGED' and severity='WARNING' order by "createdAt" desc limit 1`)))
    r = await save(sa, {})
    c = await mcall("GET", "/me", { token })
    check("Semua dikosongkan → perawatan mati, tanpa paksaan versi", r?.ok && c.status === 200, JSON.stringify([r, c.status]))

    let page = await (await fetch(`${BASE}/admin/fitur`, { headers: { cookie: sa.header } })).text()
    check("Halaman Kontrol Fitur: kartu Aplikasi mobile & status notifikasi nonaktif", page.includes("Aplikasi mobile") && page.includes("Notifikasi push") && page.includes("Nonaktif"))

    // ---------- Kredensial Firebase ----------
    const up = (jar, f) => act(jar, "saveFcmCredentials", [PREV, form(f ? { credentials: f } : {})])
    r = await up(admin, file(SA))
    check("Admin mengunggah kredensial FCM → ditolak", r?.ok !== true && !(await one(`select 1 from site_settings where key='mobile_fcm'`)), JSON.stringify(r))
    r = await up(sa)
    const rJunk = await up(sa, file("{bukan json"))
    const rType = await up(sa, file(JSON.stringify({ ...JSON.parse(SA), type: "authorized_user" })))
    check("Tanpa berkas / bukan JSON / bukan service account → ditolak", r?.ok === false && rJunk?.ok === false && /JSON/.test(rJunk.fieldErrors?.credentials) && rType?.ok === false && /service account/.test(rType.fieldErrors?.credentials), JSON.stringify([r, rJunk, rType]))
    r = await up(sa, file(SA))
    const stored = await one(`select value::text as v from site_settings where key='mobile_fcm'`)
    check("Super Admin mengunggah → tersimpan terenkripsi (kunci privat tidak terbaca di DB)", r?.ok && !!stored && stored.v.includes("e2e-smarttest") && !stored.v.includes("PRIVATE KEY") && !stored.v.includes("bukan-kunci-asli"), JSON.stringify([r, stored]))
    check("Unggah kredensial dicatat di audit tanpa isi rahasia", !!(await one(`select 1 from audit_logs where action='FCM_CREDENTIALS_CHANGED' and severity='WARNING' and metadata::text not like '%PRIVATE%'`)))
    page = await (await fetch(`${BASE}/admin/fitur`, { headers: { cookie: sa.header } })).text()
    check("Halaman menampilkan proyek & email akun layanan, bukan kunci privat", page.includes("e2e-smarttest") && page.includes("fcm-e2e@e2e-smarttest.iam.gserviceaccount.com") && page.includes("Aktif") && !page.includes("bukan-kunci-asli"))

    r = await act(sa, "testFcmCredentials", [])
    check("Uji koneksi dengan kunci palsu → gagal dengan alasan (tidak crash)", r?.ok === false && /Firebase menolak/.test(r.error), JSON.stringify(r))
    c = await mcall("POST", "/devices", { token, body: { fcmToken: `e2e-fcm-token-${"x".repeat(30)}` } })
    check("Kredensial ditolak Firebase: pendaftaran token perangkat tetap 200 (enabled false)", c.status === 200 && c.data?.enabled === false, JSON.stringify(c))

    r = await act(admin, "removeFcmCredentials", [])
    check("Admin menghapus kredensial → ditolak", r?.ok !== true && !!(await one(`select 1 from site_settings where key='mobile_fcm'`)), JSON.stringify(r))
    r = await act(sa, "removeFcmCredentials", [])
    page = await (await fetch(`${BASE}/admin/fitur`, { headers: { cookie: sa.header } })).text()
    check("Super Admin menghapus kredensial → hilang dari DB & halaman", r?.ok && !(await one(`select 1 from site_settings where key='mobile_fcm'`)) && !page.includes("e2e-smarttest"), JSON.stringify(r))
  } catch (e) {
    fail++
    console.log("ERROR", e)
  } finally {
    await clean()
    await pg.query(`delete from mobile_devices where "deviceId"=$1`, [DEVICE])
    await pg.query(`delete from mobile_refresh_tokens where "deviceId"=$1`, [DEVICE]).catch(() => {})
    await pg.end()
    console.log(`\n${pass} lulus, ${fail} gagal`)
    process.exit(fail ? 1 : 0)
  }
})()
