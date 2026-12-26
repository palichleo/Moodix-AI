(() => {
  if (location.hostname !== '127.0.0.1') return;
  let plein = false;
  try { plein = sessionStorage.getItem('axolithe-cadre') === 'plein'; } catch {}
  const put = () => { document.documentElement.dataset.fenetre = plein ? 'plein' : 'cadre'; };
  window.axolitheCadre = value => {
    plein = !!value;
    try { sessionStorage.setItem('axolithe-cadre', plein ? 'plein' : 'cadre'); } catch {}
    if (document.documentElement) put();
  };
  if (document.documentElement) put();
  else new MutationObserver((list, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    put();
  }).observe(document, { childList: true });
})();
