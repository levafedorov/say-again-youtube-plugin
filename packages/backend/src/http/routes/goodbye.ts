// The uninstall page (AC-108, SRS §4.19, DD-32).
//
// The browser opens `GET /goodbye.html#id=<install id>` when the extension is removed
// (`browser.runtime.setUninstallURL`, re-applied at every worker start). The page asks
// ONE question with a fixed set of answers, thanks the person, and stops. No email
// field, no free-text box, no identifying question — and the fixed answer set is not
// politeness, it is the enforcement: an endpoint that cannot receive prose cannot
// receive a leak.
//
// ---------------------------------------------------------------------------
// THE ID IS IN THE FRAGMENT, NOT THE QUERY STRING, and that is the difference between
// disclosing a thing well and not having it.
//
// A fragment is never sent to the server: it is not in the request line, so it is not in
// Cloud Run's access logs — a store with its own retention, outside PostHog and outside
// anything the privacy policy describes. But the log copy is only the smaller half. Under
// `?id=` we would learn the install id of everyone who so much as OPENED this page,
// including someone who read the question and closed the tab. Under `#id=` the id reaches
// our server only in the body of `POST /a/uninstall`, and only if the person chooses to
// answer. Someone who opens the page and leaves is never known to us at all.
//
// The page's own script reads `location.hash` exactly as easily as `location.search`, so
// this costs four lines — and it cost nothing at rollout either, because the uninstall URL
// is re-registered at every worker start, so already-installed copies moved themselves.
// ---------------------------------------------------------------------------
//
// This page takes DD §5.1's static-asset exception exactly as the review relay does,
// and it carries its OWN Content-Security-Policy. The relay's is wrong for it in both
// directions: the relay exists to be framed by `https://www.youtube.com`, whereas a
// page a person lands on directly must let NOBODY frame it, and the relay has no use
// for the `form-action` / `connect-src` a page with an answer to submit needs.
import { Hono } from 'hono'
import { INSTALL_ID_RE, UNINSTALL_REASONS } from '@say-again/shared'

// `script-src 'self'` and `style-src 'self'` mean the script and the stylesheet are
// separate same-origin assets rather than inline blocks — the relay's one deliberate
// `'unsafe-inline'` relaxation is not repeated here, because unlike the relay this page
// takes user input.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ')

const GOODBYE_HTML = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>SayAgain — thanks for trying it</title>
<link rel="stylesheet" href="/goodbye.css">
</head><body>
<main class="card">
  <section id="ask">
    <h1>Sorry to see you go</h1>
    <p class="lead">What made you remove SayAgain?</p>
    <div class="answers">
      <button type="button" class="answer" data-reason="not_used_enough">I didn't use it enough</button>
      <button type="button" class="answer" data-reason="did_not_work">It didn't work properly</button>
      <button type="button" class="answer" data-reason="found_better">I found something better</button>
      <button type="button" class="answer" data-reason="too_expensive">It was too expensive</button>
      <button type="button" class="answer" data-reason="other">Something else</button>
    </div>
    <p class="note">One tap, nothing else. We don't know who you are and we're not asking.</p>
  </section>
  <section id="thanks" hidden>
    <h1>Thank you</h1>
    <p class="lead">That's genuinely useful — it's how the next version gets better.</p>
    <p class="note">You can close this tab now.</p>
  </section>
