import fs from 'node:fs'
// Rode com: node js/medir.test.mjs
import vm from 'node:vm'

const CODE = fs.readFileSync(new URL('./medir.js', import.meta.url), 'utf8')
const SECOES = ['hero', 'how', 'demo', 'styles', 'maker', 'faq', 'start']

// Elemento de mentira: só o que o medir.js usa (atributos e closest).
const elemento = (attrs = {}, extra = {}) => ({
  ...extra,
  getAttribute: (n) => (n in attrs ? attrs[n] : null),
  closest(sel) {
    if (sel.includes('apps.apple.com')) return extra.href?.includes('apps.apple.com') ? this : null
    const nome = sel.match(/\[([a-z-]+)\]/)?.[1]
    return nome && nome in attrs ? this : null
  },
})

/** Roda o medir.js numa página de mentira e devolve o que ele fez. */
function abrir({ url, lang = 'pt-BR', session = {}, local = {}, semStorage = false }) {
  const u = new URL(url)
  const ouvintes = { window: {}, document: {} }
  const ouvir = (onde) => (tipo, fn) => { (ouvintes[onde][tipo] ??= []).push(fn) }
  const disparar = (onde, tipo, ev = {}) => (ouvintes[onde][tipo] ?? []).forEach((fn) => fn(ev))
  const secoes = Object.fromEntries(SECOES.map((s) => [s, elemento({ 'data-secao': s })]))
  const botao = elemento({ 'data-nao-medir': '' }, { hidden: true, textContent: '' })
  const estado = elemento({ 'data-medir-estado': '' }, { textContent: '' })
  const observadores = []
  const p = { script: null, config: null, capturas: [], botao, estado, local }

  const guarda = (dados) => ({
    getItem: (k) => (k in dados ? dados[k] : null),
    setItem: (k, v) => { dados[k] = String(v) },
    removeItem: (k) => { delete dados[k] },
  })
  const window = { location: u, addEventListener: ouvir('window') }
  for (const [nome, dados] of [['localStorage', local], ['sessionStorage', session]]) {
    Object.defineProperty(window, nome, {
      get() { if (semStorage) throw new Error('bloqueado'); return guarda(dados) },
    })
  }
  const document = {
    readyState: 'interactive',
    documentElement: { lang },
    addEventListener: ouvir('document'),
    createElement: () => ({}),
    head: { appendChild: (s) => { p.script = s } },
    querySelectorAll: (sel) => (sel === '[data-secao]' ? Object.values(secoes) : []),
    querySelector: (sel) => ({ '[data-nao-medir]': botao, '[data-medir-estado]': estado })[sel] ?? null,
  }
  class IntersectionObserver {
    constructor(cb, opcoes) { Object.assign(this, { cb, opcoes, alvos: new Set() }); observadores.push(this) }
    observe(el) { this.alvos.add(el) }
    unobserve(el) { this.alvos.delete(el) }
  }
  window.IntersectionObserver = IntersectionObserver
  const ctx = { window, document, URL, URLSearchParams, IntersectionObserver }
  vm.createContext(ctx)
  vm.runInContext(CODE, ctx)

  const avisar = (nome, ratio, filtro) => observadores.filter(filtro).filter((o) => o.alvos.has(secoes[nome]))
    .forEach((o) => o.cb([{ target: secoes[nome], isIntersecting: ratio >= 0, intersectionRatio: ratio }]))
  return Object.assign(p, {
    pronto() { document.readyState = 'complete'; disparar('window', 'load') },
    carregar() {
      const ph = { capture: (evento, props, opcoes = {}) => p.capturas.push({ evento, props, opcoes }) }
      window.posthog = { ...ph, init: (chave, config) => { p.chave = chave; p.config = config; config.loaded(ph) } }
      p.script.onload()
    },
    falhar() { p.script.onerror() },
    limpar: (ev) => p.config.before_send(ev),
    va: (ev) => [...window.vaq].find((a) => a[0] === 'beforeSend')[1](ev),
    clicarLoja: (posicao, href) => disparar('document', 'click', { target: elemento({ 'data-loja': posicao }, { href }) }),
    avisarJanela: (tipo) => disparar('window', tipo),
    tocarNaoMedir: () => disparar('document', 'click', { target: botao }),
    abrirPergunta: (chave, open = true) => disparar('document', 'toggle', { target: elemento({ 'data-pergunta': chave }, { open }) }),
    tocarVideo: () => disparar('document', 'play', { target: elemento() }),
    cruzarMeio: (nome) => avisar(nome, 0, (o) => !o.opcoes.threshold),
    aparecerInteira: (nome, ratio = 1) => avisar(nome, ratio, (o) => o.opcoes.threshold),
  })
}

