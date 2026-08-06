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
import { inflateRawSync } from 'node:zlib'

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

/**
 * Потолок на ВСЁ ожидание, независимо от количества попыток.
 *
 * Зачем отдельно от POLL_ATTEMPTS: 60 попыток по 30 секунд — это полчаса сна, плюс до двух
 * минут на каждый запрос, то есть теоретический худший случай около двух с половиной часов.
 * Когда прогон убивает GitHub по своему тайм-ауту, он пишет СВОЙ текст, а наш — тот самый
 * абзац «пакет уже в черновике, не перезапускай» — не печатается вовсе. И человек делает
 * ровно то, от чего абзац его удерживал: жмёт кнопку снова и сжигает номер версии.
 *
 * Поэтому сдаёмся сами и раньше: свои сорок минут против девяноста у задания в workflow.
 * Проигрыш гонки здесь стоит дороже, чем лишние полчаса ожидания.
 */
export const POLL_BUDGET_MS = 40 * 60 * 1000

/** Сколько ждём ОДИН запрос. Количество попыток ограничивает ожидание в целом, но повисший
 *  запрос не ограничивает ничто, и в CI он висел бы до тайм-аута GitHub — шесть часов.
 *  Две минуты — с большим запасом: пакет весит около двухсот килобайт. */
export const REQUEST_TIMEOUT_MS = 120_000

/** Потолок на распаковку ОДНОЙ записи архива. Пакет весит около двухсот килобайт, так что
 *  64 МБ — запас в триста раз: честная сборка до него не дотянется никогда. Без потолка
 *  распаковка ничем не ограничена — замерено: файл в 597 КБ уводил процесс с 677 МБ до
 *  1299 МБ. Это не про злой умысел (файл берётся из своей же .output, а не из сети), а про
 *  то, что разборщик формата обязан знать свой предел. */
export const MAX_ENTRY_BYTES = 64 * 1024 * 1024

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
        // Без «файла нет»: эта фраза написана про CI, где сборка ещё впереди. Локально Лев
        // читает то же сообщение уже после сборки, и файл у него как раз есть.
        '       Проверка делается до сборки, так что время на сборку не потрачено.',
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

/** Имя архива расширения: wxt складывает его как `{{name}}-{{version}}-{{browser}}.zip`. */
export const CHROME_ZIP_SUFFIX = '-chrome.zip'

/**
 * Самый свежий архив РАСШИРЕНИЯ в .output. Ровно то же правило, что в конце
 * scripts/build-release.mjs: там оно выбирает файл для показа, здесь — файл для отправки, и
 * выбрать они обязаны один и тот же.
 *
 * Почему `-chrome.zip`, а не просто `.zip`. В ту же папку wxt умеет положить ВТОРОЙ архив —
 * с исходниками, `{{name}}-{{version}}-sources.zip`: его требует Mozilla для ревью, поэтому
 * zipSources включён по умолчанию для firefox и opera. Пишется он ВТОРЫМ, в том же вызове, —
 * а значит он же окажется самым свежим по времени.
 *
 * Тот день настал — 2026-08-05. Раньше здесь было написано «намерение выпускать под Firefox
 * есть, нет только команды сборки»; команда есть (`zip:firefox`, DD-33), и оба архива
 * действительно появляются в `.output/`. Правило «самый свежий .zip» отправило бы в магазин
 * ИСХОДНЫЙ КОД проекта уже сегодня, а не когда-нибудь. Отбор по имени — не запас прочности,
 * а то единственное, что этому мешает.
 *
 * Осмотр архива здесь не спасает, и полагаться на него нельзя: в архиве с исходниками нет
 * manifest.json, так что вышел бы отказ «файл не читается как пакет» — счастливая случайность,
 * а не защита. Эти два архива различает только имя, поэтому решает имя.
 */
