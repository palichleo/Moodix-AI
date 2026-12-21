/** La zone de demande d'accord de l'agent et la puce Workspace (public/accords.mjs, public/workspace.mjs ; 20/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { lieuDit, titreDe, toujoursDit, zoneDAccord } from '../public/accords.mjs';
import { accordDit, annonceDistante, puceDite } from '../public/workspace.mjs';
import { cibleDite, nomDeLEtape } from '../public/frise.mjs';
import { etapeDite } from '../public/tours.mjs';
import { callNote } from '../public/transcript.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, hidden: false, disabled: false });
    Object.assign(this, { scrollHeight: 0, clientHeight: 0, title: '', type: '', onclick: null });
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

const COMMANDE = { kind: 'accord', id: 'q1', outil: 'shell', genre: 'commande', lieu: 'dedans', detail: 'npm test', toujours: true, unique: false };

test('la demande dit ce qui est demandé, où, et ce que « toujours » retiendrait', () => {
  assert.equal(titreDe(COMMANDE), 'Autoriser cette commande ?');
  assert.equal(lieuDit(COMMANDE), '');
  assert.equal(toujoursDit(COMMANDE), 'Toujours autoriser « npm test »');
  // Une commande longue n'est pas répétée dans le lien.
  assert.equal(toujoursDit({ ...COMMANDE, detail: 'npm run build && npx vitest run src/archives --reporter=verbose' }), 'Toujours autoriser cette commande');
  const dehors = { ...COMMANDE, genre: 'ecriture', lieu: 'dehors', detail: 'D:\\notes.txt' };
  assert.equal(titreDe(dehors), 'Autoriser cette écriture ?');
  assert.equal(lieuDit(dehors), 'Hors du Workspace');
  assert.equal(toujoursDit(dehors), 'Toujours autoriser hors du Workspace');
  // Sans Workspace : une seule demande pour le projet, pas de « toujours » (Autoriser vaut pour tout le projet).
  const partout = { ...dehors, lieu: 'partout', toujours: false, unique: true };
  assert.equal(titreDe(partout), 'Autoriser l’écriture sur tout l’ordinateur ?');
  assert.equal(lieuDit(partout), 'Pour tout ce projet');
  assert.equal(toujoursDit(partout), '');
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
  assert.equal(lieuDit(demande), '400 réponses dans ce message');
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

test('la puce dit le dossier, et le menu chaque accord retenu', () => {
  assert.equal(puceDite({ workspace: { name: 'phare', path: 'F:\\phare' } }), 'phare');
  assert.equal(puceDite({ workspace: null }), 'Workspace');
  assert.equal(accordDit({ genre: 'commande', commande: 'npm test' }), 'npm test');
  assert.equal(accordDit({ genre: 'ecriture-dehors', commande: '' }), 'Écrire hors du Workspace');
  assert.equal(accordDit({ genre: 'ecriture-partout', commande: '' }), 'Écrire sur tout l’ordinateur');
  assert.equal(accordDit({ genre: 'inconnu' }), '');
});

test('la frise dit les étapes de l’agent, et « votre accord » pendant l’attente d’un accord', () => {
  assert.deepEqual(['cherche', 'ecrit', 'commande'].map(nomDeLEtape), ['Cherche', 'Écrit', 'Lance']);
  const tour = { etat: 'attente', attente: COMMANDE, etape: { genre: 'attend', ms: 1200, resume: 'npm test' } };
  assert.equal(cibleDite(etapeDite(tour)), 'votre accord · npm test');
  // Une question sur des prises attend « votre réponse », comme avant.
  assert.equal(cibleDite(etapeDite({ ...tour, attente: { kind: 'remarks' } })), 'votre réponse · npm test');
  assert.equal(etapeDite({ etat: 'modele', etape: null }), null);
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
