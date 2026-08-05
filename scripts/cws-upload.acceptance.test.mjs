#!/usr/bin/env node
// Приёмочные тесты для загрузки пакета в черновик Chrome Web Store.
//
//   node --test scripts/cws-upload.acceptance.test.mjs
//
// Написаны по критериям приёмки (batch-journal, пункт 1) и по docs/DELIVERY.md §6, БЕЗ
// чтения реализации `scripts/cws-upload.mjs` и без чтения тестов её автора. Это не
// формальность: автор тестов, который прочитал реализацию, пишет тесты формы этой
// реализации — они зелёные и слепы ровно к тому случаю, который реализация упустила.
//
// Отсюда стиль: почти всё проверяется через `run()` — на входе поддельные fetch, sleep,
// папка со сборками и приёмник вывода, на выходе код возврата и то, что увидел человек.
// Ни один тест не смотрит внутрь модуля.
//
// Слово, которого в репозитории быть не должно (ресурс публикации), СОБИРАЕТСЯ из кусков
// в `PUBLISH_NEEDLE` — этот файл сам попадает под собственную же проверку, и написанное
// целиком слово сделало бы её вечно красной. Тот же приём, что в `journal-local-ids.test.mjs`.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

import { run } from './cws-upload.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// ── стенд ────────────────────────────────────────────────────────────────────────────

const GOOD_ENV = Object.freeze({
  CWS_CLIENT_ID: 'client-abc.apps.googleusercontent.com',
  CWS_CLIENT_SECRET: 'secret-xyz',
  CWS_REFRESH_TOKEN: 'refresh-123',
  CWS_ITEM_ID: 'aaaabbbbccccddddeeeeffffgggghhhh',
})

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const UPLOAD_HOST = 'https://chromewebstore.googleapis.com/upload/v2/publishers/'
const STATUS_HOST = 'https://chromewebstore.googleapis.com/v2/publishers/'

const dirs = []
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'cws-acc-'))
  dirs.push(d)
  return d
}
process.on('exit', () => {
  for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }) } catch {} }
})

// ── настоящий zip, собранный здесь же ────────────────────────────────────────────────
//
// Загрузчик ОТКРЫВАЕТ архив и смотрит, к какому бэкенду просится расширение, — иначе в
// магазин может уехать отладочная сборка: `wxt zip` называет отладочный и релизный архив
// одинаково, по имени их не различить. Значит и стенду мало «файла с расширением .zip»:
// нужен архив, который правда читается.
//
// Упаковщик здесь свой, а не взятый у автора реализации: если стенд и реализация делят
// один код, проверка перестаёт быть независимой ровно там, где это важнее всего. Формат
// простой — метод «без сжатия», локальные заголовки, центральный каталог, EOCD.

const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()

function crc32(buf) {
  let c = -1
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function makeZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const crc = crc32(data)

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0, 6)
    lh.writeUInt16LE(0, 8) // без сжатия
    lh.writeUInt16LE(0, 10)
    lh.writeUInt16LE(0x21, 12) // 1980-01-01
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)
    locals.push(lh, nameBuf, data)

    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0, 8)
    ch.writeUInt16LE(0, 10)
    ch.writeUInt16LE(0, 12)
    ch.writeUInt16LE(0x21, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt16LE(0, 30)
    ch.writeUInt16LE(0, 32)
    ch.writeUInt16LE(0, 34)
    ch.writeUInt16LE(0, 36)
    ch.writeUInt32LE(0, 38)
    ch.writeUInt32LE(offset, 42)
    centrals.push(ch, nameBuf)

    offset += 30 + nameBuf.length + data.length
  }

  const localPart = Buffer.concat(locals)
  const centralPart = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralPart.length, 12)
  eocd.writeUInt32LE(localPart.length, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([localPart, centralPart, eocd])
}

/** Боевой адрес бэкенда и ссылка на оплату — те же, что зашиты в scripts/build-release.mjs. */
const PROD_ORIGIN = 'https://api.say-again.app'
const STRIPE_LINK = 'https://buy.stripe.com/5kQbJ1eOLb4u8omfvf4Rq00'

/** Правдоподобный собранный JS: WXT кладёт такие в chunks/ с хешем в имени. */
const RELEASE_JS = `var U="${PROD_ORIGIN}",P="${STRIPE_LINK}";function u(){return P}export{u,U};`

/**
 * Архив расширения. По умолчанию — правдоподобный РЕЛИЗНЫЙ архив: манифест просится на
 * боевой бэкенд, а внутри лежит собранный JS со ссылкой на оплату. Загрузчик смотрит и
 * то и другое, поэтому архива с одним лишь манифестом для «релизного» уже не хватает.
 */
function extensionZip({
  backendOrigin = PROD_ORIGIN,
  hostPermissions,
  version = '1.0.2',
  js = { 'chunks/background-a1b2c3.js': RELEASE_JS },
  files = {},
} = {}) {
  const manifest = {
    manifest_version: 3,
    name: 'Say Again',
    version,
    host_permissions: hostPermissions ?? [`${backendOrigin}/*`],
    permissions: ['storage', 'identity'],
  }
  const entries = [{ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') }]
  for (const [name, content] of Object.entries({ ...js, ...files })) {
    entries.push({ name, data: Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8') })
  }
  return makeZip(entries)
}

/** Настоящая двоичная картинка: сигнатура PNG, следом IHDR — нулевые байты идут сразу. */
function pngBytes(trailing = '') {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), // сигнатура PNG
    Buffer.from([0x00, 0x00, 0x00, 0x0D]), // длина IHDR — нулевой байт в первых 8 КБ
    Buffer.from('IHDR', 'ascii'),
    Buffer.from([0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00, 0x40, 0x08, 0x06, 0x00, 0x00, 0x00]),
    Buffer.from(trailing, 'ascii'),
  ])
}

/**
 * Папка со сборками. По умолчанию каждый файл — настоящий релизный архив;
 * `raw` кладёт сырые байты (для случаев «это вообще не архив»), остальные поля
 * передаются в `extensionZip` и делают архив, собранный «не тем» способом.
 */
function outputDir(files) {
  const dir = tempDir()
  for (const f of files) {
    const { name, minutesAgo = 0 } = f
    const data = f.raw !== undefined
      ? Buffer.from(f.raw, 'utf8')
      : extensionZip(f)
    const p = join(dir, name)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, data)
    const when = new Date(Date.now() - minutesAgo * 60_000)
    utimesSync(p, when, when)
  }
  return dir
}

