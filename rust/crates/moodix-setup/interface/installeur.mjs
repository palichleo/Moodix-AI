/**
 * La page de l'installeur : elle montre, la fenêtre (src/fenetre.rs) fait. Ce qu'elle sait lui vient par
 * `installeur.recevoir(message)` ; ce que l'utilisateur fait part par `envoyer`. Un écran est une fonction d'ecrans.mjs
 * ou de modele.mjs ; une avancée ne redessine que ce qui bouge.
 */
import { boutonIcone } from '/composants/bouton.mjs';
import { setupHelpTips } from '/help-tips.mjs';
import { avancer, vif } from '/vivant/vif.mjs';
import { ECRANS, demanderAQuitter } from './ecrans.mjs';
import { ECRANS_DU_MODELE, preremplir } from './modele.mjs';
import { fermerLesCartons } from './pieces.mjs';
import { T } from './textes.mjs';

const $ = id => document.getElementById(id);
export const envoyer = message => globalThis.ipc?.postMessage(JSON.stringify(message));

/** Ce que la page sait. */
export const etat = {
  ecran: '',
  depart: null, // ce que la fenêtre a dit en ouvrant
  lieux: null, // les dossiers, la place
  creation: null, // { oui, detail }
  carte: null,
  conseils: [],
  ancien: null, // l'ancien Moodix à reprendre : { dossier, conversations, prises, … }
  bureau: true,
  dictee: true,
  parcours: null, // l'installation en cours
  modele: '', // le nom du modèle de chat choisi
  local: { fichier: null, projecteur: null, pick: '' },
  service: 'chatgpt',
  distants: null,
  claude: { cle: '', refusee: false, attend: false, texte: '' },
  autre: { preset: 'mistral', modele: '', adresse: '', cle: '', vision: false, texte: '', attend: false },
  soin: '', // « maj », « reparer » ou « desinstaller » pendant qu'il se fait
  moodix: '', // « se-ferme », « occupe », « muet » : ce que le soin attend
  retirer: { donnees: false, modeles: false },
  resultat: null,
  echec: null,
};
const TOUS = { ...ECRANS, ...ECRANS_DU_MODELE };

const astre = vif('eclipse', { p: 1 });
$('astre').prepend(astre);
/** L'éclipse : la couronne à `fraction`, un nombre dedans ou rien. */
export function eclipse(fraction, nombre = '') {
  avancer(astre, fraction);
  $('nombre').textContent = nombre;
}

/** Montre un écran. `forme` : « bloc » pour une colonne de réglages, l'éclipse sinon. */
export function aller(nom) {
  const change = etat.ecran !== nom;
  etat.ecran = nom;
  const ecran = TOUS[nom](),
    section = $('ecran');
  $('lieu').dataset.forme = ecran.forme ?? '';
  $('lieu').classList.toggle('eteint', Boolean(ecran.eteint));
  section.replaceChildren(...ecran.contenu.flat().filter(Boolean));
  section.suivre = ecran.suivre ?? null;
  if (change) {
    section.style.animation = 'none';
    void section.offsetWidth;
    section.style.animation = '';
    section.querySelector('.titre')?.focus({ preventScroll: true });
  }
  suivre();
}
/** Le même écran, avec ce qui vient de changer. Le clavier reste où il était. */
export function redessiner(...noms) {
  if (noms.length && !noms.includes(etat.ecran)) return;
  const tenu = document.activeElement,
    marque = tenu?.dataset?.garde;
  const debut = tenu?.selectionStart;
  aller(etat.ecran);
  if (!marque) return;
  const meme = document.querySelector(`[data-garde="${marque}"]`);
  meme?.focus({ preventScroll: true });
  if (debut !== null && debut !== undefined) meme?.setSelectionRange?.(debut, debut);
}
/** Ce qui bouge sans redessiner : l'éclipse, l'étape, la barre. */
function suivre() {
  $('ecran').suivre?.();
  const v = etat.parcours,
    ailleurs = Boolean(v) && !v.fini && ['local', 'enligne', 'ou'].includes(etat.ecran);
  $('avance').hidden = !ailleurs;
  if (ailleurs) $('avance').textContent = T.avance(v.pourcent);
}
export const pourcent = () => etat.parcours?.pourcent ?? 0;

