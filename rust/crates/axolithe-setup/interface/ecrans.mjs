/**
 * Les écrans d'une installation : l'accueil, les dossiers, l'avancée, la question en fermant, la fin. (Un Axolithe déjà là :
 * entretien.mjs ; le modèle de chat : modele.mjs.) Ce que rend un écran : scene.mjs.
 */
import { interrupteur } from '/composants/interrupteur.mjs';
import { actions, aller, avanceeGardee, envoyer, etat } from './installeur.mjs';
import { LIGNES, nouvelles } from './journal.mjs';
import { attente, chemin, coupe, doux, explique, icone, ligne, noeud, noir, nomme, note, oui, rang, rangs } from './pieces.mjs';
import { T, taille } from './textes.mjs';

/** Pourquoi on ne peut pas installer là, et quoi faire ; ou rien. */
function empechement() {
  const l = etat.lieux;
  if (l.refuse) return [T.refuse(l.refuse), T.refuseQuoiFaire];
  // La phrase dit déjà quoi faire ; sa bulle dit quel dossier.
  if (l.profond) return [l.tropProfond, l.profond];
  return l.disque?.manque ? [T.manque(l.disque.manque, l.disque.nom), T.manqueQuoiFaire] : null;
}
/** Le dossier qui dit le mieux où va Axolithe : celui qui contient tout, sinon celui des créations (les plus lourdes). */
function ou(l) {
  const dedans = [l.donnees, l.modeles].every(d => d.startsWith(l.programme));
  return dedans ? l.programme : l.donnees;
}
const oublierLAncien = () => {
  etat.ancien = null;
  aller(etat.ecran);
  envoyer({ type: 'oublier-ancien' });
};
/** L'empêchement en une ligne : d'un dossier trop profond, sa bulle est le dossier, à part de la phrase. */
const seule = non => (etat.lieux.profond ? non[0] : non.join(' '));
export const avancee = () => (etat.parcours && !etat.parcours.fini ? etat.parcours.pourcent / 100 : null);

