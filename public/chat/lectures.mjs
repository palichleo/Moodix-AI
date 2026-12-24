/**
 * La même question posée à chaque fichier (l'outil `ask_each_file`) : son bloc, au bout de la réponse qui l'a lancée. Un petit
 * carré par fichier, combien sont lus, le temps qui reste, et de quoi la mettre en pause, la reprendre, l'arrêter, ouvrir son
 * tableau.
 *
 * Tout vient du serveur (rust/ARCHITECTURE.md § 7) : l'événement `lecture` du fil dit la vue entière quand elle change ;
 * `GET /api/lectures?conversation=` la relit à l'ouverture d'une conversation et quand le fil revient. Le bloc a la même hauteur
 * du premier au dernier fichier, dans tous ses états : le nombre de ses fichiers est déjà dans le résultat de l'appel.
 */
import { bouton } from '../composants/bouton.mjs';
import { eteindre, icone, noeud } from '../composants/noeud.mjs';
import { wholeWhenCut } from '../help-tips.mjs';
import { compte, visible } from './demandes/mots.mjs';
import { tempsDit } from './programmes.mjs';
import { dureeDite } from './trace/etapes.mjs';

const OUTIL = 'ask_each_file';
/** Un carré et ce qui le sépare du suivant (lectures.css), en pixels. */
const CARRE = 9,
  ENTRE = 3;
/** Au-delà de ces rangées, un carré vaut plusieurs fichiers. */
const RANGEES = 8;
/** Les carrés d'une rangée du Chat, tant que rien n'est mesuré. */
const COLONNES = 57;

/** Un appel de l'outil. */
export const estUneLecture = appel => appel?.function?.name === OUTIL;
/** Ce que le résultat de l'appel dit d'une lecture commencée : `{numero, total}` ; null si elle n'a pas commencé. */
export function lectureCommencee(contenu) {
  const [, numero, total] = /^Reading (\d+) has started: (\d+) files/.exec(typeof contenu === 'string' ? contenu : '') ?? [];
  return numero ? { numero: Number(numero), total: Number(total) } : null;
}

const lit = vue => vue.etat === 'en-cours' && !vue.attend;
/**
 * Les carrés de `etats` (un signe par fichier : `.` attend, `o` lu, `?` à revoir, `x` illisible) dans `places` au plus :
 * `{par, carres}`, combien de fichiers chacun vaut et ce que chacun montre. Un seul fichier illisible ou à revoir se voit dans le
 * sien ; il n'est dit lu que quand tous les siens le sont. `enCours` : le premier qui attend est en train d'être lu.
 */
export function carresDe(etats, places, enCours = false) {
  const par = Math.max(1, Math.ceil(etats.length / Math.max(1, places))),
    ici = enCours ? etats.indexOf('.') : -1,
    carres = [];
  for (let debut = 0; debut < etats.length; debut += par) {
    const siens = etats.slice(debut, debut + par);
    if (ici >= debut && ici < debut + par) carres.push('ici');
    else carres.push(siens.includes('x') ? 'rate' : siens.includes('?') ? 'doute' : siens.includes('.') ? '' : 'fait');
  }
  return { par, carres };
}

/** Le temps qui reste, arrondi : « encore 6 min », « encore 1 h 05 », « encore 40 s ». */
export function resteDit(ms) {
  if (!Number.isFinite(ms)) return '';
  const minutes = Math.round(ms / 60_000);
  return `encore ${tempsDit(minutes ? minutes * 60_000 : Math.max(1, Math.ceil(ms / 10_000)) * 10_000)}`;
}
/** Ce qui retient la lecture, en peu de mots, et ce que sa bulle ajoute. */
const RETENUE = {
  reponse: ['attend son tour', 'Moodix fait autre chose d’abord.'],
  creation: ['attend la création', ''],
  modele: ['attend le modèle', 'Il est fermé. « Reprendre » l’ouvre.'],
  service: ['attend l’autre modèle', 'Vos fichiers ne partent pas chez celui-ci.'],
};
const ouvrirLeTableau = combien => ({ mot: 'Ouvrir le tableau', icone: '', geste: 'ouvrir', eteint: combien ? '' : 'Aucun fichier n’a été lu.' });
const REPRENDRE = { mot: 'Reprendre', icone: 'play', geste: 'reprendre' },
  PAUSE = { mot: 'Mettre en pause', icone: 'pause', geste: 'pause' };

