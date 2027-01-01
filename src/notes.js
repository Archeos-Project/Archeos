/* Archeos: comments and bookmarks.
 *
 * They belong to a position of the file, not to a rule. A list holds one entry per position, in the order of the file:
 * { pos, text, mark }, where mark says whether it is a bookmark. An entry with neither text nor bookmark does not exist.
 * No function changes the list it receives.
 */
(function (root) {
  'use strict';
  const MOST_TEXT = 2000;

  // Several lines are allowed, without the signs used to mark links in a translation
  const clean = v =>
    (typeof v === 'string' ? v : '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\uE000-\uE007]/g, ' ')
      .trim()
      .slice(0, MOST_TEXT)
      .trim();

  // Reads a list that may come from any file
  function normalize(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : [])
      .map(x => ({ pos: x && x.pos, text: clean(x && x.text), mark: !!(x && x.mark) }))
      .filter(
        x => Number.isSafeInteger(x.pos) && x.pos >= 0 && (x.text || x.mark) && !seen.has(x.pos) && seen.add(x.pos)
      )
      .sort((a, b) => a.pos - b.pos);
  }
  // Rank of the first entry from p onwards
  function first(list, p) {
    let a = 0,
      b = list.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (list[m].pos < p) a = m + 1;
      else b = m;
    }
    return a;
  }
  /* The entry of a symbol [a, b[. A symbol made from a commented one starts earlier or at the same place: the comment
   * follows it from layer to layer. */
  function within(list, a, b) {
    const x = list[first(list, a)];
    return x && x.pos < b ? x : null;
  }
  // Changes the text, the bookmark, or both
  function put(list, pos, change) {
    const old = list.find(x => x.pos === pos) || { pos, text: '', mark: false };
    return normalize([{ ...old, ...change, pos }, ...list.filter(x => x.pos !== pos)]);
  }
  // Those of mine win where both have one
  const merge = (mine, others) => normalize([...mine, ...others]);

  // The bookmark after p, or before it if back is true. After the last one comes the first
  function next(list, p, back) {
    const marks = list.filter(x => x.mark);
    if (!marks.length) return null;
    return back
      ? marks.filter(x => x.pos < p).pop() || marks[marks.length - 1]
      : marks.find(x => x.pos > p) || marks[0];
  }

  const api = { MOST_TEXT, clean, normalize, first, within, put, merge, next };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Notes = api;
})(typeof self !== 'undefined' ? self : this);
