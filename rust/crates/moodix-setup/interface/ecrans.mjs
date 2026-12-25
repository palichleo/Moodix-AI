/**
 * Les écrans de l'installeur, sauf le choix du modèle de chat (modele.mjs). Chacun rend `{ contenu, forme, eteint,
 * suivre }` : ses éléments, sa forme (« bloc » : sans l'éclipse), et ce qui se met à jour pendant qu'une chose avance.
 */
import { bouton } from '/composants/bouton.mjs';
import { interrupteur } from '/composants/interrupteur.mjs';
import { icone, noeud } from '/composants/noeud.mjs';
import { actions, aller, eclipse, envoyer, etat, pourcent } from './installeur.mjs';
import { carton, coupe, ligne, mot, phrase, signe, titre } from './pieces.mjs';
import { T, liste, taille } from './textes.mjs';

const gestes = (...boutons) => noeud('div', { classe: 'gestes' }, ...boutons);
const oui = (texte, action, options = {}) => bouton({ mot: texte, sorte: 'oui', action, ...options });
const creux = (texte, action, options = {}) => bouton({ mot: texte, action, ...options });
const manquants = elements => liste(elements.map(element => T.manquent[element]));

/** Pourquoi on ne peut pas installer là, ou rien. */
function empechement() {
  const l = etat.lieux;
  if (!l) return T.preparation;
  if (l.refuse) return T.refuse(l.refuse);
  return l.disque?.manque ? T.manque(l.disque.manque, l.disque.nom) : '';
}
/** Le dossier qui dit le mieux où va Moodix : celui qui contient tout, sinon celui des créations (les plus lourdes). */
function ou(l) {
  const dedans = [l.donnees, l.modeles].every(d => d.startsWith(l.programme));
  return dedans ? l.programme : l.donnees;
}

