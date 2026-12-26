/** La puce Workspace de la saisie : le dossier, ce qui y est autorisé, ce qui part chez un modèle distant (public/workspace.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { accordDit, annonceDistante, puceDite } from '../public/workspace.mjs';

test('la puce dit le dossier, et le menu chaque accord retenu', () => {
  assert.equal(puceDite({ workspace: { name: 'phare', path: 'F:\\phare' } }), 'phare');
  assert.equal(puceDite({ workspace: null }), 'Dossier');
  assert.equal(accordDit({ genre: 'commande', commande: 'npm test' }), 'npm test');
  assert.equal(accordDit({ genre: 'ecriture-dehors', commande: '' }), 'Écrire hors du dossier');
  assert.equal(accordDit({ genre: 'ecriture-partout', commande: '' }), 'Écrire sur tout l’ordinateur');
  assert.equal(accordDit({ genre: 'ecriture-dedans', commande: '' }), 'Écrire dans le dossier');
  assert.equal(accordDit({ genre: 'lecture-dehors', commande: '' }), 'Lire hors du dossier');
  assert.equal(accordDit({ genre: 'lecture-partout', commande: '' }), 'Lire sur tout l’ordinateur');
  assert.equal(accordDit({ genre: 'site', commande: 'docs.rs' }), 'Pages de docs.rs');
  assert.equal(accordDit({ genre: 'site', commande: '' }), '');
  assert.equal(accordDit({ genre: 'recherche', commande: '' }), 'Chercher sur le web');
  assert.equal(accordDit({ genre: 'conversations', commande: '' }), 'Chercher dans vos conversations');
  assert.equal(accordDit({ genre: 'inconnu' }), '');
});

test('un modèle distant avec l’agent s’annonce une fois par dossier et par service', () => {
  const claude = { name: 'Claude', host: 'api.anthropic.com', leaves: true };
  const vue = { agent: true, workspace: { name: 'phare', path: 'F:\\phare' }, avertis: [] };
  assert.deepEqual(annonceDistante(vue, claude), {
    service: 'api.anthropic.com',
    dossier: 'F:\\phare',
    images: false,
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

test('un modèle distant qui voit les images annonce aussi la copie de vos créations, même déjà annoncé avant elle', () => {
  const claude = { name: 'Claude', host: 'api.anthropic.com', leaves: true, vision: true };
  const service = claude.host,
    vue = { agent: true, workspace: { name: 'phare', path: 'F:\\phare' }, avertis: [{ service, dossier: 'F:\\phare' }] };
  const { faite, images, phrase } = annonceDistante(vue, claude);
  assert.deepEqual([faite, images], [false, true]);
  assert.equal(phrase, 'Avec Claude, ce que Moodix AI lit dans « phare » et une copie réduite de vos créations partent chez ce service.');
  const dites = { ...vue, avertis: [...vue.avertis, { service, images: true }] };
  assert.equal(annonceDistante(dites, claude).faite, true);
  // Un autre dossier : ce que l'agent y lit reste à dire.
  assert.equal(annonceDistante({ ...dites, workspace: null }, claude).faite, false);
  // L'Agent éteint, les créations partent quand même ; le dire ne dit rien de ce que l'agent lirait.
  const eteint = annonceDistante({ ...vue, agent: false }, claude);
  assert.deepEqual([eteint.faite, eteint.dossier, eteint.phrase], [false, null, 'Avec Claude, une copie réduite de vos créations part chez ce service.']);
  const seule = [{ service, images: true }];
  assert.equal(annonceDistante({ ...vue, agent: false, avertis: seule }, claude).faite, true);
  assert.equal(annonceDistante({ ...vue, workspace: null, avertis: seule }, claude).faite, false);
  // Ce que le serveur dit n'est pas encore lu : rien n'est annoncé, et il garde les copies.
  assert.equal(annonceDistante(null, claude), null);
});