let fails = 0
const check = (nome, real, esperado) => {
  const ok = real === esperado
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FALL'} ${nome} → ${real}${ok ? '' : ` (esperado ${esperado})`}`)
}

const IG = 'https://trakapp.com.br/?c=ig&fbclid=SEGREDO&utm_source=SEGREDO#estilos'
const LOJA = 'https://apps.apple.com/app/apple-store/id6771655767?pt=128788891&ct=instagram&mt=8'
const pronta = (o) => { const p = abrir(o); p.pronto(); p.carregar(); return p }

// --- onde roda
for (const url of ['https://trakapp.com.br/strava/callback?code=X', 'https://trakapp.com.br/google/callback?code=X',
  'http://localhost:8765/index.html', 'https://copia.example/', 'https://vercel.app.copia.example/']) {
  const p = abrir({ url }); p.pronto()
  check(`${url} não carrega`, p.script, null)
}
{
  const p = abrir({ url: IG })
  check('espera a página', p.script, null)
  p.pronto()
  check('versão fixa', p.script.src, 'https://us-assets.i.posthog.com/static/1.467.1/array.js')
  check('integrity', p.script.integrity, 'sha384-ncoeNw9O2trcqV1rYvldFsQ4ezZrByBEacZKmaOcD1LuU8zQpGovlPlSgoMlYCa+')
  check('crossOrigin', p.script.crossOrigin, 'anonymous')
}
{
  const p = abrir({ url: 'https://trak-site-abc.vercel.app/' }); p.pronto()
  check('Preview mede', p.script !== null, true)
}

// --- configuração
{
  const p = pronta({ url: IG })
  check('chave é a de envio', p.chave.startsWith('phc_'), true)
  check('sem cookies', p.config.cookieless_mode, 'always')
  check('sem gravação', p.config.disable_session_recording, true)
  check('sem scripts extras', p.config.disable_external_dependency_loading, true)
  check('sem o pedido /flags, que não passa pela limpeza', p.config.advanced_disable_feature_flags, true)
  check('envio direto', p.config.api_host, 'https://us.i.posthog.com')
}

// --- limpeza
{
  const p = pronta({ url: IG, session: { trak_canal: 'instagram' } })
  const ev = p.limpar({ event: '$pageview', properties: { $current_url: IG, $referrer: 'https://www.instagram.com/p/abc?x=1',
    fbclid: 'SEGREDO', utm_source: 'SEGREDO', c: 'ig', ph_keyword: 'SEGREDO' } })
  check('nada da query sai', JSON.stringify(ev).includes('SEGREDO'), false)
  check('url limpa', ev.properties.$current_url, 'https://trakapp.com.br/')
  check('origem só domínio', ev.properties.$referrer, 'https://www.instagram.com')
  check('canal', ev.properties.channel, 'instagram')
  check('idioma', ev.properties.lang, 'pt')
  const h = p.limpar({ event: '$$heatmap', properties: { $heatmap_data: {
    [IG]: [{ type: 'click', x: 1 }, { type: 'mousemove', x: 9 }], 'https://trakapp.com.br/': [{ type: 'click', x: 2 }] } } })
  check('mapa de calor junta os links e deixa só os toques', JSON.stringify(h.properties.$heatmap_data),
    '{"https://trakapp.com.br/":[{"type":"click","x":1},{"type":"click","x":2}]}')
  check('mapa só com movimento do mouse não sai', p.limpar({ event: '$$heatmap', properties: { $heatmap_data: { [IG]: [{ type: 'mousemove', x: 9 }] } } }), null)
  check('$direct fica', p.limpar({ event: 'x', properties: { $referrer: '$direct' } }).properties.$referrer, '$direct')
}
check('idioma en', pronta({ url: 'https://trakapp.com.br/en', lang: 'en' }).limpar({ event: 'x', properties: {} }).properties.lang, 'en')
{
  const p = pronta({ url: 'https://trakapp.com.br/?token=x&distinct_id=x&section=x&title=x&%24host=x' })
  const q = p.limpar({ event: 'site_section_reached', properties: { token: 'phc_A', distinct_id: 'D', section: 'how', title: 'T', $host: 'H' } }).properties
  check('parâmetro perigoso não apaga campo', [q.token, q.distinct_id, q.section, q.title, q.$host].join(), 'phc_A,D,how,T,H')
}

