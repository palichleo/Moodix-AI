export function quoteText(node) {
  if (node.nodeType === 3) return node.textContent;
  if (node.matches?.('.copy-button,.code-label')) return '';
  if (node.tagName === 'BR') return '\n';
  const text = Array.from(node.childNodes || [], quoteText).join('');
  if (/^(P|H[1-6])$/.test(node.tagName)) return text + '\n\n';
  if (/^(LI|PRE|BLOCKQUOTE)$/.test(node.tagName)) return text + '\n';
  return text;
}

export function setupCopy(root, { writeText = text => navigator.clipboard.writeText(text), announce = () => {} } = {}) {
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
