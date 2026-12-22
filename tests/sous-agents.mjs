/**
 * Les sous-agents à l'écran (21/12 ; maquettes MdSousAgents, MdSousAgentMsg, MdSousAgentConv) : leurs blocs et leurs
 * états (public/sous-agents.mjs), le message « EXPÉDITEUR → DESTINATAIRE » (public/message-agent.mjs), la vue d'un
 * sous-agent dans l'onglet de la conversation principale (public/vue-sous-agent.mjs), et le fil du tour qui les annonce
 * (public/tours.mjs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  ARRETE_PAR_VOUS,
  COUPE,
  argumentsDuSousAgent,
  blocDeSousAgent,
  estUnSousAgent,
  etatDuSousAgent,
  lireLeRapport,
  registreDesSousAgents,
} from '../public/sous-agents.mjs';
import { MOODIX, messageDAgent, messageDit } from '../public/message-agent.mjs';
import { DEBUT, FINI, MEME_MODELE, SAISIE, TEXTE_SEUL, consigneDe, vueSousAgent } from '../public/vue-sous-agent.mjs';
import { reprendreLeTour } from '../public/tours.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, {
      tag,
      className,
      textContent: text,
      children: [],
      attributes: {},
      hidden: false,
      disabled: false,
    });
    Object.assign(this, {
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      scrollWidth: 0,
      clientWidth: 0,
      title: '',
      type: '',
    });
    Object.assign(this, { dataset: {}, listeners: {}, onclick: null, id: '', placeholder: '', parentNode: null });
  }
  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  get classList() {
    const self = this;
    return {
      add: name => (self.className = [...new Set([...self.className.split(/\s+/).filter(Boolean), name])].join(' ')),
      remove: name =>
        (self.className = self.className
          .split(/\s+/)
          .filter(n => n && n !== name)
          .join(' ')),
      contains: name => self.className.split(/\s+/).includes(name),
    };
  }
  append(...items) {
    for (const item of items) item.parentNode = this;
    this.children.push(...items);
  }
  replaceChildren(...items) {
    for (const item of items) item.parentNode = this;
    this.children = items;
  }
  remove() {}
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  /** Par balise seulement (la zone des accords cherche ses boutons). */
  querySelectorAll(balise) {
    const vus = [];
    const visiter = element => {
      for (const enfant of element.children ?? []) {
        if (enfant.tag === balise) vus.push(enfant);
        visiter(enfant);
      }
    };
    visiter(this);
    return vus;
  }
}
const node = (tag, className = '', text = '') => new Element(tag, className, text);
const icon = name => node('svg', `icone-${name}`);
const tous = (racine, classe) => {
  const vus = [];
  const visiter = element => {
    for (const enfant of element.children ?? []) {
      if (enfant.classList?.contains(classe)) vus.push(enfant);
      visiter(enfant);
    }
  };
  visiter(racine);
  return vus;
};
const texteDe = element => [element.textContent, ...(element.children ?? []).map(texteDe)].join(' ');
/** Une réponse de Moodix comme app.js la donne : `placer` pose un bloc là où elle en est. */
const reponse = () => {
  const article = node('article', 'message assistant');
  return { article, body: node('div', 'message-body'), placer: bloc => article.append(bloc) };
};
/** Le fil des événements : `dire(genre, evenement)` les donne aux écouteurs, comme fil.mjs. */
function faux_fil() {
  const ecouteurs = {};
  return {
    ecouter(genre, ecouteur) {
      (ecouteurs[genre] ??= []).push(ecouteur);
      return () => (ecouteurs[genre] = ecouteurs[genre].filter(e => e !== ecouteur));
    },
    dire(genre, evenement) {
      for (const ecouteur of ecouteurs[genre] ?? []) ecouteur(evenement);
    },
  };
}
const appelTask = (id, description, extra = {}) => ({
  id,
  type: 'function',
  function: {
    name: 'task',
    arguments: JSON.stringify({
      description,
      prompt: `Consigne de ${description}`,
      subagent_type: 'general',
      ...extra,
    }),
  },
});
const rapport = (conversation, etat, texte, messages = []) =>
  `<task id="${conversation}" state="${etat}">\n` +
  (messages.length ? `<task_messages>\n${messages.join('\n\n')}\n</task_messages>\n` : '') +
  (etat === 'completed' ? `<task_result>\n${texte}\n</task_result>\n` : `<task_error>\n${texte}\n</task_error>\n`) +
  '</task>';

