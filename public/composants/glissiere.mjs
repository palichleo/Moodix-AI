/**
 * La glissière (glissiere.css) : `glissiere({ nom: 'Dose', min: 0, max: 100, pas: 5, valeur: 70, dit: v => v + ' %', garde })`.
 * `bouge` pendant qu'on tire, `garde` une fois lâchée. `dit` : comment sa valeur s'écrit à droite ; null : elle ne
 * s'écrit pas. `large` : elle prend toute la place.
 */
import { noeud } from './noeud.mjs';

export function glissiere({ nom, min = 0, max = 100, pas = 1, valeur = min, dit = String, bouge, garde, large = false, eteint = '' }) {
  if (!nom) throw new Error('Une glissière a toujours un nom.');
  const saisie = noeud('input', { type: 'range', min, max, step: pas, 'aria-label': nom }),
    ecrite = dit && noeud('output'),
    element = noeud('span', { classe: large ? 'neuf glissiere large' : 'neuf glissiere' }, saisie, ecrite);
  const ecrire = () => {
    if (!ecrite) return;
    ecrite.textContent = dit(Number(saisie.value));
    saisie.setAttribute('aria-valuetext', ecrite.textContent);
  };
  element.saisie = saisie;
  element.mettre = neuve => {
    saisie.value = String(neuve);
    ecrire();
  };
  element.eteindre = raison => {
    saisie.disabled = Boolean(raison);
    if (raison) element.dataset.tip = raison;
    else delete element.dataset.tip;
  };
  saisie.oninput = () => {
    ecrire();
    bouge?.(Number(saisie.value));
  };
  saisie.onchange = () => garde?.(Number(saisie.value));
  element.mettre(valeur);
  if (eteint) element.eteindre(eteint);
  return element;
}
