/** Le bloc « Compact » d'un allègement du contexte (public/compaction.mjs ; maquette de Léo « Compaction terminée »). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { blocDeCompaction, milliers, proportions, tailles } from '../public/compaction.mjs';
import { frise } from '../public/frise.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, style: {}, hidden: false });
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
}
const node = (...args) => new Element(...args);
const icon = nom => node('svg', 'i-' + nom);
const parties = bloc => {
  const [entete, corps] = bloc.element.children,
    [, verbe, chiffres] = entete.children,
    [jauge, reperes, liste, resume] = corps.children;
  return { entete, corps, verbe, chiffres, jauge, reperes, liste, resume };
};
// Ce que le serveur garde avec l'étape (moodix-store, compact.rs).
const fini = {
  avant: 118_000,
  apres: 31_000,
  fenetre: 128_000,
  gardes: ['L’objectif : export WebP à qualité réglable, PNG par défaut', 'Vos 6 messages', 'Le plan et l’étape en cours'],
  retires: ['14 anciens résultats d’outils', '3 lectures déjà relues'],
};

test('les tailles se disent en milliers, et seulement celles qui sont connues', () => {
  assert.equal(milliers(118_000), '118 k');
  assert.equal(milliers(30_100), '31 k');
  assert.equal(tailles(fini), '118 k → 31 k');
  // Un résumé qui s'écrit encore : la taille d'après n'est pas connue, rien n'est inventé.
  assert.equal(tailles({ avant: 90_000 }), '90 k');
});

test('la jauge est la fenêtre du modèle : le gardé plein, le retiré hachuré entre les deux tailles', () => {
  assert.deepEqual(proportions(fini), { garde: 24.22, retire: 67.97, avant: 92.19, fenetre: 128_000 });
  // Sans fenêtre connue : la jauge s'arrête à la taille d'avant, sans chiffre de fenêtre.
  assert.deepEqual(proportions({ avant: 40_000, apres: 10_000 }), { garde: 25, retire: 75, avant: 100, fenetre: null });
  // Pendant un résumé : ni gardé ni retiré dessiné tant que la taille d'après n'est pas connue.
  assert.deepEqual(proportions({ avant: 40_000, fenetre: 80_000 }), { garde: 0, retire: 0, avant: 50, fenetre: 80_000 });
});

test('fini, le bloc est replié sur sa ligne ; un clic le déplie : la jauge, ses repères, le gardé puis le retiré barré', () => {
  const bloc = blocDeCompaction({ node, icon });
  bloc.dire(fini);
  const { entete, corps, verbe, chiffres, jauge, reperes, liste, resume } = parties(bloc);
  assert.equal(verbe.textContent, 'Compact');
  assert.equal(chiffres.textContent, '118 k → 31 k');
  assert.equal(entete.children[0].children[0].className, 'i-compact');
  assert.equal(bloc.element.attributes['data-current'], undefined);
  assert.equal(corps.hidden, true, 'replié');
  assert.equal(entete.attributes['aria-expanded'], 'false');
  entete.onclick();
  assert.equal(corps.hidden, false, 'déplié');
  assert.equal(entete.attributes['aria-expanded'], 'true');
  assert.deepEqual(
    jauge.children.map(partie => partie.style.width),
    ['24.22%', '67.97%'],
  );
  assert.deepEqual(
    reperes.children.map(marque => [marque.textContent, marque.style.left]),
    [['0', '0%'], ['31 k', '24.22%'], ['118 k', '92.19%'], ['128 k', '100%']],
  );
  assert.deepEqual(
    liste.children.map(ligne => [ligne.className, ligne.textContent]),
    [
      ['is-kept', fini.gardes[0]],
      ['is-kept', 'Vos 6 messages'],
      ['is-kept', 'Le plan et l’étape en cours'],
      ['is-removed', '14 anciens résultats d’outils'],
      ['is-removed', '3 lectures déjà relues'],
    ],
  );
  assert.equal(resume.hidden, true, 'pas de résumé du modèle : rien à lire');
  entete.onclick();
  assert.equal(corps.hidden, true);
});

test('sans fenêtre connue, pas de chiffre maximal ; un résumé du modèle se lit en dépliant', () => {
  const bloc = blocDeCompaction({ node, icon });
  bloc.dire({ ...fini, fenetre: undefined, resume: '## Goal\nExport WebP.' });
  const { reperes, resume } = parties(bloc);
  assert.deepEqual(
    reperes.children.map(marque => marque.textContent),
    ['0', '31 k', '118 k'],
  );
  assert.equal(resume.hidden, false);
  assert.deepEqual(
    resume.children.map(ligne => [ligne.className, ligne.textContent]),
    [
      ['compact-summary-title', 'Goal'],
      ['', 'Export WebP.'],
    ],
  );
  // La taille d'avant au bout de la jauge se cale sur son bord droit.
  assert.equal(reperes.children.at(-1).className, 'compact-gauge-mark is-before is-end');
});

test('pendant un résumé : déplié, son mot brille, la taille d’avant seule ; fini, il se replie avec ses chiffres', () => {
  const bloc = blocDeCompaction({ node, icon });
  bloc.dire({ avant: 90_000, fenetre: 128_000, gardes: ['Vos 3 messages'], retires: [] }, { enCours: true });
  const { corps, chiffres, jauge } = parties(bloc);
  assert.equal(bloc.element.attributes['data-current'], '');
  assert.equal(corps.hidden, false);
  assert.equal(chiffres.textContent, '90 k');
  assert.deepEqual(jauge.children.map(partie => partie.style.width), ['0%', '0%']);
  bloc.dire({ avant: 90_000, apres: 30_000, fenetre: 128_000, gardes: ['Vos 3 messages'], retires: [] });
  assert.equal(bloc.element.attributes['data-current'], undefined);
  assert.equal(corps.hidden, true);
  assert.equal(chiffres.textContent, '90 k → 30 k');
});

test('pendant le tour, la frise pose un bloc par allègement, à sa place, une seule fois', () => {
  const places = [];
  const suite = frise({ node, icon, now: () => 0, every: () => () => {}, placer: element => places.push(element) });
  const pense = { genre: 'pense', ms: 4000, resume: 'Je lis.' };
  // Un allègement fait par Moodix seul arrive déjà fini.
  suite.montrer([pense, { genre: 'allege', ms: 2, resume: '118 k → 31 k', compact: fini }], null);
  assert.equal(places.length, 1);
  assert.equal(suite.compactions().length, 1);
  assert.equal(parties(suite.compactions()[0]).chiffres.textContent, '118 k → 31 k');
  // Un résumé en cours : un second bloc, en cours ; dit fini, le même bloc prend ses chiffres.
  const enCours = { genre: 'allege', ms: 500, resume: '60 k', compact: { avant: 60_000, gardes: [], retires: [] } };
  suite.montrer([pense, { genre: 'allege', ms: 2, resume: '118 k → 31 k', compact: fini }], enCours);
  assert.equal(places.length, 2);
  assert.equal(suite.compactions()[1].element.attributes['data-current'], '');
  const resumee = { ...enCours, resume: '60 k → 20 k', compact: { ...enCours.compact, apres: 20_000 } };
  suite.finir([pense, { genre: 'allege', ms: 2, resume: '118 k → 31 k', compact: fini }, resumee]);
  assert.equal(places.length, 2);
  assert.equal(parties(suite.compactions()[1]).chiffres.textContent, '60 k → 20 k');
  assert.equal(suite.compactions()[1].element.attributes['data-current'], undefined);
  // Il a son bloc : pas de carte d'étape en cours pour lui.
  assert.equal(suite.carte.hidden, true);
});

test('relu après un rechargement, le bloc est celui de la fin du tour : mêmes chiffres, même jauge, même liste', () => {
  const pendant = blocDeCompaction({ node, icon });
  pendant.dire({ avant: 60_000, gardes: ['Vos 3 messages'], retires: [] }, { enCours: true });
  pendant.dire(fini);
  // Ce que la conversation garde est l'étape telle que le serveur l'écrit ; rouverte, la page la relit.
  const relu = blocDeCompaction({ node, icon });
  relu.dire(JSON.parse(JSON.stringify(fini)));
  const texte = bloc => {
    const { chiffres, jauge, reperes, liste, corps } = parties(bloc);
    return JSON.stringify([
      chiffres.textContent,
      corps.hidden,
      jauge.children.map(p => p.style.width),
      reperes.children.map(m => m.textContent),
      liste.children.map(l => [l.className, l.textContent]),
    ]);
  };
  assert.equal(texte(relu), texte(pendant));
});

test('pendant un résumé, le plein de la jauge est ce qui est gardé à coup sûr, le reste hachuré peut encore partir', () => {
  assert.deepEqual(proportions({ avant: 90_000, sur: 30_000, fenetre: 120_000 }), {
    garde: 25,
    retire: 50,
    avant: 75,
    fenetre: 120_000,
  });
  // Connue, la taille d'après l'emporte.
  assert.equal(proportions({ avant: 90_000, apres: 20_000, sur: 30_000, fenetre: 120_000 }).garde, 16.67);
  const bloc = blocDeCompaction({ node, icon });
  bloc.dire({ avant: 90_000, sur: 30_000, fenetre: 120_000, gardes: [], retires: [] }, { enCours: true });
  const { chiffres, reperes } = parties(bloc);
  // Aucun chiffre d'après inventé : ni dans l'en-tête, ni sous la jauge.
  assert.equal(chiffres.textContent, '90 k');
  assert.deepEqual(
    reperes.children.map(marque => marque.textContent),
    ['0', '90 k', '120 k'],
  );
});