// ---------------------------------------------------------------- ce que la fenêtre dit
const depuisLeDepart = d =>
  d.webkit && !d.webkit.presente ? 'webkit' : d.mode === 'desinstaller' ? 'desinstaller' : d.mode === 'entretien' ? 'deja' : 'accueil';
const fautes = v => v.elements.filter(l => l.etat === 'echec');
/** Les ratés d'une vue, pour savoir si l'écran doit se redessiner. */
const signature = v => (v ? [v.fini, v.programme, v.annulee, ...fautes(v).map(l => l.element + l.raison)].join('|') : '');

const RECU = {
  depart(m) {
    etat.depart = m;
    $('version').textContent = m.porte ?? '';
    aller(depuisLeDepart(m));
  },
  tailles(m) {
    Object.assign((etat.depart.desinstaller ??= {}), m);
    redessiner('desinstaller');
  },
  machine(m) {
    Object.assign(etat, { creation: m.creation, carte: m.carte, conseils: m.conseils ?? [] });
    redessiner('accueil', 'ou', 'local');
  },
  emplacements(m) {
    etat.lieux = m;
    redessiner('accueil', 'ou');
  },
  apercu(m) {
    etat.ancien = m.annule ? null : m;
    redessiner('accueil', 'ou');
  },
  parcours(m) {
    const avant = signature(etat.parcours);
    if (m.vue.annulee) return;
    etat.parcours = m.vue;
    if (!['installation', 'fin'].includes(etat.ecran)) return suivre();
    // Finie, ou un raté de plus : l'écran change. Sinon, seulement ce qui avance.
    if (m.vue.fini && m.vue.programme) {
      if (etat.ecran !== 'fin') aller('fin');
      else if (signature(m.vue) !== avant) redessiner();
    } else if (signature(m.vue) !== avant || etat.ecran === 'fin') aller('installation');
    else suivre();
  },
  annulee() {
    fermerLesCartons();
    Object.assign(etat, { parcours: null, modele: '' });
    // (« Changer de dossier » attend déjà sur ses dossiers.)
    if (etat.ecran !== 'ou') aller('accueil');
  },
  quitter: () => demanderAQuitter(),
  fichier(m) {
    if (m.quoi === 'modele') Object.assign(etat.local, { fichier: m, pick: '' });
    else etat.local.projecteur = m;
    redessiner('local');
  },
  connexion() {},
  'en-ligne'(m) {
    etat.distants = m;
    if (etat.service === 'autre') preremplir();
    redessiner('enligne');
  },
  'cle-claude'(m) {
    Object.assign(etat.claude, { attend: false, refusee: !m.ok && Boolean(etat.claude.cle), texte: m.ok || m.refusee ? '' : m.texte });
    redessiner('enligne');
  },
  autre(m) {
    etat.autre.attend = false;
    if (m.ok) return prendreEnLigne(etat.autre.modele.trim());
    etat.autre.texte = m.texte;
    redessiner('enligne');
  },
  // ---------- un Moodix déjà installé
  moodix(m) {
    etat.moodix = m.etat;
    redessiner('soin');
  },
  avancee(m) {
    etat.moodix = '';
    const avant = etat.fraction;
    etat.fraction = m.fraction;
    if (avant === undefined || avant === null) redessiner('soin');
    else suivre();
  },
  renonce() {
    etat.soin = etat.moodix = '';
    aller(etat.depart.mode === 'desinstaller' ? 'desinstaller' : 'deja');
  },
  'mis-a-jour'(m) {
    fini();
    if (m.suite) return finirLeReste();
    // Rien à demander : Moodix revient tout seul, avec ce qui était ouvert.
    etat.resultat = { titre: T.aJour(m.version), detail: T.seRouvre, geste: null };
    aller('resultat');
    setTimeout(() => envoyer({ type: 'ouvrir' }), 1600);
  },
  repare(m) {
    fini();
    if (m.suite) return finirLeReste();
    etat.resultat = { titre: T.repare, detail: m.remis ? T.repareRemis(m.remis) : T.repareRien, geste: { mot: T.ouvrir, type: 'ouvrir' } };
    aller('resultat');
  },
  desinstalle(m) {
    fini();
    const dessous = [m.gardees && T.gardees(m.gardees), m.restes.length > 0 && T.restes(m.restes.length)].filter(Boolean);
    etat.resultat = { titre: T.desinstalle, detail: dessous.join(' '), geste: { mot: T.fermer, type: 'fermer' } };
    aller('resultat');
  },
  'rien-ne-reste'() {
    envoyer({ type: 'ouvrir' });
  },
  webkit(m) {
    etat.depart.webkit = m;
    if (m.presente) aller(depuisLeDepart(etat.depart));
  },
  erreur(m) {
    fini();
    if (m.pendant === 'en-ligne') {
      etat.distants = { ...etat.distants, [etat.service]: { ...(etat.distants?.[etat.service] ?? {}), pending: false, error: m.texte } };
      return redessiner('enligne');
    }
    etat.echec = m;
    aller('echec');
  },
};
function fini() {
  Object.assign(etat, { soin: '', moodix: '', fraction: null });
}
function finirLeReste() {
  etat.parcours = { elements: [], journal: [], pourcent: 0, programme: true, fini: false };
  aller('installation');
  envoyer({ type: 'terminer' });
}

