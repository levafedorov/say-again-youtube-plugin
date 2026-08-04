#!/usr/bin/env node
// Сборка расширения для Chrome Web Store — одной командой, и с отказом собрать неправильную.
//
//   pnpm release:extension
//   pnpm release:extension --dry-run   — показать, что будет вшито, и ничего не собирать
//
// ЗАЧЕМ ЭТО СУЩЕСТВУЕТ.
//
// Расширение, которое лежит в магазине, собирается руками, и три значения передаются
// в командной строке при каждой сборке. Записаны они не были нигде: docs/DELIVERY.md §3
// утверждал, что боевые значения лежат в секретах GitHub, но собирает-то человек у себя,
// так что жили они в истории оболочки и в голове одного человека.
//
// Цена ошибки здесь не в том, что сборка упадёт, — она НЕ упадёт. Провал молчаливый:
//
//   • забыли WXT_STRIPE_PAYMENT_LINK  → бандл валиден, магазин его принимает, а у каждого
//     обновившегося пользователя кнопка «Обновить подписку» тихо отвечает «временно
//     недоступно» (packages/extension/src/entrypoints/background.ts, ~строка 402);
//   • ошиблись в WXT_BACKEND_URL      → расширение просит у пользователя разрешение ходить
//     на ЧУЖОЙ адрес (host_permissions выводится из этой переменной в wxt.config.ts) —
//     тоже без единой ошибки, тоже уезжает в магазин.
//
// Поэтому главное в этом файле — не сборка (она в три строки), а проверки вокруг неё:
// значения заданы здесь константами, проверяются ДО сборки и перепроверяются в готовом
// бандле ПОСЛЕ. Сборка, из которой молча выпала переменная, — ровно тот баг, ради которого
// скрипт написан, так что ловить его постфактум обязательно, а не «на всякий случай».
//
// И вторая половина ровно того же страха: проверять надо не «какой-нибудь» бандл, а бандл
// ИМЕННО ЭТОГО запуска. Шаг сборки умеет завершиться успехом, не собрав ничего: `pnpm
// --filter`, не нашедший ни одного пакета, печатает «No projects matched the filters» и
// выходит с кодом 0 — то есть шаг «прошёл». В .output при этом лежит бандл от прошлого
// раза: валидный, с правильным адресом бэкенда и правильной ссылкой на оплату. Все
// проверки ниже радостно подтвердили бы его, а в магазин уехал бы вчерашний zip — снова
// молча, снова без единой ошибки на экране. Поэтому у каждого файла, на который проверка
// опирается (manifest.json, файл со вшитой ссылкой на оплату, сам zip), спрашивается ещё и
// время записи: старше начала этого запуска — отказ.
//
// Почему боевые значения лежат прямо в коде и это не утечка: оба публичны по своей природе.
// Адрес бэкенда виден в host_permissions расширения (его читает и рецензент магазина, и любой
// пользователь), ссылка на оплату Stripe открывается в обычной вкладке браузера — она и
// предназначена для показа. Настоящие секреты (ключи Stripe, ключи Supabase) сюда не попадают
// и попасть не могут: расширение их не знает вовсе, они живут только на бэкенде.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'

// ── боевые значения ──────────────────────────────────────────────────────────
// Единственное место, где они записаны. Меняются здесь — и нигде больше.

/** Публичный адрес бэкенда. Из него wxt.config.ts выводит origin для host_permissions,
 *  и он же — источник адреса плеера повторения. Это наш собственный домен, а не адрес
 *  Cloud Run, специально: смена хостинга не должна стоить цикла ревью в магазине
 *  (docs/DELIVERY.md §2.1). */
const BACKEND_URL = 'https://api.say-again.app'

/** Ссылка на оплату Stripe (hosted Payment Link). Открывается в новой вкладке; доверие
 *  обеспечивает вебхук и client_reference_id, а не секретность самой ссылки. */
const STRIPE_PAYMENT_LINK = 'https://buy.stripe.com/5kQbJ1eOLb4u8omfvf4Rq00'