/**
 * Ce que le bloc dit de `vue` : `titre`, le compte ; `dossier` ; `bout`, à droite, et sa `bulle` ; `raison`, pourquoi elle s'est
 * mise en pause ; `principal`, son bouton (null : pas encore su) ; `arretable` : « Arrêter » est à côté. `legende` : les carrés, en
 * mots, chacun valant `par` fichiers.
 */
export function motsDeLaLecture(vue, par = 1) {
  const nombre = signe => vue.etats.split(signe).length - 1,
    [doutes, rates, attendent] = ['?', 'x', '.'].map(nombre),
    lus = nombre('o') + doutes,
    sur = `${vue.faits.toLocaleString('fr-FR')} sur ${vue.total.toLocaleString('fr-FR')}`,
    retenue = vue.etat === 'en-cours' ? RETENUE[vue.attend] : null,
    [bout, bulle = ''] = {
      'en-cours': retenue ?? [resteDit(vue.resteMs)],
      pause: ['en pause'],
      finie: [vue.ms < 3_600_000 ? dureeDite(vue.ms) : tempsDit(vue.ms)],
      arretee: ['arrêté'],
    }[vue.etat] ?? [''],
    fini = vue.etat === 'finie' || vue.etat === 'arretee',
    principal = !vue.etat ? null : fini ? ouvrirLeTableau(lus) : vue.etat === 'pause' || vue.attend === 'modele' ? REPRENDRE : PAUSE;
  let titre = sur;
  if (!vue.etat) titre = compte(vue.total, 'fichier');
  else if (vue.etat === 'finie') titre = lus === vue.total ? `${compte(lus, 'fichier')} lu${lus > 1 ? 's' : ''}` : `${lus.toLocaleString('fr-FR')} sur ${vue.total.toLocaleString('fr-FR')} lus`;
  return {
    titre,
    dossier: vue.dossier ? `« ${visible(vue.dossier)} »` : '',
    bout,
    bulle,
    raison: vue.etat === 'pause' ? vue.raison : '',
    principal,
    arretable: principal === REPRENDRE,
    legende: [
      `${lus.toLocaleString('fr-FR')} lu${lus > 1 ? 's' : ''}`,
      doutes && `${doutes.toLocaleString('fr-FR')} à revoir`,
      rates && `${rates.toLocaleString('fr-FR')} illisible${rates > 1 ? 's' : ''}`,
      attendent && `${attendent.toLocaleString('fr-FR')} à lire`,
      vue.ecartes && `${vue.ecartes.toLocaleString('fr-FR')} laissé${vue.ecartes > 1 ? 's' : ''} de côté`,
      par > 1 && `Un carré vaut ${par.toLocaleString('fr-FR')} fichiers`,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/** Le bloc dessiné ; `dire(vue, colonnes)` le met à jour, sans refaire ce qui peut être sous la souris. `faire(geste)` : un bouton. */
function dessinerLeBloc(faire) {
  const titre = noeud('strong', {}),
    dossier = noeud('span', { classe: 'lecture-dossier coupe' }),
    bout = noeud('span', { classe: 'lecture-bout' }),
    carres = noeud('div', { classe: 'lecture-carres', role: 'img' }),
    raison = noeud('span', { classe: 'lecture-raison coupe' }),
    // Toujours le même : le clavier y reste quand « Mettre en pause » devient « Reprendre ».
    principal = bouton({ mot: PAUSE.mot, icone: PAUSE.icone, classe: 'lecture-principal', action: () => faire(geste) }),
    arreter = bouton({ mot: 'Arrêter', sorte: 'doux', action: () => faire('arreter') }),
    element = noeud(
      'section',
      { classe: 'lecture', role: 'group' },
      noeud('header', { classe: 'lecture-tete' }, titre, dossier, bout),
      carres,
      noeud('div', { classe: 'lecture-gestes' }, principal, raison, arreter),
    );
  let geste = 'pause',
    mot = PAUSE.mot;
  wholeWhenCut(dossier);
  wholeWhenCut(raison);
  const ecrire = (ou, texte) => ou.textContent !== texte && (ou.textContent = texte);
  return {
    element,
    carres,
    dire(vue, colonnes) {
      const { par, carres: montres } = carresDe(vue.etats, colonnes * RANGEES, lit(vue)),
        dit = motsDeLaLecture(vue, par);
      ecrire(titre, dit.titre);
      ecrire(dossier, dit.dossier);
      ecrire(bout, dit.bout);
      ecrire(raison, dit.raison);
      if (dit.bulle) bout.dataset.tip = dit.bulle;
      else delete bout.dataset.tip;
      element.setAttribute('aria-label', [`Lecture de ${compte(vue.total, 'fichier')}`, dit.dossier].filter(Boolean).join(', '));
      element.dataset.etat = vue.etat;
      carres.setAttribute('aria-label', dit.legende.replaceAll('\n', ', '));
      carres.dataset.tip = dit.legende;
      while (carres.children.length > montres.length) carres.lastElementChild.remove();
      while (carres.children.length < montres.length) carres.append(noeud('i'));
      for (const [rang, montre] of montres.entries()) if (carres.children[rang].className !== montre) carres.children[rang].className = montre;

      const tenait = arreter === document.activeElement && !dit.arretable;
      arreter.hidden = !dit.arretable;
      if (tenait) principal.focus({ preventScroll: true });
      // (Sa place est gardée tant que le serveur n'a rien dit.)
      principal.style.visibility = dit.principal ? '' : 'hidden';
      if (!dit.principal) return;
      geste = dit.principal.geste;
      if (mot !== dit.principal.mot) {
        mot = dit.principal.mot;
        principal.replaceChildren(...(dit.principal.icone ? [icone(dit.principal.icone)] : []), noeud('span', { texte: mot }));
      }
      eteindre(principal, dit.principal.eteint);
    },
    occuper: oui => element.setAttribute('aria-busy', String(oui)),
  };
}

const cleDe = ({ conversation, numero }) => `${conversation}/${numero}`;

/**
 * Les blocs des conversations de la page. `api(route, corps)` comme la page ; `notice` dit une erreur ; `quandFinie(conversation)` :
 * tout est lu, et Moodix va répondre de lui-même.
 */
export function lecturesDuChat({ api, notice = () => {}, quandFinie = () => {}, view = globalThis }) {
  // Une lecture montrée, par sa clé : `{conversation, numero, vue, bloc, rang, recu, occupee}` ; `rang` : le numéro de
  // l'événement qui a dit sa vue, `recu` : quand.
  const montrees = new Map();
  let colonnes = COLONNES,
    horloge = 0;

  const dire = une => une.bloc.dire(une.vue, colonnes);
  // La largeur du chat fait le nombre de carrés d'une rangée : la même pour tous les blocs.
  const tailles = view.ResizeObserver
    ? new view.ResizeObserver(mesures => {
        const largeur = mesures.at(-1).contentRect.width,
          la = Math.floor((largeur + ENTRE) / (CARRE + ENTRE));
        if (la < 1 || la === colonnes) return;
        colonnes = la;
        for (const une of montrees.values()) dire(une);
      })
    : null;

  /** Ce que le serveur dit d'une lecture montrée ; `rang` : celui de l'événement, null pour une réponse. */
  function apprendre(vue, rang = null) {
    const une = montrees.get(cleDe(vue));
    if (!une || typeof vue.etats !== 'string' || (rang !== null && rang <= une.rang)) return;
    const avant = une.vue.etat;
    Object.assign(une, { vue, recu: ++horloge, rang: rang ?? une.rang });
    une.bloc.element.hidden = false;
    dire(une);
    if (vue.etat === 'finie' && avant === 'en-cours') quandFinie(vue.conversation);
  }

  function montrer(conversation, { numero, total }) {
    const cle = cleDe({ conversation, numero });
    let une = montrees.get(cle);
    if (!une) {
      une = {
        conversation,
        numero,
        vue: { conversation, numero, etat: '', raison: '', attend: '', dossier: '', total, faits: 0, ecartes: 0, etats: '.'.repeat(total), ms: 0, resteMs: null },
        bloc: dessinerLeBloc(geste => agir(une, geste)),
        rang: -1,
        recu: 0,
        occupee: false,
      };
      montrees.set(cle, une);
      tailles?.observe(une.bloc.carres);
      dire(une);
    }
    return une.bloc.element;
  }

  /** Un bouton pressé. Une réponse arrivée après un événement plus récent ne le défait pas. */
  async function agir(une, geste) {
    if (une.occupee) return;
    une.occupee = true;
    une.bloc.occuper(true);
    // (Elle n'ouvre le modèle qu'en sortant d'une pause.)
    const suite = geste === 'reprendre' && une.vue.etat === 'en-cours' ? ['pause', 'reprendre'] : [geste];
    try {
      for (const un of suite) {
        const depart = horloge,
          { lecture } = await (await api(`lectures/${encodeURIComponent(une.conversation)}/${une.numero}/${un}`, {})).json();
        if (lecture && une.recu <= depart) apprendre(lecture);
      }
    } catch (erreur) {
      notice(erreur?.message ?? String(erreur));
    }
    une.occupee = false;
    une.bloc.occuper(false);
  }

  /** Celles de `conversation` relues au serveur, si la page en montre. */
  async function relire(conversation) {
    const siennes = () => [...montrees].filter(([, une]) => une.conversation === conversation);
    if (!conversation || !siennes().length) return;
    const depart = horloge;
    let lues;
    try {
      lues = (await (await api(`lectures?conversation=${encodeURIComponent(conversation)}`)).json())?.lectures;
    } catch {
      return;
    }
    if (!Array.isArray(lues)) return;
    const la = new Map(lues.map(vue => [cleDe(vue), vue]));
    for (const [cle, une] of siennes()) {
      if (une.recu > depart) continue;
      // Une conversation reprise d'un autre ordinateur : la lecture y est restée.
      if (la.has(cle)) apprendre(la.get(cle));
      else une.bloc.element.hidden = !une.vue.etat;
    }
  }
  const toutRelire = () => {
    for (const conversation of new Set([...montrees.values()].map(une => une.conversation))) void relire(conversation);
  };

  return {
    /** Le bloc de la lecture qu'un appel a lancée, d'après le résultat de cet appel ; null : elle n'a pas commencé. */
    deLAppel(conversation, resultat) {
      const commencee = lectureCommencee(resultat?.content);
      return commencee && montrer(conversation, commencee);
    },
    /** (Le fil) `vue`, pendant une réponse de sa conversation : son bloc si elle vient de commencer, sinon null. */
    neuve(vue) {
      if (!vue?.conversation || !Number.isInteger(vue.numero) || montrees.has(cleDe(vue))) return null;
      const element = montrer(vue.conversation, vue);
      apprendre(vue);
      return element;
    },
    relire,
    toutRelire,
    /** Le fil de la page, quand il est prêt. */
    brancher(fil) {
      fil.ecouter('lecture', (vue, rang) => vue && apprendre(vue, rang));
      // Des événements perdus, ou un autre serveur, qui recompte les siens.
      fil.ecouter('trou', () => {
        for (const une of montrees.values()) une.rang = -1;
        toutRelire();
      });
    },
  };
}
