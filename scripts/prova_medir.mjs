// Prova da medição com a biblioteca de verdade, sem mandar nada para fora.
//
//   PLAYWRIGHT_DE=<pasta com node_modules do Playwright> node scripts/prova_medir.mjs
//
// Serve os arquivos deste repo como se fossem https://trakapp.com.br. Os dois
// scripts de terceiros (PostHog e Vercel) são baixados uma vez, e todo pedido
// que a página faz é atendido aqui: nenhum evento sai da máquina.
// Rodar ao trocar a versão da biblioteca ou mexer no js/medir.js.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

if (!process.env.PLAYWRIGHT_DE) { console.error('Falta PLAYWRIGHT_DE: a pasta com o node_modules do Playwright.'); process.exit(2) }
const { chromium } = createRequire(path.join(process.env.PLAYWRIGHT_DE, 'package.json'))('playwright')

const RAIZ = fileURLToPath(new URL('../', import.meta.url))
const SITE = 'https://trakapp.com.br'
const TIPOS = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.png': 'image/png', '.woff2': 'font/woff2', '.mp4': 'video/mp4' }
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1'
const PARTES = 'hero,how,demo,styles,maker,faq,start'

const medir = fs.readFileSync(path.join(RAIZ, 'js/medir.js'), 'utf8')
const urlBiblioteca = medir.match(/https:\/\/us-assets\.i\.posthog\.com\/static\/[^']+/)[0]
const baixar = async (url) => {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url} → ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}
const [biblioteca, vercel] = await Promise.all([baixar(urlBiblioteca), baixar(`${SITE}/_vercel/insights/script.js`)])

let fails = 0
const check = (nome, real, esperado = true) => {
  const ok = real === esperado
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FALL'} ${nome}${ok ? '' : ` → ${real} (esperado ${esperado})`}`)
}

// No navegador inteiro, não só na aba: ao sair da página a aba perde o dela, volta
// a se dizer Headless e a biblioteca descarta o $pageleave como robô.
const navegador = await chromium.launch({ args: [`--user-agent=${IPHONE}`] })

/** Página nova com a rede toda atendida aqui; `pedidos` guarda o que ela tentou mandar. */
async function abrir({ largura = 390, altura = 844, posthogBloqueado = false, espiar = false, semConfig = false, relogio = false } = {}) {
  const contexto = await navegador.newContext({ viewport: { width: largura, height: altura }, userAgent: IPHONE })
  // PostHog e Vercel ignoram navegador de teste. Só aqui: fingir que não é.
  await contexto.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false })
    Object.defineProperty(navigator, 'userAgentData', { get: () => undefined }) // o Safari não tem
  })
  const pedidos = []
  await contexto.route('**/*', async (rota) => {
    const pedido = rota.request(), u = new URL(pedido.url())
    if (u.hostname.endsWith('posthog.com')) {
      if (posthogBloqueado) return rota.abort()
      if (u.href === urlBiblioteca) return rota.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: biblioteca })
      let corpo = pedido.postDataBuffer()
      try { corpo = corpo && zlib.gunzipSync(corpo) } catch { /* não vinha comprimido */ }
      // Sem a configuração remota, a biblioteca manda data=<base64>.
      corpo = String(corpo ?? '')
      if (corpo.startsWith('data=')) corpo = Buffer.from(decodeURIComponent(corpo.slice(5)), 'base64').toString()
      pedidos.push({ para: 'posthog', metodo: pedido.method(), url: u.href, corpo, quando: Date.now() })
      const config = { autocapture_opt_out: false, heatmaps: true, supportedCompression: ['gzip-js'], hasFeatureFlags: true, surveys: false, sessionRecording: false }
      if (u.pathname.includes('/config') && semConfig) return rota.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '' })
      return rota.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(u.pathname.includes('/config') ? config : { status: 1 }) })
    }
    if (u.origin !== SITE) return rota.abort()
    if (u.pathname.startsWith('/_vercel/insights/')) {
      if (pedido.method() === 'GET') return rota.fulfill({ contentType: 'text/javascript', body: vercel })
      pedidos.push({ para: 'vercel', metodo: pedido.method(), url: u.href, corpo: pedido.postData() ?? '' })
      return rota.fulfill({ body: 'ok' })
    }
    let arquivo = path.join(RAIZ, u.pathname)
    if (fs.existsSync(arquivo) && fs.statSync(arquivo).isDirectory()) arquivo = path.join(arquivo, 'index.html')
    if (!path.extname(arquivo)) arquivo += '.html'
    if (!fs.existsSync(arquivo)) return rota.fulfill({ status: 404, body: '' })
    let corpo = fs.readFileSync(arquivo)
    // A saída da página acontece tarde demais para a rede do navegador de teste:
    // anotar no before_send, só na cópia servida, o que passou por ele.
    if (espiar && u.pathname === '/js/medir.js') corpo = String(corpo).replace('before_send: limpar', 'before_send: function (e) { var r = limpar(e); if (r) localStorage.prova = (localStorage.prova || "") + r.event + ","; return r; }')
    return rota.fulfill({ contentType: TIPOS[path.extname(arquivo)], body: corpo })
  })
  const pagina = await contexto.newPage()
  if (relogio) await pagina.clock.install() // para passar minutos sem esperar
  const erros = []
  pagina.on('pageerror', (e) => erros.push(e.message))
  return { pagina, pedidos, erros, posthog: () => pedidos.filter((p) => p.para === 'posthog'), fechar: () => contexto.close() }
}
const esperar = async (fn, limite = 8000) => {
  const fim = Date.now() + limite
  while (Date.now() < fim) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)) }
  return false
}
const rolarTudo = (pagina) => pagina.evaluate(async () => {
  document.documentElement.style.scrollBehavior = 'auto'
  for (let y = 0; y <= document.documentElement.scrollHeight; y += 250) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 25)) }
  scrollTo(0, 1e7); await new Promise((r) => setTimeout(r, 150))
})
const tudo = (p) => p.posthog().map((x) => x.corpo).join('\n')
const partes = (p) => [...new Set([...tudo(p).matchAll(/"section":"(\w+)"/g)].map((m) => m[1]))].join()