/** WXT_REVIEW_RELAY_URL в боевой сборке НЕ ЗАДАЁТСЯ — и это не забывчивость.
 *  В коде (src/lib/config.ts) стоит `WXT_REVIEW_RELAY_URL ?? `${BACKEND_URL}/review-player.html``,
 *  то есть «не задано» означает «страницу плеера отдаёт сам бэкенд», а он уже и https,
 *  и публичный. Важная тонкость: `??` срабатывает только на отсутствующем значении.
 *  Передать переменную ПУСТОЙ строкой — не то же самое, что не передавать: пустая строка
 *  прошла бы дальше как адрес, и плеер повторения молча остался бы чёрным. Поэтому ниже
 *  переменная не подставляется, а наоборот — вычищается из унаследованного окружения. */
const RELAY_URL_IS_DERIVED = `${BACKEND_URL}/review-player.html`

// ── пути и вывод ─────────────────────────────────────────────────────────────
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const EXT_DIR = join(ROOT, 'packages/extension')
const OUT_DIR = join(EXT_DIR, '.output')
const BUNDLE_DIR = join(OUT_DIR, 'chrome-mv3')

const tty = process.stdout.isTTY
const paint = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s)
const say = (line = '') => process.stdout.write(`${line}\n`)
const die = (msg) => {
  process.stdout.write(`\n${paint('31;1', 'ОШИБКА')} ${msg}\n`)
  process.exit(1)
}

// ── проверки ДО сборки ───────────────────────────────────────────────────────

/**
 * Не пускает в сборку значения, которых нет или которые очевидно не те. Именно этот
 * блок — смысл всего файла: неверное значение никак себя не проявит ни при сборке,
 * ни при загрузке в магазин, ни при установке — только у пользователя.
 */
function checkValues() {
  if (!BACKEND_URL) {
    die(
      'адрес бэкенда (BACKEND_URL) пустой.\n' +
        '       Должен быть похож на:  https://api.say-again.app\n' +
        '       Поправь константу в начале scripts/build-release.mjs.',
    )
  }
  let backend
  try {
    backend = new URL(BACKEND_URL)
  } catch {
    return die(
      `адрес бэкенда «${BACKEND_URL}» — не адрес вовсе.\n` +
        '       Должен быть похож на:  https://api.say-again.app',
    )
  }
  if (backend.protocol !== 'https:') {
    die(
      `адрес бэкенда «${BACKEND_URL}» не по https.\n` +
        '       В магазин уезжает сборка, которая просит разрешение ходить на этот адрес,\n' +
        '       и http там недопустим. Должно быть:  https://api.say-again.app',
    )
  }
  // Отдельно про localhost: это ровно та ошибка, которую легко не заметить — сборка
  // с адресом ноутбука валидна и молча просит у пользователя доступ к его же машине.
  if (/^(localhost|127\.|\[?::1)/.test(backend.hostname) || backend.hostname.endsWith('.invalid')) {
    die(
      `адрес бэкенда «${BACKEND_URL}» — местный или заглушка, в магазин с ним нельзя.\n` +
        '       Должно быть:  https://api.say-again.app',
    )
  }

  if (!STRIPE_PAYMENT_LINK) {
    die(
      'ссылка на оплату (STRIPE_PAYMENT_LINK) пустая.\n' +
        '       С пустой ссылкой сборка соберётся молча, а у пользователя кнопка «Обновить»\n' +
        '       будет отвечать «временно недоступно».\n' +
        '       Должна быть похожа на:  https://buy.stripe.com/5kQbJ1eOLb4u8omfvf4Rq00\n' +
        '       Взять её: Stripe → Payment Links → нужная ссылка.',
    )
  }
  const PREFIX = 'https://buy.stripe.com/'
  if (!STRIPE_PAYMENT_LINK.startsWith(PREFIX) || STRIPE_PAYMENT_LINK.length <= PREFIX.length) {
    die(
      `ссылка на оплату «${STRIPE_PAYMENT_LINK}» не похожа на ссылку Stripe.\n` +
        `       Должна начинаться с ${PREFIX} и иметь код после него, например:\n` +
        '       https://buy.stripe.com/5kQbJ1eOLb4u8omfvf4Rq00',
    )
  }
}

/**
 * Локальный packages/extension/.env — файл разработчика, в репозитории его нет. WXT читает
 * его при любой сборке, и переменные из него, которые мы НЕ задаём явно, спокойно уедут в
 * магазин. Опаснее всего WXT_REVIEW_RELAY_URL: после ручного тестирования там остаётся
 * вчерашний адрес туннеля cloudflared, который к утру мёртв, — и у всех пользователей
 * повторение карточек будет без звука, без единой ошибки на экране.
 */
function checkLocalEnvFiles() {
  const suspects = ['.env', '.env.local', '.env.production'].filter((f) => existsSync(join(EXT_DIR, f)))
  for (const file of suspects) {
    const body = readFileSync(join(EXT_DIR, file), 'utf8')
    const stray = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^WXT_REVIEW_RELAY_URL\s*=\s*\S/.test(l))
    if (stray.length) {
      die(
        `в packages/extension/${file} задан WXT_REVIEW_RELAY_URL:\n` +
          `         ${stray[0]}\n` +
          '       Этот адрес попадёт в боевую сборку вместо адреса бэкенда — скорее всего это\n' +
          '       забытый временный туннель, и у пользователей повторение будет молча без звука.\n' +
          `       Убери или закомментируй эту строку. В проде адрес плеера должен вывестись сам:\n` +
          `       ${RELAY_URL_IS_DERIVED}`,
      )
    }
  }
}