export function newestZip(dir) {
  if (!existsSync(dir)) return null
  const zips = readdirSync(dir)
    .filter((name) => name.endsWith(CHROME_ZIP_SUFFIX))
    .map((name) => {
      const path = join(dir, name)
      const stat = statSync(path)
      return { path, name, at: stat.mtimeMs, size: stat.size }
    })
    .sort((a, b) => b.at - a.at)
  return zips[0] ?? null
}

// ── что внутри архива ────────────────────────────────────────────────────────
//
// ЗАЧЕМ ЭТО ЗДЕСЬ, а не в сборочном скрипте: `wxt zip` называет отладочный архив и боевой
// ОДИНАКОВО — say-againextension-<версия>-chrome.zip. По имени их не различить, по времени
// тоже: свежайшим окажется тот, который собрали последним, а не тот, который собрали
// правильно. В .output они лежат рядом.
//
// Отсюда сценарий, который иначе проходит молча: Лев среди недели собрал отладочную сборку,
// потом запустил `pnpm release:upload` — и в черновик уехал бандл, который просит доступ к
// http://localhost:3000 и не знает ссылки на оплату. Все проверки боевых значений живут в
// scripts/build-release.mjs и срабатывают только когда запускают ЕГО; отдельный запуск
// загрузки не запускает его вовсе.
//
// Поэтому смотрим внутрь — и задаём ТРИ вопроса, ровно те же три, что задаёт себе
// scripts/build-release.mjs после сборки:
//
//   1. host_permissions смотрит на настоящий публичный бэкенд, а не на машину разработчика;
//   2. внутри есть ссылка на оплату Stripe;
//   3. внутри не осталось временного адреса туннеля с ручного тестирования.
//
// Второй вопрос добавлен не для симметрии. Из этих двух пропаж хуже именно она: неверный
// адрес бэкенда виден в host_permissions — его видит и рецензент магазина, — а пропавшая
// ссылка на оплату не видна НИКОМУ. Пакет спокойно проходит ревью, публикуется, и с этого
// момента у каждого уже установленного пользователя кнопка «Обновить подписку» отвечает
// «временно недоступно». Ни одной строчки в логе при этом не появится.
//
// Все три вопроса намеренно заданы ГРУБО — «ссылка такой формы есть», а не «ссылка равна
// вот этой». Боевые значения записаны константами в scripts/build-release.mjs, и второго
// дома у них здесь не будет: две копии одной правды расходятся молча, а сверять точное
// значение — работа того скрипта, который его и подставляет.
//
// Третий вопрос задаётся ВСЕМУ ТЕКСТУ в архиве, а не только .js, и это не широкий жест на
// всякий случай. Плеер повторения — это HTML-страница, а адрес её берётся из адреса бэкенда
// (docs/DELIVERY.md §6.2), и туннель на этом проекте вообще существует ровно ради ручной
// проверки этого плеера: youtube.com не может встроить localhost. То есть файл, в котором
// вероятнее всего останется вчерашний trycloudflare.com, — это именно тот файл, который
// проверка по .js не читает. Цена: страница не открывается, у карточек НЕТ ЗВУКА, и об этом
// никто нигде не сообщает (DD-27, T-65). Временному адресу туннеля не место ни в одном файле
// готового пакета — без исключений, поэтому и проверка без списка исключений.
//
// Никакого файла-метки: метка — это договорённость между двумя скриптами, которая ломает
// ручную пересборку и ничего при этом не объясняет.

/** Разбирает центральный каталог zip: имена всех записей и как их прочитать.
 *
 *  Читаем именно каталог, а не локальные заголовки: у записи, упакованной потоком, размеры
 *  в локальном заголовке нулевые (они уезжают в data descriptor после данных), и наивное
 *  чтение вернуло бы пустоту. */
