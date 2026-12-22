/** Les Autorisations de Paramètres › Moodix AI (public/autorisations.mjs ; maquette « Autorisations », 21/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NIVEAUX_AGENT,
  NIVEAUX_CREATION,
  fournisseursAgent,
  fournisseursCreation,
  TOUJOURS,
  niveauAgent,
  setupAutorisations,
} from '../public/autorisations.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, listeners: {} });
    Object.assign(this, { hidden: false, type: '', onclick: null, onkeydown: null, parent: null, style: {}, offsetWidth: 180 });
    this.innerHTML = '';
  }
  get classList() {
    const self = this;
    const noms = () => self.className.split(/\s+/).filter(Boolean);
    return {
      add: nom => (self.className = [...new Set([...noms(), nom])].join(' ')),
      remove: nom => (self.className = noms().filter(n => n !== nom).join(' ')),
      toggle: (nom, oui) => (oui ? this.classList.add(nom) : this.classList.remove(nom)),
      contains: nom => noms().includes(nom),
    };
  }
  addEventListener(type, ecoute) {
    (this.listeners[type] ??= []).push(ecoute);
  }
  append(...items) {
    for (const item of items) item.parent = this;
    this.children.push(...items);
  }
  replaceChildren(...items) {
    for (const item of items) item.parent = this;
    this.children = items;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this);
    this.parent = null;
  }
  contains(autre) {
    for (let e = autre; e; e = e.parent) if (e === this) return true;
    return false;
  }
  closest() {
    return null;
  }
  focus() {
    page.activeElement = this;
  }
  setAttribute(nom, valeur) {
    this.attributes[nom] = String(valeur);
  }
  getAttribute(nom) {
    return this.attributes[nom] ?? null;
  }
  get ownerDocument() {
    return page;
  }
}
const page = { body: new Element('body'), activeElement: null, addEventListener() {}, removeEventListener() {} };
const node = (tag, className = '', text) => new Element(tag, className, text);
/** Tous les éléments sous `racine` dont la classe contient `classe`. */
function tous(racine, classe) {
  const trouves = [];
  const visiter = e => {
    for (const enfant of e.children) {
      if (enfant.classList.contains(classe)) trouves.push(enfant);
      visiter(enfant);
    }
  };
  visiter(racine);
  return trouves;
}
const texte = e => [e.textContent, ...e.children.map(texte)].filter(Boolean).join(' ');

