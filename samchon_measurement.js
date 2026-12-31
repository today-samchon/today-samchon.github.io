/* Opt-in, self-hosted measurement. No URL, referrer, title or affiliate-link payloads. */
(function () {
  'use strict';
  const script = document.currentScript;
  const scope = typeof window !== 'undefined' ? window : globalThis;
  if (!script || scope.__samchonMeasurement) return;
  const legacy = script.dataset.enabled === 'true';
  if (!legacy && !script.dataset.config) return;
  scope.__samchonMeasurement = true;
  const channels = ['youtube', 'instagram', 'threads'];
  const providers = ['toss', 'coupang', 'naver'];
  const productPattern = /^[A-Z][A-Z0-9_-]{2,79}$/;
  function id() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  function attribution() {
    const params = new URLSearchParams(location.search);
    const source = params.get('utm_source') || params.get('channel');
    let channel = channels.includes(source) ? source : 'direct_or_unknown';
    let entry = channels.includes(source) ? 'tagged' : 'unknown';
    if (entry !== 'tagged' && document.referrer) {
      try {
        const host = new URL(document.referrer).hostname.toLowerCase();
        const known = [['youtube', ['youtube.com', 'youtu.be']], ['instagram', ['instagram.com']],
          ['threads', ['threads.net', 'threads.com']], ['google', ['google.com', 'google.co.kr']],
          ['naver', ['naver.com']], ['bing', ['bing.com']], ['daum', ['daum.net']]];
        const found = known.find(row => row[1].some(domain => host === domain || host.endsWith('.' + domain)));
        if (found) { channel = found[0]; entry = 'referrer'; }
        else if (host !== location.hostname) { channel = 'other'; entry = 'referrer'; }
      } catch (_) {}
    }
    const campaign = /^(profile|daily-\d{8})$/.test(params.get('utm_campaign') || '') ? params.get('utm_campaign') : '';
    const content = /^(profile|morning-video|evening-video|morning-threads|noon-threads|evening-threads|night-threads)$/.test(params.get('utm_content') || '') ? params.get('utm_content') : '';
    return {channel, entry: params.get('entry') === 'code' ? 'code' : entry, campaign, content};
  }
  let volatileSession = null;
  function identity() {
    const now = Date.now();
    if (!volatileSession || now - volatileSession.touched >= 1800000) volatileSession = {id: id(), touched: now};
    volatileSession.touched = now;
    const empty = {visitor_id: '', session_id: volatileSession.id};
    try {
      const saved = JSON.parse(localStorage.getItem('samchon_measurement_v1') || '{}');
      const visitor = /^[a-f0-9]{32}$/.test(saved.visitor_id || '') && saved.expires > now ? saved.visitor_id : id();
      const active = visitor === saved.visitor_id && /^[a-f0-9]{32}$/.test(saved.session_id || '') && saved.touched <= now && now - saved.touched < 1800000;
      const value = {visitor_id: visitor, session_id: active ? saved.session_id : empty.session_id,
        touched: now, expires: visitor === saved.visitor_id ? saved.expires : now + 2592000000};
      const current = attribution();
      const previous = saved.attribution || {};
      const validPrevious = ['youtube','instagram','threads','google','naver','bing','daum','other','direct_or_unknown'].includes(previous.channel)
        && ['tagged','code','referrer','unknown'].includes(previous.entry)
        && /^(profile|daily-\d{8})?$/.test(previous.campaign || '')
        && ['','profile','morning-video','evening-video','morning-threads','noon-threads','evening-threads','night-threads'].includes(previous.content || '');
      value.attribution = current.channel !== 'direct_or_unknown' || !active || !validPrevious ? current
        : {channel: previous.channel, entry: previous.entry, campaign: previous.campaign || '', content: previous.content || ''};
      if (current.entry === 'code') value.attribution.entry = 'code';
      localStorage.setItem('samchon_measurement_v1', JSON.stringify(value));
      return value;
    } catch (_) { return Object.assign(empty, {attribution: attribution()}); }
  }
  function endpoint(value) {
    try {
      const url = new URL(value, location.origin);
      const local = ['localhost', '127.0.0.1'].includes(url.hostname);
      if (url.username || url.password || url.search || url.hash || url.pathname !== '/events') return '';
      if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return '';
      return url.href;
    } catch (_) { return ''; }
  }
  function start(config) {
    if (config.enabled !== true) return;
    if (/bot|crawler|spider|preview|facebookexternalhit|headless/i.test(navigator.userAgent || '') || navigator.webdriver) return;
    if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1') return;
    try { if (localStorage.getItem('samchon_measurement_optout') === 'true') return; } catch (_) {}
    const target = legacy ? '/events' : endpoint(config.endpoint);
    if (!target) return;
    const raw = attribution();
    function send(kind, code, provider) {
      try {
        try { if (localStorage.getItem('samchon_measurement_optout') === 'true') return; } catch (_) {}
        const profile = legacy ? null : identity();
        const attributionData = legacy ? {channel: channels.includes(raw.channel) ? raw.channel : 'unknown', entry: ['tagged', 'code'].includes(raw.entry) ? raw.entry : 'unknown'} : profile.attribution;
        const event = Object.assign({event_id: id(), kind, code: code || '', provider: provider || ''}, attributionData);
        if (!legacy) { event.visitor_id = profile.visitor_id; event.session_id = profile.session_id; }
        const body = JSON.stringify(event);
        // fetch has credentials:omit and no-referrer even across origins; beacon is legacy only.
        if (legacy && navigator.sendBeacon && navigator.sendBeacon(target, new Blob([body], {type: 'application/json'}))) return;
        if (typeof fetch === 'function') fetch(target, {method: 'POST', headers: {'Content-Type': 'application/json'}, body,
          keepalive: true, credentials: 'omit', mode: 'cors', referrerPolicy: 'no-referrer'}).catch(() => {});
      } catch (_) {}
    }
    const code = productPattern.test(script.dataset.code || '') ? script.dataset.code : '';
    send(code ? 'product_view' : 'page_view', code);
    // Homepage product cards need their own observed denominator. Loading a page
    // is not evidence that every item was seen. Keep the payload identical to
    // existing product_view events, with no URL or new personal identifiers.
    if (!legacy && typeof IntersectionObserver === 'function' && typeof document.querySelectorAll === 'function') {
      const watching = new Map();
      let viewSession = '', viewed = new Set();
      const hidden = card => document.hidden === true || document.visibilityState === 'hidden'
        || card.isConnected === false || card.hidden === true
        || (typeof card.closest === 'function' && card.closest('[hidden],.hidden,[aria-hidden="true"]'))
        || (typeof card.getClientRects === 'function' && card.getClientRects().length === 0)
        || (typeof getComputedStyle === 'function' && (['hidden', 'collapse'].includes(getComputedStyle(card).visibility)
          || getComputedStyle(card).opacity === '0'));
      const cardIdentity = card => {
        if (!card || typeof card.querySelectorAll !== 'function') return null;
        const links = Array.from(card.querySelectorAll('a[data-measure-product][data-measure-provider]'));
        if (!links.length) return null;
        const product = links[0].dataset.measureProduct, provider = links[0].dataset.measureProvider;
        if (!productPattern.test(product || '') || !providers.includes(provider)) return null;
        if (links.some(a => a.dataset.measureProduct !== product || a.dataset.measureProvider !== provider
          || !a.hasAttribute('href') || ['#', ''].includes(a.getAttribute('href')) || a.getAttribute('aria-disabled') === 'true')) return null;
        return {product, provider};
      };
      const remember = product => {
        const session = identity().session_id;
        if (session !== viewSession) { viewSession = session; viewed = new Set(); }
        try {
          const saved = JSON.parse(localStorage.getItem('samchon_product_views_v1') || '{}');
          if (saved.session_id === session && saved.expires > Date.now() && Array.isArray(saved.codes)) {
            saved.codes.filter(c => productPattern.test(c)).slice(0, 200).forEach(c => viewed.add(c));
          }
        } catch (_) {}
        if (viewed.has(product) || viewed.size >= 200) return false;
        viewed.add(product);
        try { localStorage.setItem('samchon_product_views_v1', JSON.stringify({session_id: session,
          expires: Date.now() + 1800000, codes: Array.from(viewed)})); } catch (_) {}
        return true;
      };
      const clear = card => {
        const state = watching.get(card);
        if (state && state.timer !== null) clearTimeout(state.timer);
        if (state) { state.timer = null; state.visible = false; }
      };
      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          const card = entry.target, state = watching.get(card);
          if (!state) return;
          if (!entry.isIntersecting || entry.intersectionRatio < .5 || hidden(card)) { clear(card); return; }
          state.visible = true;
          if (state.timer !== null) return;
          const identityBefore = cardIdentity(card);
          if (!identityBefore) return;
          state.timer = setTimeout(() => {
            state.timer = null;
            const identityAfter = cardIdentity(card);
            if (!state.visible || hidden(card) || !identityAfter
              || identityBefore.product !== identityAfter.product || identityBefore.provider !== identityAfter.provider) return;
            try { if (localStorage.getItem('samchon_measurement_optout') === 'true') return; } catch (_) {}
            if (navigator.globalPrivacyControl === true || navigator.doNotTrack === '1') return;
            if (remember(identityAfter.product)) send('product_view', identityAfter.product);
          }, 1000);
        });
      }, {threshold: [.5]});
      const refreshCards = () => {
        watching.forEach((_, card) => {
          if (card.isConnected === false) { clear(card); observer.unobserve(card); watching.delete(card); }
          else if (hidden(card)) clear(card);
        });
        document.querySelectorAll('article.shorts-card-item').forEach(card => {
          if (watching.has(card) || watching.size >= 200 || !cardIdentity(card)) return;
          watching.set(card, {visible: false, timer: null}); observer.observe(card);
        });
      };
      refreshCards();
      if (typeof MutationObserver === 'function' && document.body) {
        new MutationObserver(refreshCards).observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden']});
      }
      document.addEventListener('visibilitychange', () => {
        // Background time never counts toward the one-second viewing threshold.
        watching.forEach((_, card) => { clear(card); observer.unobserve(card); if (!hidden(card)) observer.observe(card); });
      });
    }
    let lastKey = '', lastTime = 0;
    const seen = new WeakSet();
    document.addEventListener('click', event => {
      if (!event.target || typeof event.target.closest !== 'function') return;
      const a = event.target.closest('a[data-measure-product],a.buy');
      if (!a || !a.hasAttribute('href') || event.defaultPrevented || seen.has(event)) return;
      seen.add(event);
      const onClick = () => {
        if (event.defaultPrevented || a.getAttribute && (a.getAttribute('aria-disabled') === 'true' || a.getAttribute('href') === '#')) return;
        const product = a.dataset.measureProduct || code;
        const provider = a.dataset.measureProvider || a.dataset.provider;
        if (!productPattern.test(product) || !providers.includes(provider)) return;
        if (legacy || a.dataset.expires !== undefined) {
          const expires = Date.parse(a.dataset.expires), checked = Date.parse(a.dataset.checked), stock = Date.parse(a.dataset.stock);
          if (![expires, checked, stock].every(Number.isFinite) || Date.now() >= expires || Date.now() < checked || Date.now() < stock || Date.now() - checked > 86400000 || Date.now() - stock > 86400000) return;
        }
        const key = product + ':' + provider;
        if (key === lastKey && Date.now() - lastTime < 1000) return;
        lastKey = key; lastTime = Date.now();
        send('outbound', product, provider);
      };
      if (legacy) onClick(); else Promise.resolve().then(onClick);
    });
  }
  if (legacy) { start({enabled: true}); return; }
  try {
    const configUrl = new URL(script.dataset.config, location.origin);
    if (configUrl.origin !== location.origin || configUrl.search || configUrl.hash) return;
    fetch(configUrl.href, {credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'})
      .then(response => response.ok ? response.json() : null).then(config => { if (config) start(config); }).catch(() => {});
  } catch (_) {}
})();