function extensionVersion() {
  const pkg = join(EXT_DIR, 'package.json')
  if (!existsSync(pkg)) die(`не найден ${pkg} — скрипт запущен не из корня репозитория?`)
  const version = JSON.parse(readFileSync(pkg, 'utf8')).version
  if (!version) die('в packages/extension/package.json нет поля version')
  return version
}

// ── сборка ───────────────────────────────────────────────────────────────────

/**
 * Окружение для дочерних процессов. Из унаследованного вычищаются ВСЕ WXT_*: если человек
 * до этого гонял стенд и экспортировал переменные в свою оболочку, они молча победили бы
 * (Vite отдаёт приоритет переменным процесса над .env). Боевые значения подставляются
 * ниже явно, и только они.
 */
function buildEnv() {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('WXT_')) env[key] = value
  }
  return { ...env, WXT_BACKEND_URL: BACKEND_URL, WXT_STRIPE_PAYMENT_LINK: STRIPE_PAYMENT_LINK }
}

/** Запускает один шаг и останавливает всё на первой же неудаче — внятной строкой, не трассой. */
function step(title, args, env) {
  say(`${paint('33', '→')} ${title}`)
  try {
    // shell: true — на Windows pnpm это pnpm.cmd, напрямую его не запустить.
    // stdio: 'inherit' — человек видит обычный вывод сборки в реальном времени.
    execFileSync('pnpm', args, { cwd: ROOT, env, stdio: 'inherit', shell: true })
  } catch (err) {
    const code = err.status ?? err.signal ?? '?'
    die(
      `шаг «${title}» завершился неудачей (код ${code}).\n` +
        '       Причина — в выводе выше. Сборка остановлена, готового файла нет.',
    )
  }
}

// ── свежесть: это точно собрано СЕЙЧАС? ──────────────────────────────────────

/**
 * Запас на грубые часы. Сравниваются два времени из разных источников: момент старта мы
 * берём у Node, время записи файла — у файловой системы, и совпадают они не идеально
 * (сетевые диски и старые файловые системы округляют время записи до секунд, а в CI файл
 * может лечь на диск, смонтированный с чуть разошедшимися часами). Две секунды снимают эту
 * рябь и ничего не прощают по существу: бандл от прошлого запуска отстаёт на минуты в самом
 * лучшем случае и на часы — в обычном.
 */
export const CLOCK_SLACK_MS = 2000

/** Время последней записи в файл в миллисекундах, или null, если файла нет. */
export function lastWriteTime(path) {
  try {
    return statSync(path).mtimeMs
  } catch {
    return null
  }
}

/** «18 ч 42 мин», «3 мин», «12 с» — без падежей, чтобы не согласовывать окончания. */
export function formatAge(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 90) return `${seconds} с`
  const minutes = Math.round(seconds / 60)
  if (minutes < 90) return `${minutes} мин`
  const hours = Math.floor(minutes / 60)
  if (hours >= 48) return `${Math.floor(hours / 24)} сут`
  const rest = minutes % 60
  return rest ? `${hours} ч ${rest} мин` : `${hours} ч`
}