test('chaque état du sous-agent : ce que son bloc montre, et sa bulle', () => {
  const tour = (etat, extra = {}) => ({ id: 't', etat, ...extra });
  // Il travaille, quel que soit ce qu'il fait.
  for (const etat of ['recu', 'contexte', 'modele', 'outil', 'effet'])
    assert.deepEqual(etatDuSousAgent({ tour: tour(etat) }), { etat: 'travaille', bulle: 'Travaille' }, etat);
  // Il attend son tour derrière une autre réponse : gris clair, rien à droite, la bulle le dit.
  assert.deepEqual(etatDuSousAgent({ tour: tour('contexte', { etape: { genre: 'attend', resume: 'son tour' } }) }), {
    etat: 'son-tour',
    bulle: 'En attente de son tour',
  });
  assert.deepEqual(
    etatDuSousAgent({ tour: tour('effet', { etape: { genre: 'attend', resume: 'la fin de la création' } }) }),
    {
      etat: 'son-tour',
      bulle: 'En attente de la fin de la création',
    },
  );
  // Il attend votre accord : la conversation principale pose la demande à son nom.
  assert.deepEqual(etatDuSousAgent({ tour: tour('outil'), accord: true }), {
    etat: 'accord',
    bulle: 'Attend votre accord',
  });
  // Fini, arrêté (par vous ou avec la réponse principale), en échec : comme le fil le dit à sa fin.
  // Sa demande vous est posée : son étape le dit elle-même.
  assert.equal(etatDuSousAgent({ tour: tour('effet', { etape: { genre: 'attend', resume: 'npm test', accord: true } }) }).etat, 'accord');
  assert.deepEqual(etatDuSousAgent({ tour: tour('fini') }), { etat: 'fini', bulle: 'Terminé' });
  assert.deepEqual(etatDuSousAgent({ tour: tour('interrompu') }), { etat: 'arrete', bulle: 'Arrêté' });
  assert.deepEqual(etatDuSousAgent({ tour: tour('echec', { fin: { erreur: 'Le modèle ne répond plus.' } }) }), {
    etat: 'echec',
    bulle: 'Échec · Le modèle ne répond plus.',
  });
  // Relu dans le résultat de son appel (une conversation rouverte).
  assert.equal(etatDuSousAgent({ rapport: lireLeRapport(rapport('c1', 'completed', 'Tout passe.')) }).etat, 'fini');
  assert.deepEqual(etatDuSousAgent({ rapport: lireLeRapport(rapport('c1', 'error', ARRETE_PAR_VOUS)) }), {
    etat: 'arrete',
    bulle: 'Arrêté',
  });
  assert.deepEqual(etatDuSousAgent({ rapport: lireLeRapport(rapport('c1', 'error', COUPE)) }), {
    etat: 'interrompu',
    bulle: 'Interrompu',
  });
  assert.deepEqual(etatDuSousAgent({ rapport: lireLeRapport(rapport('c1', 'error', 'Outil inconnu.')) }), {
    etat: 'echec',
    bulle: 'Échec · Outil inconnu.',
  });
  // Ni tour ni rapport : il vient d'être lancé (la réponse tourne), sinon un redémarrage l'a interrompu (rouge).
  assert.equal(etatDuSousAgent({ vivante: true }).etat, 'travaille');
  assert.deepEqual(etatDuSousAgent({}), { etat: 'interrompu', bulle: 'Interrompu' });
  // Le rapport l'emporte sur un tour d'avant ; une erreur longue est coupée dans la bulle.
  assert.equal(
    etatDuSousAgent({ tour: tour('modele'), rapport: lireLeRapport(rapport('c1', 'completed', 'ok')) }).etat,
    'fini',
  );
  assert.ok(etatDuSousAgent({ tour: tour('echec', { fin: { erreur: 'x'.repeat(500) } }) }).bulle.length < 215);
});

test('le bloc : son logo, son nom coupé avec sa bulle, son état à droite ; un clic ouvre sa vue', () => {
  let ouvert = 0;
  const bloc = blocDeSousAgent({ node, icon, nom: 'Performances de la grille des Archives', ouvrir: () => ouvert++ });
  bloc.dire({ etat: 'son-tour', bulle: 'En attente de son tour' });
  assert.equal(bloc.element.tag, 'button');
  assert.equal(bloc.element.getAttribute('aria-label'), 'Ouvrir le sous-agent Performances de la grille des Archives');
  assert.equal(bloc.element.dataset.etat, 'son-tour');
  assert.equal(bloc.element.dataset.tip, 'En attente de son tour');
  const [logo, nom, etat] = bloc.element.children;
  assert.equal(logo.children[0].className, 'icone-sous-agent');
  assert.equal(etat.getAttribute('aria-label'), 'En attente de son tour');
  // Coupé : le nom entier dans sa bulle (wholeWhenCut), seulement alors.
  Object.assign(nom, { scrollWidth: 300, clientWidth: 120 });
  nom.listeners.pointerover[0]();
  assert.equal(nom.dataset.tip, 'Performances de la grille des Archives');
  Object.assign(nom, { scrollWidth: 100, clientWidth: 120 });
  nom.listeners.pointerover[0]();
  assert.equal(nom.dataset.tip, undefined);
  bloc.element.onclick();
  assert.equal(ouvert, 1);
});