function zipCatalog(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const EOCD = 0x06054b50
  const CENTRAL = 0x02014b50

  let eocd = -1
  const lastPossible = Math.max(0, buf.length - 22)
  const earliest = Math.max(0, buf.length - (0xffff + 22))
  for (let i = lastPossible; i >= earliest; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('в файле нет оглавления zip (End of Central Directory)')

  const count = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (cdOffset === 0xffffffff) throw new Error('zip64 не поддерживается')

  const entries = []
  let p = cdOffset
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL) break
    const method = buf.readUInt16LE(p + 10)
    const compressedSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    entries.push({
      name,
      read() {
        const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28)
        const raw = buf.subarray(start, start + compressedSize)
        if (method === 0) return raw
        // Переполнение потолка вылетит обычной ошибкой — и станет человеческим текстом там же,
        // где битый архив: всё чтение записей обёрнуто в readEntry ниже.
        if (method === 8) return inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES })
        throw new Error(`неизвестный способ сжатия (${method})`)
      },
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/** Достаёт один файл из zip. Своими руками, потому что в Node нет чтения zip, а тащить ради
 *  одного манифеста зависимость в корень репозитория — плохой обмен. */
export function readZipEntry(bytes, wanted) {
  return zipCatalog(bytes).find((entry) => entry.name === wanted)?.read() ?? null
}