/** Читает файл по-настоящему и запоминает, какой именно был выбран. */
function recordingReadZip(picked) {
  return (p) => { picked.push(p); return readFileSync(p) }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const OK_TOKEN = () => json({ access_token: 'access-token-42', expires_in: 3600 })
const OK_UPLOAD = () => json({ uploadState: 'SUCCESS', itemId: GOOD_ENV.CWS_ITEM_ID })
const OK_STATUS = () => json({
  publishedItemRevisionStatus: 'PUBLISHED',
  submittedItemRevisionStatus: 'NOT_SUBMITTED',
  lastAsyncUploadState: 'SUCCESS',
  takenDown: false,
  warned: false,
})

/**
 * Поддельный fetch, который маршрутизирует по трём известным адресам и записывает
 * КАЖДЫЙ вызов — включая те, которых быть не должно.
 */
function fakeFetch({ token = OK_TOKEN, upload = OK_UPLOAD, status = OK_STATUS } = {}) {
  const calls = []
  const impl = async (url, init = {}) => {
    const u = String(url)
    const call = { url: u, method: (init.method || 'GET').toUpperCase(), headers: init.headers || {}, body: init.body }
    calls.push(call)
    if (calls.length > 400) throw new Error('поддельный fetch: больше 400 запросов — похоже на бесконечный цикл')
    if (u.startsWith(TOKEN_URL)) return token(calls)
    if (u.startsWith(UPLOAD_HOST)) return upload(calls)
    if (u.startsWith(STATUS_HOST)) return status(calls)
    return json({ error: { message: `неизвестный адрес ${u}` } }, 404)
  }
  impl.calls = calls
  impl.urls = () => calls.map((c) => c.url)
  return impl
}

/** Один прогон: возвращает код возврата, весь текст для человека и все запросы. */
async function drive(options = {}) {
  const lines = []
  const sleeps = []
  const fetchImpl = options.fetchImpl ?? fakeFetch()
  const code = await run({
    argv: [],
    env: GOOD_ENV,
    sleep: async (ms) => { sleeps.push(ms) },
    out: (...a) => lines.push(a.map(String).join(' ')),
    ...options,
    fetchImpl,
  })
  return { code, text: lines.join('\n'), lines, fetchImpl, calls: fetchImpl.calls ?? [], sleeps }
}

const lc = (s) => s.toLowerCase()
const mentions = (text, ...needles) => needles.some((n) => lc(text).includes(lc(n)))

// ─────────────────────────────────────────────────────────────────────────────────────
// Критерий 1 — грузится САМЫЙ СВЕЖИЙ zip из packages/extension/.output/
// ─────────────────────────────────────────────────────────────────────────────────────

test('AC1: из нескольких сборок берётся самая свежая, а не самая «старшая» по имени', async () => {
  const dir = outputDir([
    { name: 'zzz-say-again-0.9.0-chrome.zip', version: '0.9.0', minutesAgo: 500 },
    { name: 'aaa-say-again-1.0.2-chrome.zip', version: '1.0.2', minutesAgo: 1 },
    { name: 'say-again-1.0.1-chrome.zip', version: '1.0.1', minutesAgo: 100 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: recordingReadZip(picked) })

  assert.equal(r.code, 0, `ожидался успех, вывод:\n${r.text}`)
  assert.equal(picked.length, 1, 'zip должен читаться ровно один раз')
  assert.ok(
    picked[0].endsWith('aaa-say-again-1.0.2-chrome.zip'),
    `взят не самый свежий файл: ${picked[0]}`,
  )
})

test('AC1: в магазин уходят байты именно того файла, который выбран', async () => {
  const dir = outputDir([
    { name: 'say-again-1.0.1-chrome.zip', version: '1.0.1', minutesAgo: 90 },
    { name: 'say-again-1.0.2-chrome.zip', version: '1.0.2', minutesAgo: 1 },
  ])
  // readZip НЕ подменяем: проверяем настоящее чтение файла с диска.
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, r.text)
  const upload = r.calls.find((c) => c.url.startsWith(UPLOAD_HOST))
  assert.ok(upload, 'запроса на загрузку пакета не было')
  const sent = Buffer.from(upload.body)
  assert.ok(
    sent.equals(readFileSync(join(dir, 'say-again-1.0.2-chrome.zip'))),
    'в магазин ушли байты не того файла, который был выбран',
  )
  assert.ok(
    !sent.equals(readFileSync(join(dir, 'say-again-1.0.1-chrome.zip'))),
    'в магазин ушла старая сборка',
  )
})

test('AC1: файл не-zip, даже если он новее всех, не может быть выбран', async () => {
  const dir = outputDir([
    { name: 'say-again-1.0.2-chrome.zip', minutesAgo: 60 },
    { name: 'build.log', raw: 'НЕ ZIP', minutesAgo: 0 },
    { name: 'say-again-1.0.3-chrome.zip.bak', raw: 'НЕ ZIP', minutesAgo: 0 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: recordingReadZip(picked) })

  assert.equal(r.code, 0, r.text)
  assert.ok(picked[0].endsWith('say-again-1.0.2-chrome.zip'), `выбран не zip: ${picked[0]}`)
})

test('AC1: zip из вложенной папки не считается сборкой для магазина', async () => {
  const dir = outputDir([
    { name: 'say-again-1.0.2-chrome.zip', minutesAgo: 60 },
    { name: join('chrome-mv3', 'inner.zip'), minutesAgo: 0 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: recordingReadZip(picked) })

  assert.equal(r.code, 0, r.text)
  assert.ok(picked[0].endsWith('say-again-1.0.2-chrome.zip'), `подхвачен вложенный файл: ${picked[0]}`)
})

test('AC1: посторонний zip рядом со сборкой не выбирается, даже если он самый свежий', async () => {
  const dir = outputDir([
    { name: 'say-againextension-1.0.2-chrome.zip', minutesAgo: 60 },
    { name: 'random-backup.zip', minutesAgo: 1 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: recordingReadZip(picked) })

  assert.equal(r.code, 0, r.text)
  assert.ok(
    picked[0].endsWith('say-againextension-1.0.2-chrome.zip'),
    `выбран посторонний архив: ${picked[0]}`,
  )
})

test('AC1: архив исходников (…-sources.zip) рядом со сборкой не выбирается', async () => {
  const dir = outputDir([
    { name: 'say-againextension-1.0.2-chrome.zip', minutesAgo: 60 },
    { name: 'say-againextension-1.0.2-sources.zip', minutesAgo: 1 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: recordingReadZip(picked) })

  assert.equal(r.code, 0, r.text)
  assert.ok(
    picked[0].endsWith('-chrome.zip'),
    `в магазин поехал архив исходников вместо сборки: ${picked[0]}`,
  )
})

test('AC1: в папке только посторонние zip — это «сборки нет», а не «грузим что попало»', async () => {
  const dir = outputDir([{ name: 'random-backup.zip', minutesAgo: 1 }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'посторонний архив уехал в магазин как сборка расширения')
  assert.deepEqual(r.fetchImpl.urls(), [], 'сборки нет, но в сеть всё равно сходили')
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Критерий 2 — пакет кладётся в ЧЕРНОВИК через API магазина
// ─────────────────────────────────────────────────────────────────────────────────────

test('AC2: сначала обменивается refresh-токен, потом пакет уходит на :upload с этим токеном', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, r.text)

  const token = r.calls[0]
  assert.equal(token.url, TOKEN_URL, 'первым делом должен идти обмен токена')
  assert.equal(token.method, 'POST')
  const form = String(token.body)
  assert.ok(form.includes('refresh_token'), 'в теле запроса нет grant refresh_token')
  assert.ok(form.includes(encodeURIComponent(GOOD_ENV.CWS_REFRESH_TOKEN)) || form.includes(GOOD_ENV.CWS_REFRESH_TOKEN))
  assert.ok(form.includes(encodeURIComponent(GOOD_ENV.CWS_CLIENT_ID)) || form.includes(GOOD_ENV.CWS_CLIENT_ID))

  const upload = r.calls.find((c) => c.url.startsWith(UPLOAD_HOST))
  assert.ok(upload, 'пакет не был загружен')
  assert.equal(upload.method, 'POST')
  assert.equal(
    upload.url,
    `https://chromewebstore.googleapis.com/upload/v2/publishers/me/items/${GOOD_ENV.CWS_ITEM_ID}:upload`,
  )
  const auth = upload.headers.authorization ?? upload.headers.Authorization
  assert.equal(auth, 'Bearer access-token-42', 'загрузка идёт не с тем токеном, который выдал Google')
})

test('AC2: никаких адресов, кроме трёх известных, скрипт не трогает', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, r.text)
  for (const u of r.fetchImpl.urls()) {
    const known = u.startsWith(TOKEN_URL) || u.startsWith(UPLOAD_HOST) || u.startsWith(STATUS_HOST)
    assert.ok(known, `неожиданный адрес: ${u}`)
  }
})

test('AC2: издатель по умолчанию — me, и он переопределяется CWS_PUBLISHER_ID', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])

  const byDefault = await drive({ outDir: dir })
  assert.equal(byDefault.code, 0, byDefault.text)
  assert.ok(byDefault.fetchImpl.urls().some((u) => u.includes('/publishers/me/')))

  const overridden = await drive({ outDir: dir, env: { ...GOOD_ENV, CWS_PUBLISHER_ID: 'pub-42' } })
  assert.equal(overridden.code, 0, overridden.text)
  for (const u of overridden.fetchImpl.urls().filter((x) => x.includes('/publishers/'))) {
    assert.ok(u.includes('/publishers/pub-42/'), `издатель не подставлен: ${u}`)
  }
})

test('AC2: пустой CWS_PUBLISHER_ID (незаданная переменная в GitHub) читается как me', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir, env: { ...GOOD_ENV, CWS_PUBLISHER_ID: '' } })

  assert.equal(r.code, 0, r.text)
  assert.ok(
    r.fetchImpl.urls().some((u) => u.includes('/publishers/me/')),
    `пустая переменная попала в адрес: ${r.fetchImpl.urls().join(', ')}`,
  )
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Критерий 3 — ни один путь исполнения не может отправить расширение на ревью
// ─────────────────────────────────────────────────────────────────────────────────────