for (const nombre of [1, 4, 8])
  test(`${nombre} sous-agent(s) d'une même réponse : un bloc chacun, les uns sous les autres, dans un seul groupe`, () => {
    const fil = faux_fil();
    const ouverts = [];
    const registre = registreDesSousAgents({ node, icon, fil, ouvrir: fiche => ouverts.push(fiche.conversationId) });
    const vue = reponse();
    for (let rang = 0; rang < nombre; rang++)
      registre.annonce({
        view: vue,
        talkId: 'principale',
        evenement: {
          quoi: 'sous-agent',
          appel: `a${rang}`,
          conversation: `c${rang}`,
          nom: `Tâche ${rang + 1}`,
          genre: 'explore',
        },
      });
    const groupes = tous(vue.article, 'sous-agents');
    assert.equal(groupes.length, 1);
    assert.equal(groupes[0].getAttribute('role'), 'group');
    const blocs = tous(vue.article, 'sous-agent');
    assert.equal(blocs.length, nombre);
    assert.deepEqual(
      blocs.map(bloc => bloc.children[1].textContent),
      Array.from({ length: nombre }, (_, rang) => `Tâche ${rang + 1}`),
    );
    // Lancés pendant la réponse : ils travaillent.
    assert.ok(blocs.every(bloc => bloc.dataset.etat === 'travaille'));
    blocs.at(-1).onclick();
    assert.deepEqual(ouverts, [`c${nombre - 1}`]);
  });

test('le fil change l’état de chaque bloc : son tour, l’accord à son nom, fini, échec, arrêté', () => {
  const fil = faux_fil();
  const registre = registreDesSousAgents({ node, icon, fil });
  const vue = reponse();
  for (const [appel, conversation, nom] of [
    ['a1', 'c1', 'Tests des exports'],
    ['a2', 'c2', 'Traductions allemandes'],
    ['a3', 'c3', 'Changelog 2.4'],
  ])
    registre.annonce({ view: vue, talkId: 'p', evenement: { appel, conversation, nom, genre: 'general' } });
  const [b1, b2, b3] = tous(vue.article, 'sous-agent');
  fil.dire('tour', {
    quoi: 'etat',
    conversationId: 'c2',
    etat: 'contexte',
    tour: { etape: { genre: 'attend', resume: 'son tour' } },
  });
  assert.equal(b2.dataset.etat, 'son-tour');
  // La conversation principale demande un accord au nom de « Tests des exports » : son bloc seul passe en jaune.
  fil.dire('tour', {
    quoi: 'etat',
    conversationId: 'p',
    etat: 'attente',
    tour: { attente: { kind: 'accord', qui: 'Tests des exports' } },
  });
  assert.equal(b1.dataset.etat, 'accord');
  assert.equal(b3.dataset.etat, 'travaille');
  // Répondu : il travaille de nouveau.
  fil.dire('tour', { quoi: 'etat', conversationId: 'p', etat: 'effet', tour: {} });
  assert.equal(b1.dataset.etat, 'travaille');
  fil.dire('tour', { quoi: 'etat', conversationId: 'c2', etat: 'fini', tour: {} });
  fil.dire('tour', { quoi: 'etat', conversationId: 'c3', etat: 'echec', tour: { fin: { erreur: 'Plus de place.' } } });
  fil.dire('tour', { quoi: 'etat', conversationId: 'c1', etat: 'interrompu', tour: {} });
  assert.deepEqual(
    [b1, b2, b3].map(bloc => bloc.dataset.etat),
    ['arrete', 'fini', 'echec'],
  );
  assert.equal(b3.dataset.tip, 'Échec · Plus de place.');
  assert.equal(b1.dataset.tip, 'Arrêté');
});

test('le message d’un sous-agent, dans les deux sens : « NOM → MOODIX » et « MOODIX → NOM »', () => {
  const vers = messageDAgent({
    node,
    icon,
    de: { nom: 'Performances de la grille' },
    vers: MOODIX,
    texte: 'Je la virtualise.',
  });
  assert.equal(vers.getAttribute('role'), 'note');
  assert.equal(vers.getAttribute('aria-label'), 'PERFORMANCES DE LA GRILLE à MOODIX');
  const [tete, corps] = vers.children;
  const [de, fleche, a] = tete.children;
  // Le logo du sous-agent devant son nom, l'anneau de Moodix devant le sien, la flèche entre eux.
  assert.equal(de.children[0].className, 'message-agent-logo');
  assert.equal(de.children[1].textContent, 'Performances de la grille');
  assert.equal(fleche.children[0].className, 'icone-vers');
  assert.equal(a.children[0].className, 'message-agent-moodix');
  assert.equal(a.children[1].textContent, 'Moodix');
  assert.equal(corps.className, 'message-agent-texte');
  assert.equal(corps.textContent, 'Je la virtualise.');
  // L'autre sens, mis en forme par la page quand elle le donne.
  const consigne = messageDAgent({
    node,
    icon,
    de: MOODIX,
    vers: { nom: 'Tests des exports' },
    texte: 'Lance les tests.',
    rendre: (cible, texte) => (cible.textContent = `<p>${texte}</p>`),
  });
  assert.equal(messageDit(MOODIX, { nom: 'Tests des exports' }), 'MOODIX à TESTS DES EXPORTS');
  assert.equal(consigne.getAttribute('aria-label'), 'MOODIX à TESTS DES EXPORTS');
  assert.equal(consigne.children[0].children[0].children[0].className, 'message-agent-moodix');
  assert.equal(consigne.children[1].textContent, '<p>Lance les tests.</p>');
});

