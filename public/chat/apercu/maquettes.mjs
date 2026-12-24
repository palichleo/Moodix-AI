/**
 * Les maquettes du Chat : leurs blocs dans chaque réponse (bloc.mjs), leurs versions (versions.mjs), et la vue des prises où
 * chacune s'ouvre, vivante, entourée des autres versions de son fichier.
 */
import { maquettesDeReponse } from './bloc.mjs';
import { ouverteAvant } from '../../prises/maquette-reprise.mjs';
import { oublierArretee } from './gardes.mjs';
import { duMemeFichier, imageDe, versionsDesMaquettes } from './versions.mjs';

/** Une version, telle que la vue des prises tient ce qu'elle montre. */
export function enPrise(conversation, version, note) {
  const { numero, creeLe } = version,
    ecran = note?.ecran ?? { largeur: version.largeur, hauteur: version.hauteur };
  return {
    id: `maquette-${numero}`,
    conversationId: conversation,
    mediaType: 'maquette',
    createdAt: creeLe,
    parameters: {},
    outputs: [{ width: ecran.largeur, height: ecran.hauteur, thumbUrl: imageDe(version, ecran, true) }],
    maquette: { ...version, ecran, etat: note?.etat ?? '', erreur: note?.erreur ?? '' },
  };
}

/** `voir(record, index, blob, autour)` : la vue des prises ; `notice(texte)` ; `quandBouge()` : le fil a grandi. */
export function maquettesDuChat({ api, voir, notice, quandBouge }) {
  const versions = versionsDesMaquettes({ api });

  async function ouvrir(conversation, numero, { rouvrir = false } = {}) {
    try {
      await versions.lire(conversation);
      const fil = () => duMemeFichier(versions.toutes(conversation), numero).map(version => enPrise(conversation, version, versions.note(conversation, version.numero))),
        elle = fil().find(({ maquette }) => maquette.numero === numero);
      if (!elle) return notice('Cette version de la maquette est introuvable.');
      if (rouvrir) {
        oublierArretee(`${conversation}/${numero}`);
        versions.noter(conversation, numero, { etat: 'affichee' });
        elle.maquette.etat = 'affichee';
      }
      await voir(elle, 0, undefined, { thread: fil });
    } catch (erreur) {
      notice(erreur.message);
    }
  }
  /** La page s'est relancée sur une maquette ouverte. */
  let relancee = true;
  /** `conversation` est à l'écran : la maquette qui y était ouverte avant que la page se relance se rouvre, une fois. */
  versions.retrouver = async conversation => {
    if (!relancee || !conversation) return;
    relancee = false;
    const avant = ouverteAvant(conversation);
    if (!avant) return;
    await versions.lire(conversation).catch(() => {});
    // Une autre a été ouverte pendant ce temps.
    if (ouverteAvant(conversation)?.numero !== avant.numero) return;
    const siennes = duMemeFichier(versions.toutes(conversation), avant.numero);
    if (siennes.length) await ouvrir(conversation, avant.derniere ? siennes[0].numero : avant.numero);
  };
  return {
    versions,
    ouvrir,
    /** Celles d'une réponse de `conversation` ; `poser(element)` : au bout de cette réponse. */
    deReponse: ({ conversation, poser }) =>
      maquettesDeReponse({ conversation, versions, poser, quandBouge, ouvrir: (numero, options) => ouvrir(conversation, numero, options) }),
  };
}
