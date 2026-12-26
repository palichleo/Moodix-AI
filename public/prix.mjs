/**
 * Le prix d'une création payante lancée du Studio ou d'une bobine : elle ne part que d'un clic sur ce qu'elle coûte. Dans
 * le Chat, sa demande le dit (chat/creations/demande.mjs).
 */
import { layoutCaption } from './layout-boxes.mjs';

/** Rend vrai quand le prix est accepté ; arrêtée avant (`signal`), elle n'est plus demandée. */
export function accepterLePrix({ cloud, args = {}, notes = [], workflowName }, signal, { $ = id => document.getElementById(id) } = {}) {
  const fenetre = $('tool-dialog');
  $('tool-title').textContent = 'Création en ligne · Confirmer ?';
  $('tool-name').textContent = `${workflowName} · CLOUD · ${cloud.accountName} · ${cloud.priceLabel}`;
  $('tool-arguments').textContent = [
    layoutCaption(args.prompt ?? ''),
    args.duration && `Durée : ${args.duration} s`,
    `Prix : ${cloud.priceLabel}, payé par votre compte ${cloud.accountName}`,
    ...(cloud.limits ?? []),
    ...notes,
  ]
    .filter(Boolean)
    .join('\n\n');
  $('tool-once').textContent = `Créer · ${cloud.priceLabel}`;
  return new Promise((suite, arret) => {
    const fin = new AbortController(),
      repondre = accepte => {
        fin.abort();
        fenetre.close();
        suite(accepte);
      },
      ecouter = (cible, quoi, faire) => cible.addEventListener(quoi, faire, { signal: fin.signal });
    if (signal.aborted) return arret(signal.reason);
    ecouter($('tool-once'), 'click', () => repondre(true));
    ecouter($('tool-deny'), 'click', () => repondre(false));
    ecouter(fenetre, 'cancel', evenement => {
      evenement.preventDefault();
      repondre(false);
    });
    ecouter(signal, 'abort', () => {
      fin.abort();
      fenetre.close();
      arret(signal.reason);
    });
    fenetre.showModal();
  });
}