/** Les connexions de Moodix AI telles que GET /api/remote les donne (le fournisseur dit par le serveur). */
const REMOTE = {
  chatgpt: { connected: true },
  connections: [
    { id: 'a', preset: 'claude', name: 'Claude', hasKey: true, fournisseur: 'claude', proche: false },
    { id: 'b', preset: 'openrouter', name: 'OpenRouter', hasKey: true, fournisseur: 'openrouter', proche: false },
    { id: 'c', preset: 'mistral', name: 'Mistral', baseUrl: 'https://api.mistral.ai', hasKey: true, fournisseur: 'service:api.mistral.ai', proche: false },
    // Un second modèle du même service : le même fournisseur.
    { id: 'd', preset: 'custom', name: 'Mistral large', baseUrl: 'https://api.mistral.ai', hasKey: true, fournisseur: 'service:api.mistral.ai', proche: false },
    { id: 'e', preset: 'custom', name: 'Serveur', baseUrl: 'http://192.168.1.20', hasKey: false, fournisseur: 'service:192.168.1.20', proche: true },
    { id: 'f', preset: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434', hasKey: false, fournisseur: 'service:127.0.0.1:11434', proche: true },
  ],
};
const CLOUD = {
  accounts: [
    { id: 'openrouter', name: 'OpenRouter', connected: true, creations: true },
    { id: 'runware', name: 'Runware', connected: true, creations: true },
    { id: 'autre', name: 'Autre', connected: true, creations: false },
  ],
};

test('les fournisseurs de l’agent : vos LLM locaux, puis chaque compte connecté dans l’ordre de Cloud, un par service', () => {
  assert.deepEqual(fournisseursAgent({ remote: { connections: [] } }), [
    { cle: 'local', nom: 'Vos LLM locaux', adresse: '', proche: true },
  ]);
  assert.deepEqual(fournisseursAgent({}).length, 1);
  const tous = fournisseursAgent({ remote: REMOTE, cloud: CLOUD });
  assert.deepEqual(
    tous.map(f => [f.cle, f.nom, f.adresse]),
    [
      ['local', 'Vos LLM locaux', ''],
      ['chatgpt', 'ChatGPT', ''],
      ['claude', 'Claude', ''],
      ['openrouter', 'OpenRouter', ''],
      ['service:api.mistral.ai', 'Mistral', ''],
      // Un serveur de la maison montre son adresse ; un serveur de cet ordinateur aussi, après les comptes.
      ['service:192.168.1.20', 'Serveur', '192.168.1.20'],
      ['service:127.0.0.1:11434', 'Ollama', '127.0.0.1:11434'],
    ],
  );
  // Un compte déconnecté n'a plus de pastille.
  const sansClaude = { ...REMOTE, chatgpt: { connected: false }, connections: REMOTE.connections.filter(c => c.id !== 'a') };
  assert.ok(!fournisseursAgent({ remote: sansClaude, cloud: CLOUD }).some(f => ['claude', 'chatgpt'].includes(f.cle)));
});

test('un niveau jamais réglé est le défaut de la maquette ; réglé, il est gardé même déconnecté', () => {
  const [local, , claude, , , serveur] = fournisseursAgent({ remote: REMOTE, cloud: CLOUD });
  assert.equal(niveauAgent(local, {}), 'workspace');
  assert.equal(niveauAgent(serveur, {}), 'workspace');
  assert.equal(niveauAgent(claude, {}), 'toujours-demander');
  assert.equal(niveauAgent(claude, { claude: 'tout-autoriser' }), 'tout-autoriser');
  assert.equal(niveauAgent(claude, { claude: 'rien' }), 'toujours-demander');
  // Les lignes grises disent ce que le code fait (rust/crates/moodix-boucle/src/accords.rs).
  assert.deepEqual(
    NIVEAUX_AGENT.map(n => [n.nom, n.aide]),
    [
      ['Toujours demander', 'Il demande, sauf pour lire le projet'],
      ['Dans le Workspace', 'Libre dans le projet, sauf les commandes'],
      ['Tout autoriser', 'Il ne demande plus rien'],
    ],
  );
  assert.deepEqual(
    NIVEAUX_CREATION.map(n => [n.nom, n.aide]),
    [
      ['Demander', 'Il propose, vous lancez'],
      ['Tout autoriser', 'Il lance ses créations sans attendre'],
    ],
  );
  // Trois signes, les mêmes que partout (composants/signe.css) : vide, à moitié, plein.
  assert.deepEqual([...NIVEAUX_AGENT, ...NIVEAUX_CREATION].map(n => n.signe), ['a-venir', 'arrete', 'non-vu', 'a-venir', 'non-vu']);
});

test('la Création : vos modèles locaux, puis chaque compte qui crée, sans menu', () => {
  assert.deepEqual(fournisseursCreation({ remote: REMOTE, cloud: CLOUD }), [
    { cle: 'local', nom: 'Vos modèles locaux', fixe: false },
    { cle: 'openrouter', nom: 'OpenRouter', fixe: true },
    { cle: 'runware', nom: 'Runware', fixe: true },
  ]);
  assert.equal(fournisseursCreation({}).length, 1);
});

test('la nuit de la Création ne bouge que sur la carte choisie', () => {
  const avancees = [],
    nuit = new Element('canvas', 'vif lune'),
    racine = node('div');
  const ui = setupAutorisations({
    racine,
    node,
    donnees: () => ({ vue: { agent: true, creation: true, niveaux: {} }, remote: null, cloud: null, creationLocale: 'toujours-demander' }),
    reglerAgent() {},
    reglerCreation() {},
    basculer() {},
    vivant: { vif: forme => (assert.equal(forme, 'lune'), nuit), avancer: (toile, p) => avancees.push([toile === nuit, p]) },
  });
  ui.peindre();
  assert.deepEqual(avancees.at(-1), [true, 0], 'l’Agent choisi : la nuit est fixe');
  tous(racine, 'autorisations-carte')[0].onclick();
  assert.deepEqual(avancees.at(-1), [true, 1]);
  tous(racine, 'autorisations-carte')[1].onclick();
  assert.deepEqual(avancees.at(-1), [true, 0]);
});

test('la nuit en carrés : entière au calme, elle repart de l’image entière quand elle bouge', async () => {
  const { lune } = await import('../public/vivant/formes.mjs');
  const toile = {};
  /** Combien de carrés sont posés, et la couleur du milieu de la lune. */
  const dessine = (t, p, calme = false) => {
    let carres = 0,
      auCentre = '';
    const d = { clearRect() {}, fillStyle: '', fillRect(x, y, l) {
      if (l !== 1) return;
      carres++;
      if (x === 28 && y === 7) auCentre = d.fillStyle;
    } };
    lune({ c: { drawImage() {} }, l: 880, h: 264, t, p, calme, toile, peint() {}, brouillon: () => ({ toile: {}, d }) });
    return [carres, auCentre];
  };
  const entiere = 44 * 13;
  assert.deepEqual(dessine(3, 0), [entiere, 'rgb(246,228,232)']);
  assert.deepEqual(dessine(9, 1), [entiere, 'rgb(246,228,232)'], 'choisie : elle part de l’image entière');
  assert.ok(dessine(9 + 5.9, 1)[0] < 60, 'puis elle s’efface');
  assert.ok(dessine(9 + 9, 1)[0] > 200, 'et revient');
  assert.deepEqual(dessine(9 + 5.9, 1, true), [entiere, 'rgb(246,228,232)'], 'moins d’animations : l’image entière');
});

function bloc({ vue = { agent: true, creation: true, niveaux: {} }, remote = REMOTE, cloud = CLOUD, creationLocale = 'tout-autoriser' } = {}) {
  const racine = node('div');
  const faits = [];
  const etat = { vue, remote, cloud, creationLocale };
  const ui = setupAutorisations({
    racine,
    node,
    donnees: () => etat,
    reglerAgent: (cle, niveau) => faits.push(['agent', cle, niveau]),
    reglerCreation: niveau => faits.push(['creation', niveau]),
    basculer: (capacite, active) => faits.push(['basculer', capacite, active]),
  });
  ui.peindre();
  return { racine, ui, faits, etat, cartes: tous(racine, 'autorisations-carte'), pastilles: () => tous(racine, 'autorisations-pastille') };
}

test('deux cartes-onglets, l’Agent choisi d’abord ; une pastille par fournisseur, son niveau dans son bouton', () => {
  const { racine, cartes, pastilles } = bloc({ vue: { agent: true, creation: true, niveaux: { claude: 'tout-autoriser' } } });
  assert.equal(racine.children[0].getAttribute('role'), 'tablist');
  assert.deepEqual(cartes.map(c => [c.getAttribute('role'), texte(c), c.getAttribute('aria-selected')]), [
    ['tab', 'Création', 'false'],
    ['tab', 'Agent', 'true'],
  ]);
  assert.equal(pastilles().length, 7);
  const claude = pastilles()[2];
  assert.match(texte(claude), /^Claude Tout autoriser$/);
  assert.ok(tous(claude, 'signe')[0].classList.contains('non-vu'), 'Tout autoriser : le signe plein');
  assert.equal(tous(claude, 'signe')[0].getAttribute('aria-hidden'), 'true');
  assert.match(texte(pastilles()[0]), /Vos LLM locaux Dans le Workspace/);
  assert.match(texte(pastilles()[5]), /Serveur 192\.168\.1\.20 Dans le Workspace/);
  // Aucun compte : une seule pastille.
  assert.equal(bloc({ remote: { connections: [] }, cloud: null }).pastilles().length, 1);
});

test('le menu d’une pastille : trois choix avec leur ligne grise, le choisi marqué ; un choix est rendu au serveur', () => {
  const { ui, pastilles, faits } = bloc();
  const bouton = tous(pastilles()[2], 'autorisations-choix')[0];
  bouton.onclick();
  const menu = ui.menu();
  assert.ok(menu, 'ouvert');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(bouton.getAttribute('aria-haspopup'), 'menu');
  assert.equal(bouton.getAttribute('aria-expanded'), 'true');
  const options = tous(menu, 'autorisations-option');
  assert.deepEqual(
    options.map(o => [texte(o), o.getAttribute('aria-checked')]),
    [
      ['Toujours demander Il demande, sauf pour lire le projet', 'true'],
      ['Dans le Workspace Libre dans le projet, sauf les commandes', 'false'],
      ['Tout autoriser Il ne demande plus rien', 'false'],
    ],
  );
  assert.equal(page.activeElement, options[0], 'le choix actuel a le focus');
  // Au clavier : la flèche descend, Échap ferme et rend le focus au bouton.
  menu.onkeydown({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  assert.equal(page.activeElement, options[1]);
  menu.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(ui.menu(), null);
  assert.equal(page.activeElement, bouton);
  // Un clic sur le nom ouvre le même menu : toute la pastille se clique.
  tous(pastilles()[2], 'autorisations-nom')[0].onclick();
  tous(ui.menu(), 'autorisations-option')[2].onclick();
  assert.deepEqual(faits, [['agent', 'claude', 'tout-autoriser']]);
  assert.equal(ui.menu(), null);
});

test('l’onglet Création : vos modèles locaux à deux choix, un compte qui crée fixé à « Toujours demander »', () => {
  const { ui, cartes, pastilles, faits, etat } = bloc({ creationLocale: 'tout-autoriser' });
  cartes[0].onclick();
  assert.equal(ui.mode(), 'creation');
  assert.equal(cartes[0].getAttribute('aria-selected'), 'true');
  const [locaux, openrouter, runware] = pastilles();
  assert.equal(pastilles().length, 3);
  assert.match(texte(locaux), /Vos modèles locaux Tout autoriser/);
  assert.equal(tous(openrouter, 'autorisations-choix').length, 0, 'sans menu');
  assert.match(texte(openrouter), /OpenRouter Toujours demander/);
  assert.deepEqual([runware.dataset.tip, runware.classList.contains('is-fixe')], [TOUJOURS, true], 'sa raison dans sa bulle');
  tous(locaux, 'autorisations-choix')[0].onclick();
  const options = tous(ui.menu(), 'autorisations-option');
  assert.deepEqual(options.map(texte), ['Demander Il propose, vous lancez', 'Tout autoriser Il lance ses créations sans attendre']);
  options[0].onclick();
  assert.deepEqual(faits, [['creation', 'toujours-demander']]);
  etat.creationLocale = 'toujours-demander';
  ui.peindre();
  assert.match(texte(pastilles()[0]), /Vos modèles locaux Demander$/);
});

test('l’option cachée : un clic droit sur une carte désactive ou active ; la dernière active ne se désactive pas', () => {
  const { cartes, ui, faits, etat } = bloc();
  const droit = carte => carte.listeners.contextmenu[0]({ preventDefault() {} });
  droit(cartes[1]);
  let options = tous(ui.menu(), 'autorisations-option');
  assert.deepEqual(options.map(texte), ['Désactiver']);
  options[0].onclick();
  assert.deepEqual(faits.at(-1), ['basculer', 'agent', false]);
  // L'Agent désactivé : sa carte grisée, rien d'autre ne le dit ; la Création, seule active, ne se désactive pas.
  etat.vue = { ...etat.vue, agent: false };
  ui.peindre();
  assert.ok(cartes[1].classList.contains('is-eteinte'));
  assert.ok(!cartes[0].classList.contains('is-eteinte'));
  droit(cartes[0]);
  options = tous(ui.menu(), 'autorisations-option');
  assert.equal(options[0].getAttribute('aria-disabled'), 'true');
  assert.equal(options[0].dataset.tip, 'Gardez au moins une capacité active.');
  options[0].onclick();
  assert.equal(faits.length, 1, 'rien n’est demandé');
  ui.fermer();
  droit(cartes[1]);
  options = tous(ui.menu(), 'autorisations-option');
  assert.deepEqual(options.map(texte), ['Activer']);
  options[0].onclick();
  assert.deepEqual(faits.at(-1), ['basculer', 'agent', true]);
});