async function visita() {
  const p = await abrir()
  await p.pagina.goto(`${SITE}/?c=ig&fbclid=SEGREDO&utm_source=SEGREDO`, { referer: 'https://www.instagram.com/p/SEGREDO' })
  check('visita: $pageview sai', await esperar(() => tudo(p).includes('"$pageview"')))
  await p.pagina.locator('details.qa summary').first().click()
  const antes = Date.now()
  await p.pagina.locator('a[data-loja="hero"]').click({ noWaitAfter: true })
  await esperar(() => p.posthog().some((x) => x.corpo.includes('site_store_tapped')))
  const toque = p.posthog().find((x) => x.corpo.includes('site_store_tapped'))
  check('visita: toque na loja sai em menos de 500 ms', toque !== undefined && toque.quando - antes < 500)
  check('visita: toque leva lugar e canal', toque !== undefined && /"position":"hero"/.test(toque.corpo) && /"ct":"instagram"/.test(toque.corpo) && /"channel":"instagram"/.test(toque.corpo))
  check('visita: $autocapture e mapa de calor saem', await esperar(() => tudo(p).includes('"$autocapture"') && tudo(p).includes('$$heatmap'), 12000))
  check('visita: nada da query nem da origem vai ao PostHog', !p.posthog().some((x) => (x.url + x.corpo).includes('SEGREDO')))
  const guardado = await p.pagina.evaluate(() => [document.cookie, Object.keys(localStorage).join(), Object.keys(sessionStorage).join()].join('|'))
  check('visita: nada guardado além do canal', guardado, '||trak_canal')
  check('visita: sem erros', p.erros.join(), '')
  await p.fechar()
}

async function saida() {
  const p = await abrir({ espiar: true })
  await p.pagina.goto(SITE)
  await esperar(() => p.pagina.evaluate(() => (localStorage.prova || '').includes('$pageview')))
  await p.pagina.goto(`${SITE}/termos`)
  const anotados = () => p.pagina.evaluate(() => localStorage.prova)
  check('saída: $pageleave passa', await esperar(async () => (await anotados()).includes('$pageleave'), 3000))
  const eventos = await anotados()
  check('saída: a visita vem antes das partes', eventos.startsWith('$pageview,site_section_reached'))
  await p.fechar()
}

async function rolagem(largura, altura, rota) {
  const p = await abrir({ largura, altura })
  await p.pagina.goto(SITE + rota)
  await rolarTudo(p.pagina)
  await esperar(() => partes(p).split(',').length === 7)
  check(`rolagem ${largura}x${altura} ${rota}`, partes(p), PARTES)
  await p.fechar()
}

async function saltoPeloMenu() {
  const p = await abrir({ largura: 1440, altura: 900 })
  await p.pagina.goto(SITE)
  await p.pagina.click('nav a[href="#estilos"]')
  await esperar(() => partes(p).includes('styles'))
  check('salto pelo menu conta as partes do caminho', partes(p), 'hero,how,demo,styles')
  await p.fechar()
}

async function saltoDeUmaVez() {
  // Link de outra página direto para uma parte, e depois a tecla End, sem passar
  // pelo meio do caminho.
  const p = await abrir({ largura: 1440, altura: 900 })
  await p.pagina.goto(`${SITE}/#estilos`)
  await esperar(() => partes(p).includes('styles'))
  check('link direto para uma parte conta as de antes', partes(p), 'hero,how,demo,styles')
  await p.pagina.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, 1e7) })
  await esperar(() => partes(p).includes('start'))
  check('ir direto ao fim conta todas', partes(p), PARTES)
  await p.fechar()
}

const semFlags = (p) => !p.posthog().some((x) => x.url.includes('/flags'))

