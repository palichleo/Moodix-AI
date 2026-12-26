/** Le modèle de chat, choisi pendant l'installation : un fichier de cet ordinateur, un modèle à télécharger, ou en ligne. */
import { bouton } from '/composants/bouton.mjs';
import { champ } from '/composants/champ.mjs';
import { interrupteur } from '/composants/interrupteur.mjs';
import { avancee } from './ecrans.mjs';
import { actions, envoyer, etat, redessiner } from './installeur.mjs';
import { attente, carre, chemin, coupe, doux, ligne, mots, noeud, noir, nomme, note, rang, rangs } from './pieces.mjs';
import { T } from './textes.mjs';

const SERVICES_AUTRES = ['openai', 'mistral', 'groq', 'ollama', 'lmstudio', 'custom'],
  LOCAUX = ['ollama', 'lmstudio'];

const retour = () => doux(T.retour, actions.retourALInstallation, { classe: 'echap' });
const valider = (action, raison) => bouton({ mot: T.valider, sorte: 'clair', action, eteint: raison });
/** Un choix parmi d'autres : pressé, ou choisi aux flèches. */
const choix = (traits, choisi, choisir, ...dedans) =>
  noeud('button', { type: 'button', role: 'radio', 'aria-checked': String(choisi), tabindex: choisi ? 0 : -1, onclick: choisir, ...traits }, ...dedans);

export const ECRANS_DU_MODELE = {
  local() {
    const l = etat.local,
      f = l.fichier,
      p = l.projecteur,
      sien = Boolean(f) && !l.pick,
      modele = etat.conseils.find(c => c.id === l.pick);
    const prendre = () =>
      sien
        ? actions.prendre({ genre: 'fichier', modele: f.chemin, projecteur: p?.chemin ?? null }, f.nom)
        : actions.prendre({ genre: 'conseille', id: l.pick }, modele.nom);
    const localiser = quoi => () => envoyer({ type: 'fichier', quoi });
    const surLeDisque = un => noeud('span', { classe: 'coupe' }, `${un.taille} · `, noeud('span', { classe: 'mono', texte: un.dossier }));
    const presser = pick => () => {
      l.pick = l.pick === pick ? '' : pick;
      redessiner();
    };
    const conseilles = etat.conseils.map(c =>
      noeud(
        'button',
        { classe: l.pick === c.id ? 'rang haut choisi' : 'rang haut', type: 'button', role: 'radio', 'aria-checked': String(l.pick === c.id), data: { garde: `m-${c.id}`, tip: T.conseilBulle(c) }, onclick: presser(c.id) },
        carre(l.pick === c.id),
        mots(c.nom, c.lenteur ? T.lent : T.conseille(etat.carte)),
        noeud('span', { classe: 'mono', texte: c.taille }),
      ),
    );
    return {
      place: 'petite',
      titre: T.localTitre,
      avance: avancee,
      bloc: [
        rangs(
          ...conseilles,
          noeud(
            'div',
            { classe: sien ? 'rang choisi' : 'rang' },
            f && carre(sien),
            // Le fichier choisi puis laissé pour le modèle conseillé se reprend d'un clic.
            mots(f?.nom ?? T.fichier, f && surLeDisque(f), f ? { type: 'button', role: 'radio', 'aria-checked': String(sien), onclick: () => ((l.pick = ''), redessiner()) } : {}),
            nomme((f ? doux : noir)(T.localiser, localiser('modele')), T.fichier),
          ),
          sien &&
            rang(
              { nom: T.projecteur, dessous: p ? chemin(p.nom) : T.facultatif, classe: 'haut' },
              p ? nomme(doux(T.retirer, () => ((l.projecteur = null), redessiner())), T.projecteur) : nomme(doux(T.localiser, localiser('projecteur'), { bulle: T.projecteurBulle }), T.projecteur),
            ),
        ),
        note(T.destIci),
      ],
      retour: retour(),
      valider: valider(prendre, sien || modele ? '' : T.faitesUnChoix),
    };
  },

  enligne() {
    const s = etat.service,
      { corps, pret, dest } = s === 'claude' ? claude() : s === 'autre' ? autre() : navigateur(s);
    const prendre = () => {
      if (s !== 'autre') return actions.prendre({ genre: 'en-ligne' }, T.services[s]);
      const a = etat.autre;
      Object.assign(a, { attend: true, texte: '' });
      redessiner();
      envoyer({ type: 'autre', preset: a.preset, adresse: a.adresse.trim(), modele: a.modele.trim(), cle: a.cle, vision: a.vision });
    };
    const ouvrir = id => () => {
      etat.service = id;
      if (id === 'autre') preremplir();
      redessiner();
    };
    return {
      place: 'petite',
      titre: T.enLigneTitre,
      avance: avancee,
      bloc: [
        noeud(
          'div',
          { classe: 'onglets', role: 'tablist', 'aria-label': T.service, onkeydown: auxFleches },
          ...Object.entries(T.services).map(([id, nom]) =>
            noeud('button', { type: 'button', role: 'tab', 'aria-selected': String(s === id), 'aria-controls': 'service', tabindex: s === id ? 0 : -1, texte: nom, onclick: ouvrir(id) }),
          ),
        ),
        noeud('div', { classe: 'service', id: 'service', role: 'tabpanel', data: { garde: s } }, T.sous[s] && noeud('p', { classe: 'comment', texte: T.sous[s] }), ...corps, note(dest)),
      ],
      retour: retour(),
      valider: valider(prendre, pret ? '' : T.raisons[s]),
    };
  },
};