const PUBLISH_NEEDLE = ':' + 'pub' + 'lish'

test('AC3: ни в одном сценарии — успешном или провальном — не уходит запрос на ресурс публикации', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const empty = outputDir([])

  const scenarios = [
    // успех
    { outDir: dir },
    // асинхронная загрузка, которая потом сходится
    {
      outDir: dir,
      fetchImpl: fakeFetch({
        upload: () => json({ uploadState: 'IN_PROGRESS' }),
        status: (calls) => json({
          lastAsyncUploadState: calls.filter((c) => c.url.startsWith(STATUS_HOST)).length >= 2 ? 'SUCCESS' : 'IN_PROGRESS',
          publishedItemRevisionStatus: 'PUBLISHED',
          submittedItemRevisionStatus: 'NOT_SUBMITTED',
          takenDown: false,
          warned: false,
        }),
      }),
    },
    // магазин отверг пакет
    { outDir: dir, fetchImpl: fakeFetch({ upload: () => json({ error: { message: 'rejected' } }, 400) }) },
    // токен не выдан
    { outDir: dir, fetchImpl: fakeFetch({ token: () => json({ error: 'invalid_grant' }, 400) }) },
    // статус не читается
    { outDir: dir, fetchImpl: fakeFetch({ status: () => json({ error: { message: 'boom' } }, 500) }) },
    // сборки нет
    { outDir: empty },
    // доступов нет
    { outDir: dir, env: {} },
  ]

  for (const s of scenarios) {
    const r = await drive(s)
    const bad = r.fetchImpl.urls().filter((u) => u.includes(PUBLISH_NEEDLE))
    assert.deepEqual(bad, [], `сценарий отправил расширение на ревью: ${bad.join(', ')}`)
  }
})