export const ECRANS = {
  accueil() {
    const l = etat.lieux,
      d = etat.depart ?? {},
      non = empechement(),
      a = etat.ancien;
    const bas = noeud('div', { classe: 'bas' });
    if (a && !a.lecture && !a.erreur)
      bas.append(
        noeud('div', { classe: 'bas-ligne' }, noeud('span', { texte: T.reprise(a.conversations, a.prises) }), mot(T.nePasReprendre, () => ((etat.ancien = null), envoyer({ type: 'oublier-ancien' })))),
      );
    if (l)
      bas.append(
        noeud(
          'div',
          { classe: 'bas-ligne' },
          icone('dossier', 'petite'),
          coupe(ou(l), 'mono'),
          noeud('span', { texte: `· ${l.besoin}` }),
          mot(T.changer, () => aller('ou')),
        ),
      );
    return {
      contenu: [
        titre(d.interrompue ? T.coupee : 'Moodix', !d.interrompue),
        phrase(
          non && l ? non : d.interrompue ? T.coupeeDetail : d.gardees ? T.toujoursLa : etat.creation && !etat.creation.oui ? T.sansCreation(etat.creation.detail) : T.phrase,
        ),
        gestes(oui(d.interrompue ? T.reprendre : T.installer, actions.installer, { eteint: non })),
        bas,
      ],
      suivre: () => eclipse(1),
    };
  },

  ou() {
    const l = etat.lieux ?? {},
      a = etat.ancien,
      non = empechement();
    const dossier = (nom, quoi) => ligne({ nom, chemin: l[quoi] ?? '' }, mot(T.changer, () => envoyer({ type: 'dossier', quoi }), { bulle: `${T.changer} : ${nom}` }));
    const reglage = (nom, cle, dessous = '', change = () => {}) =>
      ligne({ nom, dessous }, interrupteur({ nom, mis: etat[cle], change: mis => ((etat[cle] = mis), change(mis)) }));
    const ancien = a?.lecture
      ? ligne({ nom: T.ancien, dessous: T.ancienLecture })
      : a
        ? ligne({ nom: T.ancien, dessous: a.erreur || T.reprise(a.conversations, a.prises) }, mot(T.nePasReprendre, () => ((etat.ancien = null), envoyer({ type: 'oublier-ancien' }))))
        : ligne(
            { nom: T.ancien, dessous: T.ancienAucun },
            mot(T.choisirDossier, () => ((etat.ancien = { lecture: true }), aller('ou'), envoyer({ type: 'dossier', quoi: 'ancien' }))),
          );
    const d = l.disque,
      pris = d ? Math.min(99, d.pris * 100) : 0;
    const part = (large, i) => noeud('i', { style: `width:${large.toFixed(1)}%`, data: { i } });
    return {
      forme: 'bloc',
      contenu: [
        noeud(
          'div',
          { classe: 'bloc' },
          titre(T.ou),
          noeud(
            'div',
            { classe: 'lignes' },
            dossier(T.programme, 'programme'),
            dossier(T.donnees, 'donnees'),
            dossier(T.modeles, 'modeles'),
            reglage(T.dictee, 'dictee', T.dicteeDetail, dictee => envoyer({ type: 'place', dictee })),
            etat.depart?.bureau && reglage(T.raccourci, 'bureau'),
            ancien,
            etat.creation && !etat.creation.oui && ligne({ nom: T.creation, dessous: etat.creation.detail, eteinte: true }),
          ),
          d &&
            noeud(
              'div',
              { classe: non ? 'disque manque' : 'disque' },
              noeud('div', { classe: 'piste' }, part(pris, 0), part(d.manque ? 0 : Math.max(0.6, Math.min(100 - pris, d.moodix * 100)), 1)),
              noeud('span', { texte: non || T.place(l.besoin, d.libre, d.nom) }),
            ),
          noeud(
            'div',
            { classe: 'pied' },
            mot(T.retour, () => aller('accueil')),
            oui(etat.depart?.interrompue ? T.reprendre : T.installer, actions.installer, { eteint: non }),
          ),
        ),
      ],
    };
  },

  installation() {
    const v = etat.parcours,
      programme = v.elements.find(l => l.element === 'programme');
    // Le programme lui-même n'a pas pu se poser : rien d'autre ne se fera.
    if (programme?.etat === 'echec') {
      etat.echec = { pendant: 'installer', texte: programme.raison };
      return ECRANS.echec();
    }
    const rates = v.elements.filter(l => l.etat === 'echec'),
      etape = phrase('', 'etape');
    etape.setAttribute('role', 'status');
    return {
      contenu: [
        titre(T.installation),
        etape,
        rates.length > 0 && lesRates(rates),
        noeud('div', { classe: 'bas' }, ...choixDuModele()),
        noeud('div', { classe: 'coin' }, mot(T.details, detailler)),
      ],
      suivre() {
        const vue = etat.parcours,
          ici = vue.elements.find(l => l.etat === 'en-cours');
        eclipse(pourcent() / 100, String(pourcent()));
        const dit = ici ? T.etapes[ici.element] + (ici.total > 0 ? `, ${T.sur(taille(ici.fait), taille(ici.total))}` : '') : T.preparation;
        if (etape.textContent !== dit) etape.textContent = dit;
      },
    };
  },

  fin() {
    const v = etat.parcours,
      rates = v.elements.filter(l => l.etat === 'echec');
    return {
      contenu: [
        titre(T.installe),
        rates.length > 0 ? phrase(T.ilManque(manquants(rates.map(l => l.element))) + ' ' + T.relancer) : v.raccourci === false && phrase(T.sansRaccourci(etat.lieux?.programme ?? '')),
        rates.length > 0 && lesRates(rates),
        gestes(oui(T.ouvrir, () => envoyer({ type: 'ouvrir' }))),
        noeud('div', { classe: 'bas' }, ...choixDuModele(true)),
      ],
      suivre: () => eclipse(1),
    };
  },

  deja() {
    const d = etat.depart,
      reste = d.reste?.length > 0;
    const maj = d.nouvelle || d.aFinir;
    const [nom, detail, geste] = maj
      ? [d.aFinir ? T.majCoupee : T.nomme(d.nouvelle), d.aFinir ? T.majCoupeeDetail : T.remplace(d.installee), oui(d.aFinir ? T.terminer : T.mettreAJour, () => actions.soigner('maj', { type: 'reparer' }))]
      : reste
        ? [T.coupee, T.resteDetail(manquants(d.reste)), oui(T.terminer, actions.finirLeReste)]
        : [T.nomme(d.installee), d.plusAncien ? T.plusRecente(d.porte) : T.deja, oui(T.ouvrir, () => envoyer({ type: 'ouvrir' }))];
    return {
      contenu: [
        titre(nom),
        phrase(detail),
        gestes(geste, !maj && creux(T.reparer, () => actions.soigner('reparer', { type: 'reparer' }))),
        noeud('div', { classe: 'bas' }, mot(T.desinstaller, () => aller('desinstaller'))),
      ],
      suivre: () => eclipse(1),
    };
  },

  /** Une mise à jour, une réparation, une désinstallation : elle attend Moodix, puis se fait. */
  soin() {
    const attend = ['occupe', 'muet'].includes(etat.moodix),
      quoi = { maj: T.miseAJour, reparer: T.verification, desinstaller: T.desinstallation }[etat.soin];
    const dit = etat.moodix === 'occupe' ? T.occupeDetail : etat.moodix === 'muet' ? T.muetDetail : etat.moodix === 'se-ferme' ? T.seFerme : '';
    return {
      contenu: [
        titre(attend ? (etat.moodix === 'occupe' ? T.occupe : T.muet) : quoi),
        phrase(dit),
        attend && gestes(creux(T.annuler, () => envoyer({ type: 'renoncer' }))),
      ],
      suivre() {
        const f = etat.fraction ?? 0;
        eclipse(f, !attend && etat.fraction ? String(Math.round(f * 100)) : '');
      },
    };
  },

  desinstaller() {
    const d = etat.depart.desinstaller ?? {},
      r = etat.retirer;
    const rang = (nom, cle, chemin, octets, aVous) =>
      ligne(
        { nom, chemin, dessous: aVous ? T.modelesAVous : '', eteinte: aVous },
        octets && noeud('span', { classe: 'mono', texte: octets }),
        interrupteur({ nom, mis: r[cle], change: mis => ((r[cle] = mis), (dit.textContent = phraseDe())), eteint: aVous ? T.modelesAVous : '' }),
      );
    const phraseDe = () => {
      const partent = [r.donnees && T.donnees, r.modeles && T.modeles].filter(Boolean);
      return partent.length ? T.perdu(liste(partent)) : T.toutReste;
    };
    const dit = noeud('p', { classe: 'intitule', texte: phraseDe(), role: 'status' });
    return {
      forme: 'bloc',
      contenu: [
        noeud(
          'div',
          { classe: 'bloc' },
          titre(T.desinstallerTitre),
          noeud(
            'div',
            { classe: 'lignes' },
            rang(T.aussiDonnees, 'donnees', d.donnees ?? '', d.tailleDonnees, false),
            rang(T.aussiModeles, 'modeles', d.modeles ?? '', d.tailleModeles, Boolean(d.modelesAVous)),
          ),
          dit,
          noeud(
            'div',
            { classe: 'pied' },
            etat.depart.mode === 'desinstaller' ? mot(T.annuler, () => envoyer({ type: 'fermer' })) : mot(T.retour, () => aller('deja')),
            creux(T.desinstaller, () => actions.soigner('desinstaller', { type: 'desinstaller', ...r })),
          ),
        ),
      ],
    };
  },

  resultat() {
    const r = etat.resultat;
    return {
      contenu: [titre(r.titre), r.detail && phrase(r.detail), r.geste && gestes(oui(r.geste.mot, () => envoyer({ type: r.geste.type })))],
      suivre: () => eclipse(1),
    };
  },

  /** Ce qui s'est passé, ce qui est gardé, quoi faire. */
  echec() {
    const { pendant, texte } = etat.echec,
      [quoi, garde] = T.echecs[pendant] ?? T.echecs.installer,
      installee = Boolean(etat.depart?.installee);
    const encore = {
      installer: () => (etat.parcours?.elements.length ? envoyer({ type: 'reessayer', element: 'programme' }) : actions.installer()),
      'mettre-a-jour': () => actions.soigner('maj', { type: 'reparer' }),
      reparer: () => actions.soigner('reparer', { type: 'reparer' }),
      desinstaller: () => aller('desinstaller'),
      ouvrir: () => actions.soigner('reparer', { type: 'reparer' }),
      moteur: actions.retourALInstallation,
    }[pendant];
    return {
      eteint: true,
      contenu: [
        titre(quoi),
        phrase(texte),
        garde && phrase(garde, 'dessous'),
        gestes(
          oui(pendant === 'ouvrir' ? T.reparer : pendant === 'moteur' ? T.retour : T.reessayer, encore),
          pendant === 'installer' && creux(T.changerDossier, () => (envoyer({ type: 'annuler' }), (etat.parcours = null), aller('ou'))),
          installee && ['mettre-a-jour', 'reparer'].includes(pendant) && creux(T.ouvrir, () => envoyer({ type: 'ouvrir' })),
        ),
      ],
      suivre: () => eclipse(0),
    };
  },

  webkit() {
    const commande = etat.depart.webkit?.commande ?? '',
      copier = creux(T.copier, () => navigator.clipboard?.writeText(commande).then(() => (copier.lastChild.textContent = T.copie), () => {}));
    return {
      forme: 'bloc',
      contenu: [
        noeud(
          'div',
          { classe: 'bloc' },
          titre(T.webkitTitre),
          noeud('p', { classe: 'intitule', texte: T.webkitDetail }),
          noeud('div', { classe: 'lignes' }, ligne({ nom: '', chemin: commande }, copier)),
          noeud('div', { classe: 'pied' }, mot(T.fermer, () => envoyer({ type: 'fermer' })), oui(T.reessayer, () => envoyer({ type: 'webkit' }))),
        ),
      ],
    };
  },
};

