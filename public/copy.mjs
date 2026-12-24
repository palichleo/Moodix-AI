export function quoteText(node) {
  if (node.nodeType === 3) return node.textContent;
  if (node.matches?.('.copy-button,.code-label')) return '';
  // Une formule (composants/formule.mjs) : son code tel que le modèle l'a écrit, pas son dessin.
  if (node.matches?.('.formule')) return node.dataset?.source ?? node.textContent;
  if (node.tagName === 'BR') return '\n';
  const text = Array.from(node.childNodes || [], quoteText).join('');
  if (/^(P|H[1-6])$/.test(node.tagName)) return text + '\n\n';
  if (/^(LI|PRE|BLOCKQUOTE)$/.test(node.tagName)) return text + '\n';
  return text;
}

/**
 * Du texte sélectionné à la main, avec des formules : leur code à leur place. Le navigateur en copierait tout ce que KaTeX y a mis,
 * le dessin et ce que lit un lecteur d'écran, à la suite. Sans formule, il copie comme il l'a toujours fait.
 */
function copierLaSelection(event) {
  const selection = globalThis.getSelection?.();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const etendue = selection.getRangeAt(0).cloneRange(),
    entiere = noeud => (noeud.nodeType === 1 ? noeud : noeud.parentElement)?.closest('.formule'),
    [debut, fin] = [entiere(etendue.startContainer), entiere(etendue.endContainer)];
  if (debut) etendue.setStartBefore(debut);
  if (fin) etendue.setEndAfter(fin);
  const boite = document.createElement('div');
  boite.append(etendue.cloneContents());
  const formules = boite.querySelectorAll('.formule');
  if (!formules.length) return;
  for (const formule of formules) formule.replaceWith(quoteText(formule));
  event.clipboardData.setData('text/html', boite.innerHTML);
  for (const cellule of boite.querySelectorAll('th, td')) cellule.append(cellule.nextElementSibling ? '\t' : '\n');
  event.clipboardData.setData('text/plain', quoteText(boite).trim());
  event.preventDefault();
}

export function setupCopy(root, { writeText = text => navigator.clipboard.writeText(text), announce = () => {} } = {}) {
  root.addEventListener('copy', copierLaSelection);
  root.addEventListener('click', async event => {
    const button = event.target.closest('[data-copy-code],[data-copy-quote]');
    if (!button || !root.contains(button) || button.disabled) return;
    const text = button.hasAttribute('data-copy-code')
      ? button.closest('.code-block').querySelector('code').textContent
      : quoteText(button.closest('blockquote').querySelector('.copy-content')).trim();
    if (!text) return;
    // Its sign a check and its tip « Copié » a moment (help-tips.mjs turns titles into tips), then its own again.
    const sign = button.querySelector('use'),
      drawing = sign.getAttribute('href'),
      tip = button.dataset.tip ?? button.title;
    button.disabled = true;
    try {
      await writeText(text);
      sign.setAttribute('href', '#k-coche');
      button.dataset.tip = 'Copié';
      announce('Texte copié.');
      setTimeout(() => {
        sign.setAttribute('href', drawing);
        button.dataset.tip = tip;
        button.disabled = false;
      }, 1600);
    } catch {
      button.disabled = false;
      announce('Copie indisponible. Sélectionnez le texte pour le copier manuellement.');
    }
  });
}