test('AC3: в коде репозитория нет ни одного обращения к ресурсу публикации', () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)

  const codeLike = /\.(mjs|cjs|js|mts|cts|ts|tsx|jsx|vue|json|ya?ml|sh|ps1)$/i
  const commentLine = /^\s*(\/\/|\/\*|\*|#|<!--)/

  const scan = (body) => {
    const found = []
    body.split(/\r?\n/).forEach((line, i) => {
      if (!line.includes(PUBLISH_NEEDLE)) return
      if (commentLine.test(line)) return // упоминание в комментарии — не вызов
      found.push(i + 1)
    })
    return found
  }

  // Самопроверка: сама проверка обязана ловить то, что ищет, иначе тест «зелёный»
  // просто потому, что ничего не смотрит.
  assert.deepEqual(
    scan(['const u = `.../items/${id}' + PUBLISH_NEEDLE + '`', '// ' + PUBLISH_NEEDLE].join('\n')),
    [1],
    'проверка не ловит собственный образец — она бесполезна',
  )

  const scanned = []
  const hits = []
  for (const rel of tracked) {
    if (!codeLike.test(rel)) continue
    let body
    try { body = readFileSync(join(ROOT, rel), 'utf8') } catch { continue }
    scanned.push(rel.replace(/\\/g, '/'))
    for (const lineNo of scan(body)) hits.push(`${rel}:${lineNo}`)
  }

  // Если git промолчал или фильтр по расширениям промахнулся, тест ничего не доказывает.
  assert.ok(scanned.length > 20, `просмотрено всего ${scanned.length} файлов — проверка не состоялась`)
  assert.ok(
    scanned.includes('scripts/cws-upload.mjs'),
    'сам загрузчик не попал в просмотр — проверять было нечего',
  )

  assert.deepEqual(hits, [], `в исполняемом коде есть обращение к ресурсу публикации: ${hits.join(', ')}`)
})

test('AC3: в успешном прогоне человеку сказано, что на ревью отправляет он сам', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, r.text)
  assert.ok(
    mentions(r.text, 'submit for review', 'на ревью', 'вручную', 'сам'),
    `в выводе нет ни слова о том, что отправка на ревью остаётся за человеком:\n${r.text}`,
  )
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Критерий 4 — состояние черновика видно из вывода, без похода в дашборд
// ─────────────────────────────────────────────────────────────────────────────────────

test('AC4: состояние черновика печатается значениями из ответа магазина', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      status: () => json({
        publishedItemRevisionStatus: 'PUBLISHED',
        submittedItemRevisionStatus: 'SUBMITTED_FOR_REVIEW',
        lastAsyncUploadState: 'SUCCESS',
        takenDown: false,
        warned: false,
      }),
    }),
  })

  assert.equal(r.code, 0, r.text)
  assert.ok(r.text.includes('PUBLISHED'), `не показано состояние опубликованной версии:\n${r.text}`)
  assert.ok(r.text.includes('SUBMITTED_FOR_REVIEW'), `не показано, что версия уже на ревью:\n${r.text}`)
  assert.ok(r.text.includes('SUCCESS'), `не показан итог обработки пакета:\n${r.text}`)
})

test('AC4: снятое с публикации и предупреждения магазина видны и отличаются от спокойного случая', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const alarming = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      status: () => json({
        publishedItemRevisionStatus: 'PUBLISHED',
        submittedItemRevisionStatus: 'NOT_SUBMITTED',
        lastAsyncUploadState: 'SUCCESS',
        takenDown: true,
        warned: true,
      }),
    }),
  })
  const calm = await drive({ outDir: dir })

  assert.notEqual(
    alarming.text,
    calm.text,
    'снятое с публикации расширение с предупреждениями магазина выглядит ровно так же, как здоровое',
  )
  assert.ok(
    mentions(alarming.text, 'снят', 'taken down', 'takendown'),
    `не сказано, что расширение снято с публикации:\n${alarming.text}`,
  )
  assert.ok(
    mentions(alarming.text, 'предупрежд', 'warned'),
    `не сказано о предупреждениях магазина:\n${alarming.text}`,
  )
})

test('AC4: имя загруженного файла и id расширения попадают в вывод — по логу видно, что именно уехало', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.7-chrome.zip' }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, r.text)
  assert.ok(r.text.includes('say-again-1.0.7-chrome.zip'), `в выводе нет имени файла:\n${r.text}`)
  assert.ok(r.text.includes(GOOD_ENV.CWS_ITEM_ID), `в выводе нет id расширения:\n${r.text}`)
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Критерий 5 — каждый провал объясняется человеческим языком и называет починку
// ─────────────────────────────────────────────────────────────────────────────────────

test('AC5: без доступов всё падает ДО чтения zip и ДО любого запроса в сеть', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  let zipRead = 0
  const r = await drive({ outDir: dir, env: {}, readZip: () => { zipRead++; return Buffer.from('x') } })

  assert.notEqual(r.code, 0, 'без доступов прогон обязан завершиться ошибкой')
  assert.equal(zipRead, 0, 'zip прочитан до проверки доступов')
  assert.deepEqual(r.fetchImpl.urls(), [], 'в сеть ушёл запрос при отсутствующих доступах')
})