test('un texte long défile dans son cadre, un nom long est coupé ; aucun texte sous 12 px', async () => {
  const feuille = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const regle = selecteur =>
    feuille.match(new RegExp(`\\n${selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`))?.[0] ?? '';
  assert.match(regle('.message-agent-texte'), /max-height: \d+px;/);
  assert.match(regle('.message-agent-texte'), /overflow-y: auto;/);
  for (const nom of ['.message-agent-nom', '.sous-agent-nom', '.sous-agent-barre-nom']) {
    assert.match(regle(nom), /overflow: hidden;/, nom);
    assert.match(regle(nom), /text-overflow: ellipsis;/, nom);
    assert.match(regle(nom), /white-space: nowrap;/, nom);
  }
  // Les messages de sa vue ont le dessin de ceux de la conversation.
  assert.ok(feuille.includes(':is(#messages, #fil-sous-agent) .command-block {'));
  assert.ok(feuille.includes(".chat-panel[data-vue='sous-agent'] :is(.chat-chapters, .chat-plan) {"));
  const section = feuille.slice(feuille.indexOf('les sous-agents (21/12)'));
  const petites = [...section.matchAll(/font(?:-size)?:\s*(?:\d+ )?([\d.]+)px/g)].filter(
    ([, taille]) => Number(taille) < 12,
  );
  assert.deepEqual(
    petites.map(([vu]) => vu),
    [],
  );
});

test('le résultat d’un appel task, relu avec et sans les messages écrits en route', () => {
  const sans = lireLeRapport(rapport('c-1', 'completed', 'Les quatre exports passent.'));
  assert.deepEqual(sans, {
    conversationId: 'c-1',
    fini: true,
    arrete: false,
    erreur: '',
    resultat: 'Les quatre exports passent.',
    messages: '',
  });
  const avec = lireLeRapport(
    rapport('c-2', 'completed', 'Rapport.\n\nDeux lignes.', ['Je commence par AVIF.', 'Grid.tsx seulement.']),
  );
  assert.equal(avec.messages, 'Je commence par AVIF.\n\nGrid.tsx seulement.');
  assert.equal(avec.resultat, 'Rapport.\n\nDeux lignes.');
  const echec = lireLeRapport(rapport('c-3', 'error', 'Le modèle ne répond plus.', ['En route.']));
  assert.deepEqual(
    [echec.fini, echec.arrete, echec.erreur, echec.messages],
    [false, false, 'Le modèle ne répond plus.', 'En route.'],
  );
  assert.equal(lireLeRapport(rapport('c-4', 'error', ARRETE_PAR_VOUS)).arrete, true);
  // Un rapport coupé à la taille des résultats : lu jusqu'au bout.
  assert.equal(
    lireLeRapport('<task id="c-5" state="completed">\n<task_result>\nDébut du rap').resultat,
    'Début du rap',
  );
  // Ce qui n'en est pas un (un appel resté sans résultat, refermé par la page) : rien.
  assert.equal(lireLeRapport('{"status":"cancelled","unanswered":true}'), null);
  // Jamais parti (un appel répété, un lancement refusé) : en échec, avec sa raison.
  assert.deepEqual(etatDuSousAgent({ rapport: lireLeRapport('Error: This subagent could not start: Plein.') }), {
    etat: 'echec',
    bulle: 'Échec · This subagent could not start: Plein.',
  });
  assert.equal(lireLeRapport(undefined), null);
  // Ses arguments : la description est son nom.
  const appel = appelTask('a', '  Tests des exports ', { task_id: 'c-1' });
  assert.equal(estUnSousAgent(appel), true);
  assert.equal(estUnSousAgent({ function: { name: 'shell' } }), false);
  assert.deepEqual(argumentsDuSousAgent(appel), {
    nom: 'Tests des exports',
    genre: 'general',
    consigne: 'Consigne de   Tests des exports',
    reprend: 'c-1',
  });
  assert.equal(argumentsDuSousAgent({ function: { name: 'task', arguments: '{' } }).nom, 'Sous-agent');
});