/** Общий хвост обоих сообщений: почему шаги сборки при этом отчитались успехом. */
const WHY_NOTHING_WAS_BUILT =
  '       И это не противоречие с тем, что шаги сборки выше «прошли»: `pnpm --filter`,\n' +
  '       не нашедший НИ ОДНОГО пакета, печатает «No projects matched the filters» и\n' +
  '       выходит с кодом 0. Достаточно переименовать пакет — и все шаги отчитаются\n' +
  '       успехом, не собрав ничего. Проверь поле name в packages/extension/package.json\n' +
  '       и packages/shared/package.json: они должны быть ровно @say-again/extension и\n' +
  '       @say-again/shared — теми же именами, что стоят в шагах сборки выше.\n' +
  '       Чем это опасно без такой проверки: проверки бандла нашли бы и адрес бэкенда, и\n' +
  '       ссылку на оплату — но во ВЧЕРАШНЕМ бандле, и в магазин уехал бы вчерашний zip.'

/** Отставание, которое ещё можно объяснить не вчерашней сборкой, а сдвигом часов. */
const SUSPICIOUSLY_SMALL_GAP_MS = 60_000

/**
 * Приписка для маленького разрыва. Настоящий бандл от прошлого запуска отстаёт на часы;
 * отставание в секунды — это, скорее всего, часы, переведённые назад синхронизацией времени
 * посреди сборки. Тогда всё цело, и человеку надо сказать именно это, а не отправлять его
 * искать переименованный пакет, которого нет. Отказ при этом остаётся отказом: молча
 * пропустить сомнительный бандл в магазин хуже, чем потратить полторы минуты на перезапуск.
 */
const CLOCK_MIGHT_HAVE_JUMPED =
  '\n       Но разрыв здесь меньше минуты, а бандл от прошлого запуска отставал бы на часы.\n' +
  '       Поэтому вероятнее второе объяснение: часы машины прыгнули назад между стартом\n' +
  '       сборки и записью файла (обычное дело при синхронизации времени). Тогда ничего\n' +
  '       не сломано — просто запусти сборку ещё раз.'

/**
 * Единственное решение о свежести, вынесенное отдельно и без обращения к диску — чтобы его
 * можно было проверить тестом, не запуская настоящую двухминутную сборку
 * (scripts/build-release.test.mjs).
 *
 * Возвращает null, если файл записан этим запуском, и разбор проблемы с готовым текстом
 * для человека — если файл отсутствует или остался от прошлого раза.
 *
 * @param {object} args
 * @param {string} args.what      как называть файл в разговоре с человеком
 * @param {string} args.path      путь для показа
 * @param {number|null} args.writtenAt  время записи файла, null — файла нет
 * @param {number} args.startedAt время, когда начались шаги сборки
 */
export function stalenessProblem({ what, path, writtenAt, startedAt, slackMs = CLOCK_SLACK_MS }) {
  if (writtenAt == null) {
    return {
      kind: 'missing',
      ageMs: null,
      message:
        `${what} не появился после сборки:\n` +
        `         ${path}\n` +
        '       Шаг сборки закончился успешно, но файла нет — значит он ничего не собрал.\n' +
        WHY_NOTHING_WAS_BUILT,
    }
  }
  if (writtenAt + slackMs < startedAt) {
    const ageMs = startedAt - writtenAt
    return {
      kind: 'stale',
      ageMs,
      message:
        `${what} остался от прошлого запуска — эта сборка его не переписывала:\n` +
        `         ${path}\n` +
        `       последняя запись была ${formatAge(ageMs)} назад, а сборка началась только что.\n` +
        WHY_NOTHING_WAS_BUILT +
        (ageMs < SUSPICIOUSLY_SMALL_GAP_MS ? CLOCK_MIGHT_HAVE_JUMPED : ''),
    }
  }
  return null
}

/** Тот же вопрос, но с походом на диск и с остановкой всего на отрицательном ответе. */
function requireFresh(what, path, startedAt) {
  const problem = stalenessProblem({
    what,
    path: path.replace(ROOT, '.'), // читать длиннее некуда, а корень репозитория и так известен
    writtenAt: lastWriteTime(path),
    startedAt,
  })
  if (problem) die(problem.message)
}

// ── проверки ПОСЛЕ сборки ────────────────────────────────────────────────────

/** Все .js собранного бандла — payment link может лежать и в общем чанке, не только в background.js. */
function bundleJsFiles() {
  const files = []
  const stack = [BUNDLE_DIR]
  while (stack.length) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name.endsWith('.js')) files.push(full)
    }
  }
  return files
}