test('AC5: сообщение зависит от того, чего именно не хватает, а не выдаёт один общий текст', async () => {
  // Специфичность проверяется сравнением прогонов, а не разбором вёрстки сообщения:
  // объяснение «что есть что» законно перечисляет все четыре переменные, поэтому
  // простой поиск имени по всему тексту тут ничего не доказывает.
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const texts = new Map()

  for (const missing of ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_ITEM_ID']) {
    const env = { ...GOOD_ENV }
    delete env[missing]
    const r = await drive({ outDir: dir, env })

    assert.notEqual(r.code, 0, `без ${missing} прогон завершился успехом`)
    assert.ok(r.text.includes(missing), `не названа пропавшая переменная ${missing}:\n${r.text}`)
    texts.set(missing, r.text)
  }

  assert.equal(
    new Set(texts.values()).size,
    4,
    'сообщение одинаковое независимо от того, какой переменной нет — оно не говорит, что чинить',
  )
})

test('AC5: пустая строка в секрете — это «не задано», а не «задано пустым»', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir, env: { ...GOOD_ENV, CWS_REFRESH_TOKEN: '' } })

  assert.notEqual(r.code, 0, 'пустой секрет проехал дальше как настоящий')
  assert.ok(r.text.includes('CWS_REFRESH_TOKEN'), `не названа пустая переменная:\n${r.text}`)
  assert.deepEqual(r.fetchImpl.urls(), [], 'с пустым токеном пошёл запрос в сеть')
})

test('AC5: секрет из одних пробелов (перенос строки при копировании) тоже считается незаданным', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir, env: { ...GOOD_ENV, CWS_CLIENT_SECRET: '   \n' } })

  assert.notEqual(r.code, 0, 'секрет из пробелов принят за настоящий и уехал в Google')
  assert.ok(r.text.includes('CWS_CLIENT_SECRET'), `не названа переменная:\n${r.text}`)
})

test('AC5: доступы берутся только из переданного окружения — тихой подстановки process.env нет', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const saved = { ...process.env }
  Object.assign(process.env, GOOD_ENV)
  try {
    const r = await drive({ outDir: dir, env: {} })
    assert.notEqual(r.code, 0, 'доступы подтянулись из process.env в обход переданного окружения')
    assert.deepEqual(r.fetchImpl.urls(), [])
  } finally {
    for (const k of Object.keys(GOOD_ENV)) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  }
})

test('AC5: zip не читается (нет прав, битый файл) — понятное сообщение, в магазин ничего не уходит', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    readZip: () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }) },
  })

  assert.notEqual(r.code, 0, 'нечитаемый zip не сделал прогон красным')
  assert.equal(
    r.calls.find((c) => c.url.startsWith(UPLOAD_HOST)),
    undefined,
    'в магазин ушёл запрос, хотя файл прочитать не удалось',
  )
  assert.ok(r.text.trim().length > 0, 'человеку не сказано ничего')
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Архив осматривают ДО отправки: отладочная сборка в магазин не уезжает
// ─────────────────────────────────────────────────────────────────────────────────────

test('архив: локальная отладочная сборка (localhost) отвергается, в магазин не уходит ничего', async () => {
  const dir = outputDir([{ name: 'say-againextension-1.0.2-chrome.zip', backendOrigin: 'http://localhost:3000' }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'отладочная сборка уехала в магазин как релизная')
  assert.deepEqual(
    r.fetchImpl.urls(),
    [],
    'сборку отвергли, но в сеть всё равно сходили — даже обмена токена быть не должно',
  )
  assert.ok(
    mentions(r.text, 'localhost', 'отладоч', 'release:extension'),
    `не объяснено, что за архив отвергли и что делать:\n${r.text}`,
  )
})

test('архив: файл называется .zip, но архивом не является — отвергается, в магазин не уходит ничего', async () => {
  const dir = outputDir([{ name: 'say-againextension-1.0.2-chrome.zip', raw: 'это не архив, а текст' }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'не-архив уехал в магазин')
  assert.deepEqual(r.fetchImpl.urls(), [], 'не-архив отвергли, но в сеть сходили')
  assert.ok(r.text.trim().length > 0, 'человеку не сказано ничего')
})

test('архив: в сборке нет ссылки на оплату — отказ, в магазин не уходит ничего', async () => {
  // Худшая из поломок: адрес бэкенда правильный, ревью магазина такая сборка проходит,
  // а у каждого установленного пользователя кнопка «Upgrade» отвечает «временно недоступно».
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    js: { 'chunks/background-a1b2c3.js': `var U="${PROD_ORIGIN}";var a=1;` },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'сборка без ссылки на оплату уехала в магазин')
  assert.deepEqual(r.fetchImpl.urls(), [], 'сборку отвергли, но в сеть сходили — обмена токена быть не должно')
  assert.ok(
    mentions(r.text, 'stripe', 'оплат'),
    `не сказано, чего именно не хватает в пакете:\n${r.text}`,
  )
})

test('архив: временный адрес туннеля остался внутри js — отказ, в магазин не уходит ничего', async () => {
  // Снаружи адрес боевой, поэтому проверка манифеста такую сборку пропускает; ловится
  // она только осмотром самого кода.
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    js: {
      'chunks/background-a1b2c3.js':
        `${RELEASE_JS}var R="https://ab-cd-ef.trycloudflare.com/review-player.html";`,
    },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'сборка с адресом туннеля внутри кода уехала в магазин')
  assert.deepEqual(r.fetchImpl.urls(), [], 'сборку отвергли, но в сеть сходили')
  assert.ok(mentions(r.text, 'trycloudflare', 'туннел'), `не названа причина отказа:\n${r.text}`)
})

const TUNNEL = 'https://ab-cd-ef.trycloudflare.com'

