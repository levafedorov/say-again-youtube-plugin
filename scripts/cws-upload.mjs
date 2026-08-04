#!/usr/bin/env node
// Загрузка собранного расширения в ЧЕРНОВИК Chrome Web Store — и только в черновик.
//
//   pnpm release:upload
//   pnpm release:upload --dry-run   — проверить доступы и найти файл, в магазин не ходить
//
// ЗАЧЕМ ЭТО СУЩЕСТВУЕТ.
//
// Соседний scripts/build-release.mjs делает половину выкладки: собирает zip и отказывается
// собрать неправильный. Вторая половина до сих пор была руками — открыть панель разработчика,
// нажать «Upload new package», выбрать файл. Это единственный шаг между проверенным коммитом
// и магазином, который никто не мог повторить и никто не видел в логе.
//
// ЧЕГО ЭТОТ СКРИПТ НЕ ДЕЛАЕТ, И ЭТО ГЛАВНОЕ.
//
// Он НЕ отправляет расширение на ревью. Совсем. В нём нет ни вызова, ни адреса, ни ветки кода,
// которая могла бы это сделать, и на это есть отдельный автоматический тест
// (scripts/cws-upload.test.mjs), а не обещание в комментарии.
//
// Причина не в осторожности, а в устройстве магазина (docs/DELIVERY.md §6.6): у расширения
// ОДИН черновик, и в нём лежат вместе и загруженный пакет, и текст витрины — описание,
// скриншоты, ответы про приватность. Кнопка «Submit for Review» отправляет всё это одним
// куском. Значит автоматическая отправка отправила бы заодно и то состояние витрины, в
// котором она случайно оказалась в этот момент — например, описание, которое Лев переписывает
// прямо сейчас. Поэтому шаги разведены: загрузка (этот скрипт) кладёт пакет в черновик и не
// трогает опубликованную версию — её пользователи продолжают видеть ту же самую; отправка на
// ревью — необратимый шаг, и его делает человек.
//
// Отдельно про доступы: у Chrome Web Store API ровно один scope
// (https://www.googleapis.com/auth/chromewebstore), и он покрывает и загрузку, и публикацию.
// Более узкого, который умеет загружать, не существует. То есть токен, который лежит в
// секретах GitHub, ФИЗИЧЕСКИ способен отправить расширение на ревью — гарантию «не отправит»
// даёт только этот код и ничто другое. Поэтому она проверяется тестом.
//
// ЧТО НУЖНО ЗАДАТЬ (переменные окружения; в CI — секреты репозитория):
//
//   CWS_CLIENT_ID      OAuth-клиент типа «Desktop app» в проекте Google Cloud, где включён
//   CWS_CLIENT_SECRET  Chrome Web Store API
//   CWS_REFRESH_TOKEN  выдаётся один раз при первом входе этим клиентом
//   CWS_ITEM_ID        32 буквы из адреса страницы расширения в магазине
//   CWS_PUBLISHER_ID   необязательно, по умолчанию «me» (см. комментарий у DEFAULT_PUBLISHER_ID)
//
// Секреты в вывод не попадают: печатаются только item id и издатель, оба публичны.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'

// ── адреса и константы ───────────────────────────────────────────────────────
// Версия API зафиксирована 2026-08-04 (docs/DELIVERY.md §6.6): v2, хост
// chromewebstore.googleapis.com. v1.1 — версия до октября 2025 года.

const CWS_HOST = 'https://chromewebstore.googleapis.com'

/** Обмен refresh-токена на часовой токен доступа. */
export const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/** Единственный scope, которым можно загружать. Он же умеет публиковать — см. шапку файла. */
export const CWS_SCOPE = 'https://www.googleapis.com/auth/chromewebstore'

/** Без любой из них работать нельзя, и узнать об этом надо ДО сборки, а не после. */
export const REQUIRED_ENV = ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_ITEM_ID']

/** «me» означает «издатель, которому принадлежит этот токен». В справочнике Google издатель
 *  в адресе задан как {publisherId}, и нигде прямо не сказано, принимается ли там буквальное
 *  слово «me» — поэтому оно вынесено в переменную: если магазин его не примет, лечится
 *  заданием CWS_PUBLISHER_ID, а не правкой кода и новым релизом. */
export const DEFAULT_PUBLISHER_ID = 'me'