// --- eventos
{
  const p = pronta({ url: IG })
  p.capturas.length = 0 // tira a visita, conferida mais abaixo
  p.cruzarMeio('how'); p.cruzarMeio('how')
  check('seção 1 vez', p.capturas.filter((c) => c.props.section === 'how').length, 1)
  check('nome do evento', p.capturas[0].evento, 'site_section_reached')
  check('quem chega a uma parte passou pelas de antes', p.capturas.map((c) => c.props.section).join(), 'hero,how')
  p.aparecerInteira('start', 0.3); p.aparecerInteira('faq')
  check('a última não conta pela metade, nem outra por aparecer inteira', p.capturas.length, 2)
  p.aparecerInteira('start')
  check('a última conta inteira', p.capturas.map((c) => c.props.section).join(), 'hero,how,demo,styles,maker,faq,start')
  const horas = p.capturas.slice(2).map((c) => c.opcoes.timestamp.getTime())
  check('no salto, cada parte tem a sua hora, em ordem', horas.every((h, i) => i === 0 || h > horas[i - 1]), true)
  p.cruzarMeio('start')
  check('a última 1 vez', p.capturas.length, 7)

  p.clicarLoja('final', LOJA)
  const l = p.capturas.at(-1)
  check('loja', [l.evento, l.props.position, l.props.ct].join(), 'site_store_tapped,final,instagram')
  check('loja sai na hora', [l.opcoes.send_instantly, l.opcoes.transport].join(), 'true,sendBeacon')
  p.clicarLoja('press', 'https://apps.apple.com/br/app/id6771655767')
  check('loja sem ct', p.capturas.at(-1).props.ct, 'none')

  p.abrirPergunta('price')
  check('FAQ', [p.capturas.at(-1).evento, p.capturas.at(-1).props.question].join(), 'site_faq_opened,price')
  const antes = p.capturas.length
  p.abrirPergunta('price', false)
  check('fechar a pergunta não conta', p.capturas.length, antes)

  p.tocarVideo(); p.tocarVideo()
  check('vídeo 1 vez', p.capturas.filter((c) => c.evento === 'site_video_played').length, 1)
}

// --- o que pode dar errado
{
  // Quem rola ou toca antes de a biblioteca chegar: a visita vem primeiro e
  // cada evento leva a hora em que aconteceu. Fora de ordem, o funil o perde.
  const p = abrir({ url: IG }); p.cruzarMeio('hero')
  const ate = Date.now() + 5; while (Date.now() < ate); // um intervalo que dê para medir
  p.clicarLoja('hero', LOJA); p.pronto(); p.carregar()
  check('a fila sai depois da visita', p.capturas.map((c) => c.evento).join(), '$pageview,site_section_reached,site_store_tapped')
  check('toque antes da biblioteca', p.capturas.at(-1).props.position, 'hero')
  check('toque guardado ainda sai na hora', p.capturas.at(-1).opcoes.send_instantly, true)
  const h = p.capturas.map((c) => c.opcoes.timestamp?.getTime())
  check('cada um com a sua hora', h[0] <= h[1] && h[2] - h[1] >= 5, true)
  check('a biblioteca não conta a visita de novo', p.config.capture_pageview, false)
}
{
  const p = pronta({ url: IG, semStorage: true })
  check('storage bloqueado', p.limpar({ event: 'x', properties: {} }).properties.channel, 'none')
}
{
  const p = abrir({ url: IG }); p.cruzarMeio('how'); p.pronto(); p.falhar(); p.clicarLoja('hero', LOJA)
  check('PostHog fora do ar', p.capturas.length, 0)
}