/**
 * Читает уже собранный бандл и убеждается, что значения в нём действительно есть. Проверка
 * до сборки говорит только о наших намерениях; сюда переменная могла и не доехать — на этом
 * и строился весь провал, ради которого написан скрипт.
 *
 * Первым делом — не содержимое, а возраст. Порядок здесь важен для человека: если сборка
 * отработала вхолостую и в .output лежит вчерашний СЛОМАННЫЙ бандл, то проверка содержимого,
 * сработавшая первой, обвинила бы «WXT не подхватил переменную» — и человек пошёл бы чинить
 * переменные, которых никто даже не читал. Возраст называет настоящую причину.
 *
 * @param {number} startedAt время, когда начались шаги сборки
 */
function verifyBundle(startedAt) {
  if (!existsSync(BUNDLE_DIR)) die(`сборка не появилась: нет папки ${BUNDLE_DIR}`)

  // 1. host_permissions — то, что увидит и рецензент магазина, и пользователь при установке.
  const manifestPath = join(BUNDLE_DIR, 'manifest.json')
  if (!existsSync(manifestPath)) die(`в сборке нет manifest.json (${manifestPath})`)
  requireFresh('собранный manifest.json', manifestPath, startedAt)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const wanted = `${new URL(BACKEND_URL).origin}/*`
  const granted = manifest.host_permissions ?? []
  if (!granted.includes(wanted)) {
    die(
      `в собранном manifest.json нет разрешения на бэкенд.\n` +
        `       Ожидалось:  ${wanted}\n` +
        `       Получилось: ${granted.join(', ') || '(пусто)'}\n` +
        '       Значит WXT не подхватил WXT_BACKEND_URL. Загружать это в магазин нельзя:\n' +
        '       расширение не сможет достучаться до бэкенда вообще.',
    )
  }

  // 2. ссылка на оплату — её отсутствие ничем себя не проявляет до нажатия «Обновить».
  const jsFiles = bundleJsFiles()
  const hit = jsFiles.find((f) => readFileSync(f, 'utf8').includes(STRIPE_PAYMENT_LINK))
  if (!hit) {
    die(
      'в собранных файлах нет ссылки на оплату Stripe.\n' +
        `       Искали: ${STRIPE_PAYMENT_LINK}\n` +
        '       Значит WXT не подхватил WXT_STRIPE_PAYMENT_LINK. Такая сборка соберётся и\n' +
        '       установится, но кнопка «Обновить подписку» у всех будет отвечать\n' +
        '       «временно недоступно». Загружать в магазин нельзя.',
    )
  }
  // Возраст спрашиваем и у этого файла отдельно, а не только у манифеста: свежесть надо
  // подтверждать ровно у тех файлов, на которые опёрлась проверка. Манифест пишет WXT, а
  // ссылка на оплату лежит в собранном коде — это разные стадии сборки.
  requireFresh('файл бандла со вшитой ссылкой на оплату', hit, startedAt)

  // 3. забытый туннель. Проверка до сборки смотрит только в .env; адрес мог прийти и
  //    из окружения сборочной машины, поэтому смотрим ещё и в результат.
  const tunnel = jsFiles.find((f) => readFileSync(f, 'utf8').includes('trycloudflare.com'))
  if (tunnel) {
    die(
      `в собранных файлах остался временный адрес туннеля (trycloudflare.com):\n` +
        `         ${tunnel.replace(ROOT, '.')}\n` +
        '       Это адрес от ручного тестирования, он живёт часы. У пользователей повторение\n' +
        '       карточек молча останется без звука. Загружать в магазин нельзя.',
    )
  }

  return { manifestPath, paymentLinkIn: hit }
}

/** Самый свежий zip в .output — имя файла задаёт WXT, гадать его не надо. */
function newestZip() {
  if (!existsSync(OUT_DIR)) return null
  const zips = readdirSync(OUT_DIR)
    .filter((n) => n.endsWith('.zip'))
    .map((n) => ({ path: join(OUT_DIR, n), at: statSync(join(OUT_DIR, n)).mtimeMs }))
    .sort((a, b) => b.at - a.at)
  return zips[0]?.path ?? null
}

// ── сценарий ─────────────────────────────────────────────────────────────────

/**
 * Весь скрипт целиком. Отдельной функцией — чтобы файл можно было импортировать в тест
 * (scripts/build-release.test.mjs) и не получить в ответ двухминутную сборку: запуск
 * происходит только тогда, когда файл вызвали напрямую (в самом низу).
 */
