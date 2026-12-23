/**
 * Les mots de l'aperçu, en gris dans la case où ils iront, sans rien y écrire : une copie de son texte posée dessus, à la
 * même place et dans la même écriture, avec eux dedans. Le texte de la case, son curseur et ce qui les lit (le
 * brouillon, « Envoyer ») ne bougent pas ; le texte gardé les remplace d'un coup (dictation.mjs, write).
 *
 *   const mots = creerMots(document);
 *   mots.montrer(champ, { avant, dits, apres });   // de nouveau à chaque passage, ou quand la case change
 *   mots.retirer();
 */
// Ce qui place une lettre : pris de la case.
const ECRITURE = [
  'font', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textAlign', 'textIndent', 'tabSize',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
];

export function creerMots(document) {
  const vue = document.defaultView ?? globalThis;
  let champ = null,
    copie = null,
    textes = null,
    place = '';

  const element = (balise, classe) => {
    const fait = document.createElement(balise);
    fait.className = classe;
    return fait;
  };
  function poser(voulu) {
    if (champ === voulu && copie?.isConnected) return;
    retirer();
    champ = voulu;
    copie = element('div', 'dictee-mots');
    copie.setAttribute('aria-hidden', 'true');
    if (champ.localName === 'input') copie.classList.add('en-ligne');
    textes = { avant: element('span', 'dictee-ecrit'), dits: element('span', 'dictee-dits'), apres: element('span', 'dictee-ecrit') };
    copie.append(textes.avant, textes.dits, textes.apres);
    champ.parentNode.insertBefore(copie, champ.nextSibling);
    champ.classList.add('est-dicte');
  }
  /** Un mot déjà montré garde son élément ; seuls les nouveaux apparaissent. */
  function ecrire(dits) {
    const mots = dits.match(/\s*\S+|\s+$/g) ?? [],
      la = [...textes.dits.children];
    mots.forEach((mot, rang) => {
      const ancien = la[rang];
      if (!ancien) {
        const nouveau = element('span', 'dictee-mot');
        nouveau.textContent = mot;
        textes.dits.append(nouveau);
      } else if (ancien.textContent !== mot) ancien.textContent = mot;
    });
    for (const parti of la.slice(mots.length)) parti.remove();
  }
  const ou = () => [champ.offsetTop, champ.offsetLeft, champ.offsetWidth, champ.offsetHeight].join(' ');
  /** La copie à la place de la case, qui grandit avec les mots comme si l'on écrivait. */
  function placer() {
    if (!champ?.isConnected || !copie || !vue.getComputedStyle) return;
    const style = vue.getComputedStyle(champ);
    for (const nom of ECRITURE) if (copie.style[nom] !== style[nom]) copie.style[nom] = style[nom];
    copie.style.width = champ.offsetWidth + 'px';
    if (style.fieldSizing === 'content' && champ.localName === 'textarea') {
      champ.style.minHeight = '';
      copie.style.height = 'auto';
      const voulue = Math.min(copie.offsetHeight, parseFloat(vue.getComputedStyle(champ).maxHeight) || Infinity);
      if (voulue > champ.offsetHeight) champ.style.minHeight = voulue + 'px';
    }
    copie.style.top = champ.offsetTop + 'px';
    copie.style.left = champ.offsetLeft + 'px';
    copie.style.height = champ.offsetHeight + 'px';
    if (champ.localName === 'input') copie.style.lineHeight = champ.clientHeight + 'px';
    place = ou();
    suivre();
  }
  /** Le dernier mot dit reste en vue. */
  function suivre() {
    const dernier = textes.dits.lastElementChild ?? textes.dits;
    if (champ.localName === 'input') {
      copie.scrollLeft = Math.max(0, dernier.offsetLeft + dernier.offsetWidth - copie.clientWidth);
      return;
    }
    const bas = dernier.offsetTop + dernier.offsetHeight - copie.clientHeight;
    copie.scrollTop = Math.max(0, bas);
    champ.scrollTop = copie.scrollTop;
  }
  function montrer(voulu, { avant, dits, apres }) {
    poser(voulu);
    textes.avant.textContent = avant;
    textes.apres.textContent = apres;
    ecrire(dits);
    placer();
  }
  function retirer() {
    copie?.remove();
    champ?.classList.remove('est-dicte');
    if (champ?.style) champ.style.minHeight = '';
    champ = copie = textes = null;
  }
  /** La fenêtre redimensionnée, un panneau ouvert : la copie se remet sur sa case. */
  function replacer() {
    if (champ && ou() !== place) placer();
  }
  return { montrer, retirer, replacer, la: () => Boolean(copie) };
}
