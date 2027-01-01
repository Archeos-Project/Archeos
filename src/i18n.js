/* Archeos: languages.
 *
 * English is the language of the code: each text is written in place, in t('…'), and is its own key in the other languages.
 * A text without a translation is therefore shown in English. {0}, {1}… mark where values go.
 * To add a language: a file in locales/, its name in LANGUAGES, and its script tag in index.html.
 */
(function (root) {
  'use strict';
  const SOURCE = 'en',
    LANGUAGES = { en: 'English', fr: 'Français' },
    FORMATS = { en: 'en-US', fr: 'fr-FR' };
  const node = typeof module !== 'undefined' && module.exports;
  let lang = SOURCE;

  const locale = () =>
    lang === SOURCE ? null : node ? require('./locales/' + lang + '.js') : root.Locales && root.Locales[lang];
  function t(key, ...values) {
    const l = locale(),
      s = l && Object.hasOwn(l.text, key) ? l.text[key] : key;
    return values.length ? s.replace(/\{(\d+)\}/g, (m, i) => (+i < values.length ? values[i] : m)) : s;
  }
  // A word of the rule syntax, as the application suggests it. The engine accepts those of every language
  const word = w => {
    const l = locale();
    return l && Object.hasOwn(l.words, w) ? l.words[w] : w;
  };
  const set = v => {
    if (Object.hasOwn(LANGUAGES, v)) lang = v;
  };
  const pick = wanted =>
    (wanted || []).map(x => String(x).slice(0, 2).toLowerCase()).find(x => Object.hasOwn(LANGUAGES, x)) || SOURCE;
  const nf = (n, options) => n.toLocaleString(FORMATS[lang], options);
  // Zero is singular in French, and plural in English
  const plural = (n, one, many) => nf(n) + ' ' + ((lang === 'fr' ? n < 2 : n === 1) ? t(one) : t(many || one + 's'));

  // Translates the texts written in the page itself
  function page(from) {
    if (lang === SOURCE) return;
    const walk = document.createTreeWalker(from, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const x = walk.currentNode,
        s = x.data.trim();
      if (s) x.data = x.data.replace(s, () => t(s));
    }
    for (const e of from.querySelectorAll('[title], [placeholder], [aria-label]'))
      for (const a of ['title', 'placeholder', 'aria-label'])
        if (e.hasAttribute(a)) e.setAttribute(a, t(e.getAttribute(a)));
  }

  const api = {
    SOURCE,
    LANGUAGES,
    t,
    word,
    set,
    pick,
    nf,
    plural,
    page,
    get lang() {
      return lang;
    },
    get format() {
      return FORMATS[lang];
    }
  };
  if (node) {
    module.exports = api;
    return;
  }
  root.I18n = api;
  // The person's choice, otherwise the language of their system. Before 1.3.0 the choice had a French name
  if (typeof document !== 'undefined') {
    let saved = null;
    try {
      saved = localStorage.getItem('archeos-language') || localStorage.getItem('archeos-langue');
    } catch {
      /* storage refused */
    }
    set(saved || pick(navigator.languages));
    document.documentElement.lang = lang;
  }
})(typeof self !== 'undefined' ? self : this);