/** Адрес из host_permissions вида `https://api.say-again.app/*` — нас интересует только хост. */
function originOf(pattern) {
  const match = /^(https?):\/\/([^/*]+)/.exec(String(pattern))
  return match ? { scheme: match[1], host: match[2].toLowerCase() } : null
}

/** Временный туннель ручного тестирования. Живёт часы, поэтому в пакете ему не место нигде. */
const TUNNEL_NEEDLE = 'trycloudflare.com'

/** Признаки НЕбоевого адреса: машина разработчика, заглушка, временный туннель. */
function looksLocal({ scheme, host }) {
  return (
    scheme !== 'https' ||
    host === 'localhost' ||
    host.startsWith('localhost:') ||
    host.startsWith('127.') ||
    host.startsWith('[::1') ||
    host.endsWith('.invalid') ||
    host.endsWith(TUNNEL_NEEDLE)
  )
}

/**
 * Похоже ли содержимое записи на текст.
 *
 * Вопрос задаётся СОДЕРЖИМОМУ, а не расширению файла, и это принципиально: список расширений
 * пришлось бы дополнять при появлении каждого нового типа, и ровно такой список уже один раз
 * пропустил html. Признак простой и надёжный в обе стороны: в тексте не бывает нулевого
 * байта, а в png, woff и jpeg он есть с первых же байтов (у png — прямо в заголовке).
 *
 * Зачем вообще отделять двоичные: искать в них строку — это и лишняя работа, и, в принципе,
 * возможное совпадение байтов внутри картинки, из которого получился бы отказ с бессмысленным
 * объяснением («туннель в icon/128.png»). Смотрим первые 8 КБ — заголовок формата попадает в
 * них заведомо, а читать всё целиком ради ответа «да/нет» незачем.
 */
const looksBinary = (data) => data.subarray(0, 8192).includes(0)

/** Ссылка на оплату — по ФОРМЕ, а не по значению: `https://buy.stripe.com/` и что-то после.
 *  Ровно тот же вопрос, который задаёт себе scripts/build-release.mjs, только без сверки с
 *  конкретной константой — она живёт там, и второго дома у неё не будет. */
const PAYMENT_LINK_SHAPE = /https:\/\/buy\.stripe\.com\/[^\s"'`)\]]+/

/**
 * Отказывается отдавать в магазин архив, который собран не боевой командой.
 *
 * Что проверяем и чего НЕ проверяем: боевые значения записаны константами в
 * scripts/build-release.mjs, и повторять их здесь мы не будем — два места для одной правды
 * разъедутся, и разъедутся молча. Вопросы здесь грубее и от значений не зависят: бандл
 * смотрит на настоящий публичный бэкенд? ссылка на оплату вообще есть? туннеля не осталось?
 */
export function inspectArchive(bytes) {
  // Разобрать оглавление и достать запись — две РАЗНЫЕ возможности сломаться, и обе кончаются
  // одинаково для человека: файл нечитаем, надо пересобрать. Оглавление может быть целым, а
  // запись — битой, смещение может показывать за конец файла, способ сжатия может оказаться
  // незнакомым. Раньше в try/catch попадало только оглавление, и любая из трёх остальных
  // причин выдавала Льву трассировку из недр zlib вместо объяснения. Widening из 3f6e743
  // расширило и это: теперь читается каждая запись, включая картинки.
  const unreadable = (err) =>
    new CwsError(
      `файл не читается как zip: ${err?.message ?? err}.\n` +
        '       Загружать в магазин можно только целый архив, собранный командой\n' +
        '       pnpm release:extension. Похоже, файл повреждён или недописан.',
    )

  let catalog
  try {
    catalog = zipCatalog(bytes)
  } catch (err) {
    throw unreadable(err)
  }

  /** Единственный способ прочитать запись: любая поломка внутри становится тем же текстом. */
  const readEntry = (entry) => {
    try {
      return entry.read()
    } catch (err) {
      throw unreadable(`${err?.message ?? err} (в файле ${entry.name})`)
    }
  }

  const manifestEntry = catalog.find((entry) => entry.name === 'manifest.json')
  const raw = manifestEntry ? readEntry(manifestEntry) : null
  if (!raw) {
    throw new CwsError(
      'в архиве нет manifest.json — это не пакет расширения.\n' +
        '       Собери боевой пакет заново: pnpm release:extension',
    )
  }

  let manifest
  try {
    manifest = JSON.parse(raw.toString('utf8'))
  } catch (err) {
    throw new CwsError(`manifest.json внутри архива не читается как JSON: ${err?.message ?? err}.`)
  }

  const patterns = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : []
  const origins = patterns.map(originOf).filter(Boolean)
  const stray = origins.filter(looksLocal)
  const production = origins.filter((o) => !looksLocal(o))

  if (stray.length || !production.length) {
    throw new CwsError(
      'этот архив собран НЕ боевой командой — загружать его нельзя.\n' +
        (stray.length
          ? `       Расширение внутри просит доступ к: ${stray.map((o) => `${o.scheme}://${o.host}`).join(', ')}\n`
          : '       В манифесте вообще нет адреса бэкенда (host_permissions пуст).\n') +
        '       Так выглядит отладочная сборка. Отличить её от боевой по имени файла нельзя:\n' +
        '       wxt называет оба архива одинаково, и в .output они лежат рядом.\n' +
        '       Если такая сборка уедет в магазин, у всех пользователей расширение будет\n' +
        '       ходить в никуда, а кнопка «Обновить подписку» — молча отвечать «временно\n' +
        '       недоступно».\n' +
        '       Что сделать: pnpm release:extension — и запустить загрузку заново.',
    )
  }

  // Дальше — то, чего в манифесте не видно: содержимое пакета. Проходим по нему один раз.
  //
  // Два вопроса с РАЗНОЙ шириной, и разница намеренная:
  //   • ссылка на оплату засчитывается только в .js — она попадает в код, и только код её
  //     использует. Найденная в карте исходников или в вёрстке, она означала бы, что рабочего
  //     значения в бандле нет, а проверка при этом выглядела бы здоровой;
  //   • туннель ищется в любом ТЕКСТЕ — см. длинное объяснение в шапке этого раздела.
  let paymentLink = null
  let tunnelIn = null
  for (const entry of catalog) {
    if (entry.name.endsWith('/')) continue // запись-папка, содержимого нет
    const data = readEntry(entry)
    if (looksBinary(data)) continue

    if (!tunnelIn && data.includes(TUNNEL_NEEDLE)) tunnelIn = entry.name
    if (!paymentLink && entry.name.endsWith('.js')) {
      const hit = PAYMENT_LINK_SHAPE.exec(data.toString('utf8'))
      if (hit) paymentLink = { file: entry.name, link: hit[0] }
    }
  }

  // Туннель — первым: он означает, что архив вообще остался от ручного тестирования.
  if (tunnelIn) {
    throw new CwsError(
      `внутри пакета остался временный адрес туннеля (trycloudflare.com): ${tunnelIn}\n` +
        '       Это адрес от ручного тестирования, он живёт часы. Снаружи такая сборка выглядит\n' +
        '       боевой — с host_permissions всё в порядке, — а у пользователей повторение\n' +
        '       карточек молча останется без звука.\n' +
        '       Что сделать: pnpm release:extension — и запустить загрузку заново.',
    )
  }

  if (!paymentLink) {
    throw new CwsError(
      'в пакете нет ссылки на оплату Stripe — загружать его нельзя.\n' +
        '       Ни в одном .js внутри архива нет адреса вида https://buy.stripe.com/…\n' +
        '       Так выглядит сборка, собранная без WXT_STRIPE_PAYMENT_LINK. Из всех пропаж эта\n' +
        '       самая дорогая, потому что её никто не заметит: неверный адрес бэкенда виден в\n' +
        '       host_permissions даже рецензенту магазина, а пропавшая ссылка не видна никому.\n' +
        '       Пакет пройдёт ревью, опубликуется — и с этого момента у КАЖДОГО уже\n' +
        '       установленного пользователя кнопка «Обновить подписку» будет отвечать\n' +
        '       «временно недоступно». Ни одной ошибки при этом нигде не появится.\n' +
        '       Что сделать: pnpm release:extension — она подставляет ссылку сама и проверяет\n' +
        '       её в готовом бандле.',
    )
  }

  return {
    version: manifest.version,
    origins: production.map((o) => `${o.scheme}://${o.host}`),
    paymentLinkIn: paymentLink.file,
  }
}

// ── разговор с магазином ─────────────────────────────────────────────────────

/**
 * Один сетевой вызов. Обрыв связи превращается в человеческий текст: иначе в логе
 * оказывается «TypeError: fetch failed» без единого намёка, куда именно не достучались.
 *
 * Здесь же два запрета, и оба — не перестраховка:
 *
 * `redirect: 'error'` — по умолчанию fetch ХОДИТ по перенаправлениям и несёт заголовок
 * Authorization дальше. Проверено на живом сервере: ответ 302 на тот же хост уводит запрос
 * на другой адрес, метод при этом понижается до GET, а токен уезжает вместе с ним. Это
 * означало бы авторизованный запрос по адресу, которого нет ни в одном файле репозитория, —
 * то есть обещание «этот код не публикует» держалось бы на чужой доброй воле, а не на нашем
 * коде. Оба наших адреса — стабильные ресурсы Google, законных перенаправлений там нет:
 * перенаправление означает, что мы разговариваем не с тем, с кем думаем.
 *
 * `signal` — иначе повисший запрос висит до тайм-аута GitHub, то есть до шести часов.
 * Ожидание ограничено количеством попыток, но одна попытка ничем не ограничена.
 */
async function call(fetchImpl, url, init) {
  let response
  try {
    response = await fetchImpl(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    const why = String(err?.cause?.message ?? err?.message ?? err)
    if (err?.name === 'TimeoutError' || /timeout|aborted/i.test(why)) {
      throw new CwsError(
        `${new URL(url).host} не ответил за ${Math.round(REQUEST_TIMEOUT_MS / 1000)} секунд.\n` +
          '       Запрос оборван нами, а не отвергнут магазином. Запусти workflow заново;\n' +
          '       если повторяется — смотри status.cloud.google.com.',
      )
    }
    if (/redirect/i.test(why)) {
      throw new CwsError(
        `${new URL(url).host} ответил перенаправлением, и запрос дальше не пошёл.\n` +
          '       Мы намеренно не ходим по перенаправлениям: у этих адресов Google законных\n' +
          '       перенаправлений нет, а идти по ним значило бы унести токен доступа на адрес,\n' +
          '       которого нет ни в одном файле репозитория.\n' +
          `       Дословно: ${why}`,
      )
    }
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

/**
 * Токен доступа этого запуска. Хранится, чтобы вычищать его из чужих текстов ПО ЗНАЧЕНИЮ.
 *
 * Так делает и сам GitHub: он не угадывает форму секрета, он знает строку и вымарывает её
 * везде, где она встретилась. Поэтому и работает. Проверка по форме заведомо неполна — токен
 * приходит и как `?access_token=…` в адресе, и как `Authorization:` без слова Bearer, и как
 * `{"token":…}`, и просто внутри HTML-страницы ошибки, — и каждый новый способ пришлось бы
 * дописывать после того, как он однажды утёк.
 */
let currentAccessToken = null

/**
 * Вычищает из чужого текста секреты — ДО того, как он попадёт в лог.
 *
 * Зачем: в сообщение об ошибке мы кладём ответ чужого сервера как есть, а страница ошибки
 * прокси вполне может отразить в теле заголовки запроса — вместе с токеном. Проверено, именно
 * так и вышло.
 *
 * В CI дыры и не было: `::add-mask::` печатается с точным значением до первого запроса, и
 * дальше GitHub замазывает его в любом виде. Закрывается здесь ЛОКАЛЬНЫЙ запуск, где
 * `::add-mask::` намеренно не печатается: некому его исполнить.
 *
 * Проверки по форме оставлены вторым слоем — они ловят refresh-токен и client_secret, которых
 * в `currentAccessToken` нет.
 */
export function redactSecrets(text) {
  let out = String(text)
  // Точное значение — первым и главным. Короткое значение не трогаем: подстрока в три символа
  // изрешетила бы весь текст.
  if (currentAccessToken && currentAccessToken.length >= 8) {
    out = out.split(currentAccessToken).join('«скрыт»')
  }
  return out
    .replace(/Bearer\s+[\w.\-~+/=]+/gi, 'Bearer «скрыт»')
    .replace(/("(?:access_token|refresh_token|client_secret|id_token|token)"\s*:\s*")[^"]*"/gi, '$1«скрыт»"')
}

/** Понятные куски из ответа магазина: и «itemError», и обычная гугловая «error.message».
 *  Всё, что сюда попадает, пришло снаружи, поэтому чистится без исключений. */
function complaints(json, text) {
  const list = []
  for (const err of Array.isArray(json?.itemError) ? json.itemError : []) {
    list.push(String(err?.error_detail ?? err?.errorDetail ?? err?.detail ?? JSON.stringify(err)))
  }
  if (json?.error?.message) list.push(String(json.error.message))
  if (json?.error_description) list.push(String(json.error_description))
  // Чистим ДО обрезки: иначе обрезанный «хвост» токена всё равно уедет в лог.
  if (!list.length && text) list.push(redactSecrets(text).slice(0, 400))
  return list.map(redactSecrets)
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
  // Запоминаем ТОЧНОЕ значение сразу же, до первого запроса с ним: с этого момента оно
  // вычищается из любого чужого текста, в какой бы форме там ни оказалось.
  currentAccessToken = String(json.access_token)
  return currentAccessToken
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
  pollBudgetMs = POLL_BUDGET_MS,
  now = () => Date.now(),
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
        `в ${outDir.replace(ROOT, '.')} нет ни одного файла *${CHROME_ZIP_SUFFIX} — загружать нечего.\n` +
          '       Имя важно: так называется архив расширения, а рядом может лежать архив с\n' +
          '       исходниками (*-sources.zip), который в магазин отправлять нельзя. Если в папке\n' +
          '       zip-файлы есть, но подходящего нет — значит собрано не то.\n' +
          '       Сначала собери пакет: pnpm release:extension\n' +
          '       Если сборка только что шла и упала — причина в её выводе выше; она специально\n' +
          '       не отдаёт файл, когда из него выпало боевое значение.',
      )
    }

    const zipBytes = readZip(zip.path)

    // Смотрим ВНУТРЬ архива до того, как что-либо отправлять: отладочная сборка называется
    // так же, как боевая, и отличается только содержимым.
    const inside = inspectArchive(zipBytes)
    out(`  версия в пакете        ${paint('1', inside.version ?? '(не указана)')}`)
    out(`  бэкенд в пакете        ${inside.origins.join(', ')}`)
    out(`  ссылка на оплату       на месте (${inside.paymentLinkIn})`)
    out()

    out(`${paint('33', '→')} получаю токен доступа`)
    const accessToken = await requestAccessToken({ creds, fetchImpl })
    // Токен добыт на ходу — он НЕ секрет репозитория, и GitHub сам его не замажет: он
    // замазывает только точные значения своих секретов. Просим замазать явно, до первого
    // запроса, чтобы токен не смог попасть в лог даже через чужой текст ошибки.
    if (env.GITHUB_ACTIONS) out(`::add-mask::${accessToken}`)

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
    const waitingSince = now()
    let status = await askStatus()

    // Ждём ВСЕГДА, а не только когда ответ на загрузку был неопределённым.
    //
    // Загрузка файла и обработка пакета — два разных события, ровно поэтому у магазина есть
    // отдельное поле lastAsyncUploadState. «SUCCESS» в ответе на загрузку означает «файл
    // принят», а не «пакет разобран». Раньше при таком ответе цикл ожидания пропускался
    // целиком, и состояние IN_PROGRESS проезжало мимо проверки — скрипт печатал ГОТОВО, ничего
    // не зная. Цена ошибки не абстрактная: Лев верит логу, жмёт Submit for Review — и на ревью
    // уезжает ПРЕДЫДУЩИЙ пакет, потому что обработка нового на самом деле провалилась.
    for (let attempt = 1; classifyUploadState(status.lastAsyncUploadState) === UPLOAD_PENDING; attempt++) {
      const waited = now() - waitingSince
      // Два потолка, и второй важнее первого. По попыткам мы сдаёмся после POLL_ATTEMPTS,
      // но каждый запрос может ещё и висеть до REQUEST_TIMEOUT_MS, так что худший случай по
      // попыткам далеко выходит за тайм-аут задания в workflow. Проиграть эту гонку —
      // значит не напечатать ALREADY_STAGED_NOTE вовсе: прогон убьёт GitHub со своим текстом,
      // Лев не увидит «не перезапускай» и сожжёт номер версии на втором красном.
      if (attempt > pollAttempts || waited > pollBudgetMs) {
        // Формулировка покрывает оба случая: и «обрабатывает и обрабатывает», и ответ, в
        // котором про обработку не сказано вообще ничего. Второй выглядит как первый и
        // ровно так же не даёт права печатать ГОТОВО.
        throw new CwsError(
          'магазин так и не сказал, чем кончилась обработка пакета\n' +
            `       (ждали ${Math.round(waited / 1000)} секунд, попыток ${attempt - 1} из ${pollAttempts};\n` +
            `       последнее, что он ответил про обработку: ${shown(status.lastAsyncUploadState)}).\n` +
            ALREADY_STAGED_NOTE,
        )
      }
      out(`${paint('33', '→')} магазин ещё обрабатывает пакет (попытка ${attempt} из ${pollAttempts})`)
      await sleep(pollIntervalMs)
      status = await askStatus()
    }

    // И печатаем ГОТОВО только на явном успехе. Всё остальное — включая пустой ответ, в котором
    // нет ни одного факта, — это «не подтвердилось», а не «получилось».
    if (classifyUploadState(status.lastAsyncUploadState) !== UPLOAD_OK) {
      // Здесь ALREADY_STAGED_NOTE не годится: он утверждает, что пакет лежит в черновике, а
      // при провале разбора это неправда. Совет «не перезапускай» тот же, причина другая.
      throw new CwsError(
        `магазин принял файл, но обработать пакет не смог: ${shown(status.lastAsyncUploadState)}.\n` +
          '       Причину магазин пишет только в панели: Developer Dashboard → расширение →\n' +
          '       Package. Чаще всего это манифест или запрещённое содержимое в бандле.\n' +
          '       Опубликованная версия не изменилась — пользователи видят прежнюю.\n' +
          '       Перезапуск сам по себе не поможет: версию магазин уже израсходовал. Надо\n' +
          '       починить пакет, поднять "version" в packages/extension/package.json и\n' +
          '       собрать заново.',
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