/** Ce qui n'a pas pu s'installer : sa raison, et le bouton qui le refait. Le reste continue. */
function lesRates(rates) {
  return noeud(
    'div',
    { classe: 'lignes rates', role: 'alert' },
    ...rates.map(l =>
      ligne(
        { nom: T.etapes[l.element], dessous: String(l.raison ?? '').split('\n')[0], avant: signe('rate') },
        l.element === 'moteur-chat' && mot(T.localiserLlama, () => envoyer({ type: 'fichier', quoi: 'moteur' })),
        creux(T.reessayer, () => envoyer({ type: 'reessayer', element: l.element })),
      ),
    ),
  );
}

/** Le modèle de chat, choisi pendant que tout s'installe, ou plus tard dans Moodix. */
function choixDuModele(apres = false) {
  if (etat.modele)
    return [noeud('div', { classe: 'bas-ligne' }, noeud('span', { texte: T.modele }), coupe(etat.modele, 'mono'), mot(T.changer, () => aller(etat.modeleEn ?? 'local'), { bulle: `${T.changer} : ${T.modele}` }))];
  if (etat.ancien?.modeleConnu) return [];
  const vers = nom => () => {
    etat.modeleEn = nom;
    aller(nom);
    if (nom === 'enligne') envoyer({ type: 'en-ligne' });
  };
  return [
    noeud('p', { texte: apres ? T.sansModele : T.modele }),
    noeud('div', { classe: 'bas-ligne' }, bouton({ mot: T.ici, icone: 'ordi', action: vers('local') }), bouton({ mot: T.enLigne, icone: 'nuage', action: vers('enligne') })),
  ];
}

