// Fermer pendant une génération (claude_design/maquette-logiciel, écran 41, variante B : demander).
// Posé par la fenêtre dans la page de Moodix, avec ses polices et ses couleurs ; la page passe en mise au point.
// La réponse part par une adresse réservée, que la fenêtre lit sans la suivre : « quit », « background », « stay ».
// La page de Moodix n'a aucun droit sur la fenêtre : elle ne peut que répondre à cette question.
window.moodixShellAsk = job => {
  document.getElementById('moodix-shell-ask')?.remove();
  const make = (tag, style, text = '') => {
    const element = document.createElement(tag);
    element.style.cssText = style;
    if (text) element.textContent = text;
    return element;
  };
  const answer = word => {
    veil.remove();
    removeEventListener('keydown', onKey, true);
    if (word !== 'stay') location.href = 'moodix-shell://' + word;
  };
  const onKey = event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    answer('stay');
  };
  const title =
    { video: 'Une vidéo est en cours', image: 'Une image est en cours', audio: 'Un son est en cours', object: 'Un objet est en cours' }[
      job.media
    ] ?? 'Une création est en cours';
  const percent = Number.isFinite(job.fraction) ? Math.round(job.fraction * 100) : null;
  const veil = make(
    'div',
    'position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:rgba(12,11,14,.45);' +
      '-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)',
  );
  veil.id = 'moodix-shell-ask';
  const panel = make(
    'div',
    'box-sizing:border-box;width:460px;max-width:calc(100vw - 48px);padding:28px 30px 24px;border-radius:16px;' +
      'border:1px solid rgba(238,232,222,.1);background:rgba(24,23,29,.92);color:var(--text-1,#eee8de);' +
      'font:400 14px/1.4 var(--font-ui,"Segoe UI",sans-serif)',
  );
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-label', title);
  const heading = make('h2', 'margin:0 0 18px;font:400 26px/1.15 var(--font-display,serif);letter-spacing:-.4px', title),
    line = make('p', 'display:flex;justify-content:space-between;gap:16px;margin:0 0 10px;color:var(--text-2,#aaa7af)'),
    bar = make('span', 'display:block;height:2px;border-radius:2px;background:rgba(238,232,222,.12);overflow:hidden'),
    fill = make('span', `display:block;height:100%;width:${percent ?? 0}%;background:var(--accent,#d0cadd)`),
    actions = make('div', 'display:flex;justify-content:flex-end;align-items:center;gap:10px;margin-top:22px');
  line.append(
    make('span', 'min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis', job.name || ''),
    make('span', 'flex:none;font:400 12px/1.6 var(--font-mono,monospace);color:var(--text-1,#eee8de)', percent === null ? '' : percent + ' %'),
  );
  bar.append(fill);
  const button = (text, word, strong) => {
    const element = make(
      'button',
      'height:40px;padding:0 18px;border-radius:10px;font:500 14px/1 var(--font-ui,"Segoe UI",sans-serif);cursor:pointer;' +
        (strong
          ? 'border:1px solid rgba(238,232,222,.24);background:rgba(238,232,222,.09);color:var(--text-1,#eee8de)'
          : 'border:0;background:transparent;color:var(--text-2,#aaa7af)'),
      text,
    );
    element.type = 'button';
    element.dataset.answer = word;
    element.onclick = () => answer(word);
    return element;
  };
  const stay = button('Continuer en arrière-plan', 'background', true);
  actions.append(button('Arrêter et fermer', 'quit', false), stay);
  panel.append(heading, line, bar, actions);
  veil.append(panel);
  // Un clic à côté, ou Échap : on revient à Moodix.
  veil.onclick = event => event.target === veil && answer('stay');
  addEventListener('keydown', onKey, true);
  document.body.append(veil);
  stay.focus();
};