function main() {
  const DRY_RUN = process.argv.slice(2).includes('--dry-run')

  checkValues()
  checkLocalEnvFiles()
  const version = extensionVersion()

  say()
  say(paint('1', 'СБОРКА ДЛЯ CHROME WEB STORE'))
  say()
  say(`  версия расширения      ${paint('1', version)}`)
  say(`  адрес бэкенда          ${BACKEND_URL}`)
  say(`  ссылка на оплату       ${STRIPE_PAYMENT_LINK}`)
  say(`  плеер повторения       ${RELAY_URL_IS_DERIVED}  (не задаётся, выводится из адреса бэкенда)`)
  say(`  результат ляжет в      ${OUT_DIR.replace(ROOT, '.')}`)
  say()
  say('  Версию перед выкладкой надо поднять: магазин не принимает повторно ту, что у него уже есть.')
  say()

  if (DRY_RUN) {
    say(paint('36', 'Это --dry-run: проверки пройдены, сборка НЕ запускалась.'))
    const existing = newestZip()
    say(existing ? `Последний собранный файл: ${existing.replace(ROOT, '.')}` : 'Собранных файлов пока нет.')
    process.exit(0)
  }

  const env = buildEnv()

  // Время старта запоминается ДО первого шага и потом спрашивается у каждого файла, на
  // который опирается проверка. Всё, что старше этой отметки, собрано не этим запуском.
  const startedAt = Date.now()

  // Порядок обязателен: shared потребляется как СОБРАННЫЙ dist (его package.json exports
  // указывают на dist/), поэтому расширение, собранное раньше него, возьмёт вчерашнюю версию.
  step('собираю общий пакет shared', ['--filter', '@say-again/shared', 'build'], env)
  // Один шаг вместо двух, и это не экономия на проверках. `wxt zip` не «пакует готовое»: он
  // сам вызывает ту же самую сборку и только потом жмёт результат в архив — в его коде
  // (wxt/dist/core/zip.mjs) стоит тот же internalBuild(), что и во всём теле `wxt build`
  // (wxt/dist/core/build.mjs), с теми же настройками. Отдельный `build` перед ним собирал
  // расширение второй раз впустую: в ревью намерили 155 с на первую сборку и ещё 57 с внутри
  // zip. Сейчас весь скрипт целиком укладывается в 95–160 с, а на упаковку из уже собранного
  // уходит 0,2 с. Пока скрипт запускал человек раз в релиз, лишняя сборка была странностью;
  // теперь этот шаг делает CI на каждый пуш, и платить за него дважды не за что.
  // Проверить, что второй сборки не осталось: строка «Built extension in …» в выводе ниже
  // должна встретиться ровно один раз.
  step('собираю расширение и пакую zip для магазина', ['--filter', '@say-again/extension', 'zip'], env)

  // Проверяем ПОСЛЕ упаковки, а не до неё: zip делается из .output/chrome-mv3 сразу после
  // того, как тот же вызов его собрал, так что содержимое архива — это то, что лежит там
  // сейчас. Проверить раньше значило бы проверить не тот бандл, который уедет в магазин.
  const { paymentLinkIn } = verifyBundle(startedAt)

  const zip = newestZip()
  if (!zip) {
    die(
      `шаг упаковки прошёл, но zip в ${OUT_DIR.replace(ROOT, '.')} не появился.\n` +
        '       Загружать в магазин нечего — смотри вывод шага выше.',
    )
  }
  // Отдельно от бандла: zip — это то, что физически уедет в магазин, и брать его «самый
  // свежий из .output» без вопроса о возрасте значит однажды отправить туда прошлогодний.
  requireFresh('zip для магазина', zip, startedAt)

  say()
  say(paint('32;1', 'ГОТОВО'))
  say(`  версия     ${version}`)
  say(`  файл       ${zip}`)
  say(`  проверено  host_permissions содержит ${new URL(BACKEND_URL).origin}/*`)
  say(`             ссылка на оплату вшита (${paymentLinkIn.replace(BUNDLE_DIR, 'chrome-mv3')})`)
  say(`             и манифест, и код, и zip записаны этим запуском, а не остались от прошлого`)
  say()
  say('Дальше — вручную: Chrome Web Store → Developer Dashboard → загрузить этот файл.')
  say()
}

// Запуск только когда файл вызван напрямую: при импорте из теста ничего не происходит.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()
