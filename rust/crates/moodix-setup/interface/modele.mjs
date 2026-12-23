/** Le modèle de chat, choisi pendant l'installation : un fichier de cet ordinateur, un modèle à télécharger, ou en ligne. */
import { bouton } from '/composants/bouton.mjs';
import { champ } from '/composants/champ.mjs';
import { interrupteur } from '/composants/interrupteur.mjs';
import { menuChoix } from '/composants/menu.mjs';
import { noeud } from '/composants/noeud.mjs';
import { vif } from '/vivant/vif.mjs';
import { actions, envoyer, etat, redessiner } from './installeur.mjs';
import { ligne, mot, signe, titre } from './pieces.mjs';
import { T } from './textes.mjs';

const SERVICES_AUTRES = ['openai', 'mistral', 'groq', 'ollama', 'lmstudio', 'custom'],
  LOCAUX = ['ollama', 'lmstudio'];

const pied = (valider, raison) =>
  noeud('div', { classe: 'pied' }, mot(T.retour, actions.retourALInstallation), bouton({ mot: T.valider, sorte: 'oui', action: valider, eteint: raison }));

export const ECRANS_DU_MODELE = {
  local() {
    const l = etat.local,
      f = l.fichier,
      p = l.projecteur;
    const modele = etat.conseils.find(c => c.id === l.pick);
    const valider = () =>
      f
        ? actions.prendre({ genre: 'fichier', modele: f.chemin, projecteur: p?.chemin ?? null }, f.nom)
        : actions.prendre({ genre: 'conseille', id: l.pick }, modele.nom);
    return {
      forme: 'bloc',
      contenu: [
        noeud(
          'div',
          { classe: 'bloc' },
          titre(T.localTitre),
          noeud(
            'div',
            { classe: 'lignes' },
            ligne({ nom: f?.nom ?? T.fichier, dessous: f ? `${f.taille} · ${f.dossier}` : T.aucunFichier }, bouton({ mot: f ? T.changer : T.choisir, action: () => envoyer({ type: 'fichier', quoi: 'modele' }) })),
            f &&
              ligne(
                { nom: p?.nom ?? T.projecteur, dessous: p ? `${p.taille} · ${p.dossier}` : T.projecteurDetail },
                p && mot(T.retirer, () => ((l.projecteur = null), redessiner())),
                bouton({ mot: p ? T.changer : T.choisir, action: () => envoyer({ type: 'fichier', quoi: 'projecteur' }) }),
              ),
          ),
          !f && etat.conseils.length > 0 && noeud('p', { classe: 'intitule', texte: T.telecharger(etat.carte) }),
          !f &&
            etat.conseils.length > 0 &&
            noeud(
              'div',
              { classe: 'lignes', role: 'radiogroup', 'aria-label': T.telecharger(etat.carte) },
              ...etat.conseils.map(c =>
                noeud(
                  'button',
                  { classe: 'ligne', type: 'button', role: 'radio', 'aria-checked': String(l.pick === c.id), data: { garde: `m-${c.id}` }, onclick: () => ((l.pick = c.id), redessiner()) },
                  signe(l.pick === c.id ? 'non-vu' : 'a-venir'),
                  noeud('span', { classe: 'mots' }, noeud('span', { texte: c.nom }), noeud('span', { classe: 'dessous', texte: [c.detail, c.licence && T.licence(c.licence), c.vision && T.voitImages].filter(Boolean).join(' · ') })),
                  noeud('span', { classe: 'mono', texte: c.taille }),
                ),
              ),
            ),
          !f && etat.conseils[0]?.lenteur && noeud('p', { classe: 'doux-mot', texte: etat.conseils[0].lenteur }),
          noeud('p', { classe: 'intitule', texte: T.destIci }),
          pied(valider, f || l.pick ? '' : T.faitesUnChoix),
        ),
      ],
    };
  },

  enligne() {
    const s = etat.service;
    const { corps, pret, dest } = s === 'claude' ? claude() : s === 'autre' ? autre() : navigateur(s);
    const valider = () => {
      if (s !== 'autre') return actions.prendre({ genre: 'en-ligne' }, T.services[s]);
      const a = etat.autre;
      Object.assign(a, { attend: true, texte: '' });
      redessiner();
      envoyer({ type: 'autre', preset: a.preset, adresse: a.adresse.trim(), modele: a.modele.trim(), cle: a.cle, vision: a.vision });
    };
    return {
      forme: 'bloc',
      contenu: [
        noeud(
          'div',
          { classe: 'bloc' },
          titre(T.enLigneTitre),
          noeud(
            'div',
            { classe: 'deux' },
            noeud(
              'div',
              { classe: 'services', role: 'radiogroup', 'aria-label': T.service },
              ...Object.entries(T.services).map(([id, nom]) =>
                noeud('button', { type: 'button', role: 'radio', 'aria-checked': String(s === id), data: { garde: `s-${id}` }, texte: nom, onclick: () => ((etat.service = id), id === 'autre' && preremplir(), redessiner()) }),
              ),
            ),
            noeud('div', { classe: 'service' }, T.sous[s] && noeud('p', { texte: T.sous[s] }), ...corps, noeud('p', { classe: 'doux-mot', texte: dest })),
          ),
          pied(valider, pret ? '' : T.raisons[s]),
        ),
      ],
    };
  },
};

