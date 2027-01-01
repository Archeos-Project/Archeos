'use strict';
/* Archeos: interface. It calculates nothing: it tells the calculation thread what to show, and draws
 * what it sends back. It therefore stays available during the longest calculations.
 * Its files are in page/. They share their names, in the order of index.html; this one comes last and starts the page. */
const VERSION = '2.8.2';

(async () => {
  I18n.page(document.body);
  if (Disk.lang) Disk.lang(I18n.lang);
  setTheme(pref('archeos-theme'));
  render();
  try {
    const list = await Disk.list();
    if (list.length) return void (await openStored(list[0].id));
    const old = await Disk.legacy();
    if (old) return void (await createProject(old.file, old.project ? normalize(old.project) : null));
  } catch (e) {
    console.error(e);
  }
  showHome();
})();
