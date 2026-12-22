/**
 * Medição do site: até que parte da página as pessoas chegam, o que tocam e
 * de que canal vieram. Vai para o PostHog, no mesmo projeto do app.
 *
 * Desenho e porquês: trak/docs/superpowers/specs/2026-12-18-medicao-do-site-design.md
 *
 * O que nunca muda aqui:
 * - sem cookies e sem guardar nada para medir. A única escrita no aparelho é
 *   a escolha "Não medir este aparelho";
 * - /strava/callback e /google/callback recebem código de login na URL: o
 *   script não entra nelas, e se entrar por engano não carrega nada;
 * - do endereço da página, nada depois do ? ou do # sai do navegador.
 *
 * Trocar a versão da biblioteca exige o integrity novo e rodar a prova:
 * scripts/prova_medir.mjs.
 */
(function () {
  'use strict';

  var BIBLIOTECA = 'https://us-assets.i.posthog.com/static/1.467.1/array.js';
  var INTEGRITY = 'sha384-ncoeNw9O2trcqV1rYvldFsQ4ezZrByBEacZKmaOcD1LuU8zQpGovlPlSgoMlYCa+';
  // Chave de envio, pública por natureza: só manda evento, não lê nada.
  var CHAVE = 'phc_pcnF4bGLF5arVE7GWUc4jAE8bijFbsvYj9cMGzohPxGV';
  var MARCA = 'trak_nao_medir';

  // Campos que um parâmetro da URL com o mesmo nome não pode apagar.
  var PROTEGIDOS = ['token', 'distinct_id', 'title', 'section', 'position', 'ct', 'question'];

  var local = window.location;
  var ehSite = local.hostname === 'trakapp.com.br' || /\.vercel\.app$/.test(local.hostname);
  if (!ehSite || /^\/(strava|google)\/callback/.test(local.pathname)) return;

  var abertura = new Date();
  var biblioteca = null; // o PostHog, depois de carregar
  var falhou = false;
  var fila = [];
  var vistos = {};

  function ler(onde, chave) {
    try {
      return window[onde].getItem(chave);
    } catch (e) {
      return null; // armazenamento bloqueado (modo privado, navegador embutido)
    }
  }

  var recusouSemGuardar = false; // o navegador não deixou guardar: vale só nesta página

  function naoMedir() {
    return recusouSemGuardar || ler('localStorage', MARCA) === '1';
  }

  // --- o que sai do navegador -------------------------------------------

  function semQuery(url) {
    var u = new URL(url);
    return u.protocol + '//' + u.host + u.pathname;
  }

  function soDominio(url) {
    try {
      var u = new URL(url);
      return u.protocol + '//' + u.host;
    } catch (e) {
      return url; // '$direct': a pessoa não veio de outro site
    }
  }

  /** Última porta: todo evento passa aqui, inclusive os automáticos. */
  function limpar(evento) {
    if (naoMedir()) return null;
    var p = evento.properties;

    // A biblioteca copia parâmetros da URL (fbclid, utm_…) para campos soltos.
    new URLSearchParams(local.search).forEach(function (_, nome) {
      if (nome.charAt(0) !== '$' && PROTEGIDOS.indexOf(nome) === -1) delete p[nome];
    });

    Object.keys(p).forEach(function (nome) {
      if (typeof p[nome] === 'string' && p[nome].indexOf(local.origin) === 0) p[nome] = semQuery(p[nome]);
    });
    if (p.$referrer) p.$referrer = soDominio(p.$referrer);
    delete p.ph_keyword; // o que a pessoa buscou, quando o buscador conta

    // O mapa de calor separa por endereço: juntar os que só mudam no ?. E fica
    // só o toque: o caminho do mouse não está na política de privacidade.
    if (p.$heatmap_data) {
      var junto = {};
      Object.keys(p.$heatmap_data).forEach(function (url) {
        var toques = p.$heatmap_data[url].filter(function (ponto) { return ponto.type !== 'mousemove'; });
        if (toques.length) junto[semQuery(url)] = (junto[semQuery(url)] || []).concat(toques);
      });
      if (!Object.keys(junto).length) return null;
      p.$heatmap_data = junto;
    }

    p.lang = ehIngles() ? 'en' : 'pt';
    p.channel = ler('sessionStorage', 'trak_canal') || 'none'; // gravado pelo canal.js
    return evento;
  }

  function registrar(nome, props, opcoes) {
    if (falhou) return;
    if (biblioteca) {
      biblioteca.capture(nome, props, opcoes);
      return;
    }
    // Ainda carregando: guardar com a hora em que aconteceu.
    opcoes = opcoes || {};
    opcoes.timestamp = opcoes.timestamp || new Date();
    fila.push([nome, props, opcoes]);
  }

  // --- o botão da política de privacidade --------------------------------

  function ehIngles() {
    return document.documentElement.lang.indexOf('en') === 0;
  }

  var TEXTOS = ehIngles() ? {
    parar: 'Don’t measure this device',
    voltar: 'Measure this device again',
    fora: 'This device is not being measured.',
    voltou: 'This device is being measured again.',
    erro: 'This page is no longer measured, but this browser did not let us save your choice.',
  } : {
    parar: 'Não medir este aparelho',
    voltar: 'Voltar a medir este aparelho',
    fora: 'Este aparelho não está sendo medido.',
    voltou: 'Este aparelho voltou a ser medido.',
    erro: 'Esta página parou de ser medida, mas este navegador não deixou guardar a escolha.',
  };

  var oferece = 'parar'; // o que o botão diz agora
  var voltou = false; // acabou de voltar a medir: o leitor de tela precisa ouvir isso

  function mostrarEscolha() {
    var botao = document.querySelector('[data-nao-medir]');
    var estado = document.querySelector('[data-medir-estado]');
    if (!botao || !estado) return;
    oferece = naoMedir() ? 'voltar' : 'parar';
    botao.hidden = false;
    botao.textContent = TEXTOS[oferece];
    estado.textContent = recusouSemGuardar ? TEXTOS.erro : naoMedir() ? TEXTOS.fora : voltou ? TEXTOS.voltou : '';
  }

  // Faz o que está escrito no botão, e não o contrário do que está guardado:
  // a escolha pode ter mudado em outra aba.
  function trocarEscolha() {
    var parar = oferece === 'parar';
    try {
      if (parar) window.localStorage.setItem(MARCA, '1');
      else window.localStorage.removeItem(MARCA);
      recusouSemGuardar = false;
      voltou = !parar;
    } catch (e) {
      recusouSemGuardar = parar;
    }
    mostrarEscolha();
  }

  // --- eventos com nome nosso -------------------------------------------

  function observarSecoes() {
    var secoes = document.querySelectorAll('[data-secao]');
    if (!secoes.length || !window.IntersectionObserver) return;

    // Quem pula (link para uma parte, tecla End) não passa pelo meio do caminho.
    // As partes de antes contam junto, 1 ms depois da outra: o funil segue a ordem
    // e perderia quem chegou ao fim sem elas.
    function chegou(secao) {
      var agora = Date.now();
      for (var i = 0; i < secoes.length; i++) {
        var nome = secoes[i].getAttribute('data-secao');
        if (!vistos[nome]) {
          vistos[nome] = true;
          registrar('site_section_reached', { section: nome }, { timestamp: new Date(agora++) });
        }
        if (secoes[i] === secao) return;
      }
    }

    // Uma linha no meio da tela: a parte conta quando passa por ela.
    var meio = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (e) { if (e.isIntersecting) chegou(e.target); });
    }, { rootMargin: '-50% 0px -50% 0px' });
    for (var i = 0; i < secoes.length; i++) meio.observe(secoes[i]);

    // Em tela alta a última parte nunca chega ao meio. Sem isto, pareceria
    // que todo mundo para na FAQ.
    new IntersectionObserver(function (entradas) {
      entradas.forEach(function (e) { if (e.intersectionRatio >= 0.99) chegou(e.target); });
    }, { threshold: 0.99 }).observe(secoes[secoes.length - 1]);
  }

  document.addEventListener('click', function (e) {
    var loja = e.target.closest('a[href*="apps.apple.com"]');
    if (loja) {
      // Na hora: a App Store abre por cima e o navegador pode parar de enviar.
      registrar('site_store_tapped', {
        position: loja.getAttribute('data-loja') || 'other',
        ct: new URL(loja.href).searchParams.get('ct') || 'none',
      }, { send_instantly: true, transport: 'sendBeacon' });
    }

    if (e.target.closest('[data-nao-medir]')) trocarEscolha();
  }, true);

  // toggle e play não sobem na página: só a fase de captura os vê daqui.
  document.addEventListener('toggle', function (e) {
    var pergunta = e.target.getAttribute('data-pergunta');
    if (pergunta && e.target.open) registrar('site_faq_opened', { question: pergunta });
  }, true);

  document.addEventListener('play', function () {
    if (vistos.video) return;
    vistos.video = true;
    registrar('site_video_played', {});
  }, true);

  // --- carregar ---------------------------------------------------------

  // A contagem da Vercel respeita a mesma escolha. Precisa vir antes do
  // script dela, que lê esta fila ao abrir.
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  window.va('beforeSend', function (evento) {
    if (naoMedir()) return null;
    evento.url = semQuery(evento.url);
    return evento;
  });

  function carregar() {
    if (naoMedir()) return;
    var s = document.createElement('script');
    s.src = BIBLIOTECA;
    s.integrity = INTEGRITY;
    s.crossOrigin = 'anonymous';
    s.onerror = function () { falhou = true; fila = []; };
    s.onload = function () {
      window.posthog.init(CHAVE, {
        api_host: 'https://us.i.posthog.com',
        ui_host: 'https://us.posthog.com',
        cookieless_mode: 'always',
        defaults: '2026-08-30',
        autocapture: true,
        capture_pageview: false, // mandada por nós, no loaded
        capture_pageleave: true,
        enable_heatmaps: true,
        capture_dead_clicks: false,
        capture_performance: false,
        capture_exceptions: false,
        disable_session_recording: true,
        disable_surveys: true,
        disable_external_dependency_loading: true,
        // O pedido /flags não passa pelo before_send: levaria a URL inteira e
        // continuaria a cada 5 min depois do "Não medir". Não trocar pela
        // _on_first_load (volta em 5 min) nem por advanced_disable_flags (desliga
        // a configuração remota, onde fica a lista do mapa de calor).
        advanced_disable_feature_flags: true,
        before_send: limpar,
        loaded: function (posthog) {
          biblioteca = posthog;
          // A visita primeiro e com a hora da abertura. Quem rolou antes de a
          // biblioteca chegar ficaria fora do funil se ela viesse depois.
          posthog.capture('$pageview', {}, { timestamp: abertura });
          fila.forEach(function (item) { posthog.capture(item[0], item[1], item[2]); });
          fila = [];
        },
      });
    };
    document.head.appendChild(s);
  }

  mostrarEscolha();
  window.addEventListener('storage', mostrarEscolha); // mudou em outra aba
  window.addEventListener('pageshow', mostrarEscolha); // voltou pelo histórico
  observarSecoes();
  if (document.readyState === 'complete') carregar();
  else window.addEventListener('load', carregar);
})();