async function semConfiguracao() {
  const p = await abrir({ semConfig: true })
  await p.pagina.goto(`${SITE}/?c=ig&fbclid=SEGREDO`, { referer: 'https://www.instagram.com/p/SEGREDO' })
  check('configuração fora do ar: $pageview sai', await esperar(() => tudo(p).includes('"$pageview"')))
  check('configuração fora do ar: nada vaza', !p.posthog().some((x) => (x.url + x.corpo).includes('SEGREDO')))
  check('configuração fora do ar: sem /flags', semFlags(p))
  await p.fechar()
}

async function abaEsquecida() {
  const p = await abrir({ relogio: true })
  await p.pagina.goto(`${SITE}/privacidade?fbclid=SEGREDO`, { referer: 'https://www.instagram.com/p/SEGREDO' })
  await esperar(async () => { await p.pagina.clock.runFor(1000); return tudo(p).includes('"$pageview"') })
  await p.pagina.click('[data-nao-medir]')
  await p.pagina.clock.runFor(10000) // sai o lote de antes da recusa
  const antes = p.pedidos.length
  for (let i = 0; i < 12; i++) await p.pagina.clock.runFor(60000)
  check('aba aberta 12 min depois de recusar: nenhum pedido novo', p.pedidos.length - antes, 0)
  check('aba aberta: nada vaza', !p.posthog().some((x) => (x.url + x.corpo).includes('SEGREDO')))
  await p.fechar()
}

async function abaMedida() {
  const p = await abrir({ relogio: true })
  await p.pagina.goto(`${SITE}/?fbclid=SEGREDO`)
  for (let i = 0; i < 12; i++) await p.pagina.clock.runFor(60000)
  check('aba aberta 12 min medindo: sem /flags e nada vaza', semFlags(p) && !p.posthog().some((x) => (x.url + x.corpo).includes('SEGREDO')))
  await p.pagina.mouse.move(100, 300); await p.pagina.clock.runFor(1500)
  await p.pagina.mouse.click(100, 320)
  const chegou = await esperar(async () => { await p.pagina.clock.runFor(1000); return tudo(p).includes('$$heatmap') })
  check('mapa de calor leva o toque, sem o movimento do mouse', chegou && !tudo(p).includes('mousemove'))
  await p.fechar()
}

async function naoMedir() {
  const p = await abrir()
  await p.pagina.goto(`${SITE}/privacidade`)
  check('não medir: antes, as duas contam', await esperar(() => tudo(p).includes('"$pageview"') && p.pedidos.some((x) => x.para === 'vercel')))
  check('Vercel recebe a URL limpa', p.pedidos.filter((x) => x.para === 'vercel').every((x) => !x.corpo.includes('?')))
  await p.pagina.click('[data-nao-medir]')
  await p.pagina.waitForTimeout(3500) // o lote que já estava na fila ainda sai
  p.pedidos.length = 0
  await p.pagina.goto(`${SITE}/?c=ig`); await rolarTudo(p.pagina); await p.pagina.waitForTimeout(3500)
  check('não medir: nenhum pedido depois', p.pedidos.length, 0)
  await p.pagina.goto(`${SITE}/privacidade`); await p.pagina.click('[data-nao-medir]'); await p.pagina.goto(SITE)
  check('não medir: desmarcado, as duas voltam', await esperar(() => tudo(p).includes('"$pageview"') && p.pedidos.some((x) => x.para === 'vercel')))
  await p.fechar()
}

async function callback(rota) {
  const p = await abrir()
  await p.pagina.route('**/*', (r) => (r.request().url().startsWith('trak:') ? r.abort() : r.fallback()))
  await p.pagina.goto(`${SITE}${rota}?code=SEGREDO`).catch(() => {}) // ela tenta abrir o app
  await p.pagina.waitForTimeout(2500)
  check(`${rota}: nenhum pedido`, p.pedidos.length, 0)
  await p.fechar()
}

async function foraDoAr() {
  const p = await abrir({ posthogBloqueado: true })
  await p.pagina.goto(`${SITE}/?c=ig`)
  await p.pagina.waitForTimeout(1000)
  await p.pagina.locator('a[data-loja="hero"]').click({ noWaitAfter: true })
  check('PostHog bloqueado: sem erros', p.erros.join(), '')
  check('PostHog bloqueado: botões com o canal', await p.pagina.evaluate(() => [...document.querySelectorAll('[data-loja]')].every((a) => a.href.includes('ct=instagram'))))
  await p.fechar()
}

const telas = [[390, 664], [390, 844], [820, 1180], [1440, 900], [2560, 1440]]
try {
  // O toque na loja tem limite de tempo: só depois dele entram as rolagens, que pesam.
  const inicio = Promise.all([visita(), saida(), saltoPeloMenu(), saltoDeUmaVez(), naoMedir(), foraDoAr(), semConfiguracao(), abaEsquecida(), abaMedida(), callback('/strava/callback'), callback('/google/callback')])
  await new Promise((r) => setTimeout(r, 4000))
  await Promise.all([inicio, ...telas.flatMap(([l, a]) => ['/', '/en'].map((r) => rolagem(l, a, r)))])
} finally {
  await navegador.close()
}
console.log(fails === 0 ? '\nTODOS PASSARAM' : `\n${fails} FALHA(S)`)
process.exit(fails === 0 ? 0 : 1)