test('une réponse relue : ses blocs d’après les résultats, puis les messages écrits en route ; GET /api/sous-agents les remet en route', async () => {
  const fil = faux_fil();
  const lus = [];
  const api = async chemin => {
    lus.push(chemin);
    return {
      json: async () => ({ sousAgents: [{ conversationId: 'c3', appel: 'a3', tour: { id: 't3', etat: 'modele' } }] }),
    };
  };
  const registre = registreDesSousAgents({ node, icon, fil, api });
  const vue = reponse();
  registre.depuisLesAppels({
    view: vue,
    talkId: 'p',
    appels: [
      {
        appel: appelTask('a1', 'Tests des exports'),
        resultat: { role: 'tool', tool_call_id: 'a1', content: rapport('c1', 'completed', 'ok', ['AVIF manque.']) },
      },
      {
        appel: appelTask('a2', 'Changelog'),
        resultat: { role: 'tool', tool_call_id: 'a2', content: rapport('c2', 'error', 'Panne.') },
      },
      {
        appel: appelTask('a3', 'Grille'),
        resultat: { role: 'tool', tool_call_id: 'a3', content: '{"status":"cancelled","unanswered":true}' },
      },
    ],
  });
  const blocs = tous(vue.article, 'sous-agent');
  assert.deepEqual(
    blocs.map(bloc => bloc.dataset.etat),
    ['fini', 'echec', 'interrompu'],
  );
  // Ce qu'ils ont écrit en route : sous leurs blocs, « NOM → MOODIX ».
  const [message] = tous(vue.article, 'message-agent');
  assert.equal(message.getAttribute('aria-label'), 'TESTS DES EXPORTS à MOODIX');
  assert.ok(vue.article.children.indexOf(message) > vue.article.children.indexOf(tous(vue.article, 'sous-agents')[0]));
  // La page rechargée pendant qu'il travaille : son tour relu, son bloc tourne, et le fil le suit ensuite.
  await registre.relire('p');
  assert.deepEqual(lus, ['sous-agents?conversation=p']);
  assert.equal(blocs[2].dataset.etat, 'travaille');
  assert.equal(registre.de('c3').appel, 'a3');
  fil.dire('tour', { quoi: 'etat', conversationId: 'c3', etat: 'fini', tour: {} });
  assert.equal(blocs[2].dataset.etat, 'fini');
});

test('un message d’un sous-agent pendant son travail : aussitôt sous ses blocs ; le bloc suivant ouvre un nouveau groupe', () => {
  const registre = registreDesSousAgents({ node, icon });
  const vue = reponse();
  registre.annonce({
    view: vue,
    talkId: 'p',
    evenement: { appel: 'a1', conversation: 'c1', nom: 'Grille', genre: 'general' },
  });
  const message = registre.message({
    view: vue,
    evenement: { quoi: 'message-du-sous-agent', qui: 'Grille', conversation: 'c1', texte: 'Je la virtualise.' },
  });
  assert.equal(message.getAttribute('aria-label'), 'GRILLE à MOODIX');
  assert.equal(vue.article.children.at(-1), message);
  // Un message vide n'est pas montré.
  assert.equal(registre.message({ view: vue, evenement: { qui: 'Grille', texte: '  ' } }), null);
  registre.annonce({
    view: vue,
    talkId: 'p',
    evenement: { appel: 'a2', conversation: 'c2', nom: 'Suite', genre: 'general' },
  });
  assert.equal(tous(vue.article, 'sous-agents').length, 2);
});

/** La vue d'un sous-agent, avec ce que la page lui donne. */
function laVue({ messages = [], vivant = null, api = async () => ({ json: async () => ({}) }) } = {}) {
  const racine = node('div', 'vue-sous-agent'),
    principal = node('div', 'messages'),
    zone = node('main', 'chat-area'),
    panneau = node('div', 'chat-panel');
  const saisie = {
    prompt: node('textarea'),
    modele: node('button'),
    joindre: node('button'),
    arret: node('button'),
    envoi: node('button'),
    vides: [],
  };
  saisie.prompt.placeholder = 'Écrivez à Moodix…';
  saisie.joindre.dataset.tip = 'Joindre une image';
  saisie.vider = texte => saisie.vides.push(texte);
  const dits = [],
    suivis = [],
    enAttente = [];
  let changes = 0;
  const vue = vueSousAgent({
    racine,
    principal,
    zone,
    panneau,
    node,
    icon,
    api,
    notice: texte => dits.push(texte),
    saisie,
    quandChange: () => changes++,
    ui: {
      reponse: (hote, parent, nom) => {
        const vue = reponse();
        vue.nom = nom;
        vue.steps = { finir: (...dit) => (vue.etapes = dit) };
        if (!parent) hote.append(vue.article);
        return vue;
      },
      utilisateur: (texte, hote) => hote.append(node('article', 'message user', texte)),
      texte: (cible, texte) => (cible.textContent = texte),
      lire: async () => messages,
      tourVivant: async () => vivant,
      // Suivi jusqu'à la fin de son tour (reprendreLeTour), qui ne vient pas ici.
      suivre: args => {
        suivis.push(args);
        return new Promise(() => {});
      },
      enAttente: arrivee => enAttente.push(arrivee),
      corps: () => ({ project: 'inbox' }),
    },
  });
  return { vue, racine, principal, zone, panneau, saisie, dits, suivis, enAttente, changes: () => changes };
}
const attendre = () => new Promise(fin => setTimeout(fin, 0));

