(() => {
  if (location.hostname !== '127.0.0.1') return;
  const words = { scene: '', utilisable: '', vol: '', pret: '' };
  let closed = false;
  const title = () => {
    if (!closed) document.title = ['Axolithe', ...Object.values(words).filter(Boolean)].join(' · ');
  };
  window.axolitheDire = (key, said) => {
    if (!(key in words)) return;
    words[key] = String(said);
    title();
  };
  const ready = () => {
    const fond = getComputedStyle(document.documentElement).getPropertyValue('--room-bg').trim().toLowerCase();
    words.pret = 'prêt' + (/^#[0-9a-f]{6}$/.test(fond) ? ' · ' + fond : '');
    title();
  };
  window.axolitheFermer = () => {
    closed = true;
    document.title = 'Axolithe · fermé';
  };
  const watch = () => {
    const root = document.documentElement;
    const look = () => root.dataset.ready && ready();
    new MutationObserver(look).observe(root, { attributes: true, attributeFilter: ['data-ready', 'data-room'] });
    look();
  };
  if (document.documentElement) watch();
  else addEventListener('DOMContentLoaded', watch, { once: true });
})();
