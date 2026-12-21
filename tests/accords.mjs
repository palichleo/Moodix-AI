/** La zone de demande d'accord de l'agent et la puce Workspace (public/accords.mjs, public/workspace.mjs ; 20/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { raisonDite, quiDemande, titreDe, titreEntier, toujoursDit, zoneDAccord } from '../public/accords.mjs';
import { accordDit, annonceDistante, puceDite } from '../public/workspace.mjs';
import { cibleDite, nomDeLEtape } from '../public/frise.mjs';
import { etapeDite } from '../public/tours.mjs';
import { callNote } from '../public/transcript.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, hidden: false, disabled: false });
    Object.assign(this, { scrollHeight: 0, clientHeight: 0, scrollWidth: 0, clientWidth: 0, title: '', type: '', onclick: null });
    Object.assign(this, { dataset: {}, listeners: {} });
  }
  addEventListener(type, listener) {
    (this.listeners[type] ??= []).push(listener);
  }
  get classList() {
    const self = this;
    return {
      add: name => (self.className = [...new Set([...self.className.split(/\s+/).filter(Boolean), name])].join(' ')),
      remove: name => (self.className = self.className.split(/\s+/).filter(n => n && n !== name).join(' ')),
      contains: name => self.className.split(/\s+/).includes(name),
    };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  remove() {}
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  querySelectorAll(selector) {
    const tous = [];
    const visiter = element => {
      for (const enfant of element.children ?? []) {
        if (enfant.tag === selector) tous.push(enfant);
        visiter(enfant);
      }
    };
    visiter(this);
    return tous;
  }
}
const node = (tag, className = '', text = '') => new Element(tag, className, text);
const boutons = racine => racine.querySelectorAll('button');
const texteDe = element => [element.textContent, ...(element.children ?? []).map(texteDe)].join(' ');

const COMMANDE = {
  kind: 'accord',
  id: 'q1',
  outil: 'shell',
  genre: 'commande',
  lieu: 'dedans',
  raison: 'commande',
  detail: 'npm test',
  toujours: 'commande',
  unique: false,
};

test('la demande dit ce qui est demandé, pourquoi, et ce que « toujours » retiendrait', () => {
  assert.equal(titreDe(COMMANDE), 'Autoriser cette commande ?');
  assert.equal(raisonDite(COMMANDE), 'Peut modifier des fichiers');
  assert.equal(toujoursDit(COMMANDE), 'Toujours autoriser « npm test »');
  // Une commande longue n'est pas répétée dans le lien.
  assert.equal(toujoursDit({ ...COMMANDE, detail: 'npm run build && npx vitest run src/archives --reporter=verbose' }), 'Toujours autoriser cette commande');
  // Une commande qui ne fait que lire, demandée au niveau « Toujours demander » : le niveau est la raison.
  assert.equal(raisonDite({ ...COMMANDE, detail: 'ls', raison: 'niveau' }), 'Toujours demander');
  const dehors = { ...COMMANDE, genre: 'ecriture', lieu: 'dehors', raison: 'dehors', detail: 'D:\\notes.txt', toujours: 'ecriture-dehors' };
  assert.equal(titreDe(dehors), 'Autoriser cette écriture ?');
  assert.equal(raisonDite(dehors), 'Hors du Workspace');
  assert.equal(toujoursDit(dehors), 'Toujours autoriser hors du Workspace');
  // Écrire dans le Workspace, demandé au niveau « Toujours demander ».
  const dedans = { ...dehors, lieu: 'dedans', raison: 'niveau', toujours: 'ecriture-dedans' };
  assert.equal(raisonDite(dedans), 'Toujours demander');
  assert.equal(toujoursDit(dedans), 'Toujours autoriser dans le Workspace');
  // Lire hors du Workspace.
  const lire = { ...dehors, genre: 'lecture', toujours: 'lecture-dehors' };
  assert.equal(titreDe(lire), 'Autoriser cette lecture ?');
  assert.equal(raisonDite(lire), 'Hors du Workspace');
  assert.equal(toujoursDit(lire), 'Toujours autoriser hors du Workspace');
  // Sans Workspace : une seule demande pour le projet, pas de « toujours » (Autoriser vaut pour tout le projet).
  const partout = { ...dehors, lieu: 'partout', raison: 'sans-workspace', toujours: null, unique: true };
  assert.equal(titreDe(partout), 'Autoriser l’écriture sur tout l’ordinateur ?');
  assert.equal(raisonDite(partout), 'Pour tout ce projet');
  assert.equal(toujoursDit(partout), '');
  assert.equal(titreDe({ ...partout, genre: 'lecture' }), 'Autoriser la lecture sur tout l’ordinateur ?');
});

test('(21/12) lire une page du web : la zone montre le site, l’adresse entière dans sa bulle, et retient le site', () => {
  const page = {
    kind: 'accord',
    id: 'q9',
    outil: 'webfetch',
    genre: 'web',
    lieu: 'dehors',
    raison: 'adresse',
    detail: 'docs.rs',
    adresse: 'https://docs.rs/reqwest/latest/reqwest/struct.Client.html?recherche=longue',
    toujours: 'site',
    unique: false,
  };
  assert.equal(titreDe(page), 'Autoriser cette page ?');
  assert.equal(raisonDite(page), 'Adresse écrite par le modèle');
  assert.equal(raisonDite({ ...page, raison: 'niveau' }), 'Toujours demander');
  assert.equal(toujoursDit(page), 'Toujours autoriser docs.rs');
  const racine = node('div');
  const zone = zoneDAccord({ racine, node, repondre: async () => {} });
  zone.montrer({ tourId: 't9', talkId: 'c9', demande: page });
  assert.deepEqual(
    boutons(racine).map(b => b.textContent),
    ['Toujours autoriser docs.rs', 'Refuser', 'Autoriser'],
  );
  const texte = racine.children[1].children[0];
  assert.equal(texte.textContent, 'docs.rs');
  assert.equal(texte.title, page.adresse);
  // Retenu, le site se dit dans le menu de la puce Workspace.
  assert.equal(accordDit({ genre: 'site', commande: 'docs.rs' }), 'Pages de docs.rs');
  assert.equal(accordDit({ genre: 'site', commande: '' }), '');
});

test('(21/12) chercher sur le web, à « Toujours demander » : la requête, et « Toujours autoriser les recherches »', () => {
  const recherche = { kind: 'accord', id: 'q10', outil: 'websearch', genre: 'recherche', lieu: 'dehors', raison: 'niveau', detail: 'webview2 avif', toujours: 'recherche', unique: false };
  assert.equal(titreDe(recherche), 'Autoriser cette recherche ?');
  assert.equal(raisonDite(recherche), 'Toujours demander');
  assert.equal(toujoursDit(recherche), 'Toujours autoriser les recherches');
  const racine = node('div');
  zoneDAccord({ racine, node, repondre: async () => {} }).montrer({ tourId: 't10', talkId: 'c10', demande: recherche });
  assert.equal(racine.children[1].children[0].textContent, 'webview2 avif');
  assert.equal(accordDit({ genre: 'recherche', commande: '' }), 'Chercher sur le web');
});

test('la zone montre « Toujours autoriser… », Refuser, Autoriser, dans cet ordre, et rend le choix au tour', async () => {
  const racine = node('div');
  const envoyes = [];
  let montree = true;
  const zone = zoneDAccord({ racine, node, repondre: async (...dit) => envoyes.push(dit), montree: () => montree });
  assert.equal(racine.hidden, true);
  zone.montrer({ tourId: 't1', talkId: 'c1', demande: COMMANDE });
  assert.equal(racine.hidden, false);
  assert.equal(racine.attributes['aria-label'], 'Autoriser cette commande ?');
  assert.deepEqual(
    boutons(racine).map(b => b.textContent),
    ['Toujours autoriser « npm test »', 'Refuser', 'Autoriser'],
  );
  assert.match(texteDe(racine), /npm test/);
  boutons(racine)[0].onclick();
  await new Promise(fin => setTimeout(fin, 0));
  assert.deepEqual(envoyes, [['t1', 'q1', 'always']]);
  // Envoyée, la zone ne se laisse pas cliquer deux fois ; le tour qui n'attend plus la retire.
  assert.ok(boutons(racine).every(b => b.disabled));
  zone.retirer('autre-tour');
  assert.equal(racine.hidden, false);
  zone.retirer('t1');
  assert.equal(racine.hidden, true);
  // Une autre conversation à l'écran : la demande attend, cachée, et revient avec elle.
  zone.montrer({ tourId: 't2', talkId: 'c2', demande: { ...COMMANDE, id: 'q2' } });
  montree = false;
  zone.suivre();
  assert.equal(racine.hidden, true);
  montree = true;
  zone.suivre();
  assert.equal(racine.hidden, false);
  boutons(racine).at(-2).onclick();
  await new Promise(fin => setTimeout(fin, 0));
  assert.deepEqual(envoyes.at(-1), ['t2', 'q2', 'deny']);
});

test('une réponse refusée par le serveur est dite, et la zone se laisse cliquer de nouveau', async () => {
  const racine = node('div');
  const dits = [];
  const zone = zoneDAccord({
    racine,
    node,
    repondre: async () => {
      throw new Error('Rien n’attend cette réponse.');
    },
    notice: message => dits.push(message),
  });
  zone.montrer({ tourId: 't1', talkId: 'c1', demande: { ...COMMANDE, toujours: false } });
  assert.deepEqual(
    boutons(racine).map(b => b.textContent),
    ['Refuser', 'Autoriser'],
  );
  boutons(racine).at(-1).onclick();
  await new Promise(fin => setTimeout(fin, 0));
  assert.deepEqual(dits, ['Rien n’attend cette réponse.']);
  assert.ok(boutons(racine).every(b => !b.disabled));
  // Une attente qui n'est pas un accord ne la montre pas.
  zone.retirer();
  zone.montrer({ tourId: 't3', talkId: 'c1', demande: { kind: 'remarks' } });
  assert.equal(racine.hidden, true);
});

test('« Continuer ? » après un bloc de réponses : Arrêter, Continuer, sans commande', async () => {
  const racine = node('div');
  const envoyes = [];
  const zone = zoneDAccord({ racine, node, repondre: async (...dit) => envoyes.push(dit) });
  const demande = { kind: 'continuer', id: 'q9', reponses: 400 };
  assert.equal(titreDe(demande), 'Continuer ?');
  assert.equal(raisonDite(demande), '400 réponses dans ce message');
  assert.equal(toujoursDit(demande), '');
  zone.montrer({ tourId: 't9', talkId: 'c1', demande });
  assert.equal(racine.hidden, false);
  assert.deepEqual(
    boutons(racine).map(b => b.textContent),
    ['Arrêter', 'Continuer'],
  );
  boutons(racine).at(-1).onclick();
  await new Promise(fin => setTimeout(fin, 0));
  assert.deepEqual(envoyes.at(-1), ['t9', 'q9', 'allow']);
});

test('(21/12) deux conversations attendent chacune un accord : seule celle à l’écran est dessinée, l’autre attend', async () => {
  const racine = node('div');
  const envoyes = [];
  let ecran = 'c1';
  const zone = zoneDAccord({ racine, node, repondre: async (...dit) => envoyes.push(dit), montree: talkId => talkId === ecran });
  zone.montrer({ tourId: 't1', talkId: 'c1', demande: COMMANDE });
  // La demande d'une autre conversation arrive : elle ne prend pas la place de celle à l'écran, ni ne la redessine.
  const dessinee = racine.children;
  zone.montrer({ tourId: 't2', talkId: 'c2', demande: { ...COMMANDE, id: 'q2', detail: 'cargo build' } });
  assert.equal(racine.children, dessinee);
  assert.match(texteDe(racine), /npm test/);
  assert.doesNotMatch(texteDe(racine), /cargo build/);
  assert.deepEqual(
    zone.attentes().map(attente => attente.tourId),
    ['t1', 't2'],
  );
  // L'autre conversation à l'écran : sa demande à elle.
  ecran = 'c2';
  zone.suivre();
  assert.equal(racine.hidden, false);
  assert.match(texteDe(racine), /cargo build/);
  assert.equal(zone.enCours().tourId, 't2');
  // Une troisième, sans demande : rien.
  ecran = 'c3';
  zone.suivre();
  assert.equal(racine.hidden, true);
  // Répondre à l'une laisse l'autre attendre, avec ses boutons libres.
  ecran = 'c2';
  zone.suivre();
  boutons(racine).at(-1).onclick();
  await new Promise(fin => setTimeout(fin, 0));
  assert.deepEqual(envoyes, [['t2', 'q2', 'allow']]);
  zone.retirer('t2');
  assert.equal(racine.hidden, true);
  ecran = 'c1';
  zone.suivre();
  assert.equal(racine.hidden, false);
  assert.match(texteDe(racine), /npm test/);
  assert.ok(boutons(racine).every(b => !b.disabled));
  boutons(racine).at(-2).onclick();
  await new Promise(fin => setTimeout(fin, 0));
  assert.deepEqual(envoyes.at(-1), ['t1', 'q1', 'deny']);
  // Retirer sans tour : toutes les demandes s'en vont.
  zone.montrer({ tourId: 't3', talkId: 'c2', demande: { ...COMMANDE, id: 'q3' } });
  zone.retirer();
  assert.deepEqual(zone.attentes(), []);
  assert.equal(racine.hidden, true);
});

test('(21/12) deux demandes dans la même conversation : la plus ancienne d’abord, puis la suivante', () => {
  const racine = node('div');
  const zone = zoneDAccord({ racine, node, repondre: async () => {} });
  zone.montrer({ tourId: 't1', talkId: 'c1', demande: COMMANDE });
  zone.montrer({ tourId: 't2', talkId: 'c1', demande: { ...COMMANDE, id: 'q2', detail: 'cargo build', qui: 'Tests des exports' } });
  assert.equal(zone.enCours().tourId, 't1');
  // La même demande redite ne change rien ; une nouvelle du premier tour passe après celle qui attendait déjà.
  zone.montrer({ tourId: 't1', talkId: 'c1', demande: COMMANDE });
  assert.equal(zone.enCours().tourId, 't1');
  zone.montrer({ tourId: 't1', talkId: 'c1', demande: { ...COMMANDE, id: 'q3', detail: 'npm run lint' } });
  assert.equal(zone.enCours().tourId, 't2');
  assert.match(texteDe(racine), /cargo build/);
  zone.retirer('t2');
  assert.equal(zone.enCours().demande.id, 'q3');
  assert.match(texteDe(racine), /npm run lint/);
});

test('(21/12) la demande d’un sous-agent dit son nom avant le titre, entier dans sa bulle quand il est coupé', () => {
  const racine = node('div');
  const zone = zoneDAccord({ racine, node, repondre: async () => {} });
  const demande = { ...COMMANDE, qui: 'Tests des exports' };
  assert.equal(quiDemande(demande), 'Tests des exports');
  assert.equal(titreEntier(demande), 'Tests des exports · Autoriser cette commande ?');
  assert.equal(titreEntier(COMMANDE), 'Autoriser cette commande ?');
  assert.equal(quiDemande({ ...COMMANDE, qui: '   ' }), '');
  zone.montrer({ tourId: 't1', talkId: 'c1', demande });
  const [haut] = racine.children;
  // Son nom, le point, puis le titre ; le lecteur d'écran entend le tout.
  assert.deepEqual(
    haut.children.slice(0, 3).map(enfant => [enfant.className, enfant.textContent]),
    [
      ['agent-ask-who', 'Tests des exports'],
      ['agent-ask-dot', '·'],
      ['agent-ask-title', 'Autoriser cette commande ?'],
    ],
  );
  assert.equal(racine.attributes['aria-label'], 'Tests des exports · Autoriser cette commande ?');
  // Coupé (la ligne trop étroite) : entier dans sa bulle, seulement alors (help-tips.mjs, wholeWhenCut).
  const nom = haut.children[0];
  nom.scrollWidth = 90;
  nom.clientWidth = 240;
  nom.listeners.pointerover.forEach(ecoute => ecoute());
  assert.equal(nom.dataset.tip, undefined);
  nom.scrollWidth = 400;
  nom.listeners.pointerover.forEach(ecoute => ecoute());
  assert.equal(nom.dataset.tip, 'Tests des exports');
  // Sans nom : le titre seul, comme avant.
  zone.retirer('t1');
  zone.montrer({ tourId: 't2', talkId: 'c1', demande: COMMANDE });
  assert.equal(racine.children[0].children[0].className, 'agent-ask-title');
});

test('la puce dit le dossier, et le menu chaque accord retenu', () => {
  assert.equal(puceDite({ workspace: { name: 'phare', path: 'F:\\phare' } }), 'phare');
  assert.equal(puceDite({ workspace: null }), 'Workspace');
  assert.equal(accordDit({ genre: 'commande', commande: 'npm test' }), 'npm test');
  assert.equal(accordDit({ genre: 'ecriture-dehors', commande: '' }), 'Écrire hors du Workspace');
  assert.equal(accordDit({ genre: 'ecriture-partout', commande: '' }), 'Écrire sur tout l’ordinateur');
  assert.equal(accordDit({ genre: 'ecriture-dedans', commande: '' }), 'Écrire dans le Workspace');
  assert.equal(accordDit({ genre: 'lecture-dehors', commande: '' }), 'Lire hors du Workspace');
  assert.equal(accordDit({ genre: 'lecture-partout', commande: '' }), 'Lire sur tout l’ordinateur');
  assert.equal(accordDit({ genre: 'inconnu' }), '');
});

test('la frise dit les étapes de l’agent, et « votre accord » pendant l’attente d’un accord', () => {
  assert.deepEqual(['cherche', 'ecrit', 'commande'].map(nomDeLEtape), ['Cherche', 'Écrit', 'Lance']);
  const tour = { etat: 'attente', attente: COMMANDE, etape: { genre: 'attend', ms: 1200, resume: 'npm test' } };
  assert.equal(cibleDite(etapeDite(tour)), 'votre accord · npm test');
  // Une question sur des prises attend « votre réponse », comme avant.
  assert.equal(cibleDite(etapeDite({ ...tour, attente: { kind: 'remarks' } })), 'votre réponse · npm test');
  assert.equal(etapeDite({ etat: 'modele', etape: null }), null);
  // Une réponse qui attend sa place n'attend rien de vous ; un sous-agent dont la demande vous est posée, si.
  assert.equal(cibleDite(etapeDite({ etat: 'modele', etape: { genre: 'attend', ms: 9, resume: 'son tour' } })), 'son tour');
  assert.equal(cibleDite(etapeDite({ etat: 'effet', etape: { genre: 'attend', ms: 9, resume: 'npm test', accord: true } })), 'votre accord · npm test');
});

test('un appel de l’agent relu ne se dit pas « génération interrompue »', () => {
  const appel = { id: 'call_0', function: { name: 'shell', arguments: '{"command":"npm test"}' } };
  assert.equal(callNote(appel, { role: 'tool', tool_call_id: 'call_0', content: '(no output, exit code 0, 0.1 s)' }), '');
  assert.equal(callNote({ ...appel, function: { name: 'write' } }, undefined), '');
  // Le plan de travail du modèle non plus : il se montre à part.
  assert.equal(callNote({ ...appel, function: { name: 'todowrite' } }, { role: 'tool', tool_call_id: 'call_0', content: 'Todos cleared' }), '');
  // Une création sans résultat le dit toujours.
  assert.equal(callNote({ id: 'c', function: { name: 'create_image' } }, undefined), 'Image : génération interrompue.');
});

test('un modèle distant avec l’agent s’annonce une fois par dossier et par service', () => {
  const claude = { name: 'Claude', host: 'api.anthropic.com', leaves: true };
  const vue = { agent: true, workspace: { name: 'phare', path: 'F:\\phare' }, avertis: [] };
  assert.deepEqual(annonceDistante(vue, claude), {
    service: 'api.anthropic.com',
    dossier: 'F:\\phare',
    faite: false,
    phrase: 'Avec Claude, ce que Moodix AI lit dans « phare » part chez ce service.',
  });
  // Déjà annoncée pour ce dossier et ce service : elle ne se redit pas ; un autre dossier, si.
  const dite = { ...vue, avertis: [{ service: 'api.anthropic.com', dossier: 'F:\\phare' }] };
  assert.equal(annonceDistante(dite, claude).faite, true);
  assert.equal(annonceDistante({ ...dite, workspace: null }, claude).faite, false);
  assert.equal(annonceDistante({ ...dite, workspace: null }, claude).phrase, 'Avec Claude, ce que Moodix AI lit sur cet ordinateur part chez ce service.');
  assert.equal(annonceDistante(dite, { ...claude, host: 'openrouter.ai' }).faite, false);
  // Rien à dire : l’Agent éteint, le modèle de cet ordinateur, un serveur de la maison.
  assert.equal(annonceDistante({ ...vue, agent: false }, claude), null);
  assert.equal(annonceDistante(vue, null), null);
  assert.equal(annonceDistante(vue, { ...claude, leaves: false }), null);
});