test('un clic sur un bloc ouvre la vue du sous-agent dans l’onglet de la principale ; Échap ramène là où vous étiez', async () => {
  const messages = [
    { role: 'user', content: `${DEBUT}Vérifie les exports.` },
    { role: 'assistant', content: 'Je lance les tests.', etapes: [{ genre: 'pense' }] },
    { role: 'user', content: 'Ajoute aussi AVIF.' },
  ];
  const v = laVue({ messages, vivant: { id: 't9', etat: 'modele' } });
  const registre = registreDesSousAgents({ node, icon, ouvrir: fiche => v.vue.ouvrir(fiche) });
  const reponseP = reponse();
  registre.annonce({
    view: reponseP,
    talkId: 'p',
    evenement: { appel: 'a1', conversation: 'c1', nom: 'Tests des exports', genre: 'general' },
  });
  v.zone.scrollTop = 840;
  assert.equal(v.racine.hidden, true);
  tous(reponseP.article, 'sous-agent')[0].onclick();
  assert.equal(v.vue.ouverte(), true);
  assert.equal(v.vue.conversation(), 'c1');
  assert.equal(v.vue.principale(), 'p');
  assert.equal(v.racine.hidden, false);
  assert.equal(v.principal.hidden, true);
  assert.equal(v.panneau.dataset.vue, 'sous-agent');
  // La barre : « ← Conversation principale › logo · nom ».
  const { barre, retour, nomDit, fil } = v.vue.elements;
  assert.equal(retour.getAttribute('aria-label'), 'Revenir à la conversation principale');
  assert.match(texteDe(retour), /Conversation principale/);
  assert.equal(nomDit.textContent, 'Tests des exports');
  assert.equal(barre.children.length, 3);
  // La saisie lui écrit ; le modèle et « Joindre » grisés avec leur raison.
  assert.equal(v.saisie.prompt.placeholder, SAISIE);
  assert.equal(v.saisie.modele.disabled, true);
  assert.equal(v.saisie.modele.dataset.tip, MEME_MODELE);
  assert.equal(v.saisie.joindre.disabled, true);
  assert.equal(v.saisie.joindre.dataset.tip, TEXTE_SEUL);
  await attendre();
  await attendre();
  // Sa conversation : la consigne de Moodix (« MOODIX → NOM »), sa réponse à son nom, votre message ; son tour suivi.
  const [consigne, sienne, votre] = fil.children;
  assert.equal(consigne.getAttribute('aria-label'), 'MOODIX à TESTS DES EXPORTS');
  assert.equal(consigne.children[1].textContent, 'Vérifie les exports.');
  assert.equal(sienne.className, 'message assistant');
  assert.equal(votre.textContent, 'Ajoute aussi AVIF.');
  assert.equal(v.suivis.length, 1);
  assert.equal(v.suivis[0].conversationId, 'c1');
  assert.equal(v.suivis[0].hote, fil);
  // Votre message est le dernier : la suite commence une réponse neuve.
  assert.equal(v.suivis[0].vue, null);
  // Échap : la conversation principale revient, à sa place ; le suivi du sous-agent cesse sans l'arrêter.
  v.zone.scrollTop = 0;
  let empeche = false;
  assert.equal(v.vue.touche({ key: 'Escape', defaultPrevented: false, preventDefault: () => (empeche = true) }), true);
  assert.equal(empeche, true);
  assert.equal(v.vue.ouverte(), false);
  assert.equal(v.racine.hidden, true);
  assert.equal(v.principal.hidden, false);
  assert.equal(v.zone.scrollTop, 840);
  assert.equal(v.panneau.dataset.vue, undefined);
  assert.equal(v.suivis[0].quitter.aborted, true);
  assert.equal(v.saisie.prompt.placeholder, 'Écrivez à Moodix…');
  assert.equal(v.saisie.joindre.dataset.tip, 'Joindre une image');
  // Fermée : Échap ne la concerne plus.
  assert.equal(v.vue.touche({ key: 'Escape', preventDefault() {} }), false);
});

