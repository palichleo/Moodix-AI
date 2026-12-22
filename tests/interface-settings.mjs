import assert from 'node:assert/strict';
import test from 'node:test';
import { setupInterfaceSettings } from '../public/parametres/interface.mjs';
import { fausseLaPage } from './faux/page.mjs';

// Paramètres, Interface (parametres/interface.mjs) : le fond, la teinte, le grain et ses filtres, les sources.
function fixture(t) {
  const { page, $, node, dit } = fausseLaPage(t),
    applied = [],
    sent = [],
    // (0.6.800) Ce que les Paramètres doivent garder : chaque choix tout de suite, la dose une fois la glissière lâchée.
    told = [],
    root = { dataset: {}, style: { setProperty: (nom, valeur) => applied.push([nom, valeur]) } },
    ui = setupInterfaceSettings({
      onChange: () => told.push(root.dataset.room + ' ' + pieces().dose.value),
      $,
      node,
      api: async (route, body) => (sent.push([route, body]), Response.json({ preferences: body ?? {} })),
      root,
    });
  const pieces = () => ({
    grain: $('room-grain-slot').children[0],
    dose: $('room-dose-slot').children[0].children[0],
    ecrite: $('room-dose-slot').children[0].children[1],
    motion: $('room-motion-slot').children[0],
    light: $('room-light-slot').children[0],
    filters: $('room-filters').children,
  });
  ui.load({});
  const coche = liste => dit(liste.find(item => item.attributes['aria-checked'] === 'true') ?? { textContent: '', children: [] }),
    eteint = item => item.attributes['aria-disabled'] === 'true';
  return { ui, page, $, root, pieces, coche, eteint, dit, sent, told };
}

test('le fond : l’essence au départ ; les sources ne valent que pour la « Dernière prise », grisées avec leur raison sinon', async t => {
  const { ui, $, root, pieces, coche, eteint, dit, sent } = fixture(t);
  assert.equal(coche($('room-lighting').children), 'Essence');
  assert.equal(root.dataset.lighting, 'essence');
  assert.deepEqual($('room-lighting').children.map(dit), ['Essence', 'Anodisée', 'Irisée', 'Dernière prise']);
  assert.deepEqual(pieces().light.children.map(dit), ['Plusieurs', 'Une', 'Discret']);
  assert.ok(pieces().light.children.every(eteint));
  assert.ok(pieces().light.children[0].dataset.tip.includes('Dernière prise'));
  $('room-lighting').children[3].onclick();
  assert.equal(root.dataset.lighting, 'prise');
  assert.equal(coche(pieces().light.children), 'Plusieurs');
  assert.equal(pieces().light.children.some(eteint), false);
  // Choisi : sur la page tout de suite, les sources grisées, gardées pour le retour.
  $('room-lighting').children[2].onclick();
  assert.equal(root.dataset.lighting, 'irisee');
  assert.equal(coche($('room-lighting').children), 'Irisée');
  assert.ok(pieces().light.children.every(eteint));
  assert.equal(coche(pieces().light.children), 'Plusieurs');
  assert.equal(ui.dirty(), true);
  await ui.save();
  assert.deepEqual(sent.at(-1), ['preferences', { room: { room: 'salle', lighting: 'irisee', light: 'plusieurs', grain: 'poudre', dose: 70, motion: '24', filters: ['diffusion', 'lumiere'], fond: 2 } }]);
  assert.equal(ui.dirty(), false);
  // « Réglages d'origine » : de nouveau l'essence.
  $('room-reset').onclick();
  assert.equal(root.dataset.lighting, 'essence');
  // Un enregistrement refusé (0.6.800) : ce qui était gardé.
  ui.revert();
  assert.equal(root.dataset.lighting, 'irisee');
});

test('(0.6.800) chaque choix est dit tout de suite ; la dose du grain suit sa glissière et n’est dite qu’une fois lâchée', t => {
  const { ui, $, root, pieces, told } = fixture(t);
  $('room-choices').children[1].onclick();
  const room = root.dataset.room;
  assert.deepEqual(told, [room + ' 70']);
  const { dose, ecrite } = pieces();
  for (const valeur of ['45', '52', '60']) {
    dose.value = valeur;
    dose.oninput();
  }
  assert.equal(ecrite.textContent, '60 %');
  assert.equal(told.length, 1);
  assert.equal(ui.dirty(), true);
  dose.onchange();
  assert.deepEqual(told, [room + ' 70', room + ' 60']);
  $('room-reset').onclick();
  assert.equal(told.length, 3);
  ui.revert();
  ui.load({});
  assert.equal(told.length, 3);
});

test('sans grain, sa dose, son mouvement et ses filtres sont grisés et ne font plus rien ; avec lui, ils reviennent', async t => {
  const { ui, pieces, coche, eteint, root } = fixture(t);
  await pieces().grain.onclick();
  assert.equal(root.dataset.grain, 'aucun');
  assert.equal(pieces().dose.disabled, true);
  assert.ok(pieces().motion.children.every(eteint));
  assert.ok(pieces().filters.every(eteint));
  // Grisé, un filtre ne change rien.
  pieces().filters[2].onclick();
  assert.deepEqual(pieces().filters.map(item => item.attributes['aria-pressed']), ['true', 'true', 'false']);
  await pieces().grain.onclick();
  assert.equal(pieces().dose.disabled, false);
  assert.equal(pieces().motion.children.some(eteint), false);
  assert.equal(coche(pieces().motion.children), '24 i/s');
  pieces().filters[2].onclick();
  assert.equal(pieces().filters[2].attributes['aria-pressed'], 'true');
  assert.equal(ui.dirty(), true);
});

test('une vignette choisie au clavier garde le clavier, sur celle redessinée à sa place', t => {
  const { page, $ } = fixture(t);
  const nuit = $('room-choices').children[2];
  nuit.focus();
  nuit.onclick();
  assert.notEqual($('room-choices').children[2], nuit);
  assert.equal(page.activeElement, $('room-choices').children[2]);
});