</main>
<script src="/goodbye.js"></script>
</body></html>
`

const GOODBYE_CSS = `:root{color-scheme:light dark}
*{box-sizing:border-box}
html,body{margin:0;padding:0;min-height:100%}
body{
  font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  background:#f6f7f9;color:#1b1c1e;
  display:flex;align-items:center;justify-content:center;padding:24px;
}
.card{width:100%;max-width:32rem}
h1{font-size:1.5rem;line-height:1.25;margin:0 0 .5rem}
.lead{margin:0 0 1.5rem;font-size:1.0625rem}
.answers{display:flex;flex-direction:column;gap:.625rem}
.answer{
  width:100%;text-align:left;font:inherit;cursor:pointer;
  padding:.875rem 1rem;border-radius:.625rem;
  border:1px solid #d3d6db;background:#fff;color:inherit;
  transition:border-color .12s ease, background-color .12s ease;
}
.answer:hover{border-color:#8b9099;background:#fbfbfc}
.answer:focus-visible{outline:2px solid #3062d4;outline-offset:2px}
.answer[disabled]{opacity:.5;cursor:default}
.note{margin:1.5rem 0 0;font-size:.875rem;opacity:.7}
@media (prefers-color-scheme:dark){
  body{background:#161719;color:#e9eaec}
  .answer{border-color:#3a3d42;background:#1f2124}
  .answer:hover{border-color:#5c6169;background:#25272b}
}
@media (max-width:28rem){
  body{padding:16px;align-items:flex-start;padding-top:32px}
  h1{font-size:1.3125rem}
}
`

// Built from the shared enum so the page can never offer an answer the endpoint would
// reject, and vice versa.
const GOODBYE_SCRIPT = `(function () {
  'use strict'
  var REASONS = ${JSON.stringify(UNINSTALL_REASONS)}
  var INSTALL_ID_RE = ${INSTALL_ID_RE.toString()}

  // The FRAGMENT, not the query string — the id never travelled to the server to get
  // here, and it only will if this person answers. URLSearchParams parses id=<uuid> out
  // of the hash exactly as it would out of a search string.
  //
  // NB: no backticks anywhere in this template. The e2e fake backend serves the REAL
  // page's bytes by slicing this literal out of the source between its first and second
  // backtick, so one here truncates the script and every goodbye spec fails.
  var params = new URLSearchParams(window.location.hash.slice(1))
  var id = params.get('id') || ''
  var canRecord = INSTALL_ID_RE.test(id)

  var ask = document.getElementById('ask')
  var thanks = document.getElementById('thanks')
  var buttons = document.querySelectorAll('.answer')

  function done() {
    ask.hidden = true
    thanks.hidden = false
  }

  function answer(reason) {
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true
    // Thank them immediately and unconditionally. The answer is a courtesy to us, not
    // a transaction for them: a spinner or an error on a page somebody reached by
    // REMOVING our extension would be the last thing we ever showed them.
    done()
    if (!canRecord || REASONS.indexOf(reason) === -1) return
    try {
      fetch('/a/uninstall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ install_id: id, reason: reason })
      }).catch(function () {})
    } catch (e) {}
  }

  for (var i = 0; i < buttons.length; i++) {
    (function (button) {
      button.addEventListener('click', function () {
        answer(button.getAttribute('data-reason'))
      })
    })(buttons[i])
  }
})()
`

export function createGoodbyeRoute(): Hono {
  const route = new Hono()

  function staticHeaders(c: { header: (name: string, value: string) => void }): void {
    c.header('Content-Security-Policy', CSP)
    // The install id is in our own URL; `no-referrer` stops it being handed onward to
    // anywhere the person navigates next.
    c.header('Referrer-Policy', 'no-referrer')
    c.header('X-Content-Type-Options', 'nosniff')
  }

  route.get('/goodbye.html', (c) => {
    staticHeaders(c)
    // Deliberately NOT cached — and the reason is no longer the one first written here.
    // The id is in the FRAGMENT (see the header above), so it is not part of this request
    // and no cache could capture it even if it kept the response forever. What remains is
    // the plain one: the page is served once per uninstall, to somebody who has just
    // left, so a stored copy has nobody to serve, and every intermediary holding one is a
    // place this page lingers for no purpose.
    c.header('Cache-Control', 'no-store')
    return c.html(GOODBYE_HTML)
  })

  route.get('/goodbye.css', (c) => {
    staticHeaders(c)
    c.header('Content-Type', 'text/css; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.body(GOODBYE_CSS)
  })

  route.get('/goodbye.js', (c) => {
    staticHeaders(c)
    c.header('Content-Type', 'application/javascript; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.body(GOODBYE_SCRIPT)
  })

  return route
}