test('« ← Conversation principale » ramène aussi ; une autre conversation montrée ferme la vue sans y revenir', async () => {
  const v = laVue();
  v.zone.scrollTop = 300;
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p', consigne: 'Regarde la grille.' });
  assert.equal(v.vue.elements.fil.children[0].getAttribute('aria-label'), 'MOODIX à GRILLE');
  v.vue.elements.retour.onclick();
  assert.equal(v.vue.ouverte(), false);
  assert.equal(v.zone.scrollTop, 300);
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p' });
  v.vue.suivre('p');
  assert.equal(v.vue.ouverte(), true);
  v.zone.scrollTop = 55;
  v.vue.suivre('autre');
  assert.equal(v.vue.ouverte(), false);
  assert.equal(v.zone.scrollTop, 55);
  // Sans conversation connue, rien ne s'ouvre.
  assert.equal(v.vue.ouvrir({ nom: 'Sans' }), false);
  await attendre();
});

test('écrire à un sous-agent : il travaille, le message attend dans sa boîte ; il a fini, la phrase du serveur est dite', async () => {
  const envoyes = [];
  let fini = false;
  const api = async (chemin, corps) => {
    envoyes.push([chemin, corps]);
    if (fini) throw Object.assign(new Error(FINI), { status: 409 });
    return { json: async () => ({ enAttente: { id: 'm1', conversationId: 'c1', message: corps.message } }) };
  };
  const v = laVue({ api });
  assert.equal(await v.vue.envoyer('rien'), false);
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p' });
  assert.equal(await v.vue.envoyer('  Ajoute AVIF.  '), true);
  assert.deepEqual(envoyes[0], [
    'tours',
    { project: 'inbox', conversationId: 'c1', message: { role: 'user', content: 'Ajoute AVIF.' }, instructions: '' },
  ]);
  assert.deepEqual(v.saisie.vides, ['Ajoute AVIF.']);
  assert.deepEqual(
    v.enAttente.map(a => a.id),
    ['m1'],
  );
  fini = true;
  assert.equal(await v.vue.envoyer('Et WebP ?'), true);
  assert.deepEqual(v.dits, [
    'Ce sous-agent a fini. Écrivez à la conversation principale : Moodix AI peut le reprendre.',
  ]);
  // Refusé : le texte reste dans la saisie.
  assert.deepEqual(v.saisie.vides, ['Ajoute AVIF.']);
});

test('« Interrompre » dans sa vue n’arrête que lui, et seulement quand son tour tourne', async () => {
  const envoyes = [];
  const api = async chemin => {
    envoyes.push(chemin);
    return { json: async () => ({}) };
  };
  const v = laVue({ api, vivant: { id: 't7', etat: 'outil' } });
  // La vue fermée : « Interrompre » est celui de la conversation principale.
  assert.equal(v.vue.arreter(), false);
  v.vue.ouvrir({ conversationId: 'c1', nom: 'Grille', principale: 'p' });
  await attendre();
  await attendre();
  // Il travaille : « Arrêter le sous-agent » à la place de la flèche.
  assert.equal(v.saisie.arret.hidden, false);
  assert.equal(v.saisie.arret.getAttribute('aria-label'), 'Arrêter le sous-agent');
  assert.equal(v.saisie.envoi.hidden, true);
  assert.equal(v.vue.arreter(), true);
  assert.deepEqual(envoyes, ['tours/t7/arreter']);
  // Un sous-agent qui a fini : rien à arrêter d'ici, et jamais la conversation principale.
  const w = laVue({ api });
  w.vue.ouvrir({ conversationId: 'c2', nom: 'Fini', principale: 'p' });
  await attendre();
  await attendre();
  assert.equal(w.saisie.arret.hidden, true);
  assert.equal(w.saisie.envoi.hidden, false);
  assert.equal(w.vue.arreter(), true);
  assert.deepEqual(envoyes, ['tours/t7/arreter']);
});

test('la consigne se reconnaît à son début ; vos messages au sous-agent n’en sont pas', () => {
  assert.equal(consigneDe(`${DEBUT}Vérifie.`), 'Vérifie.');
  assert.equal(consigneDe('Vérifie.'), null);
  assert.equal(consigneDe(undefined), null);
});

