// Rode com: node js/medir-paginas.test.mjs
// Garante que cada página pública leva a medição com as marcas certas e que as
// páginas de retorno de login ficam fora dela. Lê os arquivos como texto, sem
// parser, como o i18n.test.mjs.
import fs from 'node:fs'

const ROOT = new URL('../', import.meta.url)
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8')
const paginas = (dir = '') => fs.readdirSync(new URL(dir, ROOT), { withFileTypes: true })
  .filter((d) => !d.name.startsWith('.') && d.name !== 'node_modules')
  .flatMap((d) => (d.isDirectory() ? paginas(`${dir}${d.name}/`) : d.name.endsWith('.html') ? [`${dir}${d.name}`] : []))
  .filter((f) => f !== 'scripts/og.html') // molde da imagem de compartilhamento, não é página

let fails = 0
const check = (nome, real, esperado = true) => {
  const ok = real === esperado
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FALL'} ${nome}${ok ? '' : ` → ${real} (esperado ${esperado})`}`)
}
const marcas = (html, nome) => [...html.matchAll(new RegExp(`${nome}="([^"]*)"`, 'g'))].map((m) => m[1]).join()

const todas = paginas()
const callbacks = todas.filter((f) => f.includes('callback/'))
const publicas = todas.filter((f) => !f.includes('callback/'))
check('achou as 2 páginas de callback', callbacks.length, 2)
check('achou as 14 páginas públicas', publicas.length, 14)

for (const f of callbacks) {
  const html = read(f)
  check(`${f}: sem medição`, /medir\.js|posthog|_vercel\/insights/i.test(html), false)
}

for (const f of publicas) {
  const html = read(f)
  const medir = html.indexOf('<script defer src="/js/medir.js"></script>')
  const vercel = html.indexOf('<script defer src="/_vercel/insights/script.js"></script>')
  const canal = html.indexOf('<script defer src="/js/canal.js"></script>')
  check(`${f}: medir.js antes do script da Vercel`, medir > 0 && medir < vercel)
  if (canal > 0) check(`${f}: canal.js antes do medir.js`, canal < medir)
  const lojas = html.match(/<a [^>]*apps\.apple\.com[^>]*>/g) ?? []
  check(`${f}: todo link da loja marcado`, lojas.every((a) => /data-loja="(hero|final|article|press)"/.test(a)))
}

for (const f of ['index.html', 'en/index.html']) {
  const html = read(f)
  check(`${f}: partes`, marcas(html, 'data-secao'), 'hero,how,demo,styles,maker,faq,start')
  check(`${f}: perguntas`, marcas(html, 'data-pergunta'), 'free,price,android,lock_screen,data')
  check(`${f}: botões da loja`, marcas(html, 'data-loja'), 'hero,final')
}
for (const f of ['habitos-na-tela-de-bloqueio.html', 'rastreador-de-habitos-iphone.html']) {
  check(`${f}: botão da loja`, marcas(read(f), 'data-loja'), 'article')
}

const imprensa = read('imprensa.html'), press = read('en/press.html')
check('imprensa.html: link da loja', marcas(imprensa, 'data-loja'), 'press')
check('en/press.html: link da loja', marcas(press, 'data-loja'), 'press')
check('imprensa.html: frase de privacidade', imprensa.includes('sem rastreamento para publicidade') && !imprensa.includes('SDK de rastreamento'))
check('en/press.html: frase de privacidade', press.includes('no ad tracking') && !press.includes('tracking SDKs'))

// --- política: visitas ao site e o botão "Não medir"
const secao6 = (html) => html.slice(html.indexOf('<h2>6.'), html.indexOf('<h2>7.'))
for (const [f, titulo, abertura] of [
  ['privacidade.html', '14. Visitas ao site', 'quem visita o site trakapp.com.br (seção 14)'],
  ['en/privacy.html', '14. Website visits', 'people who visit trakapp.com.br (section 14)'],
]) {
  const html = read(f)
  check(`${f}: seção nova`, html.includes(`<h2>${titulo}</h2>`))
  check(`${f}: abertura cobre quem visita o site`, html.includes(abertura))
  check(`${f}: contato virou 16`, /<h2>16\. (Contato|Contact)<\/h2>/.test(html))
  check(`${f}: ninguém aponta para a seção velha`, /(seção|section) 15/.test(html), false)
  check(`${f}: diz que a escolha vale para o navegador`, /vale para este navegador|applies to this browser/.test(html))
  check(`${f}: diz por quanto tempo guarda`, /por até 7 anos|for up to 7 years/.test(html))
  check(`${f}: botão escondido sem JS`, /<button type="button"[^>]*data-nao-medir[^>]*hidden/.test(html))
  check(`${f}: estado anunciado`, /role="status"[^>]*data-medir-estado/.test(html))
  check(`${f}: Vercel entre os terceiros`, secao6(html).includes('<strong>Vercel</strong>'))
  check(`${f}: PostHog cobre o site`, /PostHog<\/strong>[^<]*(site|website)/.test(secao6(html)))
}

console.log(fails === 0 ? '\nTODOS PASSARAM' : `\n${fails} FALHA(S)`)
process.exit(fails === 0 ? 0 : 1)