const rangee = (...enfants) => noeud('div', { classe: 'rangee' }, ...enfants);
const relie = (compte, service) =>
  rangee(signe('non-vu'), noeud('span', { texte: T.connecte(compte) }), mot(T.deconnecter, () => ((etat.claude.cle = ''), envoyer({ type: 'deconnecter', service }))));

/** ChatGPT et OpenRouter : la connexion se fait dans le navigateur. */
function navigateur(service) {
  const c = etat.distants?.[service] ?? {},
    dest = T.dest[service];
  if (c.connected) return { corps: [relie(c.email, service)], pret: true, dest };
  if (c.pending)
    return {
      corps: [
        rangee(vif('goutte'), noeud('span', { texte: T.connexionEnCours })),
        rangee(bouton({ mot: T.rouvrir, action: () => envoyer({ type: 'rouvrir' }) }), mot(T.annuler, () => envoyer({ type: 'annuler-connexion', service }))),
      ],
      pret: false,
      dest,
    };
  const connecter = () => {
    etat.distants = { ...etat.distants, [service]: { ...c, pending: true, error: '' } };
    redessiner();
    envoyer({ type: 'connecter', service });
  };
  return { corps: [c.error && noeud('p', { classe: 'dit-non', texte: c.error }), rangee(bouton({ mot: T.seConnecter, action: connecter }))], pret: false, dest };
}

let attente = 0;
function claude() {
  const k = etat.claude,
    dest = T.dest.claude;
  if (etat.distants?.claude?.connected && !k.cle) return { corps: [relie('', 'claude')], pret: true, dest };
  const ecrit = valeur => {
    Object.assign(k, { cle: valeur, refusee: false, attend: Boolean(valeur.trim()), texte: '' });
    clearTimeout(attente);
    attente = setTimeout(() => k.cle.trim() && envoyer({ type: 'cle-claude', cle: k.cle.trim() }), 700);
    redessiner();
  };
  return {
    corps: [
      champ({ nom: T.cle, valeur: k.cle, invite: 'sk-ant-…', mono: true, ecrit, traits: { 'data-garde': 'cle-claude', 'aria-invalid': String(k.refusee) } }),
      rangee(noeud('span', { classe: k.refusee ? 'dit-non' : 'doux-mot', texte: k.refusee ? k.texte || T.cleRefusee : k.attend ? T.cleVerifiee : '' })),
      rangee(bouton({ mot: T.console, action: () => envoyer({ type: 'console' }) })),
    ],
    pret: Boolean(k.cle) && !k.refusee && !k.attend,
    dest,
  };
}

function autre() {
  const a = etat.autre,
    presets = etat.distants?.presets ?? {};
  const un = (nom, cle, plus = {}) =>
    champ({ nom, valeur: a[cle], mono: true, petit: true, ecrit: valeur => (Object.assign(a, { [cle]: valeur, texte: '' }), redessiner()), traits: { 'data-garde': `a-${cle}` }, ...plus });
  const service = menuChoix({
    nom: T.service,
    choix: SERVICES_AUTRES.map(id => ({ id, mot: presets[id]?.name ?? id })),
    choisi: a.preset,
    aligne: 'start',
    change: preset => (Object.assign(a, { preset, adresse: '' }), preremplir(), redessiner()),
  });
  const hote = URL.canParse(a.adresse) ? new URL(a.adresse).host : '';
  return {
    corps: [
      rangee(service),
      noeud('div', { classe: 'champs' }, un(T.nomModele, 'modele'), un(T.adresse, 'adresse'), un(T.cle, 'cle', { invite: T.cleFacultative }), ligneVision(a)),
      a.texte && noeud('p', { classe: 'dit-non', texte: a.texte }),
    ],
    pret: Boolean(a.adresse.trim() && a.modele.trim()) && !a.attend,
    dest: LOCAUX.includes(a.preset) ? T.destIci : T.destAutre((a.preset === 'custom' ? hote : presets[a.preset]?.name) || T.services.autre),
  };
}
const ligneVision = a => rangee(interrupteur({ nom: T.voit, mis: a.vision, change: mis => (a.vision = mis) }), noeud('span', { texte: T.voit }));

/** L'adresse du service choisi, sauf si l'utilisateur a écrit la sienne. */
export function preremplir() {
  const a = etat.autre,
    presets = etat.distants?.presets,
    p = presets?.[a.preset];
  if (p && (!a.adresse || Object.values(presets).some(x => x.baseUrl === a.adresse))) a.adresse = p.baseUrl;
}