test('le fil du tour principal annonce ses sous-agents et leurs messages ; une vue fermée cesse de suivre sans arrêter', async () => {
  const fil = faux_fil();
  const vus = [],
    envoyes = [];
  let relu = 0;
  const vue = { steps: null, side: null, thought: null, body: node('div'), note: node('div') };
  const ui = {
    assistantMessage: () => vue,
    renderText: () => {},
    scrollToBottom: () => {},
    accord: () => {},
    plan: () => {},
    sousAgent: args => vus.push(['bloc', args.talkId, args.evenement.nom]),
    messageDuSousAgent: args => vus.push(['message', args.talkId, args.evenement.texte]),
  };
  const api = async chemin => {
    envoyes.push(chemin);
    return { json: async () => ({ etat: 'effet' }) };
  };
  const quitter = new AbortController();
  const fin = reprendreLeTour({
    api,
    fil,
    ui,
    conversationId: 'p',
    tour: { id: 't1', etat: 'effet', texte: '', raisonnement: '' },
    quitter: quitter.signal,
    relire: async () => relu++,
    debut: () => {},
    fin: () => {},
  });
  fil.dire('tour', {
    id: 't1',
    conversationId: 'p',
    quoi: 'sous-agent',
    appel: 'a1',
    conversation: 'c1',
    nom: 'Grille',
    genre: 'general',
  });
  fil.dire('tour', {
    id: 't1',
    conversationId: 'p',
    quoi: 'message-du-sous-agent',
    qui: 'Grille',
    conversation: 'c1',
    texte: 'En route.',
  });
  assert.deepEqual(vus, [
    ['bloc', 'p', 'Grille'],
    ['message', 'p', 'En route.'],
  ]);
  quitter.abort();
  assert.equal(await fin, true);
  assert.equal(relu, 0);
  assert.ok(!envoyes.some(chemin => chemin.endsWith('/arreter')));
});

test('la zone des accords, la vue d’un sous-agent ouverte : seulement les demandes faites à son nom', async () => {
  const { zoneDAccord } = await import('../public/accords.mjs');
  const racine = node('div');
  let vue = '';
  // Comme app.js : la conversation montrée, et dans la vue d'un sous-agent, son nom (ou « Continuer ? »).
  const zone = zoneDAccord({
    racine,
    node,
    repondre: async () => {},
    montree: (_talkId, demande) => !vue || demande?.kind === 'continuer' || demande?.qui === vue,
  });
  const commande = { kind: 'accord', genre: 'commande', lieu: 'dedans', detail: 'npm test' };
  zone.montrer({ tourId: 't1', talkId: 'p', demande: { ...commande, id: 'q1', qui: 'Tests des exports' } });
  zone.montrer({ tourId: 't2', talkId: 'p', demande: { ...commande, id: 'q2', qui: 'Grille' } });
  assert.equal(zone.enCours().demande.id, 'q1');
  vue = 'Grille';
  zone.suivre();
  assert.equal(zone.enCours().demande.id, 'q2');
  vue = 'Changelog';
  zone.suivre();
  assert.equal(racine.hidden, true);
});

test('une conversation relue dessine les blocs de ses appels task, sans la ligne d’une génération', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const transcript = await import('../public/transcript.mjs');
  const { etapesDuTour, penseesDuTour } = await import('../public/frise.mjs');
  const { bilanDuTour } = await import('../public/bilan.mjs');
  const { blocDeCommande, commandesRelues } = await import('../public/commandes.mjs');
  const dessines = [];
  const vues = [];
  const context = {
    ...transcript,
    etapesDuTour,
    penseesDuTour,
    bilanDuTour,
    blocDeCommande,
    commandesRelues,
    estUnSousAgent,
    turnActions() {},
    state: { conversationId: 'p', sousAgents: { depuisLesAppels: args => dessines.push(args) } },
    generationUI: { restore() {} },
    assistantMessage: () => {
      const vue = {
        body: node('div', 'message-body', 'avant'),
        reasoning: node('div'),
        thoughts: node('div'),
        note: node('div'),
      };
      Object.assign(vue, { steps: { finir() {} }, side: { montrer() {} }, placer() {} });
      vues.push(vue);
      return vue;
    },
    renderText() {},
    node,
    citedTakes: { show() {} },
  };
  runInNewContext(
    source.slice(source.indexOf('function renderTranscript('), source.indexOf('async function restoreUpdate(')) +
      ';this.draw=renderTranscript;',
    context,
  );
  const fait = { role: 'tool', tool_call_id: 'a1', content: rapport('c1', 'completed', 'ok') };
  context.draw(
    [
      { role: 'assistant', content: '', tool_calls: [appelTask('a1', 'Tests des exports'), appelTask('a2', 'Grille')] },
      fait,
      { role: 'tool', tool_call_id: 'a2', content: '{"status":"cancelled","unanswered":true}' },
    ],
    false,
    { live: { id: 't' } },
  );
  assert.equal(dessines.length, 1);
  assert.equal(dessines[0].talkId, 'p');
  assert.equal(dessines[0].vivante, true);
  assert.deepEqual(
    dessines[0].appels.map(({ appel }) => appel.id),
    ['a1', 'a2'],
  );
  assert.equal(dessines[0].appels[0].resultat, fait);
  // Pas de « Génération : génération interrompue. » sous les blocs.
  assert.deepEqual(vues[0].body.children, []);
});