// --- não medir
{
  const p = pronta({ url: 'https://trakapp.com.br/privacidade' })
  check('Vercel conta', p.va({ type: 'pageview', url: IG }) !== null, true)
  p.tocarNaoMedir()
  check('para na hora', p.limpar({ event: 'x', properties: {} }), null)
  check('Vercel também', p.va({ type: 'pageview', url: IG }), null)
  check('guarda só a escolha', JSON.stringify(p.local), '{"trak_nao_medir":"1"}')
}
{
  const p = abrir({ url: IG, local: { trak_nao_medir: '1' } }); p.pronto()
  check('marcado não carrega', p.script, null)
}

check('Vercel não recebe a query', pronta({ url: IG }).va({ type: 'pageview', url: IG }).url, 'https://trakapp.com.br/')

// --- o botão da política
{
  const p = pronta({ url: 'https://trakapp.com.br/privacidade' })
  check('botão aparece', p.botao.hidden, false)
  check('ao abrir a página, nada é anunciado', p.estado.textContent, '')
  check('botão: medindo', [p.botao.textContent, p.estado.textContent].join('|'), 'Não medir este aparelho|')
  p.tocarNaoMedir()
  check('botão: fora da conta', [p.botao.textContent, p.estado.textContent].join('|'),
    'Voltar a medir este aparelho|Este aparelho não está sendo medido.')
  p.tocarNaoMedir()
  check('volta a medir', p.limpar({ event: 'x', properties: {} }) !== null, true)
  check('botão: de volta, e o leitor de tela ouve', [p.botao.textContent, p.estado.textContent].join('|'),
    'Não medir este aparelho|Este aparelho voltou a ser medido.')
  check('não sobra marca', JSON.stringify(p.local), '{}')
}
{
  const p = abrir({ url: 'https://trakapp.com.br/en/privacy', lang: 'en', local: { trak_nao_medir: '1' } })
  check('botão en: fora da conta', [p.botao.textContent, p.estado.textContent].join('|'),
    'Measure this device again|This device is not being measured.')
  p.tocarNaoMedir()
  check('botão en: de volta, e o leitor de tela ouve', [p.botao.textContent, p.estado.textContent].join('|'),
    'Don’t measure this device|This device is being measured again.')
}
{
  const p = pronta({ url: 'https://trakapp.com.br/privacidade', semStorage: true }); p.tocarNaoMedir()
  check('escolha não guardada: para ao menos nesta página', p.limpar({ event: 'x', properties: {} }), null)
  check('escolha não guardada: avisa', [p.botao.textContent, p.estado.textContent].join('|'),
    'Voltar a medir este aparelho|Esta página parou de ser medida, mas este navegador não deixou guardar a escolha.')
  p.tocarNaoMedir()
  check('escolha não guardada: volta', p.limpar({ event: 'x', properties: {} }) !== null, true)
}
{
  // Duas abas, ou a página que volta da memória do Safari com o botão velho.
  const p = pronta({ url: 'https://trakapp.com.br/privacidade' })
  p.local.trak_nao_medir = '1' // recusou em outra aba; esta ainda mostra "Não medir"
  p.tocarNaoMedir()
  check('o botão faz o que está escrito nele', p.local.trak_nao_medir, '1')
  delete p.local.trak_nao_medir; p.avisarJanela('storage')
  check('outra aba mudou: o botão acompanha', p.botao.textContent, 'Não medir este aparelho')
  p.local.trak_nao_medir = '1'; p.avisarJanela('pageshow')
  check('voltou da memória: o botão acompanha', p.botao.textContent, 'Voltar a medir este aparelho')
}

console.log(fails === 0 ? '\nTODOS PASSARAM' : `\n${fails} FALHA(S)`)
process.exit(fails === 0 ? 0 : 1)
