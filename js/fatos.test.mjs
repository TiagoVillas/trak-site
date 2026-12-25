// Rode com: node js/fatos.test.mjs
// Barra a volta de fato velho ao site: preço antigo, plano grátis, atalho
// aposentado e data errada. A fonte dos fatos é marketing/fatos-do-app.md, no
// repo trak: mudou lá, muda aqui e nas páginas.
import fs from 'node:fs'

const ROOT = new URL('../', import.meta.url)
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8')
const html = (dir) => fs.readdirSync(new URL(dir, ROOT)).filter((f) => f.endsWith('.html')).map((f) => dir + f)
const paginas = [...html('./'), ...html('./en/'), './llms.txt'].map((f) => f.replace('./', ''))

const VELHOS = [
  ['preço antigo', /79[.,]90|14[.,]90|24[.,]99|\b3[.,]99\b/],
  ['plano grátis', /plano grátis|free plan|2 hábitos|2 habits|sem prazo|no time limit/i],
  ['link do atalho aposentado', /7956060ebcc44ce2a4ac5a19052c76bf|a7d30f94c7ef4616b59e1df837067002/],
  ['nome antigo do estilo', /Calendário do ano|Year calendar/],
  ['editor de paleta por célula', /edit[a-záéí]* (de paleta )?célula por célula|editable cell by cell|cell-by-cell/i],
  ['data de lançamento errada', /21 de julho de 2026|July 21, 2026/],
]
const ATALHO = 'https://www.icloud.com/shortcuts/810c7e277d8745449eee2e01cde298cc'

let fails = 0
const check = (nome, ok, detalhe = '') => {
  if (!ok) fails++
  console.log(`${ok ? 'PASS' : 'FALL'} ${nome}${ok ? '' : ` → ${detalhe}`}`)
}

for (const f of paginas) {
  const t = read(f)
  for (const [nome, re] of VELHOS) check(`${f}: sem ${nome}`, !re.test(t), t.match(re)?.[0])
}
for (const f of ['configurar.html', 'en/set-up.html']) {
  check(`${f}: atalho atual no botão e no JSON-LD`, read(f).split(ATALHO).length - 1 === 2, 'esperado 2 vezes')
}
for (const [f, precos] of [
  ['index.html', ['R$ 39,90', 'R$ 9,90']], ['imprensa.html', ['R$ 39,90', 'R$ 9,90']],
  ['en/index.html', ['$19.99', '$2.99']], ['en/press.html', ['$19.99', '$2.99']],
]) for (const p of precos) check(`${f}: preço ${p}`, read(f).includes(p), 'não achei')

// A resposta da pergunta frequente é a mesma na página e no JSON-LD.
const texto = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
for (const f of ['index.html', 'en/index.html']) {
  const t = read(f)
  const ld = [...t.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((j) => j['@type'] === 'FAQPage')
  const vis = [...t.matchAll(/<details[^>]*><summary>(.*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)].map((m) => [texto(m[1]), texto(m[2])])
  check(`${f}: mesmas perguntas`, ld.mainEntity.map((q) => q.name).join('|') === vis.map((v) => v[0]).join('|'), 'perguntas diferentes')
  for (const i of vis.keys()) check(`${f}: resposta ${i + 1} igual`, ld.mainEntity[i].acceptedAnswer.text === vis[i][1], vis[i][1])
}

console.log(fails === 0 ? '\nTODOS PASSARAM' : `\n${fails} FALHA(S)`)
process.exit(fails === 0 ? 0 : 1)
