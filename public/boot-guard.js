/**
 * (0.6.565) The program of the page is some ninety files, asked together. One that does not come (« Failed to load
 * resource: net::ERR_NO_BUFFER_SPACE », seen on 1/12 in the window of Axolithe, and now and then in the check of the
 * interface) and none of it runs: the page stayed there, drawn and dead, without a word. Read before the program, this
 * hears a file of it that fails, and loads the page again, once; a second failure in a row is said.
 * (app.js takes the mark away once the page has started: screensReady.)
 */
(() => {
  const KEY = 'axolithe-boot-retry';
  let done = false;
  addEventListener(
    'error',
    event => {
      const script = event.target;
      if (done || script?.tagName !== 'SCRIPT' || script.type !== 'module') return;
      done = true;
      let tried = true;
      try {
        tried = sessionStorage.getItem(KEY) === '1';
        sessionStorage.setItem(KEY, '1');
      } catch {
        // No storage: nothing tells a first failure from a second one, the page is not loaded again and again.
      }
      if (!tried) return location.reload();
      const notice = document.getElementById('notice'),
        words = document.getElementById('notice-text');
      if (!notice || !words) return;
      words.textContent = 'Axolithe n’a pas pu se charger. Rechargez la page (F5).';
      notice.hidden = false;
    },
    true,
  );
})();
