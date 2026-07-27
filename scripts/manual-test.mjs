#!/usr/bin/env node
// Один запуск всего стенда для ручной проверки в настоящем браузере.
//
//   pnpm manual
//
// Что поднимается и ЗАЧЕМ именно в таком порядке:
//
//   1. relay  (:4700) — отдаёт ровно одну статическую страницу review-player.html.
//                       Страница на https://www.youtube.com не может встроить в себя
//                       localhost (Chrome молча блокирует internet → loopback), поэтому
//                       плееру повторения нужен НАСТОЯЩИЙ интернет-адрес.
//   2. tunnel        — cloudflared выдаёт временный https-адрес на этот relay.
//   3. build         — адрес туннеля ВШИВАЕТСЯ в сборку расширения
//                      (WXT_REVIEW_RELAY_URL), поэтому собирать можно только ПОСЛЕ
//                      того, как туннель назвал свой адрес. Обратный порядок даст
//                      расширение со вчерашним (уже мёртвым) адресом.
//   4. backend (:3000) — обычный API. Его туннелировать НЕ надо: его зовёт фоновый
//                      воркер расширения, а не страница YouTube, — ограничение на
//                      loopback к нему не относится. Плюс туннель открыл бы весь порт
//                      наружу; relay же отдаёт два безобидных статических файла.
//
// Флаги:
//   --no-tunnel   без туннеля и relay. Плеер повторения возьмёт localhost:3000 и
//                 останется чёрным — всё остальное (захват, перевод, вход) работает.
//   --no-build    не пересобирать расширение (когда меняешь только бэкенд).
//   --no-backend  не поднимать API (когда бэкенд уже запущен в другом окне).
//   --relay-port / --backend-port — если порты заняты.
//   --verbose     показывать полный вывод cloudflared (по умолчанию скрыт).
import { spawn } from 'node:child_process'
import { createConnection } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const IS_WIN = process.platform === 'win32'

const argv = process.argv.slice(2)
const has = (flag) => argv.includes(flag)
const valueOf = (flag, fallback) => {
  const i = argv.indexOf(flag)
  return i === -1 ? fallback : argv[i + 1]
}

const USE_TUNNEL = !has('--no-tunnel')
const DO_BUILD = !has('--no-build')
const RUN_BACKEND = !has('--no-backend')
const VERBOSE = has('--verbose')
const RELAY_PORT = Number(valueOf('--relay-port', '4700'))
const BACKEND_PORT = Number(valueOf('--backend-port', '3000'))
const OUT_DIR = join(ROOT, 'packages/extension/.output/chrome-mv3')

// ── вывод ────────────────────────────────────────────────────────────────────
const COLOR = { relay: '\x1b[35m', tunnel: '\x1b[36m', build: '\x1b[33m', backend: '\x1b[32m', '': '\x1b[34m' }
const say = (tag, line) => {
  const c = process.stdout.isTTY ? (COLOR[tag] ?? COLOR['']) : ''
  const r = process.stdout.isTTY ? '\x1b[0m' : ''
  process.stdout.write(`${c}[${tag || 'стенд'}]${r} ${line}\n`)
}
const die = (msg) => {
  say('', `\x1b[31mОШИБКА:\x1b[0m ${msg}`)
  void shutdown(1)
}

// ── дети и их корректное убийство ────────────────────────────────────────────
const children = []

