/**
 * Un film que Moodix AI écrit au Studio. Demandé du petit chat, ses plans vont sur la bobine ouverte ; d'avant, et jamais posé,
 * dans une bobine neuve au nom de sa conversation. Demandé au Chat, c'est le serveur qui l'écrit (films.mjs).
 */
import { bouton } from '../../composants/bouton.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { signe } from '../../composants/signe.mjs';

const ECRIT = 'Écrit les plans',
  MOTS = { loading: 'Le modèle se charge…', waiting: 'Attend la fin en cours' };
const premierePhrase = texte => String(texte ?? '').trim().split(/(?<=[.!?…])\s/)[0];

/** Pendant ce temps, dans le fil : où il en est, et de quoi l'arrêter. */
export function ligneDEcriture(arreter) {
  const mot = noeud('span', { role: 'status', texte: ECRIT });
  return {
    element: noeud('div', { classe: 'film-ecriture' }, noeud('span', { classe: 'film-signe' }, signe('en-cours')), mot, bouton({ mot: 'Arrêter', sorte: 'doux', action: arreter })),
    dire: etat => (mot.textContent = MOTS[etat] ?? ECRIT),
  };
}

/**
 * `studio` : `bobine()`, celle du Studio (montage.mjs) ; `amener(talkId, { clic })` : le Studio à l'écran, sa bobine lue, faux
 * s'il ne peut pas y venir ; `montrer()` : sa bobine à l'écran ; `empeche()` : pourquoi il ne peut pas en ouvrir une autre, ou
 * '' ; `travaille()` : il s'y est mis, sa boule le dit ; `projet()` ; `titreDe(talkId)`.
 */
export function ecritureAuStudio(studio) {
  /** Le Studio peut ouvrir une autre bobine ; sinon, pourquoi pas. */
  function libre() {
    const { kind, said } = studio.bobine().filmWait(),
      raison = studio.empeche() || (kind === 'bobine' ? said : '');
    if (raison) throw new Error(raison);
  }
  function montrer() {
    studio.montrer();
    studio.travaille?.();
  }
  return {
    arreter: () => studio.bobine().stopArranging(),
    /** Sur la bobine ouverte. Rend `{ bobine, note }`, ou null : arrêté, ou le Studio n'a pas pu venir. */
    async ici(demande, { talkId, clic, dire }) {
      if (!(await studio.amener(talkId, { clic }))) return null;
      const pose = studio.bobine().arrange(demande, { onStatus: dire });
      studio.travaille?.();
      const issue = await pose;
      if (issue.stopped) return null;
      if (issue.problem || !(issue.count || issue.filled)) throw new Error(issue.problem || premierePhrase(issue.say) || 'Moodix AI n’a rien posé.');
      return { bobine: { projet: studio.projet(), id: issue.bobine.id, nom: issue.bobine.name }, note: (issue.notes ?? []).join(' ') };
    },
    /** Dans une neuve, que le Studio remplit. */
    async neuve(demande, talkId) {
      libre();
      const { project, id, name } = await studio.bobine().film({ request: demande, name: studio.titreDe(talkId) || 'Film' });
      montrer();
      return { projet: project, id, nom: name };
    },
    /** Dans la sienne, restée vide. */
    encore(demande, { id }) {
      libre();
      studio.bobine().filmAgain({ id, request: demande });
      montrer();
    },
  };
}
