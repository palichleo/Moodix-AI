/** Les écrans d'un Axolithe déjà là : le mettre à jour, le réparer, le désinstaller ; les échecs ; Linux sans WebKitGTK. */
import { interrupteur } from '/composants/interrupteur.mjs';
import { actions, aller, avanceeGardee, envoyer, etat } from './installeur.mjs';
import { chemin, doux, ligne, noeud, noir, note, oui, rang, rangs } from './pieces.mjs';
import { T, liste, taille } from './textes.mjs';

const manquants = elements => liste(elements.map(element => T.manquent[element]));
const ouvrir = () => envoyer({ type: 'ouvrir' });

export const ECRANS_D_ENTRETIEN = {
  deja() {
    const d = etat.depart,
      bas = [ligne(doux(T.desinstaller, () => aller('desinstaller')))],
      reparer = noir(T.reparer, () => actions.soigner('reparer', { type: 'reparer' })),
      mettreAJour = () => actions.soigner('maj', { type: 'reparer' });
    if (d.aFinir) return { place: 'grande', titre: T.majCoupee, ...avanceeGardee('maj'), phrase: T.majCoupeeDetail, gestes: [oui(T.terminer, mettreAJour)], bas };
    if (d.nouvelle) return { place: 'grande', titre: T.nomme(d.nouvelle), gestes: [oui(T.mettreAJour, mettreAJour)], bas };
    if (d.reste?.length > 0)
      return { place: 'grande', titre: T.coupee, phrase: T.resteDetail(manquants(d.reste)), gestes: [oui(T.terminer, actions.finirLeReste), reparer], bas };
    return { place: 'grande', titre: T.nomme(d.installee), phrase: d.plusAncien ? T.plusRecente : T.deja, gestes: [oui(T.ouvrir, ouvrir), reparer], bas };
  },

  /** Une mise à jour, une réparation, une désinstallation : elle attend qu'Axolithe se ferme, puis se fait. */
  soin() {
    const titre = { maj: T.miseAJour, reparer: T.verification, desinstaller: T.desinstallation }[etat.soin],
      ecrit = etat.fraction !== null && etat.fraction !== undefined;
    // La désinstallation va à l'envers : la couronne se vide.
    if (ecrit) return { place: 'basse', titre, avance: () => (etat.soin === 'desinstaller' ? 1 - etat.fraction : etat.fraction), gele: true };
    if (etat.axolithe === 'occupe' || etat.axolithe === 'muet')
      return {
        place: 'grande',
        lumiere: 'attend',
        titre: etat.axolithe === 'occupe' ? T.occupe : T.muet,
        phrase: etat.axolithe === 'occupe' ? T.occupeDetail : T.muetDetail,
        gestes: [noir(T.annuler, () => envoyer({ type: 'renoncer' }))],
      };
    return { place: 'basse', lumiere: 'attend', titre, phrase: etat.axolithe === 'se-ferme' && T.seFerme };
  },

  desinstaller() {
    const d = etat.depart.desinstaller ?? {},
      r = etat.retirer,
      partent = [r.donnees && T.donnees, r.modeles && T.modeles].filter(Boolean),
      octets = (r.donnees ? (d.octetsDonnees ?? 0) : 0) + (r.modeles ? (d.octetsModeles ?? 0) : 0);
    const reglage = (nom, cle, dessous, combien, aVous) =>
      rang(
        { nom, dessous, classe: aVous ? 'pale' : '' },
        combien && noeud('span', { classe: r[cle] ? 'mono vive' : 'mono', texte: combien }),
        interrupteur({ nom, mis: r[cle], change: mis => ((r[cle] = mis), aller('desinstaller')), eteint: aVous ? T.modelesAVous : '' }),
      );
    return {
      place: 'petite',
      titre: T.desinstallerTitre,
      bloc: [
        rangs(
          reglage(T.aussiDonnees, 'donnees', chemin(d.donnees ?? ''), d.tailleDonnees, false),
          reglage(T.aussiModeles, 'modeles', d.modelesAVous ? T.modelesAVous : chemin(d.modeles ?? ''), d.tailleModeles, Boolean(d.modelesAVous)),
        ),
        note(partent.length ? T.perdu(liste(partent)) : T.toutReste, partent.length > 0),
      ],
      retour: etat.depart.mode === 'desinstaller' ? doux(T.annuler, () => envoyer({ type: 'fermer' })) : doux(T.retour, () => aller('deja'), { classe: 'echap' }),
      valider: noir(partent.length ? T.desinstallerEt(octets > 0 ? taille(octets) : '') : T.desinstaller, () => actions.soigner('desinstaller', { type: 'desinstaller', ...r })),
    };
  },

  resultat: () => etat.resultat,

  /** Ce qui n'a pas marché, pourquoi, ce qui est intact, quoi faire. La couronne s'éteint. */
  echec() {
    const { pendant, texte } = etat.echec,
      [titre, suite] = T.echecs[pendant] ?? T.echecs.installer,
      installee = Boolean(etat.depart?.installee);
    const encore = {
      installer: () => (etat.parcours?.elements.length ? envoyer({ type: 'reessayer', element: 'programme' }) : actions.installer()),
      'mettre-a-jour': () => actions.soigner('maj', { type: 'reparer' }),
      desinstaller: () => aller('desinstaller'),
    }[pendant];
    return {
      place: 'grande',
      lumiere: 0,
      titre,
      phrase: T.raison(texte),
      suite,
      gestes: [
        oui(pendant === 'ouvrir' ? T.reparer : T.reessayer, encore ?? (() => actions.soigner('reparer', { type: 'reparer' }))),
        pendant === 'installer' && noir(T.modifierDossier, () => (envoyer({ type: 'annuler' }), (etat.parcours = null), aller('dossiers'))),
        installee && ['mettre-a-jour', 'reparer'].includes(pendant) && noir(T.ouvrir, ouvrir),
      ],
    };
  },

  webkit() {
    const commande = etat.depart.webkit?.commande ?? '',
      copier = () =>
        navigator.clipboard?.writeText(commande).then(
          () => {
            etat.copiee = true;
            aller('webkit');
            setTimeout(() => ((etat.copiee = false), etat.ecran === 'webkit' && aller('webkit')), 1400);
          },
          () => {},
        );
    return {
      place: 'petite',
      lumiere: 'attend',
      titre: T.webkitTitre,
      bloc: [noeud('p', { classe: 'note vive avant', texte: T.webkitDetail }), rangs(noeud('div', { classe: 'rang' }, noeud('div', { classe: 'mots commande' }, chemin(commande)), noir(etat.copiee ? T.copie : T.copier, copier)))],
      retour: doux(T.fermer, () => envoyer({ type: 'fermer' })),
      valider: oui(T.reessayer, () => envoyer({ type: 'webkit' })),
    };
  },
};
