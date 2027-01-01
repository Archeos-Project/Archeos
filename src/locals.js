/* Archeos: names that belong to a function.
 *
 * The same text means different things from one function to another, for example a register or a slot of the stack.
 * A list holds { pos, text, name }: in the function that starts at pos, the translation shows name instead of text.
 * Nothing is known about what these texts are: the person chooses them, and the rules do not change.
 * No function changes the list it receives.
 */
(function (root) {
  'use strict';
  const MOST = 100; // length of a text or of a name

  // One line, without the signs used to mark links in a translation
  const clean = v =>
    (typeof v === 'string' ? v : '')
      .replace(/[\s\uE000-\uE007]+/g, ' ')
      .trim()
      .slice(0, MOST)
      .trim();

  // Reads a list that may come from any file
  function normalize(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : [])
      .map(x => ({ pos: x && x.pos, text: clean(x && x.text), name: clean(x && x.name) }))
      .filter(x => {
        const key = x.pos + ' ' + x.text;
        return (
          Number.isSafeInteger(x.pos) &&
          x.pos >= 0 &&
          x.text &&
          x.name &&
          x.text !== x.name &&
          !seen.has(key) &&
          seen.add(key)
        );
      })
      .sort((a, b) => a.pos - b.pos || (a.text < b.text ? -1 : 1));
  }
  // Names a text of the function that starts at pos. An empty name gives the text back
  const put = (list, pos, text, name) =>
    normalize([{ pos, text, name }, ...list.filter(x => x.pos !== pos || x.text !== clean(text))]);
  // Those of mine win where both name the same text
  const merge = (mine, others) => normalize([...mine, ...others]);

  /* Returns a function that writes these names in a translation. A text is only replaced when it stands alone: naming
   * "R1" leaves "R12" as it is. The longest text wins, and a link stays a link.
   * dress(text, name): what to write, to keep track of the text behind the name. */
  function writer(list, dress = (text, name) => name) {
    const names = new Map(list.map(x => [x.text, x.name])),
      word = /[\p{L}\p{N}_]/u,
      one = s =>
        (word.test(s[0]) ? '(?<![\\p{L}\\p{N}_])' : '') +
        s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/ /g, '[ \\t]+') +
        (word.test(s[s.length - 1]) ? '(?![\\p{L}\\p{N}_])' : ''),
      re = new RegExp(
        '\uE000[^\uE002]*\uE002|(' +
          [...names.keys()]
            .sort((a, b) => b.length - a.length)
            .map(one)
            .join('|') +
          ')',
        'gu'
      );
    return s => s.replace(re, (all, text) => (text ? dress(text, names.get(clean(text))) : all));
  }

  const api = { MOST, clean, normalize, put, merge, writer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Locals = api;
})(typeof self !== 'undefined' ? self : this);