function launch(tag, command, args, opts = {}) {
  // oneShot — команда, которая обязана завершиться (сборка). Для неё выход
  // это норма, а не падение стенда: её код возврата разбирает run().
  const { oneShot = false, ...spawnOpts } = opts
  // shell: true — на Windows pnpm/cloudflared это .cmd/.exe, напрямую spawn их не находит.
  const child = spawn(command, args, {
    cwd: ROOT,
    shell: true,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...spawnOpts,
    env: { ...process.env, ...(spawnOpts.env ?? {}) },
  })
  children.push({ tag, child })

  // cloudflared сыплет десятками строк проверки связи — из них человеку нужен
  // ровно адрес и настоящие ошибки. Остальное скрываем (видно с --verbose).
  const keep = (line) =>
    tag !== 'tunnel' ||
    VERBOSE ||
    /trycloudflare\.com|ERR|error|failed|WRN/i.test(line)

  const pump = (stream) => {
    let buf = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
      buf += chunk
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const line of lines) if (line.trim() && keep(line)) say(tag, line)
    })
  }
  pump(child.stdout)
  pump(child.stderr)

  child.on('exit', (code, signal) => {
    if (shuttingDown || oneShot) return
    say(tag, `процесс завершился (код ${code ?? signal})`)
    if (code !== 0) die(`«${tag}» упал — стенд неполон, гашу остальное`)
  })
  return child
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Гасит процесс ВМЕСТЕ С ПОТОМКАМИ и дожидается, пока это правда случится. */
function killTree({ tag, child }) {
  if (!child.pid || child.exitCode !== null) return Promise.resolve()
  if (!IS_WIN) {
    child.kill('SIGTERM')
    return Promise.resolve()
  }
  // На Windows shell:true означает, что child.pid — это cmd.exe, а настоящая
  // программа (cloudflared, tsx) висит под ним. kill() снял бы только оболочку и
  // ОСТАВИЛ бы cloudflared жить: он не держит порт, поэтому такой сирота
  // невидим и копится от запуска к запуску. /T снимает всё дерево, и мы
  // обязательно ДОЖИДАЕМСЯ taskkill — иначе process.exit убьёт его на полпути.
  return new Promise((res) => {
    const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    killer.once('exit', () => res())
    killer.once('error', (err) => {
      say(tag, `не удалось погасить: ${err.message}`)
      res()
    })
  })
}

let shuttingDown = false
async function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  say('', 'гашу стенд…')
  await Promise.all(children.map(killTree))

  // Проверяем, что правда погасли: молча оставить работающий туннель хуже, чем
  // сказать про него вслух.
  await sleep(300)
  const survivors = children.filter(({ child }) => child.pid && alive(child.pid))
  if (survivors.length) {
    say('', `\x1b[33mне погасли:\x1b[0m ${survivors.map((s) => `${s.tag} (PID ${s.child.pid})`).join(', ')}`)
    say('', 'снять вручную:  taskkill /PID <номер> /T /F')
  }
  process.exit(code)
}
process.on('SIGINT', () => void shutdown(0))
process.on('SIGTERM', () => void shutdown(0))

// ── ожидания ─────────────────────────────────────────────────────────────────
/** Ждёт строку https://…trycloudflare.com в выводе cloudflared. */
function awaitTunnelUrl(child, timeoutMs = 90_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    let seen = ''
    const timer = globalThis.setTimeout(() => {
      cleanup()
      rejectPromise(new Error('cloudflared за 90 секунд не назвал адрес'))
    }, timeoutMs)
    const onData = (chunk) => {
      seen += chunk.toString()
      const match = seen.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)
      if (match) {
        cleanup()
        resolvePromise(match[0])
      }
    }
    const cleanup = () => {
      globalThis.clearTimeout(timer)
      child.stdout.off('data', onData)
      child.stderr.off('data', onData)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
  })
}

/**
 * Требует, чтобы порт был СВОБОДЕН, прежде чем мы на нём что-то поднимем.
 *
 * Без этой проверки стенд врёт: если на порту уже висит чужой процесс (например
 * забытый relay от прошлой сессии или от другой копии проекта), то проверка
 * готовности «стучимся, пока не ответит» получит ответ ОТ ЧУЖОГО процесса,
 * напечатает «готов» — и туннель уедет наружу на неизвестно что.
 */
