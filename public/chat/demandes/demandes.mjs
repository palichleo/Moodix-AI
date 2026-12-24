/**
 * Tout ce qui vous attend dans le Chat. Moodix veut agir : une autorisation, une création, un message resté sans réponse, la
 * carte graphique restée prise, au bout du fil ; hors de vue, son rappel (rappel.mjs). Il vous pose une question, sur vos prises ou
 * vos fichiers, ou s'il doit continuer : à la place de la saisie (saisie.mjs). Une seule file (file.mjs).
 */
import { demandesDAccord } from './accords.mjs';
import { blocDeDemande } from './bloc.mjs';
import { blocDuBlocage } from './blocage.mjs';
import { fileDesDemandes } from './file.mjs';
import { blocDesRemarques, blocDuChoix } from './prises.mjs';
import { rappelDeDemande } from './rappel.mjs';
import { saisieDesQuestions } from './saisie.mjs';

/**
 * Votre réponse à une question sur vos prises, telle que le modèle la lit. Un refus a ses propres mots : « cancelled »
 * est une création arrêtée.
 */
export function reponseLue(request, reponse) {
  if (request.kind === 'remarks')
    return reponse.validated
      ? { status: 'validated', items: reponse.items, message: 'L’utilisateur a validé : agis selon ces lignes.' }
      : {
          status: 'not_validated',
          message: 'L’utilisateur a annulé : ne fais rien de ces remarques, demande-lui ce qu’il veut.',
        };
  return Number.isInteger(reponse.take)
    ? { status: 'chosen', take: reponse.take, message: `L’utilisateur a choisi la prise ${reponse.take}.` }
    : { status: 'not_chosen', message: 'L’utilisateur n’a pas choisi.' };
}

/**
 * `racine` : au bout du fil ; `zone` : ce qui défile ; `ou` : où poser le rappel ; `saisie` : celle qui s'ouvre pour une
 * question, `{cadre, texte, chat, libre}` (saisie.mjs) ; `montree(talkId, demande)` : la conversation est à l'écran ;
 * `repondre(tourId, id, choix)` : la réponse à une autorisation ; `choisirUnDossier()` : pour ce projet, au lieu d'autoriser
 * (accords.mjs) ; `prisesDe(talkId)` : `Map(numéro → {thumb, media, mots})` ; `quandChange(bloc, tenait)` : ce qui attend à
 * l'écran a changé (`bloc` : ce qui s'y montre, ou null ; `tenait` : le clavier était dans celui d'avant) ; `quandBloque(talkId, oui)`.
 */
export function demandesDuChat({
  racine,
  zone,
  ou,
  saisie,
  montree = () => true,
  repondre,
  choisirUnDossier = null,
  prisesDe = async () => new Map(),
  notice = () => {},
  quandChange = () => {},
  quandBloque = () => {},
}) {
  const rappel = rappelDeDemande({ racine, zone, ou }),
    file = fileDesDemandes({
      racine,
      saisie: saisieDesQuestions(saisie),
      montree: (talkId, demande) => montree(talkId, demande),
      quandChange: (premiere, tenait) => {
        rappel.suivre();
        quandChange(premiere?.bloc ?? null, tenait);
      },
    }),
    accords = demandesDAccord({ file, repondre, choisirUnDossier, notice }),
    cleBloquee = talkId => `bloquee-${talkId}`;

  return {
    /** Le tour `tourId` attend l'accord `demande` ; sans elle, il n'en attend plus. */
    accord: ({ tourId, talkId, demande }) => (demande ? accords.montrer({ tourId, talkId, demande }) : accords.retirer(tourId)),

    /**
     * Une question sur vos prises (`request`, de tours.mjs) : ce que le modèle lira de votre réponse, ou null si elle est
     * retirée avant (`signal` : le tour ne l'attend plus).
     */
    async demander({ request, tourId, talkId, signal }) {
      const images = await prisesDe(talkId).catch(() => new Map());
      if (signal?.aborted) return null;
      const cle = `prises-${tourId}`,
        avecImage = prise => ({ ...prise, ...images.get(prise.take) });
      try {
        return await new Promise(dire => {
          const repondu = reponse => dire(reponseLue(request, reponse)),
            bloc =
              request.kind === 'remarks'
                ? blocDesRemarques({ prises: request.items.map(avecImage), repondre: repondu })
                : blocDuChoix({ question: request.question, prises: request.takes.map(take => avecImage({ take })), repondre: repondu });
          file.poser(cle, { talkId, demande: request, bloc });
          signal?.addEventListener?.('abort', () => dire(null), { once: true });
        });
      } finally {
        file.retirer(cle);
      }
    },

    /** Le message de `talkId` est resté sans réponse : `dit` (blocage.mjs, `blocageDit`), et ce que fait chaque bouton. */
    bloquer(talkId, dit, gestes) {
      file.poser(cleBloquee(talkId), { talkId, demande: { kind: 'blocage' }, bloc: blocDuBlocage(dit, gestes) });
      quandBloque(talkId, true);
    },
    /** Il repart, revient dans la saisie, ou un autre part après lui. */
    debloquer(talkId) {
      if (!file.de(cleBloquee(talkId))) return;
      file.retirer(cleBloquee(talkId));
      quandBloque(talkId, false);
    },
    bloquee: talkId => Boolean(file.de(cleBloquee(talkId))),

    /** La dernière création a gardé la carte graphique (`prise`), où qu'on soit ; `liberer` la rend. */
    carte(prise, { dit, liberer } = {}) {
      if (prise === Boolean(file.de('carte'))) return;
      if (!prise) return file.retirer('carte');
      const bloc = blocDeDemande({
        nom: dit,
        titre: dit,
        seule: true,
        boutons: [
          {
            mot: 'Libérer le GPU',
            sorte: 'oui',
            action: async () => {
              bloc.occuper(true);
              await liberer();
              bloc.occuper(false);
            },
          },
        ],
      });
      file.poser('carte', { talkId: null, demande: { kind: 'carte' }, bloc });
    },

    /** Une création proposée (chat/creations/), ou tout autre bloc conduit ailleurs : posé, redessiné, retiré. */
    poser: (cle, attente) => file.poser(cle, attente),
    changer: (cle, bloc) => file.changer(cle, bloc),
    retirer: cle => file.retirer(cle),

    /** La conversation à l'écran a changé. */
    suivre() {
      file.suivre();
      rappel.suivre();
    },
    /** Ce qui attend à l'écran : `{talkId, demande, bloc}`, sinon null. */
    enCours: () => file.enCours(),
    /** La question qui tient la place de la saisie (question.mjs), sinon null. */
    question: () => (file.enCours()?.bloc.saisie ? file.enCours().bloc : null),
  };
}
