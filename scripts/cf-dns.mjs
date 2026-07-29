#!/usr/bin/env node
// Cloudflare DNS for say-again.app — the one place records are written from.
//
//   node scripts/cf-dns.mjs list
//   node scripts/cf-dns.mjs add <type> <name> <content> [--proxied]
//   node scripts/cf-dns.mjs delete <name> <type> <content>
//
// Exists so the agent can hold a NARROW permission (`Bash(node scripts/cf-dns.mjs:*)`)
// instead of a blanket "may call any HTTP endpoint". The rule matches this file and
// nothing else, and what this file can do is exactly what is below — read the zone, add
// a record, delete a record. It cannot be talked into anything wider.
//
// The token is a single-purpose, one-zone, DNS-edit credential kept OUTSIDE the repo at
// TOKEN_PATH. It is read here and never printed: no echo, no error message that could
// contain it, and failures report Cloudflare's own message only. It is meant to be
// revoked once the production rollout finishes (docs/DELIVERY.md §10 hygiene).
//
// `name` is relative to the zone: '@' for the apex, 'www' for www.say-again.app.
//
// PROXYING IS NOT COSMETIC. Two live records depend on opposite settings:
//   api.say-again.app  MUST be proxied — a Cloudflare Worker rewrites the Host header on
//                      the way to Cloud Run, which routes by Host and 404s without it.
//   say-again.app      MUST NOT be proxied — GitHub Pages validates the domain and issues
//                      its own certificate over plain HTTP, which a proxy intercepts.
// So `add` requires the choice to be explicit rather than defaulted.
import { readFileSync } from 'node:fs'

const ZONE = 'a05fff38022a7f6308f2c8a31dd8d002' // say-again.app
const TOKEN_PATH = 'C:\\Users\\flsfe\\.secrets\\cloudflare-say-again-dns.txt'
const API = `https://api.cloudflare.com/client/v4/zones/${ZONE}/dns_records`

function token() {
  try {
    return readFileSync(TOKEN_PATH, 'utf8').trim()
  } catch {
    // Deliberately does not echo the path's contents or the underlying error.
    console.error(`cf-dns: cannot read the token at ${TOKEN_PATH}`)
    process.exit(1)
  }
}

async function call(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
  })
  const body = await res.json().catch(() => ({}))
  if (!body.success) {
    // Cloudflare's own message only — never the request, which carries the header.
    const why = body.errors?.map((e) => `${e.code} ${e.message}`).join('; ') || `HTTP ${res.status}`
    throw new Error(why)
  }
  return body.result
}

const short = (n) => (n === 'say-again.app' ? '@' : n.replace('.say-again.app', ''))

async function list() {
  const rows = await call(`${API}?per_page=200`)
  for (const r of rows.sort((a, b) => (a.name + a.type).localeCompare(b.name + b.type))) {
    console.log(
      `${r.type.padEnd(6)} ${short(r.name).padEnd(22)} ${r.content}${r.proxied ? '  [proxied]' : ''}`,
    )
  }
  console.log(`\n${rows.length} records`)
}

async function add(type, name, content, proxied) {
  const r = await call(API, {
    method: 'POST',
    body: JSON.stringify({ type, name, content, proxied, ttl: 1 }),
  })
  console.log(`added   ${r.type.padEnd(6)} ${short(r.name).padEnd(22)} ${r.content}${r.proxied ? '  [proxied]' : ''}`)
}

async function remove(name, type, content) {
  const rows = await call(`${API}?per_page=200`)
  const hit = rows.find(
    (r) => short(r.name) === name && r.type === type && r.content === content,
  )
  if (!hit) {
    console.error(`cf-dns: no ${type} record ${name} -> ${content}`)
    process.exit(1)
  }
  await call(`${API}/${hit.id}`, { method: 'DELETE' })
  console.log(`deleted ${type.padEnd(6)} ${name.padEnd(22)} ${content}`)
}

const [cmd, ...rest] = process.argv.slice(2)
try {
  if (cmd === 'list') await list()
  else if (cmd === 'add') {
    const flags = rest.filter((a) => a.startsWith('--'))
    const [type, name, content] = rest.filter((a) => !a.startsWith('--'))
    if (!type || !name || !content) throw new Error('usage: add <type> <name> <content> [--proxied]')
    if (!flags.includes('--proxied') && !flags.includes('--dns-only'))
      throw new Error('say --proxied or --dns-only explicitly; see the header comment for why')
    await add(type.toUpperCase(), name, content, flags.includes('--proxied'))
  } else if (cmd === 'delete') {
    const [name, type, content] = rest
    if (!name || !type || !content) throw new Error('usage: delete <name> <type> <content>')
    await remove(name, type.toUpperCase(), content)
  } else {
    console.log('usage: cf-dns.mjs list | add <type> <name> <content> --proxied|--dns-only | delete <name> <type> <content>')
    process.exit(1)
  }
} catch (err) {
  console.error(`cf-dns: ${err.message}`)
  process.exit(1)
}
