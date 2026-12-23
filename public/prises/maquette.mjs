/**
 * Une maquette dans la vue des prises (media-window.mjs) : la même scène, la même barre, le même fil, où les voisines sont les
 * autres versions du même fichier. Ce module tient ce qui lui est propre : elle vit au milieu, son écran se choisit, son
 * fichier peut revenir à cette version, son code se lit, et Infos dit ce qui n'y va pas.
 */
import { etiquette, nomDit } from '../chat/apercu/mots.mjs';
import { avisDansLaVue } from './avis.mjs';
import { cadreDeLaMaquette } from './maquette-cadre.mjs';
import { codeDeLaMaquette } from './maquette-code.mjs';
import { boiteDeMaquette, celuiDe, ecransDe } from './maquette-ecrans.mjs';
import { bandeDeLaMaquette } from './maquette-gestes.mjs';
import { infosDeLaMaquette } from './maquette-infos.mjs';

export const nomDeLaPrise = ({ maquette }) => `Maquette ${nomDit(maquette.nom, maquette.version)}`;
export const etiquetteDeLaPrise = ({ maquette }) => etiquette(maquette.nom, maquette.version);

/**
 * `versions` (chat/apercu/versions.mjs) ; `echelle()` : celle de la scène ; `cadrer(ecran)` : la fenêtre donne au cadre la place
 * de cet écran ; `titre(texte)` : celui du panneau.
 */
export function maquettesDansLaVue({ $, versions, echelle, cadrer, titre }) {
  const avis = avisDansLaVue({ hote: $('original-dialog') }),
    notice = avis.dire,
    cadre = cadreDeLaMaquette({ frame: $('media-frame'), quandChange: () => ici && dire() }),
    code = codeDeLaMaquette({ zone: $('media-zone'), notice }),
    infos = infosDeLaMaquette({ corps: $('media-panel-body') }),
    bande = bandeDeLaMaquette({
      milieu: $('media-bar-middle'),
      bout: $('media-bar-start'),
      notice,
      gestes: { taille, revenir, code: basculerLeCode, relancer, dossier },
    });
  let ici = null;

  function dire() {
    bande.dire({ ecran: ici.ecran, actuelle: ici.record.maquette.actuelle, code: code.ouvert() });
  }
  /** Une demande au serveur ; ce qu'il refuse se dit. */
  async function demander(faire) {
    const { conversationId, maquette } = ici.record;
    try {
      return await faire(conversationId, maquette.numero, maquette);
    } catch (erreur) {
      notice(erreur.message);
    }
  }
  function placer() {
    cadrer(ici.ecran);
    cadre.placer(ici.ecran, boiteDeMaquette(ici.ecran, echelle()).part);
  }
  function taille(ecran) {
    ici.ecran = ecran;
    code.fermer();
    placer();
    dire();
  }
  function relancer() {
    code.fermer();
    cadre.relancer();
    dire();
  }
  function dossier() {
    void demander((conversation, numero) => versions.ouvrirLeDossier(conversation, numero));
  }
  function revenir() {
    void demander(async (conversation, numero, { nom, version }) => {
      const gardee = await versions.revenir(conversation, numero);
      notice(`${nom} est revenu à la version ${version}.${gardee ? ` Ce qu’il contenait est gardé en version ${gardee.version}.` : ''}`);
    });
  }
  async function basculerLeCode() {
    if (code.ouvert()) return fermerLeCode();
    const sienne = ici;
    await demander(async (conversation, numero) => {
      const texte = await versions.code(conversation, numero);
      if (ici === sienne) code.montrer(texte);
    });
    if (ici === sienne) dire();
  }
  function fermerLeCode() {
    if (!code.ouvert()) return false;
    code.fermer();
    dire();
    return true;
  }
  /** Son relevé, lu dans la conversation quand la page ne l'a pas encore. */
  async function direLesInfos() {
    const { record } = ici,
      fiche = { maquette: record.maquette, creeLe: record.createdAt };
    infos.dire({ ...fiche, lignes: null });
    const lignes = await versions.releve(record.conversationId, record.maquette.numero).catch(() => []);
    if (ici?.record === record) infos.dire({ ...fiche, lignes });
  }

  return {
    montrer(record) {
      const { maquette } = record,
        ecrans = ecransDe(maquette.ecran);
      ici = { record, ecran: celuiDe(ecrans, maquette.ecran) };
      titre(`${maquette.nom} · v${maquette.version}`, nomDeLaPrise(record));
      bande.dessiner(ecrans);
      cadrer(ici.ecran);
      cadre.montrer(maquette, `${record.conversationId}/${maquette.numero}`, ici.ecran, boiteDeMaquette(ici.ecran, echelle()).part);
      dire();
      void direLesInfos();
    },
    /** La même version, relue : le fichier a pu changer. */
    redire(record) {
      ici.record = record;
      dire();
    },
    /** La fenêtre a changé de taille. */
    placer: () => ici && placer(),
    /** Échap ferme d'abord le code. Vrai s'il l'était. */
    fermerLeCode: () => Boolean(ici) && fermerLeCode(),
    /** (La main vient sur la bande.) Le fichier a pu changer depuis. */
    relire: () => ici && void versions.lire(ici.record.conversationId).catch(() => {}),
    /** La vue se ferme : rien n'y reste dit. */
    quitter: avis.fermer,
    fermer() {
      code.fermer();
      cadre.fermer();
      ici = null;
    },
  };
}
