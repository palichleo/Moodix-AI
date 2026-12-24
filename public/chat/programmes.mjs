/**
 * Les programmes que l'agent laisse tourner (un site ouvert, une longue conversion) : une bande au-dessus de la saisie, une
 * ligne chacun, avec de quoi l'arrêter ; et la question avant que Moodix se ferme, puisqu'ils s'arrêtent avec lui.
 *
 * Ils viennent du serveur (rust/ARCHITECTURE.md § 7) : l'événement `programme` du fil dit celui qui part, change ou finit ;
 * `GET /api/programmes?conversation=` les relit à l'ouverture d'une conversation et quand le fil revient. Ce qu'un programme
 * écrit est écrit par n'importe qui : du texte, et un lien seulement pour l'adresse que le serveur a reconnue (`adresse`).
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { eteindre, noeud } from '../composants/noeud.mjs';
import { demander } from '../composants/question.mjs';
import { signe } from '../composants/signe.mjs';
import { visible } from './demandes/mots.mjs';

/** L'outil qui lance une commande : une conversation où il n'a jamais servi n'a aucun programme. */
const OUTIL = 'shell';
const ARRETER = 'Arrêter ce programme',
  ARRET = 'Arrêt en cours…';
/** Dans la question, une commande plus longue finit par « … ». */
const COMMANDE_MAX = 300;
/** Avant de fermer, le serveur a ce temps pour dire ce qui tourne ; sans réponse, ce que la page en sait. */
const REPONSE = 3000;

