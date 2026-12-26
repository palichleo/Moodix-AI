/** Une question d'Axolithe (public/composants/question.mjs), et plus aucune du navigateur. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { demander } from '../public/composants/question.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';

const TITRE = 'Retirer la clé Exa de cet ordinateur ?';

/** La question posée depuis un bouton de la page, et ce qui l'attend. */
async function poser(t, options) {
  const { $ } = poserPage(t),
    bouton = $('retirer'),
    reponses = [];
  bouton.focus();
  void demander(TITRE, options).then(dit => reponses.push(dit));
  await attendre();
  return { bouton, reponses, fenetre: document.querySelector('dialog') };
}

test('une question : son titre, ses mots, ses deux gestes ; rien ne part avant la réponse', async t => {
  const { fenetre, reponses } = await poser(t, { mots: 'La recherche continue sans clé.', oui: 'Retirer' });
  assert.equal(fenetre.className, 'neuf question');
  assert.equal(fenetre.hasAttribute('open'), true);
  assert.equal(fenetre.querySelector('h2').textContent, TITRE);
  assert.equal(fenetre.querySelector('p').textContent, 'La recherche continue sans clé.');
  assert.deepEqual([fenetre.getAttribute('aria-labelledby'), fenetre.getAttribute('aria-describedby')], [fenetre.querySelector('h2').id, fenetre.querySelector('p').id]);
  assert.deepEqual(fenetre.querySelectorAll('button').map(un => [un.className, un.textContent]), [['neuf bouton doux', 'Annuler'], ['neuf bouton clair', 'Retirer']]);
  await attendre(30);
  assert.deepEqual(reponses, []);
});

test('Entrée répond oui (le clavier est sur ce geste), « Annuler » et Échap non ; le clavier revient où il était', async t => {
  const oui = await poser(t, { oui: 'Retirer' });
  assert.equal(document.activeElement.textContent, 'Retirer');
  assert.equal(oui.fenetre.querySelector('p'), null);
  assert.equal(oui.fenetre.getAttribute('aria-describedby'), null);
  document.activeElement.click();
  await attendre();
  assert.deepEqual(oui.reponses, [true]);
  assert.equal(document.activeElement, oui.bouton);
  assert.equal(document.querySelector('dialog'), null, 'elle quitte la page');

  const annule = await poser(t);
  annule.fenetre.querySelector('.doux').click();
  await attendre();
  assert.deepEqual([annule.reponses, document.activeElement === annule.bouton], [[false], true]);

  // Échap : le navigateur referme la fenêtre lui-même.
  const echap = await poser(t);
  echap.fenetre.close();
  await attendre();
  assert.deepEqual([echap.reponses, document.activeElement === echap.bouton], [[false], true]);
});

test('venue d’elle-même, pendant que l’on tape : ni Entrée ni Espace ne répondent, le clavier n’est sur aucun geste', async t => {
  const { fenetre, reponses } = await poser(t, { oui: 'Redémarrer', entree: false });
  assert.equal(document.activeElement, fenetre);
  assert.equal(fenetre.querySelector('[autofocus]'), null);
  fenetre.querySelector('.clair').click();
  await attendre();
  assert.deepEqual(reponses, [true]);
});

test('la page ne pose plus aucune question du navigateur (confirm, alert, prompt)', async () => {
  const dossier = new URL('../public/', import.meta.url),
    fautes = [];
  for (const nom of await readdir(dossier, { recursive: true })) {
    if (!/\.m?js$/.test(nom)) continue;
    const texte = (await readFile(new URL(nom.replaceAll('\\', '/'), dossier), 'utf8')).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const quoi of ['confirm', 'alert', 'prompt']) {
      const sien = new RegExp(`function ${quoi}\\(|(?:const|let) ${quoi} =`).test(texte);
      if (new RegExp(`(?:window|globalThis|self)\\.${quoi}\\(`).test(texte) || (!sien && new RegExp(`(?<![\\w$.])${quoi}\\(`).test(texte))) fautes.push(`${nom} : ${quoi}`);
    }
  }
  assert.deepEqual(fautes, []);
});