test('архив: адрес туннеля в html — отказ, в магазин не уходит ничего', async () => {
  // Страница ретрансляции — именно HTML, и её адрес выводится из адреса бэкенда
  // (docs/DELIVERY.md §6.2), так что это самый вероятный носитель, а не выдуманный.
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    files: { 'review-player.html': `<script>fetch("${TUNNEL}/x")</script>` },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'адрес туннеля в html уехал в магазин')
  assert.deepEqual(r.fetchImpl.urls(), [], 'отвергли, но в сеть сходили')
  assert.ok(mentions(r.text, 'trycloudflare', 'туннел'), `не названа причина отказа:\n${r.text}`)
})

test('архив: адрес туннеля в карте исходников — отказ, в магазин не уходит ничего', async () => {
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    files: { 'chunks/background-a1b2c3.js.map': `{"version":3,"sources":["${TUNNEL}/src/x.ts"]}` },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'адрес туннеля в карте исходников уехал в магазин')
  assert.deepEqual(r.fetchImpl.urls(), [])
})

test('архив: адрес туннеля в json и css — отказ, в магазин не уходит ничего', async () => {
  for (const entry of [
    { 'assets/config.json': `{"relay":"${TUNNEL}/review-player.html"}` },
    { 'assets/style.css': `.x{background:url("${TUNNEL}/bg.png")}` },
  ]) {
    const dir = outputDir([{ name: 'say-againextension-1.0.2-chrome.zip', files: entry }])
    const r = await drive({ outDir: dir })

    assert.notEqual(r.code, 0, `адрес туннеля в ${Object.keys(entry)[0]} уехал в магазин`)
    assert.deepEqual(r.fetchImpl.urls(), [])
  }
})

// Двоичное определяется по содержимому, а не по расширению. Два теста ниже держат это с
// двух сторон: если кто-то заменит проверку на список расширений, покраснеет ровно один
// из них — какой именно, зависит от того, список разрешённых он напишет или запрещённых.

test('архив: байты адреса туннеля внутри настоящей картинки — это НЕ повод отказывать', async () => {
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    files: { 'icon/128.png': pngBytes(`${TUNNEL}/never-executed`) },
  }])
  const r = await drive({ outDir: dir })

  assert.equal(
    r.code,
    0,
    `отказ из-за байтов внутри картинки — такое сообщение человеку объяснить нельзя:\n${r.text}`,
  )
  assert.ok(r.calls.some((c) => c.url.startsWith(UPLOAD_HOST)), 'пакет не был загружен')
})

test('архив: текстовый файл с именем .png всё равно осматривается — расширение ничего не решает', async () => {
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    files: { 'icon/128.png': `не картинка, а текст со ссылкой ${TUNNEL}/x` },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'осмотр пропустил текст только потому, что файл назван .png')
  assert.deepEqual(r.fetchImpl.urls(), [])
})

test('архив: ссылка на оплату только в .js.map за настоящую не считается', async () => {
  // Карта исходников в браузере не исполняется. Если бы её принимали за код, сборка с
  // потерянной ссылкой уехала бы в магазин, а проверка выглядела бы рабочей.
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    js: { 'chunks/background-a1b2c3.js': `var U="${PROD_ORIGIN}";var a=1;` },
    files: { 'chunks/background-a1b2c3.js.map': `{"version":3,"sourcesContent":["${STRIPE_LINK}"]}` },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'ссылку из карты исходников приняли за настоящую')
  assert.deepEqual(r.fetchImpl.urls(), [])
})

test('архив: ссылка на оплату только в html за настоящую не считается', async () => {
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    js: { 'chunks/background-a1b2c3.js': `var U="${PROD_ORIGIN}";var a=1;` },
    files: { 'popup.html': `<a href="${STRIPE_LINK}">Оплатить</a>` },
  }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'ссылку из html приняли за ссылку в собранном коде')
  assert.deepEqual(r.fetchImpl.urls(), [])
})

test('архив: настоящая релизная сборка осмотр проходит и уезжает в черновик', async () => {
  const dir = outputDir([{ name: 'say-againextension-1.0.2-chrome.zip', backendOrigin: PROD_ORIGIN }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, `нормальную релизную сборку отвергли:\n${r.text}`)
  assert.ok(r.calls.some((c) => c.url.startsWith(UPLOAD_HOST)), 'пакет не был загружен')
})

// Две сборки, которые собраны НЕ релизной командой, но просятся на публичный https-адрес.
// Если осмотр задаёт только грубый вопрос «публичный адрес или машина разработчика»,
// обе он пропустит — а обе в магазин попасть не должны.

test('архив: канареечная сборка CI (…-not-configured.invalid) в магазин попасть не должна', async () => {
  const dir = outputDir([
    { name: 'say-againextension-1.0.2-chrome.zip', backendOrigin: 'https://prod-backend-not-configured.invalid' },
  ])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'артефакт канареечной сборки CI осмотр пропустил как релизный')
  assert.deepEqual(r.fetchImpl.urls(), [], 'канареечную сборку отвергли, но в сеть сходили')
})

test('архив: сборка с временным туннелем ручного теста (trycloudflare) в магазин попасть не должна', async () => {
  const dir = outputDir([
    { name: 'say-againextension-1.0.2-chrome.zip', backendOrigin: 'https://random-words-here.trycloudflare.com' },
  ])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, 'сборка с временным туннелем осмотр прошла как релизная')
  assert.deepEqual(r.fetchImpl.urls(), [], 'туннельную сборку отвергли, но в сеть сходили')
})

// Осмотр задаёт грубый вопрос — «публичный боевой адрес или машина разработчика?» — а не
// сверяет строку с конкретным адресом. Это осознанный выбор: точная сверка завела бы в
// загрузчик второй экземпляр значения, которое живёт в scripts/build-release.mjs, и
// однажды они разошлись бы. Три теста ниже держат этот выбор: если кто-то позже подменит
// грубую проверку точной, они покраснеют и об этом скажут вслух.

