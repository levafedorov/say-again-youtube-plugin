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

/** Папка со сборками: имена → содержимое, плюс возраст файла в минутах. */
function outputDir(files) {
  const dir = tempDir()
  for (const { name, content = 'zip-bytes', minutesAgo = 0 } of files) {
    const p = join(dir, name)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
    const when = new Date(Date.now() - minutesAgo * 60_000)
    utimesSync(p, when, when)
  }
  return dir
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
    { name: 'zzz-say-again-0.9.0-chrome.zip', content: 'OLD-BUT-SORTS-LAST', minutesAgo: 500 },
    { name: 'aaa-say-again-1.0.2-chrome.zip', content: 'NEWEST-BYTES', minutesAgo: 1 },
    { name: 'say-again-1.0.1-chrome.zip', content: 'MIDDLE', minutesAgo: 100 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: (p) => { picked.push(p); return Buffer.from('x') } })

  assert.equal(r.code, 0, `ожидался успех, вывод:\n${r.text}`)
  assert.equal(picked.length, 1, 'zip должен читаться ровно один раз')
  assert.ok(
    picked[0].endsWith('aaa-say-again-1.0.2-chrome.zip'),
    `взят не самый свежий файл: ${picked[0]}`,
  )
})

test('AC1: в магазин уходят байты именно того файла, который выбран', async () => {
  const dir = outputDir([
    { name: 'say-again-1.0.1-chrome.zip', content: 'СТАРЫЕ-БАЙТЫ', minutesAgo: 90 },
    { name: 'say-again-1.0.2-chrome.zip', content: 'НОВЫЕ-БАЙТЫ', minutesAgo: 1 },
  ])
  // readZip НЕ подменяем: проверяем настоящее чтение файла с диска.
  const r = await drive({ outDir: dir })

  assert.equal(r.code, 0, r.text)
  const upload = r.calls.find((c) => c.url.startsWith(UPLOAD_HOST))
  assert.ok(upload, 'запроса на загрузку пакета не было')
  assert.equal(Buffer.from(upload.body).toString('utf8'), 'НОВЫЕ-БАЙТЫ')
})

test('AC1: файл не-zip, даже если он новее всех, не может быть выбран', async () => {
  const dir = outputDir([
    { name: 'say-again-1.0.2-chrome.zip', content: 'ZIP', minutesAgo: 60 },
    { name: 'build.log', content: 'НЕ ZIP', minutesAgo: 0 },
    { name: 'say-again-1.0.3-chrome.zip.bak', content: 'НЕ ZIP', minutesAgo: 0 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: (p) => { picked.push(p); return Buffer.from('x') } })

  assert.equal(r.code, 0, r.text)
  assert.ok(picked[0].endsWith('say-again-1.0.2-chrome.zip'), `выбран не zip: ${picked[0]}`)
})

test('AC1: zip из вложенной папки не считается сборкой для магазина', async () => {
  const dir = outputDir([
    { name: 'say-again-1.0.2-chrome.zip', content: 'ВЕРНЫЙ', minutesAgo: 60 },
    { name: join('chrome-mv3', 'inner.zip'), content: 'ВЛОЖЕННЫЙ', minutesAgo: 0 },
  ])
  const picked = []
  const r = await drive({ outDir: dir, readZip: (p) => { picked.push(p); return Buffer.from('x') } })

  assert.equal(r.code, 0, r.text)
  assert.ok(picked[0].endsWith('say-again-1.0.2-chrome.zip'), `подхвачен вложенный файл: ${picked[0]}`)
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