/** Сколько раз спрашивать состояние, пока магазин обрабатывает пакет, и с какой паузой.
 *  Обработка большого пакета — минуты, поэтому окно щедрое: полчаса. Лучше долгий зелёный
 *  прогон, чем красный на исправной загрузке. */
export const POLL_ATTEMPTS = 60
export const POLL_INTERVAL_MS = 30_000

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'packages/extension/.output')

// ── адреса ресурсов ──────────────────────────────────────────────────────────
// Ровно два. Третьего (отправка на ревью) здесь нет и быть не должно.

/** Кладёт пакет в черновик. Тело запроса — сам zip, без обёрток и без multipart. */
export const uploadUrl = (publisherId, itemId) =>
  `${CWS_HOST}/upload/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(itemId)}:upload`

/** Спрашивает, что сейчас в черновике и чем кончилась обработка пакета. */
export const statusUrl = (publisherId, itemId) =>
  `${CWS_HOST}/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(itemId)}:fetchStatus`

// ── вывод ────────────────────────────────────────────────────────────────────
const tty = process.stdout.isTTY
const paint = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s)

/** Ошибка, у которой текст уже написан для человека: run() печатает его как есть. */
export class CwsError extends Error {}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} МБ`

// ── доступы ──────────────────────────────────────────────────────────────────

/**
 * Читает доступы из окружения. Пустая строка считается НЕзаданной специально: в GitHub
 * Actions незаданный секрет или незаданная переменная подставляются в env пустой строкой,
 * а не отсутствуют, — и без этой строчки скрипт пошёл бы в магазин с пустым паролем и
 * получил бы оттуда невнятный отказ вместо внятного своего.
 */
export function readCredentials(env = {}) {
  const value = (name) => String(env[name] ?? '').trim()
  const missing = REQUIRED_ENV.filter((name) => !value(name))
  if (missing.length) {
    throw new CwsError(
      `не заданы доступы к Chrome Web Store: ${missing.join(', ')}.\n` +
        '       В CI это секреты репозитория (GitHub → Settings → Secrets and variables →\n' +
        '       Actions), локально — переменные окружения. Что есть что:\n' +
        '         CWS_CLIENT_ID и CWS_CLIENT_SECRET — OAuth-клиент типа «Desktop app» в том\n' +
        '           проекте Google Cloud, где включён Chrome Web Store API;\n' +
        `         CWS_REFRESH_TOKEN — выдаётся один раз при первом входе этим клиентом\n` +
        `           со scope ${CWS_SCOPE};\n` +
        '         CWS_ITEM_ID — 32 буквы из адреса страницы расширения в магазине.\n' +
        '       Проверка сделана до сборки: время на сборку не потрачено, файла нет.',
    )
  }
  return {
    clientId: value('CWS_CLIENT_ID'),
    clientSecret: value('CWS_CLIENT_SECRET'),
    refreshToken: value('CWS_REFRESH_TOKEN'),
    itemId: value('CWS_ITEM_ID'),
    publisherId: value('CWS_PUBLISHER_ID') || DEFAULT_PUBLISHER_ID,
  }
}

// ── файл для загрузки ────────────────────────────────────────────────────────

/** Самый свежий zip в .output — имя файла задаёт WXT, гадать его не надо.
 *  Ровно то же правило, что в конце scripts/build-release.mjs: там оно выбирает файл для
 *  показа, здесь — файл для отправки, и выбрать они обязаны один и тот же. */
export function newestZip(dir) {
  if (!existsSync(dir)) return null
  const zips = readdirSync(dir)
    .filter((name) => name.endsWith('.zip'))
    .map((name) => {
      const path = join(dir, name)
      const stat = statSync(path)
      return { path, name, at: stat.mtimeMs, size: stat.size }
    })
    .sort((a, b) => b.at - a.at)
  return zips[0] ?? null
}

// ── разговор с магазином ─────────────────────────────────────────────────────

/** Один сетевой вызов. Обрыв связи превращается в человеческий текст: иначе в логе
 *  оказывается «TypeError: fetch failed» без единого намёка, куда именно не достучались. */
async function call(fetchImpl, url, init) {
  let response
  try {
    response = await fetchImpl(url, init)
  } catch (err) {
    throw new CwsError(
      `не удалось соединиться с ${new URL(url).host}: ${err?.message ?? err}.\n` +
        '       Магазин не ответил вовсе — это сеть, а не отказ магазина. Запусти workflow\n' +
        '       заново; если повторяется — смотри status.cloud.google.com.',
    )
  }
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // Не JSON — бывает на страницах ошибок прокси. Оставляем text для сообщения.
  }
  return { response, json, text }
}

/** Понятные куски из ответа магазина: и «itemError», и обычная гугловая «error.message». */
function complaints(json, text) {
  const list = []
  for (const err of Array.isArray(json?.itemError) ? json.itemError : []) {
    list.push(String(err?.error_detail ?? err?.errorDetail ?? err?.detail ?? JSON.stringify(err)))
  }
  if (json?.error?.message) list.push(String(json.error.message))
  if (json?.error_description) list.push(String(json.error_description))
  if (!list.length && text) list.push(text.slice(0, 400))
  return list
}

/**
 * Договорка для всего, что случилось ПОСЛЕ того, как магазин принял пакет.
 *
 * Она стоит отдельной константы, потому что без неё человек делает самое очевидное и самое
 * дорогое: видит красный прогон, нажимает «Run workflow» ещё раз — и получает второй красный,
 * теперь уже с отказом «такая версия уже есть». А пакет лёг в черновик с первого раза, и
 * делать не надо было ничего.
 *
 * Поэтому один и тот же абзац добавляется в двух местах: когда не удалось спросить состояние
 * черновика и когда ожидание обработки исчерпано. Случаи разные, вывод для человека
 * одинаковый — не перезапускать, а пойти посмотреть.
 */
export const ALREADY_STAGED_NOTE =
  '       Пакет магазин уже ПРИНЯЛ — он лежит в черновике. Запускать workflow заново не надо:\n' +
  '       вторая сборка с той же версией будет отвергнута («такая версия уже есть»), и прогон\n' +
  '       уйдёт впустую.\n' +
  '       Что сделать: открыть Developer Dashboard → расширение → Package и посмотреть\n' +
  '       черновик глазами. Красный прогон здесь означает «не удалось подтвердить результат»,\n' +
  '       а не «загрузка не прошла».'

/** Похоже ли, что магазин отказал именно из-за версии — самая частая причина отказа и
 *  единственная, которую чинят не здесь, а в packages/extension/package.json. */
export function looksLikeVersionAlreadyUsed(details) {
  return details.some(
    (d) => /version/i.test(d) && /(same|already|exist|greater|higher|increase|larger)/i.test(d),
  )
}

/** Общая часть объяснения для любого отказа, который прислал магазин.
 *  `afterUpload` — пакет к этому моменту уже принят, и тогда речь идёт не об отказе, а о том,
 *  что мы не смогли УЗНАТЬ результат. Слова должны отличаться: «магазин отказался» про
 *  неотвеченный вопрос — неправда, и именно она толкает перезапустить прогон. */
function storeRefused(what, status, details, creds, { afterUpload = false } = {}) {
  if (looksLikeVersionAlreadyUsed(details)) {
    return (
      'магазин отказался принять пакет: такая версия у него уже есть.\n' +
      '       Магазин не принимает повторно версию, которую уже видел, — даже если внутри\n' +
      '       пакета всё поменялось.\n' +
      '       Что сделать: подними "version" в packages/extension/package.json (достаточно\n' +
      '       последней цифры), закоммить и запусти этот же workflow заново.\n' +
      `       Дословный ответ магазина: ${details.join(' | ')}`
    )
  }
  if (status === 401 || status === 403) {
    return (
      `магазин не пустил с этими доступами (${what}, HTTP ${status}).\n` +
      '       Так бывает, когда: refresh-токен отозван или выдан другим OAuth-клиентом;\n' +
      '       аккаунт, которым он выдан, не имеет прав на это расширение; в проекте Google\n' +
      '       Cloud выключен Chrome Web Store API.\n' +
      '       Что сделать: выпустить refresh-токен заново тем же клиентом и обновить секрет\n' +
      '       CWS_REFRESH_TOKEN в настройках репозитория.\n' +
      `       Дословный ответ магазина: ${details.join(' | ')}`
    )
  }
  if (status === 404) {
    return (
      `магазин не нашёл расширение «${creds.itemId}» у издателя «${creds.publisherId}» ` +
      `(${what}, HTTP 404).\n` +
      '       Что сделать: сверь CWS_ITEM_ID — это 32 буквы из адреса страницы расширения\n' +
      '       в магазине. Если расширение принадлежит групповому аккаунту разработчика,\n' +
      `       задай ещё CWS_PUBLISHER_ID — id издателя; по умолчанию подставляется\n` +
      `       «${DEFAULT_PUBLISHER_ID}», то есть владелец токена.`
    )
  }
  if (afterUpload) {
    return (
      `магазин не ответил на ${what} (HTTP ${status}).\n` +
      `       Дословный ответ магазина: ${details.join(' | ') || '(пусто)'}`
    )
  }
  return (
    `магазин отказался (${what}, HTTP ${status}).\n` +
    `       Дословный ответ магазина: ${details.join(' | ') || '(пусто)'}\n` +
    '       Опубликованную версию это не затронуло: пакет кладётся в черновик, а он\n' +
    '       обновляется только целиком и только при успешной загрузке.'
  )
}

/** Меняет вечный refresh-токен на часовой токен доступа. */
export async function requestAccessToken({ creds, fetchImpl }) {
  const body = new URLSearchParams({
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    refresh_token: creds.refreshToken,
    grant_type: 'refresh_token',
  })
  const { response, json, text } = await call(fetchImpl, OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  })
  if (!response.ok || !json?.access_token) {
    const details = complaints(json, text)
    throw new CwsError(
      `Google не выдал токен доступа (HTTP ${response.status}).\n` +
        '       Это вход, а не сама загрузка: до магазина дело не дошло. Так отвечают, когда\n' +
        '       refresh-токен отозван, протух или не подходит к этой паре client_id/secret\n' +
        '       (в ответе это обычно «invalid_grant»), либо когда client_secret не тот.\n' +
        '       Что сделать: выпустить refresh-токен заново тем же OAuth-клиентом и обновить\n' +
        '       секрет CWS_REFRESH_TOKEN в настройках репозитория.\n' +
        `       Дословный ответ Google: ${details.join(' | ') || '(пусто)'}`,
    )
  }
  return String(json.access_token)
}

/** Кладёт zip в черновик. Опубликованная версия при этом не меняется. */
export async function uploadPackage({ creds, accessToken, zipBytes, fetchImpl }) {
  // Content-Length намеренно не задаём: undici считает его сам по телу запроса, а заданный
  // вручную заголовок в fetch — источник расхождений между Node и браузером.
  const { response, json, text } = await call(fetchImpl, uploadUrl(creds.publisherId, creds.itemId), {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/zip' },
    body: zipBytes,
  })
  if (!response.ok) throw new CwsError(storeRefused('загрузка пакета', response.status, complaints(json, text), creds))
  return json ?? {}
}

/** Спрашивает состояние черновика. Ответ и печатается в лог, и решает, дождались ли мы.
 *  `afterUpload` = пакет уже принят магазином: тогда неудача здесь — это «не смогли узнать
 *  результат», и человеку надо сказать ровно это, вместе с «не перезапускай». */
export async function fetchDraftStatus({ creds, accessToken, fetchImpl, afterUpload = false }) {
  const { response, json, text } = await call(fetchImpl, statusUrl(creds.publisherId, creds.itemId), {
    method: 'GET',
    headers: { authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) {
    const why = storeRefused('запрос состояния черновика', response.status, complaints(json, text), creds, {
      afterUpload,
    })
    throw new CwsError(afterUpload ? `${why}\n${ALREADY_STAGED_NOTE}` : why)
  }
  return json ?? {}
}

// ── состояния ────────────────────────────────────────────────────────────────

export const UPLOAD_PENDING = 'pending'
export const UPLOAD_OK = 'ok'
export const UPLOAD_FAILED = 'failed'

/**
 * Магазин обрабатывает пакет не мгновенно, и называет это разными словами в разных ответах:
 * ответ на загрузку присылает uploadState (в том числе UPLOAD_IN_PROGRESS), состояние
 * черновика — lastAsyncUploadState. Сводим оба к трём исходам, а всё незнакомое считаем
 * «ещё думает»: принять неизвестное слово за успех — единственная по-настоящему дорогая
 * ошибка здесь, потому что тогда лог скажет «готово» про пакет, которого в черновике нет.
 */
export function classifyUploadState(state) {
  const s = String(state ?? '').toUpperCase()
  if (s.includes('SUCCESS') || s === 'OK' || s === 'PUBLISHED') return UPLOAD_OK
  if (s.includes('FAIL') || s.includes('ERROR') || s === 'NOT_FOUND') return UPLOAD_FAILED
  return UPLOAD_PENDING
}

const shown = (value) => (value === undefined || value === null || value === '' ? '(не сказано)' : String(value))
const yesNo = (value) => (value === true ? 'ДА' : value === false ? 'нет' : shown(value))

/** Строки отчёта о черновике — то, ради чего в логе можно не открывать панель. */
export function draftStateLines(status = {}) {
  return [
    `  обработка пакета         ${shown(status.lastAsyncUploadState)}`,
    `  опубликованная версия    ${shown(status.publishedItemRevisionStatus)}`,
    `  отправлено на ревью      ${shown(status.submittedItemRevisionStatus)}`,
    `  снято с публикации       ${yesNo(status.takenDown)}`,
    `  предупреждения магазина  ${yesNo(status.warned)}`,
  ]
}

// ── сценарий ─────────────────────────────────────────────────────────────────

const defaultSleep = (ms) => new Promise((done) => setTimeout(done, ms))
const defaultOut = (line = '') => process.stdout.write(`${line}\n`)

/**
 * Весь сценарий одной функцией, и все внешние зависимости — параметрами: так его можно
 * прогнать целиком без сети, с поддельным fetch, и проверить не только «что вернул», но и
 * КУДА ходил. Для гарантии «никогда не публикует» это существенно: она проверяется не только
 * чтением текста файла, но и списком фактически вызванных адресов.
 *
 * Возвращает код выхода (0 — пакет в черновике), а не завершает процесс.
 *
 * Все подменяемые части перечислены прямо в сигнатуре, а не разобраны внутри тела: у функции,
 * весь смысл которой — что её зависимости можно подменить, список этих зависимостей должен
 * быть виден там, где его ищут. Есть и вторая причина, поважнее вкусовой: переименуй здесь
 * ключ — и вызов, который его передавал, сломается МОЛЧА. Ключ станет неизвестным, подставится
 * значение по умолчанию, и тест, который хотел подсунуть поддельный fetch, тихо пойдёт в сеть.
 */
export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  outDir = OUT_DIR,
  readZip = (path) => readFileSync(path),
  sleep = defaultSleep,
  out = defaultOut,
  pollAttempts = POLL_ATTEMPTS,
  pollIntervalMs = POLL_INTERVAL_MS,
} = {}) {
  try {
    const unknown = argv.filter((arg) => arg !== '--dry-run')
    if (unknown.length) {
      throw new CwsError(
        `непонятный аргумент: ${unknown.join(', ')}.\n` +
          '       Скрипт умеет ровно два запуска:\n' +
          '         pnpm release:upload             — положить пакет в черновик\n' +
          '         pnpm release:upload --dry-run   — проверить доступы, в магазин не ходить\n' +
          '       Отправки на ревью среди них нет и не будет: её делает человек кнопкой\n' +
          '       «Submit for Review» в Developer Dashboard.',
      )
    }
    const dryRun = argv.includes('--dry-run')

    // Доступы — первым делом. В workflow этот скрипт с --dry-run стоит ДО сборки именно
    // поэтому: узнать про незаданный секрет через пять минут компиляции — впустую
    // потраченный прогон.
    const creds = readCredentials(env)
    const zip = newestZip(outDir)

    out()
    out(paint('1', dryRun ? 'ПРОВЕРКА ПЕРЕД ЗАГРУЗКОЙ В МАГАЗИН' : 'ЗАГРУЗКА В ЧЕРНОВИК CHROME WEB STORE'))
    out()
    out(`  доступы                заданы все ${REQUIRED_ENV.length}`)
    out(`  расширение (item id)   ${creds.itemId}`)
    out(
      `  издатель (publisher)   ${creds.publisherId}` +
        (creds.publisherId === DEFAULT_PUBLISHER_ID ? '  (по умолчанию; меняется CWS_PUBLISHER_ID)' : ''),
    )
    out(`  папка со сборками      ${outDir.replace(ROOT, '.')}`)
    out(`  файл для загрузки      ${zip ? `${zip.name}  (${mb(zip.size)})` : '(пока нет)'}`)
    out()

    if (dryRun) {
      out(paint('36', 'Это --dry-run: доступы на месте, в магазин скрипт не ходил.'))
      // Отсутствие zip здесь НЕ ошибка: в CI эта проверка стоит до шага сборки, и файла в
      // этот момент быть и не должно. Настоящий запуск на отсутствие файла ругается.
      out(
        zip
          ? 'Настоящий запуск отправил бы в черновик именно этот файл.'
          : 'Файла ещё нет — так и должно быть, если сборка впереди (в CI так и есть).',
      )
      out()
      return 0
    }

    if (!zip) {
      throw new CwsError(
        `в ${outDir.replace(ROOT, '.')} нет ни одного .zip — загружать нечего.\n` +
          '       Сначала собери пакет: pnpm release:extension\n' +
          '       Если сборка только что шла и упала — причина в её выводе выше; она специально\n' +
          '       не отдаёт файл, когда из него выпало боевое значение.',
      )
    }

    const zipBytes = readZip(zip.path)

    out(`${paint('33', '→')} получаю токен доступа`)
    const accessToken = await requestAccessToken({ creds, fetchImpl })

    out(`${paint('33', '→')} кладу пакет в черновик`)
    const uploaded = await uploadPackage({ creds, accessToken, zipBytes, fetchImpl })
    const immediate = classifyUploadState(uploaded.uploadState)
    if (immediate === UPLOAD_FAILED) {
      throw new CwsError(storeRefused('обработка пакета', 200, complaints(uploaded, ''), creds))
    }

    // Дальше пакет уже у магазина, и всё, что может пойти не так, — это НЕВОЗМОЖНОСТЬ УЗНАТЬ
    // результат, а не неудача загрузки. Отсюда afterUpload: он меняет и слова про неудачу, и
    // договорку в конце — ту же самую, что у исчерпанного ожидания ниже.
    const askStatus = () => fetchDraftStatus({ creds, accessToken, fetchImpl, afterUpload: true })

    out(`${paint('33', '→')} спрашиваю состояние черновика`)
    let status = await askStatus()

    // Большой пакет магазин обрабатывает не мгновенно и честно говорит об этом словом
    // IN_PROGRESS. Спрашиваем, пока не ответит определённо.
    if (immediate === UPLOAD_PENDING) {
      for (let attempt = 1; classifyUploadState(status.lastAsyncUploadState) === UPLOAD_PENDING; attempt++) {
        if (attempt > pollAttempts) {
          throw new CwsError(
            'магазин всё ещё обрабатывает пакет — дольше, чем скрипт готов ждать\n' +
              `       (${pollAttempts} попыток раз в ${Math.round(pollIntervalMs / 1000)} секунд).\n` +
              ALREADY_STAGED_NOTE,
          )
        }
        out(`${paint('33', '→')} магазин ещё обрабатывает пакет (попытка ${attempt} из ${pollAttempts})`)
        await sleep(pollIntervalMs)
        status = await askStatus()
      }
    }

    if (classifyUploadState(status.lastAsyncUploadState) === UPLOAD_FAILED) {
      throw new CwsError(
        `магазин принял файл, но обработать пакет не смог: ${shown(status.lastAsyncUploadState)}.\n` +
          '       Причину магазин пишет только в панели: Developer Dashboard → расширение →\n' +
          '       Package. Чаще всего это манифест или запрещённое содержимое в бандле.\n' +
          '       Опубликованная версия не изменилась — пользователи видят прежнюю.',
      )
    }

    out()
    out(paint('1', 'СОСТОЯНИЕ ЧЕРНОВИКА'))
    for (const line of draftStateLines(status)) out(line)
    out()
    out(paint('32;1', 'ГОТОВО — пакет лежит в черновике.'))
    out(`  версия черновика видна в Developer Dashboard → расширение → Package`)
    out()
    out('Дальше — вручную: на ревью расширение отправляет человек, кнопкой «Submit for Review».')
    out('Этот скрипт так не умеет — и это не забывчивость, а решение (docs/DELIVERY.md §6.6).')
    out()
    return 0
  } catch (err) {
    if (err instanceof CwsError) {
      out()
      out(`${paint('31;1', 'ОШИБКА')} ${err.message}`)
      out()
      return 1
    }
    out()
    out(`${paint('31;1', 'ОШИБКА')} непредвиденный сбой скрипта загрузки: ${err?.message ?? err}`)
    out(String(err?.stack ?? ''))
    out()
    return 1
  }
}

// Запуск только когда файл вызван напрямую: при импорте из теста ничего не происходит.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(await run({ argv: process.argv.slice(2), env: process.env }))
}