test('архив: смена боевого домена не требует правок в загрузчике — грубая проверка не привязана к строке', async () => {
  const dir = outputDir([{ name: 'say-againextension-1.1.0-chrome.zip', backendOrigin: 'https://api.example.com' }])
  const r = await drive({ outDir: dir })

  assert.equal(
    r.code,
    0,
    `сборка на другой настоящий публичный адрес отвергнута — значит адрес зашит в загрузчик вторым экземпляром:\n${r.text}`,
  )
})

test('архив: лишние разрешения рядом с боевым адресом не мешают загрузке', async () => {
  const dir = outputDir([{
    name: 'say-againextension-1.0.2-chrome.zip',
    hostPermissions: [`${PROD_ORIGIN}/*`, 'https://xyzcompany.supabase.co/*'],
  }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, `нормальную сборку с соседним разрешением отвергли:\n${r.text}`)
})

test('архив: настоящий набор разрешений из wxt zip (youtube по подстановке + боевой бэкенд) принимается', async () => {
  // Списан с настоящего say-againextension-1.1.0-chrome.zip: первым идёт разрешение с
  // подстановкой в самой схеме — проверка не должна требовать https от каждой строки.
  const dir = outputDir([{
    name: 'say-againextension-1.1.0-chrome.zip',
    hostPermissions: ['*://*.youtube.com/*', `${PROD_ORIGIN}/*`],
  }])
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, `настоящий релизный набор разрешений отвергнут:\n${r.text}`)
  assert.ok(r.calls.some((c) => c.url.startsWith(UPLOAD_HOST)), 'пакет не был загружен')
})

test('архив: расширение, которое просит доступ ко всем сайтам, в магазин не уходит', async () => {
  const dir = outputDir([{ name: 'say-againextension-1.0.2-chrome.zip', hostPermissions: ['<all_urls>'] }])
  const r = await drive({ outDir: dir })

  assert.notEqual(r.code, 0, '«доступ ко всем сайтам» принят за боевой адрес')
  assert.deepEqual(r.fetchImpl.urls(), [])
})

test('AC5: сборки в папке нет — сказано, какой командой её сделать', async () => {
  const r = await drive({ outDir: outputDir([]) })

  assert.notEqual(r.code, 0, 'без zip прогон завершился успехом')
  assert.deepEqual(r.fetchImpl.urls(), [], 'без zip всё равно пошли запросы в сеть')
  assert.ok(
    mentions(r.text, 'release:extension'),
    `не названа команда сборки — человеку нечего сделать по этому сообщению:\n${r.text}`,
  )
})

test('AC5: папки со сборками вообще нет — понятное сообщение с путём, а не стек ENOENT', async () => {
  const missing = join(tempDir(), 'ничего-тут-нет')
  const r = await drive({ outDir: missing })

  assert.notEqual(r.code, 0)
  assert.ok(r.text.trim().length > 0, 'человеку не сказано ничего')
  assert.ok(r.text.includes(missing) || mentions(r.text, '.output'), `в сообщении нет пути, который искали:\n${r.text}`)
  assert.ok(!mentions(r.text, 'at object.<anonymous>', 'at async'), `наружу вылез стек вызовов:\n${r.text}`)
})

test('AC5: Google не выдал токен — сказано, какой доступ чинить, и пакет не грузится', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      token: () => json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400),
    }),
  })

  assert.notEqual(r.code, 0, 'отказ в токене не сделал прогон красным')
  assert.ok(
    r.calls.every((c) => c.url.startsWith(TOKEN_URL)),
    'после отказа в токене всё равно пошёл запрос к магазину',
  )
  assert.ok(
    mentions(r.text, 'CWS_REFRESH_TOKEN', 'CWS_CLIENT_ID', 'CWS_CLIENT_SECRET'),
    `не названо, какой из доступов чинить:\n${r.text}`,
  )
  assert.ok(
    mentions(r.text, 'invalid_grant', 'expired or revoked'),
    `ответ Google не показан — понять причину нельзя:\n${r.text}`,
  )
})

test('AC5: токен выдан, но без access_token — падаем внятно, а не грузим с «Bearer undefined»', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({ token: () => json({ expires_in: 3600 }) }),
  })

  assert.notEqual(r.code, 0, 'ответ без токена доступа проехал как успешный')
  const upload = r.calls.find((c) => c.url.startsWith(UPLOAD_HOST))
  assert.equal(upload, undefined, 'пакет ушёл в магазин без токена доступа')
})

test('AC5: магазин отказал по HTTP — его текст виден, прогон красный', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      upload: () => json({ error: { code: 500, message: 'Backend Error, try again later', status: 'INTERNAL' } }, 500),
    }),
  })

  assert.notEqual(r.code, 0, 'отказ магазина не сделал прогон красным')
  assert.ok(
    mentions(r.text, 'Backend Error', '500'),
    `отказ магазина не показан человеку:\n${r.text}`,
  )
})

test('AC5: такая версия в магазине уже есть (отказ пришёл в теле ответа 200) — сказано про версию', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      upload: () => json({
        uploadState: 'FAILURE',
        itemError: [{
          error_code: 'PKG_INVALID_VERSION_NUMBER',
          error_detail: 'Version number is the same as the previous version, or lower than it.',
        }],
      }),
    }),
  })

  assert.notEqual(r.code, 0, 'провалившаяся загрузка выглядит как успех')
  assert.ok(
    mentions(r.text, 'верси', 'version'),
    `не сказано, что дело в версии — человек не догадается поднять номер:\n${r.text}`,
  )
})

test('AC5: такая версия уже есть (отказ пришёл кодом 400) — сказано про версию', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      upload: () => json({
        error: { code: 400, message: 'Version already exists in the store.', status: 'INVALID_ARGUMENT' },
      }, 400),
    }),
  })

  assert.notEqual(r.code, 0)
  assert.ok(
    mentions(r.text, 'верси', 'version'),
    `не сказано, что дело в версии:\n${r.text}`,
  )
})