/** Ce qui se fait vraiment, ligne par ligne. */
function detailler() {
  const fil = noeud('div', { classe: 'fil mono', role: 'log', 'aria-live': 'off' }),
    ecrire = () => fil.replaceChildren(...(etat.parcours?.journal ?? []).slice(-24).map(texte => noeud('p', { classe: 'coupe', texte })));
  const { voile, fermer } = carton({ nom: T.details, classe: 'journal', echap: () => fin() }, noeud('div', { classe: 'tete' }, noeud('span', { texte: T.details }), mot(T.fermer, () => fin())), fil);
  const horloge = setInterval(ecrire, 300),
    fin = () => (clearInterval(horloge), fermer());
  voile.onclick = evenement => evenement.target === voile && fin();
  ecrire();
}

/** La fenêtre se ferme pendant une installation : rien ne s'arrête ni ne part sans qu'on l'ait dit. */
export function demanderAQuitter() {
  if (document.querySelector('.voile')) return;
  const partir = type => () => {
    envoyer({ type });
    boite.voile.querySelector('.carton').replaceChildren(titre(type === 'annuler' ? T.retrait : T.preparation));

  };
  const boite = carton(
    { nom: T.arreter },
    titre(T.arreter),
    phrase(T.arreterDetail),
    gestes(oui(T.continuerInstallation, () => boite.fermer()), creux(T.plusTard, partir('suspendre')), mot(T.toutRetirer, partir('annuler'))),
  );
}