async function assertPortFree(port, what) {
  // Проверяем ПОДКЛЮЧЕНИЕМ, а не попыткой занять порт: на Windows привязка к уже
  // занятому порту молча удаётся (так работает SO_REUSEADDR), и проба «занять»
  // всегда рапортует «свободно». Попытка подключиться врать не умеет.
  const occupied = await Promise.all(
    ['127.0.0.1', '::1'].map(
      (host) =>
        new Promise((res) => {
          const sock = createConnection({ host, port, timeout: 1_500 })
          const done = (answer) => {
            sock.destroy()
            res(answer)
          }
          sock.once('connect', () => done(true))
          sock.once('error', () => done(false))
          sock.once('timeout', () => done(false))
        }),
    ),
  )
  if (!occupied.some(Boolean)) return
  const findIt = IS_WIN
    ? `netstat -ano | findstr :${port}   → потом  taskkill /PID <номер> /T /F`
    : `lsof -i :${port}   → потом  kill <номер>`
  throw new Error(
    `порт ${port} (${what}) уже занят другим процессом.\n` +
      `        Найти и погасить его:  ${findIt}\n` +
      `        Либо запусти на другом порту.`,
  )
}

/**
 * Предупреждает о забытых туннелях от прошлых запусков. Туннель не занимает порт,
 * поэтому проверкой портов его не поймать — он просто копится невидимо, и каждый
 * лишний держит открытый вход в интернет на твой компьютер.
 */
async function warnAboutStrayTunnels() {
  const [command, args] = IS_WIN
    ? ['tasklist', ['/FI', 'IMAGENAME eq cloudflared.exe', '/FO', 'CSV', '/NH']]
    : ['pgrep', ['-x', 'cloudflared']]
  const out = await new Promise((res) => {
    let buf = ''
    // Без shell: аргумент-фильтр содержит пробелы, а shell:true склеивает аргументы
    // без кавычек и ломает его. tasklist/pgrep — обычные программы, оболочка не нужна.
    const proc = spawn(command, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    proc.stdout.on('data', (c) => (buf += c))
    proc.once('exit', () => res(buf))
    proc.once('error', () => res(''))
  })
  const count = out.split(/\r?\n/).filter((l) => /cloudflared/i.test(l)).length
  if (count > 0) {
    say('tunnel', `\x1b[33mвнимание:\x1b[0m уже работает туннелей: ${count} — похоже, забыты от прошлых запусков`)
    say('tunnel', IS_WIN ? 'снять все:  taskkill /IM cloudflared.exe /F' : 'снять все:  pkill -x cloudflared')
  }
}

/** Стучится в url, пока не ответит (любым кодом) или не кончится терпение. */
async function awaitHttp(url, label, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2_000) })
      return true
    } catch {
      if (Date.now() > deadline) throw new Error(`${label} не ответил за ${timeoutMs / 1000} с (${url})`)
      await sleep(500)
    }
  }
}

/** Запускает разовую команду и ждёт её конца. */
function run(tag, command, args, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = launch(tag, command, args, { env, oneShot: true })
    child.on('exit', (code) =>
      code === 0 ? resolvePromise() : rejectPromise(new Error(`шаг «${tag}» завершился с кодом ${code} — смотри строки выше`)),
    )
  })
}

/** Проверяет, что адрес туннеля действительно попал в собранные файлы. */
function assertRelayBakedIn(host) {
  if (!existsSync(OUT_DIR)) throw new Error(`нет папки сборки ${OUT_DIR}`)
  const stack = [OUT_DIR]
  while (stack.length) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (/\.(js|html)$/.test(entry.name) && readFileSync(full, 'utf8').includes(host)) return full
    }
  }
  throw new Error(`адрес ${host} не найден в сборке — WXT не подхватил WXT_REVIEW_RELAY_URL`)
}

