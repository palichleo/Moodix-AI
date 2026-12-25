/**
 * Le même écran, avec ce qui vient de changer : seul ce qui diffère est touché. Ce qui reste garde donc le clavier, et
 * glisse d'un état à l'autre (un interrupteur, la barre du disque, les onglets).
 */
const GESTES = ['onclick', 'onkeydown'];

/** Deux choses différentes, à la même place : un champ, un interrupteur qui n'a pas le même nom. */
const autre = (ici, neuf) =>
  ici.nodeName !== neuf.nodeName ||
  ici.dataset?.garde !== neuf.dataset?.garde ||
  Boolean(ici.mettre) !== Boolean(neuf.mettre) ||
  (ici.mettre && ici.getAttribute('aria-label') !== neuf.getAttribute('aria-label'));

export function accorder(ici, neuf) {
  if (ici.nodeType === Node.TEXT_NODE) {
    if (ici.data !== neuf.data) ici.data = neuf.data;
    return;
  }
  for (const { name } of [...ici.attributes]) if (!neuf.hasAttribute(name) && name !== 'aria-describedby') ici.removeAttribute(name);
  for (const { name, value } of neuf.attributes) if (ici.getAttribute(name) !== value) ici.setAttribute(name, value);
  // Un composant qui se tient lui-même (champ, interrupteur) garde ses gestes : ils parlent de lui.
  if (ici.saisie) return tenir(ici, neuf);
  if (!ici.mettre) for (const geste of GESTES) ici[geste] = neuf[geste];
  accorderDedans(ici, neuf);
}
function tenir(champ, neuf) {
  for (const { name, value } of neuf.saisie.attributes) if (champ.saisie.getAttribute(name) !== value) champ.saisie.setAttribute(name, value);
  if (champ.saisie.value !== neuf.saisie.value) champ.mettre(neuf.saisie.value);
  const nom = champ.querySelector('.champ-nom');
  if (nom) nom.textContent = neuf.querySelector('.champ-nom')?.textContent ?? '';
}
/** `neuf` donne ses enfants : ceux qui remplacent ou s'ajoutent viennent dans `ici` tels quels. */
export function accorderDedans(ici, neuf) {
  // (« data-fixe » : dessiné par un autre, la découpe des onglets.)
  const avant = [...ici.childNodes].filter(enfant => enfant.dataset?.fixe === undefined),
    apres = [...neuf.childNodes];
  apres.forEach((enfant, i) => {
    if (!avant[i]) ici.append(enfant);
    else if (autre(avant[i], enfant)) avant[i].replaceWith(enfant);
    else accorder(avant[i], enfant);
  });
  for (const reste of avant.slice(apres.length)) reste.remove();
}