/** Depuis quand il tourne : « 40 s », « 12 min », « 2 h 05 ». */
export function tempsDit(ms) {
  if (!Number.isFinite(ms)) return '';
  const secondes = Math.max(0, Math.floor(ms / 1000)),
    minutes = Math.floor(secondes / 60);
  if (secondes < 60) return `${secondes} s`;
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

const lignesDe = texte => String(texte ?? '').trim().split(/\r\n|\r|\n/).map(visible);
/** Une commande sur une ligne : la première, suivie de « … » s'il y en a d'autres. */
function surUneLigne(commande) {
  const [premiere, ...reste] = lignesDe(commande);
  return reste.length ? `${premiere.trimEnd()} …` : premiere;
}

/**
 * Ce que sa ligne dit : `commande` (`entiere` : toutes ses lignes), `lien` et son `dit` (l'adresse sans « http:// »), ou sa
 * dernière ligne, et depuis quand il tourne.
 */
export function ligneDuProgramme(vue, maintenant = Date.now()) {
  const lien = /^https?:\/\//i.test(vue.adresse ?? '') ? vue.adresse : '';
  return {
    commande: surUneLigne(vue.commande),
    entiere: lignesDe(vue.commande).join('\n'),
    lien,
    dit: visible(lien ? lien.replace(/^https?:\/\//i, '').replace(/^([^/?#]+)\/$/, '$1') : String(vue.derniere ?? '').trim()),
    temps: tempsDit(maintenant - Date.parse(vue.depuis)),
  };
}

/** La question avant de fermer ou de redémarrer Moodix, telle que `demander` la prend (`seul` : aucun geste ne l'amène) ; null quand rien ne tourne. */
export function questionDuDepart(programmes, { redemarrer = false, seul = false } = {}) {
  if (!programmes.length) return null;
  const quoi = redemarrer ? 'Redémarrer' : 'Fermer',
    commande = surUneLigne(programmes[0].commande),
    dite = commande.length > COMMANDE_MAX ? commande.slice(0, COMMANDE_MAX - 1) + '…' : commande;
  return [
    `${quoi} Moodix ?`,
    {
      mots:
        programmes.length > 1
          ? `${programmes.length} programmes tournent encore : ils s’arrêteront aussi.`
          : `« ${dite} » tourne encore : il s’arrêtera aussi.`,
      oui: quoi,
      non: 'Annuler',
      entree: !seul,
    },
  ];
}

/** Un texte coupé se lit en entier dans sa bulle ; `tout()` : ce qu'elle dit quand la ligne n'en montre qu'une partie. */
function bulleEntiere(element, tout = () => element.textContent) {
  element.addEventListener('pointerover', () => {
    if (element.scrollWidth > element.clientWidth + 1 || tout() !== element.textContent) element.dataset.tip = tout();
    else delete element.dataset.tip;
  });
}

/** La ligne dessinée ; `dire(vue, maintenant)` la met à jour, `occuper(oui)` : son arrêt est demandé. */
function dessinerLaLigne(arreter) {
  let entiere = '',
    lien = null;
  const nom = noeud('span', { classe: 'programme-nom coupe mono' }),
    dit = noeud('span', { classe: 'programme-dit coupe' }),
    temps = noeud('span', { classe: 'programme-temps' }),
    bouton = boutonIcone({ icone: 'carre', nom: ARRETER, classe: 'programme-arret', action: arreter }),
    element = noeud('div', { classe: 'programme', role: 'group' }, noeud('span', { classe: 'programme-signe' }, signe('en-cours')), nom, dit, temps, bouton);
  bulleEntiere(nom, () => entiere);
  bulleEntiere(dit);
  const ecrire = (ou, texte) => ou.textContent !== texte && (ou.textContent = texte);
  return {
    element,
    dire(vue, maintenant) {
      const ligne = ligneDuProgramme(vue, maintenant);
      entiere = ligne.entiere;
      ecrire(nom, ligne.commande);
      ecrire(temps, ligne.temps);
      element.setAttribute('aria-label', ligne.commande);
      // Le lien reste le même élément tant que l'adresse ne change pas : il peut être sous la souris.
      if (!ligne.lien) {
        lien = null;
        ecrire(dit, ligne.dit);
      } else if (lien?.getAttribute('href') !== ligne.lien) {
        lien = noeud('a', { href: ligne.lien, target: '_blank', rel: 'noopener noreferrer', texte: ligne.dit });
        dit.replaceChildren(lien);
      }
    },
    occuper: oui => eteindre(bouton, oui ? ARRET : ''),
  };
}

const EN_COURS = 'en-cours';
const cleDe = vue => `${vue.conversation}/${vue.numero}`;

/**
 * La bande (`racine`, au-dessus de la saisie). `api(route, corps, options)` comme la page ; `notice` dit une erreur ;
 * `saisir()` rend le clavier à la saisie ; `joint()` : le serveur répond ; `maintenant` et `chaque`, l'horloge.
 */
export function programmesDuChat({
  racine,
  api,
  notice = () => {},
  saisir = () => {},
  joint = () => true,
  maintenant = () => Date.now(),
  chaque = (faire, ms) => {
    const minuterie = setInterval(faire, ms);
    minuterie.unref?.();
    return () => clearInterval(minuterie);
  },
}) {
  // Ceux qui tournent, par leur clé : `{vue, rang, recu}` ; `rang` : le numéro de l'événement qui l'a dit, `recu` : quand.
  const vivants = new Map(),
    // Un programme fini ne repart pas : ce qu'on en apprend ensuite est en retard.
    finis = new Set(),
    enArret = new Set(),
    // Les conversations où l'agent a lancé une commande : les seules que l'on relit.
    agents = new Set(),
    // La dernière relecture demandée de chacune.
    relectures = new Map(),
    // Les lignes de la conversation montrée.
    lignes = new Map();
  let ici = null,
    lus = null,
    combien = 0,
    horloge = 0,
    arreterLHeure = null,
    demandee = null;
  racine.hidden = true;

  /** Ce que le serveur dit d'un programme ; `rang` : celui de l'événement, null pour une réponse. Vrai : quelque chose a changé. */
  function apprendre(vue, rang = null) {
    if (!vue?.conversation || !Number.isInteger(vue.numero)) return false;
    const cle = cleDe(vue),
      connu = vivants.get(cle);
    if (vue.etat !== EN_COURS) {
      finis.add(cle);
      return vivants.delete(cle);
    }
    if (finis.has(cle) || (connu && rang !== null && rang <= connu.rang)) return false;
    agents.add(vue.conversation);
    vivants.set(cle, { vue, rang: rang ?? connu?.rang ?? -1, recu: ++horloge });
    return true;
  }

  function peindre() {
    const siens = [...vivants].filter(([, { vue }]) => vue.conversation === ici).sort(([, un], [, autre]) => un.vue.numero - autre.vue.numero),
      la = new Set(siens.map(([cle]) => cle)),
      heure = maintenant();
    let clavier = false;
    for (const [cle, ligne] of lignes) {
      if (la.has(cle)) continue;
      clavier ||= ligne.element.contains(document.activeElement);
      ligne.element.remove();
      lignes.delete(cle);
    }
    for (const [rang, [cle, { vue }]] of siens.entries()) {
      let ligne = lignes.get(cle);
      if (!ligne) {
        ligne = dessinerLaLigne(() => arreter(cle));
        lignes.set(cle, ligne);
        racine.insertBefore(ligne.element, racine.children[rang] ?? null);
      }
      ligne.dire(vue, heure);
      ligne.occuper(enArret.has(cle));
    }
    racine.hidden = !siens.length;
    // La ligne où était le clavier est partie : la saisie, jamais le carré suivant, qu'une espace tapée presserait.
    if (clavier) saisir();
    if (siens.length) arreterLHeure ??= chaque(peindre, 1000);
    else {
      arreterLHeure?.();
      arreterLHeure = null;
    }
  }

  async function arreter(cle) {
    const connu = vivants.get(cle);
    if (!connu || enArret.has(cle)) return;
    const { conversation, numero } = connu.vue;
    enArret.add(cle);
    peindre();
    try {
      apprendre((await (await api(`programmes/${encodeURIComponent(conversation)}/${numero}/arreter`, {})).json())?.programme);
    } catch (erreur) {
      // (Fini pendant ce temps : c'est ce que vous vouliez.)
      if (vivants.has(cle)) notice(erreur?.message ?? String(erreur));
    }
    enArret.delete(cle);
    peindre();
  }

  /** Ceux de `conversation` relus au serveur, si l'agent y a travaillé. Un événement arrivé pendant ce temps est plus récent. */
  async function relire(conversation = ici) {
    if (!conversation || !agents.has(conversation)) return;
    const depart = horloge,
      relecture = {};
    relectures.set(conversation, relecture);
    let recus;
    try {
      recus = (await (await api(`programmes?conversation=${encodeURIComponent(conversation)}`)).json())?.programmes ?? [];
    } catch {
      return;
    }
    if (relectures.get(conversation) !== relecture) return;
    const la = new Set(recus.map(cleDe));
    for (const [cle, { vue, recu }] of vivants) if (vue.conversation === conversation && recu <= depart && !la.has(cle)) vivants.delete(cle);
    for (const vue of recus) if (vue.etat !== EN_COURS || !(vivants.get(cleDe(vue))?.recu > depart)) apprendre(vue);
    peindre();
  }

  /** Tous ceux qui tournent, toutes conversations comprises. */
  async function tous() {
    try {
      // (Le délai court pour tout, la clé de la page reprise comprise : jamais une fermeture qui attend sans fin.)
      const lus = await Promise.race([
        api('programmes').then(reponse => reponse.json()),
        new Promise((_, non) => setTimeout(non, REPONSE).unref?.()),
      ]);
      return (lus?.programmes ?? []).filter(vue => vue.etat === EN_COURS);
    } catch {
      return [...vivants.values()].map(({ vue }) => vue);
    }
  }

  return {
    /** La conversation montrée et ses messages : appelée à chaque changement de la page, elle ne relit qu'à son ouverture. */
    suivre(conversation, messages = []) {
      const change = conversation !== ici;
      let aRelire = change && agents.has(conversation);
      if (conversation && !agents.has(conversation) && (change || messages !== lus || messages.length !== combien)) {
        aRelire = messages.some(message => message?.tool_calls?.some?.(appel => appel?.function?.name === OUTIL));
        if (aRelire) agents.add(conversation);
      }
      ici = conversation;
      lus = messages;
      combien = messages.length;
      if (change) peindre();
      if (aRelire) void relire(conversation);
    },
    relire,
    /** La question du départ (fermer, redémarrer) est posée, ou va l'être. */
    questionOuverte: () => demandee !== null,
    /** Le fil de la page, quand il est prêt. */
    brancher(fil) {
      fil.ecouter('programme', (vue, rang) => apprendre(vue, rang) && vue.conversation === ici && peindre());
      // Des événements perdus, ou un autre serveur, qui recompte les siens : seul ce qu'il redit est sûr.
      fil.ecouter('trou', () => {
        for (const [cle, connu] of vivants) {
          if (connu.vue.conversation === ici) connu.rang = -1;
          else vivants.delete(cle);
        }
        void relire();
      });
    },
    /**
     * Moodix va se fermer, ou redémarrer (`redemarrer`) : faux s'il doit rester ouvert. Rien ne tourne : vrai, sans question.
     * `acceptes` : ceux dont l'arrêt a déjà été accepté ; `seul` : Moodix le demande de lui-même, sans geste. Déjà posée, un
     * second clic ne la repose pas ; Moodix, lui, attend sa réponse.
     */
    async laisserPartir({ redemarrer = false, acceptes = new Set(), seul = false } = {}) {
      while (demandee) {
        if (!seul) return false;
        await demandee;
      }
      if (!joint()) return true;
      let finir;
      demandee = new Promise(suite => (finir = suite));
      try {
        const tournent = await tous();
        if (tournent.every(vue => acceptes.has(cleDe(vue)))) return true;
        const oui = await demander(...questionDuDepart(tournent, { redemarrer, seul }));
        if (oui) for (const vue of tournent) acceptes.add(cleDe(vue));
        return oui;
      } finally {
        demandee = null;
        finir();
      }
    },
  };
}