export const ECRANS = {
  accueil() {
    const l = etat.lieux,
      d = etat.depart ?? {},
      titre = d.interrompue ? T.coupee : 'Axolithe',
      garde = d.interrompue ? avanceeGardee('installation') : {};
    // Les dossiers pas encore lus : elle couve, et rien n'est proposé.
    if (!l) return { place: 'grande', lumiere: 'attend', titre, ...garde };
    const non = empechement(),
      a = etat.ancien;
    return {
      place: 'grande',
      titre,
      ...garde,
      phrase: non
        ? explique(...non)
        : etat.creation && !etat.creation.oui
          ? explique(T.sansCreation, T.sansCreationBulle(etat.creation.detail))
          : d.gardees && T.toujoursLa,
      gestes: [
        oui(d.interrompue ? T.reprendre : T.installer, actions.installer, { eteint: non ? seule(non) : '', bulle: d.interrompue ? T.reprendreBulle : '' }),
      ],
      bas: [
        a && !a.lecture && !a.erreur && ligne(explique(T.reprise(a.conversations, a.prises), T.repriseBulle), doux(T.nePasReprendre, oublierLAncien)),
        ligne(icone('dossier'), chemin(ou(l)), noeud('span', { texte: l.besoin }), nomme(doux(T.modifier, () => aller('dossiers')), T.ou)),
      ],
    };
  },

  dossiers() {
    const l = etat.lieux ?? {},
      a = etat.ancien,
      d = l.disque,
      non = etat.lieux && empechement();
    const dossier = (nom, quoi) => {
      const refuse = Boolean(l.refuse || l.profond) && [l.refuse, l.profond].includes(l[quoi]);
      return rang({ nom, dessous: chemin(l[quoi] ?? ''), classe: refuse ? 'vise' : '' }, nomme((refuse ? noir : doux)(T.localiser, () => envoyer({ type: 'dossier', quoi })), nom));
    };
    const reglage = (nom, cle, dessous = '', change = () => {}) =>
      rang({ nom, dessous }, interrupteur({ nom, mis: etat[cle], change: mis => ((etat[cle] = mis), change(mis)) }));
    const chercherLAncien = () => {
      etat.ancien = { lecture: true };
      aller('dossiers');
      envoyer({ type: 'dossier', quoi: 'ancien' });
    };
    const ancien = rang(
      { nom: T.ancien, dessous: a?.lecture ? T.ancienLecture : a ? a.erreur || T.reprise(a.conversations, a.prises) : '' },
      a?.lecture ? attente() : a ? doux(T.nePasReprendre, oublierLAncien) : nomme(doux(T.localiser, chercherLAncien, { bulle: T.ancienBulle }), T.ancien),
    );
    // La part d'Axolithe se voit toujours, même sur un très grand disque.
    const pris = d ? Math.min(99, d.pris * 100) : 0,
      sienne = d && !d.manque ? Math.min(100 - pris, d.axolithe * 100) : 1;
    return {
      place: 'petite',
      titre: T.ou,
      bloc: [
        rangs(
          dossier(T.programme, 'programme'),
          dossier(T.donnees, 'donnees'),
          dossier(T.modeles, 'modeles'),
          reglage(T.dictee, 'dictee', l.dictee, dictee => envoyer({ type: 'place', dictee })),
          etat.depart?.bureau && reglage(T.raccourci, 'bureau'),
          ancien,
          etat.creation && !etat.creation.oui && rang({ nom: T.creation, dessous: etat.creation.detail, classe: 'pale' }),
        ),
        d &&
          noeud(
            'div',
            { classe: d.manque ? 'jauge pleine' : 'jauge', 'aria-hidden': 'true' },
            noeud('i', { style: `width:${(d.manque ? 99 : pris).toFixed(1)}%` }),
            noeud('b', { style: `width:${sienne.toFixed(1)}%` }),
          ),
        (d || non) && note(non ? (l.refuse ? non[0] : seule(non)) : T.place(l.besoin, d.libre, d.nom), Boolean(non)),
      ],
      retour: doux(T.retour, () => aller('accueil'), { classe: 'echap' }),
      valider: oui(etat.depart?.interrompue ? T.reprendre : T.installer, actions.installer, {
        eteint: !etat.lieux ? T.preparation : ((non && seule(non)) ?? (a?.lecture ? T.ancienLecture : '')),
      }),
    };
  },

  installation() {
    const v = etat.parcours,
      programme = v.elements.find(l => l.element === 'programme');
    // Le programme lui-même n'a pas pu se poser : rien d'autre ne se fera.
    if (programme?.etat === 'echec') {
      etat.echec = { pendant: 'installer', texte: programme.raison };
      return actions.ecran('echec');
    }
    const rates = lesRates(v);
    return {
      place: rates ? 'moyenne' : 'grande',
      titre: T.installation,
      avance: avancee,
      etape() {
        const ici = etat.parcours?.elements.find(l => l.etat === 'en-cours');
        return ici ? T.etapes[ici.element] + (ici.total > 0 ? `, ${T.sur(taille(ici.fait), taille(ici.total))}` : '') : T.preparation;
      },
      liste: rates,
      bas: choixDuModele(),
      coin: doux(T.details, () => aller('details')),
    };
  },

  /** Ce qui se fait vraiment, ligne par ligne : la dernière en bas. */
  details() {
    const journal = noeud('div', { classe: 'journal', role: 'log', 'aria-live': 'off' });
    let montrees = [];
    return {
      place: 'petite',
      titre: T.details,
      avance: avancee,
      suivi() {
        const neuves = nouvelles(montrees, etat.parcours?.journal ?? []);
        if (!neuves.length) return;
        montrees = [...montrees, ...neuves].slice(-LIGNES);
        journal.append(...neuves.slice(-LIGNES).map(texte => noeud('p', { classe: 'coupe', texte })));
        while (journal.childElementCount > LIGNES) journal.firstChild.remove();
      },
      bloc: journal,
      retour: doux(T.retour, actions.retourALInstallation, { classe: 'echap' }),
    };
  },

  /** La fenêtre se ferme pendant une installation : rien ne s'arrête ni ne part sans qu'on l'ait dit. */
  quitter: () => ({
    place: 'grande',
    titre: T.arreter,
    avance: avancee,
    gestes: [
      oui(T.continuerInstallation, actions.retourALInstallation, { classe: 'echap' }),
      noir(T.plusTard, actions.suspendre, { bulle: T.plusTardBulle }),
      doux(T.toutRetirer, actions.toutRetirer, { bulle: T.toutRetirerBulle }),
    ],
  }),
  /** « Reprendre plus tard » : ce qui se téléchargeait s'arrête, puis la fenêtre se ferme. */
  arret: () => ({ place: 'basse', lumiere: 'attend', titre: T.arret, phrase: T.arretDetail, gele: true }),
  retrait: () => ({ place: 'basse', titre: T.retrait, avance: () => etat.descente, gele: true }),

  fin() {
    const v = etat.parcours,
      rates = lesRates(v, true);
    return {
      place: rates ? 'moyenne' : 'grande',
      titre: T.installe,
      phrase: v.raccourci === false && [T.sansRaccourci, noeud('br'), chemin(etat.lieux?.programme ?? '')],
      liste: rates,
      gestes: [oui(T.ouvrir, () => envoyer({ type: 'ouvrir' }))],
      bas: choixDuModele(true),
    };
  },
};

/** Ce qui n'a pas pu s'installer : sa raison, et le bouton qui le refait. Le reste continue. */
function lesRates(vue, fini = false) {
  const rates = vue.elements.filter(l => l.etat === 'echec');
  if (!rates.length) return null;
  const liste = rangs(
    ...rates.map(l => {
      const moteur = l.element === 'moteur-chat',
        raison = (moteur && etat.moteurRefuse) || String(l.raison ?? '').split('\n')[0],
        dite = coupe(T.raison(raison));
      if (T.raison(raison) !== raison) dite.dataset.tip = raison;
      return rang(
        { nom: T.etapes[l.element], dessous: dite, classe: 'rate' },
        moteur && doux(T.localiserLlama, () => envoyer({ type: 'fichier', quoi: 'moteur' })),
        nomme(
          noir(T.reessayer, () => ((etat.moteurRefuse = ''), envoyer({ type: 'reessayer', element: l.element })), { bulle: fini ? T.reessayerBulle : '' }),
          T.etapes[l.element],
        ),
      );
    }),
  );
  liste.setAttribute('role', 'alert');
  return liste;
}

/** Le modèle de chat, choisi pendant que tout s'installe, ou plus tard dans Axolithe. */
function choixDuModele(apres = false) {
  if (etat.modele) return [ligne(noeud('span', { texte: T.modele }), chemin(etat.modele), nomme(doux(T.modifier, () => aller(etat.modeleEn ?? 'local')), T.modele))];
  if (etat.ancien?.modeleConnu) return [];
  const vers = nom => () => {
    etat.modeleEn = nom;
    aller(nom);
    if (nom === 'enligne') envoyer({ type: 'en-ligne' });
  };
  return [
    noeud('p', { classe: 'intitule', texte: apres ? T.sansModele : T.modele }),
    ligne(noir(T.ici, vers('local'), { icone: 'ordi' }), noir(T.enLigne, vers('enligne'), { icone: 'nuage' })),
  ];
}
