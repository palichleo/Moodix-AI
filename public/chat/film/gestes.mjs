/** Ce que vos gestes demandent au serveur pour un film. Un refus se dit, puis le film se relit : il montre où il en est. */
import { pause } from '../creations/suivi.mjs';

/** Un plan qui part à l'instant n'a pas encore son travail : on l'attend un peu avant de l'arrêter, en millisecondes. */
const DEPART = 400,
  ESSAIS = 12;

/** `suivi` (suivi.mjs) ; `plans(etat)` : les siens dans cet état, tels qu'on les connaît ; `projet()` : où ils se créent ; `notice(texte)`. */
export function gestesDuFilm({ api, bobine, talkId, projet, suivi, plans, notice }) {
  /** Rend vrai si le serveur l'a pris ; sinon il dit pourquoi. */
  async function tenter(geste) {
    try {
      await geste();
      return true;
    } catch (erreur) {
      notice(erreur.message);
      return false;
    }
  }
  return {
    /** Un `change` de ses réglages. */
    changer: change => tenter(() => suivi.changer(change)),
    regler: (plan, secondes) => tenter(() => suivi.changer({ plan: plan.id, secondes })),
    /** Tous ses plans à créer, d'un coup, dans la file ; refusé, l'erreur dit pourquoi. */
    async creer() {
      await api('file/film', { projet: projet(), id: bobine.id, conversationId: talkId });
      await suivi.lire();
    },
    /** Un plan raté repart ; `plus` : d'abord le film à la taille que le serveur propose. */
    async refaire({ file, refaire: plus }) {
      await tenter(async () => {
        if (plus) await suivi.changer(plus.change);
        await api('file/relancer', { id: file });
      });
      await suivi.lire();
    },
    /** Ses plans quittent la file, ceux qui attendent d'abord : aucun ne part à la place de celui qu'on arrête. */
    async arreter() {
      for (const { file } of plans('attend')) await api('file/retirer', { id: file }).catch(() => {});
      await suivi.lire();
      for (let essai = 0; essai < ESSAIS && plans('encours').length; essai++) {
        const [{ travail }] = plans('encours');
        if (travail) return tenter(() => api('tools/cancel', { jobId: travail }));
        await pause(DEPART);
        await suivi.lire();
      }
    },
    /** Le film en un seul fichier, gardé comme une prise de cette conversation. Rend ce qui s'en dit, et la prise. */
    async exporter() {
      try {
        const prise = await (await api('montages/export', { project: projet(), id: bobine.id, conversation: talkId })).json(),
          numero = prise.outputs?.[0]?.take;
        return {
          dit: Number.isInteger(numero) ? `Film exporté : prise ${numero}.` : 'Film exporté.',
          prise: { conversation: talkId, id: prise.id, index: 0 },
        };
      } catch (erreur) {
        return { dit: erreur.message };
      }
    },
  };
}