// ---------------------------------------------------------------- ce que plusieurs écrans font
export const actions = {
  installer() {
    etat.parcours = { elements: [], journal: [], pourcent: 0, programme: false, fini: false };
    envoyer({ type: 'installer', bureau: Boolean(etat.depart?.bureau) && etat.bureau, dictee: etat.dictee });
    aller('installation');
  },
  finirLeReste,
  soigner(soin, message) {
    Object.assign(etat, { soin, moodix: '', fraction: null });
    aller('soin');
    envoyer(message);
  },
  /** Le modèle choisi part avec l'installation ; on y revient. */
  prendre(modele, nom) {
    envoyer({ type: 'modele', modele });
    etat.modele = nom;
    aller(etat.parcours?.fini ? 'fin' : 'installation');
  },
  retourALInstallation: () => aller(etat.parcours?.fini ? 'fin' : 'installation'),
};
const prendreEnLigne = nom => actions.prendre({ genre: 'en-ligne' }, nom || T.modeleEnLigne);

// ---------------------------------------------------------------- la fenêtre
$('barre-boutons').append(
  boutonIcone({ icone: 'min', nom: T.reduire, taille: 'petite', action: () => envoyer({ type: 'reduire' }) }),
  boutonIcone({ icone: 'x', nom: T.fermer, taille: 'petite', action: () => envoyer({ type: 'fermer' }) }),
);
$('avance').onclick = actions.retourALInstallation;
setupHelpTips(document.body);
// Elle se déplace de partout où il n'y a rien à presser ni à lire. Une position par image au plus.
const PRESSABLE = 'button, a, input, label, .lignes, .carton, .panneau';
document.addEventListener('pointerdown', evenement => {
  if (evenement.button !== 0 || evenement.target.closest?.(PRESSABLE)) return;
  const de = [evenement.screenX, evenement.screenY],
    echelle = devicePixelRatio;
  let vers = null;
  const suit = la => {
    if (!vers)
      requestAnimationFrame(() => {
        envoyer({ type: 'deplacer', x: Math.round((vers[0] - de[0]) * echelle), y: Math.round((vers[1] - de[1]) * echelle) });
        vers = null;
      });
    vers = [la.screenX, la.screenY];
  };
  const lache = () => {
    for (const fin of ['pointerup', 'pointercancel']) document.removeEventListener(fin, lache);
    document.removeEventListener('pointermove', suit);
  };
  evenement.preventDefault();
  envoyer({ type: 'saisir' });
  document.documentElement.setPointerCapture(evenement.pointerId);
  document.addEventListener('pointermove', suit);
  for (const fin of ['pointerup', 'pointercancel']) document.addEventListener(fin, lache);
});
// Rien du navigateur : ni son menu, ni ses raccourcis.
document.addEventListener('contextmenu', evenement => evenement.target.closest?.('input, .fil') || evenement.preventDefault());

globalThis.installeur = { recevoir: message => RECU[message.type]?.(message), etat, aller };
envoyer({ type: 'pret' });