/** Dans une rangée d'onglets ou de choix, les flèches vont de l'un à l'autre. */
function auxFleches(evenement) {
  const pas = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[evenement.key];
  if (!pas) return;
  const tous = [...evenement.currentTarget.querySelectorAll('[role="tab"], [role="radio"]')],
    ici = tous.indexOf(document.activeElement);
  if (ici < 0) return;
  evenement.preventDefault();
  const suivant = tous[(ici + pas + tous.length) % tous.length];
  suivant.focus();
  suivant.click();
}

const rangee = (...enfants) => {
  const element = ligne(...enfants);
  element.classList.add('gauche');
  return element;
};
const vif = texte => noeud('span', { classe: 'vive', texte });
const erreur = texte => texte && coupe(texte, 'comment');
const relie = (compte, service) =>
  rangee(carre(true), vif(T.connecte(compte)), doux(T.deconnecter, () => ((etat.claude.cle = ''), envoyer({ type: 'deconnecter', service }))));

/** ChatGPT et OpenRouter : la connexion se fait dans le navigateur. */
function navigateur(service) {
  const c = etat.distants?.[service] ?? {},
    dest = T.dest[service];
  if (c.connected) return { corps: [relie(c.email, service)], pret: true, dest };
  if (c.pending)
    return {
      corps: [
        rangee(attente(), vif(T.connexionEnCours)),
        rangee(noir(T.rouvrir, () => envoyer({ type: 'rouvrir' })), doux(T.annuler, () => envoyer({ type: 'annuler-connexion', service }))),
      ],
      pret: false,
      dest,
    };
  const connecter = () => {
    etat.distants = { ...etat.distants, [service]: { ...c, pending: true, error: '' } };
    redessiner();
    envoyer({ type: 'connecter', service });
  };
  return { corps: [erreur(c.error), rangee(noir(T.seConnecter, connecter))], pret: false, dest };
}

let minuterie = 0;
function claude() {
  const k = etat.claude,
    dest = T.dest.claude;
  if (etat.distants?.claude?.connected && !k.cle) return { corps: [relie('', 'claude')], pret: true, dest };
  const ecrit = valeur => {
    Object.assign(k, { cle: valeur, refusee: false, attend: Boolean(valeur.trim()), texte: '' });
    clearTimeout(minuterie);
    minuterie = setTimeout(() => k.cle.trim() && envoyer({ type: 'cle-claude', cle: k.cle.trim() }), 700);
    redessiner();
  };
  const bonne = Boolean(k.cle.trim()) && !k.refusee && !k.attend,
    dit = k.refusee ? [coupe(k.texte || T.cleRefusee, 'vive')] : k.attend ? [attente(), noeud('span', { texte: T.cleVerifiee })] : bonne ? [carre(true), vif(T.cleAcceptee)] : [];
  const saisie = champ({ valeur: k.cle, invite: 'sk-ant-…', mono: true, ecrit, traits: { 'aria-label': T.cle, 'aria-invalid': String(k.refusee) } });
  saisie.dataset.garde = 'cle-claude';
  return {
    corps: [saisie, rangee(...dit, !bonne && (k.cle ? doux : noir)(T.console, () => envoyer({ type: 'console' })))],
    pret: bonne,
    dest,
  };
}

function autre() {
  const a = etat.autre,
    presets = etat.distants?.presets ?? {},
    local = LOCAUX.includes(a.preset),
    nomDe = id => presets[id]?.name ?? T.autres[id];
  const un = (nom, cle, traits = {}) => {
    const bloc = champ({ nom, valeur: a[cle], mono: true, ecrit: valeur => (Object.assign(a, { [cle]: valeur, texte: '' }), redessiner()), traits });
    bloc.dataset.garde = `a-${cle}`;
    return bloc;
  };
  const prendre = preset => () => {
    Object.assign(a, { preset, adresse: '', texte: '' });
    preremplir();
    redessiner();
  };
  const hote = URL.canParse(a.adresse) ? new URL(a.adresse).host : '';
  return {
    corps: [
      noeud(
        'div',
        { classe: 'noms', role: 'radiogroup', 'aria-label': T.service, onkeydown: auxFleches },
        ...SERVICES_AUTRES.map(id => choix({ texte: nomDe(id) }, id === a.preset, prendre(id))),
      ),
      noeud(
        'div',
        { classe: 'deux' },
        un(T.nomModele, 'modele'),
        un(T.adresse, 'adresse', { placeholder: 'https://' }),
        un(local ? T.cleFacultative : T.cle, 'cle', { type: 'password' }),
        noeud(
          'div',
          { classe: 'champ' },
          noeud('span', { classe: 'champ-nom', texte: T.voit }),
          noeud('span', { classe: 'champ-creux nu' }, interrupteur({ nom: T.voit, mis: a.vision, change: mis => (a.vision = mis) })),
        ),
      ),
      erreur(a.texte),
    ],
    pret: Boolean(a.adresse.trim() && a.modele.trim()) && !a.attend,
    dest: local ? T.destIci : T.destAutre(a.preset === 'custom' ? hote : nomDe(a.preset)),
  };
}

/** L'adresse du service choisi, sauf si l'utilisateur a écrit la sienne. */
export function preremplir() {
  const a = etat.autre,
    presets = etat.distants?.presets,
    p = presets?.[a.preset];
  if (p && (!a.adresse || Object.values(presets).some(x => x.baseUrl === a.adresse))) a.adresse = p.baseUrl;
}