// ── сценарий ─────────────────────────────────────────────────────────────────
async function main() {
  say('', `корень: ${ROOT}`)
  if (BACKEND_PORT !== 3000) {
    // host_permissions в wxt.config.ts прибиты к localhost:3000; на другом порту
    // фоновый воркер получит отказ CORS ещё до запроса.
    say('', `\x1b[33mвнимание:\x1b[0m порт ${BACKEND_PORT} не прописан в host_permissions — правь wxt.config.ts`)
  }

  let relayUrl = null

  // Порты проверяем ДО первого запуска: лучше упасть сразу с внятной строкой,
  // чем поднять половину стенда и потом гасить её обратно.
  if (USE_TUNNEL) await assertPortFree(RELAY_PORT, 'страница плеера')
  if (RUN_BACKEND) await assertPortFree(BACKEND_PORT, 'API')

  if (USE_TUNNEL) {
    say('relay', `поднимаю страницу плеера на :${RELAY_PORT}`)
    launch('relay', 'pnpm', ['--filter', '@say-again/backend', 'relay:only'], {
      env: { RELAY_PORT: String(RELAY_PORT) },
    })
    await awaitHttp(`http://localhost:${RELAY_PORT}/review-player.html`, 'relay')
    say('relay', 'готов')

    await warnAboutStrayTunnels()
    say('tunnel', 'прошу у cloudflared временный https-адрес…')
    const tunnel = launch('tunnel', 'cloudflared', ['tunnel', '--url', `http://localhost:${RELAY_PORT}`])
    const base = await awaitTunnelUrl(tunnel)
    relayUrl = `${base}/review-player.html`
    say('tunnel', `адрес: ${relayUrl}`)
  } else {
    say('', 'без туннеля: плеер повторения будет чёрным, остальное работает')
  }

  if (DO_BUILD) {
    // shared/ потребляется как СОБРАННЫЙ dist, а не как исходники: без этого шага
    // расширение соберётся против вчерашней (или вовсе отсутствующей) версии.
    say('build', 'собираю общий пакет shared')
    await run('build', 'pnpm', ['--filter', '@say-again/shared', 'build'])

    say('build', 'собираю расширение' + (relayUrl ? ' с адресом туннеля' : ''))
    await run('build', 'pnpm', ['--filter', '@say-again/extension', 'build'], {
      ...(relayUrl ? { WXT_REVIEW_RELAY_URL: relayUrl } : {}),
      WXT_BACKEND_URL: `http://localhost:${BACKEND_PORT}`,
    })
    if (relayUrl) {
      const host = new URL(relayUrl).host
      const where = assertRelayBakedIn(host)
      say('build', `адрес туннеля вшит в сборку (${where.replace(ROOT, '.')})`)
    }
  } else {
    say('build', 'пропускаю сборку (--no-build)')
  }

  if (RUN_BACKEND) {
    say('backend', `поднимаю API на :${BACKEND_PORT}`)
    launch('backend', 'pnpm', ['--filter', '@say-again/backend', 'dev'])
    await awaitHttp(`http://localhost:${BACKEND_PORT}/review-player.html`, 'backend')
    say('backend', 'готов')
  } else {
    say('backend', 'пропускаю API (--no-backend)')
  }

  say('', '')
  say('', '\x1b[1mСТЕНД ГОТОВ\x1b[0m')
  say('', `  расширение     ${OUT_DIR}`)
  say('', `  API            http://localhost:${BACKEND_PORT}`)
  say('', `  плеер повтора  ${relayUrl ?? `http://localhost:${BACKEND_PORT}/review-player.html (без туннеля — чёрный экран)`}`)
  say('', '')
  say('', 'Загрузить расширение: chrome://extensions → «Режим разработчика» →')
  say('', '«Загрузить распакованное» → выбрать папку выше.')
  say('', 'Если расширение уже загружено — нажми на его карточке кнопку обновления (↻):')
  say('', 'адрес туннеля меняется при каждом запуске, старая сборка его не знает.')
  say('', '')
  say('', 'Ctrl+C — погасить всё разом.')

  // Держим процесс живым, пока не нажмут Ctrl+C.
  await new Promise(() => {})
}

main().catch((err) => die(err.message))