test('AC5: сеть отвалилась посреди загрузки — сообщение, а не необработанное исключение', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const calls = []
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method })
    if (String(url).startsWith(TOKEN_URL)) return OK_TOKEN()
    throw Object.assign(new Error('fetch failed'), { cause: new Error('ECONNRESET') })
  }
  impl.calls = calls
  impl.urls = () => calls.map((c) => c.url)

  let code
  try {
    code = (await drive({ outDir: dir, fetchImpl: impl })).code
  } catch (e) {
    assert.fail(`исключение вылетело наружу вместо кода возврата: ${e && e.message}`)
  }
  assert.notEqual(code, 0)
})

test('AC5: состояние черновика не прочиталось — человеку сказано об этом, а не «всё хорошо»', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({
    outDir: dir,
    fetchImpl: fakeFetch({
      status: () => json({ error: { code: 503, message: 'fetchStatus temporarily unavailable' } }, 503),
    }),
  })

  assert.ok(
    mentions(r.text, 'fetchStatus temporarily unavailable', '503', 'не удалось', 'не смог'),
    `состояние прочитать не вышло, но человеку об этом не сказали:\n${r.text}`,
  )
})

// ─────────────────────────────────────────────────────────────────────────────────────
// Асинхронная загрузка: UPLOAD_IN_PROGRESS
// ─────────────────────────────────────────────────────────────────────────────────────

function inProgressThenSuccess(uploadStateValue, resolveAfter = 2) {
  return fakeFetch({
    upload: () => json({ uploadState: uploadStateValue }),
    status: (calls) => {
      const n = calls.filter((c) => c.url.startsWith(STATUS_HOST)).length
      return json({
        lastAsyncUploadState: n >= resolveAfter ? 'SUCCESS' : 'IN_PROGRESS',
        publishedItemRevisionStatus: 'PUBLISHED',
        submittedItemRevisionStatus: 'NOT_SUBMITTED',
        takenDown: false,
        warned: false,
      })
    },
  })
}

test('AC2/AC4: загрузка «в процессе» (IN_PROGRESS) дожидается результата и заканчивается успехом', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir, fetchImpl: inProgressThenSuccess('IN_PROGRESS') })

  assert.equal(r.code, 0, `незавершённая загрузка не доведена до конца:\n${r.text}`)
  const statusCalls = r.calls.filter((c) => c.url.startsWith(STATUS_HOST))
  assert.ok(statusCalls.length >= 2, `состояние спрошено ${statusCalls.length} раз — ожидания не было`)
  assert.ok(r.sleeps.length >= 1, 'между опросами не было паузы — это долбёжка по API магазина')
})

test('AC2/AC4: загрузка «в процессе» под именем UPLOAD_IN_PROGRESS распознаётся так же', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ outDir: dir, fetchImpl: inProgressThenSuccess('UPLOAD_IN_PROGRESS') })

  assert.equal(r.code, 0, `состояние UPLOAD_IN_PROGRESS не распознано как «идёт обработка»:\n${r.text}`)
  assert.ok(r.calls.filter((c) => c.url.startsWith(STATUS_HOST)).length >= 2)
})

test('AC5: обработка так и не закончилась — скрипт сдаётся и говорит об этом, а не висит вечно', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const never = fakeFetch({
    upload: () => json({ uploadState: 'IN_PROGRESS' }),
    status: () => json({
      lastAsyncUploadState: 'IN_PROGRESS',
      publishedItemRevisionStatus: 'PUBLISHED',
      submittedItemRevisionStatus: 'NOT_SUBMITTED',
      takenDown: false,
      warned: false,
    }),
  })

  const r = await drive({ outDir: dir, fetchImpl: never })

  assert.notEqual(r.code, 0, 'бесконечная обработка засчитана как успех')
  assert.ok(
    mentions(r.text, 'dashboard', 'дашборд', 'не дождал', 'не дожда', 'слишком долго', 'вручную'),
    `сдались, но не сказали, что человеку делать дальше:\n${r.text}`,
  )
})

test('AC5: незавершённая обработка ждёт разумно долго, а не сдаётся с первой попытки', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const never = fakeFetch({
    upload: () => json({ uploadState: 'IN_PROGRESS' }),
    status: () => json({ lastAsyncUploadState: 'IN_PROGRESS', takenDown: false, warned: false }),
  })
  const r = await drive({ outDir: dir, fetchImpl: never })

  const waitedMs = r.sleeps.reduce((a, b) => a + (Number(b) || 0), 0)
  assert.ok(waitedMs >= 60_000, `суммарное ожидание ${waitedMs} мс — обработка пакета в магазине бывает дольше`)
})

// ─────────────────────────────────────────────────────────────────────────────────────
// --dry-run: то, на что опирается шаг «Check store credentials before building»
// ─────────────────────────────────────────────────────────────────────────────────────

test('--dry-run с полными доступами и ещё не собранным zip проходит и в сеть не ходит', async () => {
  const r = await drive({ argv: ['--dry-run'], outDir: outputDir([]) })

  assert.equal(r.code, 0, `шаг проверки доступов до сборки упал бы, хотя доступы есть:\n${r.text}`)
  assert.deepEqual(r.fetchImpl.urls(), [], '--dry-run сходил в сеть')
})

test('--dry-run без доступов падает и в сеть не ходит', async () => {
  const r = await drive({ argv: ['--dry-run'], outDir: outputDir([]), env: {} })

  assert.notEqual(r.code, 0)
  assert.deepEqual(r.fetchImpl.urls(), [], '--dry-run сходил в сеть')
  assert.ok(r.text.includes('CWS_CLIENT_ID'), `не названы недостающие доступы:\n${r.text}`)
})

test('--dry-run ничего не грузит, даже когда zip на месте', async () => {
  const dir = outputDir([{ name: 'say-again-1.0.2-chrome.zip' }])
  const r = await drive({ argv: ['--dry-run'], outDir: dir })

  assert.equal(r.code, 0, r.text)
  assert.deepEqual(r.fetchImpl.urls(), [], '--dry-run загрузил пакет в магазин')
})
