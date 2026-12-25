/**
 * Atribuição por canal na landing.
 *
 * Um link como https://trakapp.com.br/?c=ig faz os botões da App Store
 * saírem com ct=instagram em vez do ct=LP padrão.
 *
 * Por que existe: os slugs de redirect (/ig, /th, …) mandam direto pra loja
 * e servem pra bio de perfil; o ?c= leva a pessoa pela página do site sem
 * perder a atribuição do canal.
 *
 * Pinterest: o domínio inteiro está na blocklist desde 15/09/2026
 * (trak/docs/DECISOES.md), então pin NÃO usa ?c=pin: linka direto pra App
 * Store com ct=pinterest (ver CLAUDE.md). O `pin` fica na allowlist para
 * voltar a valer se a apelação liberar o domínio.
 *
 * O canal fica na sessão: se a pessoa navegar pra outra página do site
 * antes de clicar no botão, a atribuição não se perde.
 */
(function () {
  'use strict';

  // Allowlist: só estes viram ct=. Qualquer outro valor é ignorado e o
  // botão fica no ct=LP — nada do que vem da URL entra no link sem passar
  // por aqui.
  var CANAIS = {
    pin: 'pinterest',
    ig: 'instagram',
    tt: 'tiktok1',
    tt2: 'tiktok2',
    yt: 'youtube',
    x: 'twitter',
    rd: 'reddit',
    th: 'threads',
    fb: 'facebook',
    share: 'share', // link que o app manda junto do wallpaper compartilhado
  };

  var CHAVE = 'trak_canal';

  function lerCanal() {
    var ct = null;

    try {
      var p = new URLSearchParams(window.location.search).get('c');
      if (p && Object.prototype.hasOwnProperty.call(CANAIS, p)) ct = CANAIS[p];
    } catch (e) {
      /* navegador sem URLSearchParams: segue no ct=LP */
    }

    try {
      if (ct) sessionStorage.setItem(CHAVE, ct);
      else ct = sessionStorage.getItem(CHAVE);
    } catch (e) {
      /* sessionStorage bloqueado (modo privado): usa só o da URL */
    }

    return ct;
  }

  function aplicar(ct) {
    var links = document.querySelectorAll('a[href*="apps.apple.com"]');
    for (var i = 0; i < links.length; i++) {
      links[i].href = links[i].href.replace(/([?&]ct=)[^&]*/, '$1' + encodeURIComponent(ct));
    }
  }

  var canal = lerCanal();
  if (!canal) return;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { aplicar(canal); });
  } else {
    aplicar(canal);
  }
})();
