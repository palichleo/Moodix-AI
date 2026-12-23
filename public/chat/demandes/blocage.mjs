/**
 * Un message resté sans réponse : il ne quitte pas le fil. Dessous, ce qui s'est passé, qu'il est gardé, et ce qui
 * débloque.
 */
import { blocDeDemande } from './bloc.mjs';

const GARDE = 'Votre message est gardé.';
/** « 32 k » : une fenêtre de contexte, comme la saisie la dit. */
export const enK = tokens => `${Math.round(tokens / 1024)} k`;

/**
 * Ce que dit le bloc : `{titre, phrase, gestes}`. `code` : la raison du serveur (fr.toml), quand il la donne ; `erreur` : sa
 * phrase ; `modele` : le nom de celui qui devait répondre ; `ici` : il tourne sur cet ordinateur ; `contexte`, `maximum` :
 * la fenêtre réglée, et la plus grande que ce modèle accepte.
 */
export function blocageDit({ code = '', erreur = '', modele = '', ici = false, contexte = 0, maximum = 0 } = {}) {
  if (code === 'compaction-impossible') {
    const suivant = Math.min(contexte * 2, maximum);
    return {
      titre: 'La conversation ne tient plus dans le modèle.',
      phrase: [contexte && `Même allégée, elle dépasse ${enK(contexte)}.`, GARDE].filter(Boolean).join(' '),
      gestes: [
        // (Une fenêtre plus grande : seulement celle d'un modèle d'ici qui l'accepte.)
        ...(ici && contexte && suivant > contexte ? [{ cle: 'agrandir', mot: `Passer à ${enK(suivant)}`, contexte: suivant }] : []),
        { cle: 'retirer', mot: 'Retirer le message' },
        { cle: 'nouvelle', mot: 'Nouvelle conversation' },
      ],
    };
  }
  if (code === 'moteur-arrete')
    return {
      titre: modele ? `Le moteur de ${modele} s’est arrêté.` : 'Le moteur s’est arrêté.',
      phrase: `${GARDE} Il repartira avec le moteur.`,
      gestes: [
        { cle: 'relancer', mot: 'Relancer' },
        { cle: 'modele', mot: 'Changer de modèle' },
        { cle: 'journaux', mot: 'Voir les journaux' },
      ],
    };
  // Sa première phrase en titre, le reste dessous : rien de ce que dit le serveur n'est retiré.
  const [titre, ...reste] = String(erreur || 'La connexion a été interrompue.').trim().split(/(?<=[.!?…])\s+(?=[A-ZÀ-Þ«])/);
  return {
    titre,
    phrase: [...reste, GARDE].join(' '),
    gestes: [
      { cle: 'relancer', mot: 'Réessayer' },
      { cle: 'modele', mot: 'Changer de modèle' },
      ...(ici ? [{ cle: 'journaux', mot: 'Voir les journaux' }] : []),
    ],
  };
}

/** Le bloc, sous le message : `gestes` donne ce que fait chacun, par sa clé (`relancer`, `modele`, `agrandir`…). */
export function blocDuBlocage(dit, gestes) {
  return blocDeDemande({
    nom: dit.titre,
    titre: dit.titre,
    phrase: dit.phrase,
    seule: true,
    boutons: dit.gestes
      .filter(geste => gestes[geste.cle])
      .map((geste, rang) => ({ mot: geste.mot, sorte: ['oui', 'creux'][rang] ?? 'doux', action: () => gestes[geste.cle](geste) })),
  });
}
