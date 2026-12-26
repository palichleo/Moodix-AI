import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PARTS, ajouter, lancer, reunir } from '../scripts/check-ui-parts.mjs';

const lire = async nom => (await readFile(new URL('../' + nom, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

/**
 * Ce qui ne va pas dans le partage des étapes : une étape hors de toute part, une fonction d'étapes qu'aucune part n'appelle ou que
 * deux parts appellent. Une part : `  if (part(n)) {` jusqu'au `  }` ; une fonction : `  async function nom(` jusqu'au sien.
 */
function defauts(code) {
  const lignes = code.split('\n'),
    blocs = [],
    fautes = [];
  let bloc = null,
    dedans = 0;
  for (const [i, ligne] of lignes.entries()) {
    const part = ligne.match(/^ {2}if \(part\((\d+)\)\) \{$/)?.[1],
      fonction = ligne.match(/^ {2}(?:async )?function (\w+)\(/)?.[1];
    if (part || fonction) {
      if (bloc) fautes.push(`ligne ${i + 1} : un bloc commence dans un autre`);
      bloc = { part: Number(part ?? 0), fonction, texte: [] };
      blocs.push(bloc);
      dedans = 0;
    } else if (bloc && ligne === '  }') dedans ? dedans-- : (bloc = null);
    // (Les commentaires citent des étapes et des fonctions sans les appeler.)
    else if (/^\s*(\/\/|\*|\/\*)/.test(ligne)) continue;
    else if (bloc) {
      // (Une boucle ou une condition de la suite d'une part, qui se ferme comme elle.)
      if (/^ {2}(?:\{|(?:for|if|while) .*\{|\]\) \{)$/.test(ligne)) dedans++;
      bloc.texte.push(ligne);
    } else if (/\brun\(/.test(ligne)) fautes.push(`ligne ${i + 1} : une étape hors de toute part : ${ligne.trim()}`);
    else blocs.push({ part: 0, texte: [ligne] });
  }
  const appels = nom => blocs.filter(un => un.texte.some(ligne => new RegExp(`\\bawait ${nom}\\(`).test(ligne))),
    parts = (nom, vues = new Set()) =>
      vues.has(nom) ? [] : appels(nom).flatMap(un => (un.fonction ? parts(un.fonction, new Set([...vues, nom])) : [un.part]));
  for (const { fonction, texte } of blocs) {
    if (!fonction || fonction === 'run' || !texte.some(ligne => /\brun\(/.test(ligne))) continue;
    const ici = parts(fonction);
    if (ici.length !== 1 || !ici[0]) fautes.push(`${fonction}() : ses étapes sont dans ${ici.filter(Boolean).length} part(s), appelée ${ici.length} fois`);
  }
  const faites = [...new Set(blocs.map(un => un.part).filter(Boolean))].sort();
  if (faites.join() !== Array.from({ length: PARTS }, (_, i) => i + 1).join()) fautes.push('parts : ' + faites.join());
  return fautes;
}

test('chaque étape du contrôle d’interface est dans une part, et une seule', async () => {
  const code = await lire('scripts/check-ui.mjs');
  assert.deepEqual(defauts(code), []);
  // Les oublis que cet essai doit voir.
  const avec = (repere, texte) => {
    assert.equal(code.split(repere).length, 2, repere);
    return defauts(code.replace(repere, () => texte + repere));
  };
  assert.match(avec('  const seen = { results,', `  await run('oubliée', () => true);\n`).join(), /une étape hors de toute part/);
  assert.match(avec('  async function clips() {\n', `  async function oubliee() {\n    await run('oubliée', () => true);\n  }\n`).join(), /oubliee\(\) : ses étapes sont dans 0 part/);
  assert.match(avec('  const seen = { results,', `  await loupe();\n`).join(), /loupe\(\) : ses étapes sont dans 1 part\(s\), appelée 2 fois/);
  assert.match(avec('  await objects();\n', `  await loupe();\n`).join(), /loupe\(\) : ses étapes sont dans 2 part/);
});

test('les bilans des parts s’ajoutent comme si une seule avait tout fait', () => {
  const mien = { results: [['a', true]], refused: 1, waited: new Map([['12', [1, 20]]]), rulesUsed: new Map([['x.css', new Set(['0-1'])]]),
    settled: new Map([['7', { times: 1, held: { image: 2 } }]]), styleDiffs: new Map([['p', { step: 'a', times: 1 }]]) };
  const rendu = ajouter(mien, { results: [['b', false]], refused: 2, waited: new Map([['12', [2, 5]], ['13', [1, 1]]]),
    rulesUsed: new Map([['x.css', new Set(['0-1', '2-3'])]]), settled: new Map([['7', { times: 3, held: { image: 1, police: 1 } }]]),
    styleDiffs: new Map([['p', { step: 'b', times: 4 }]]) });
  assert.equal(rendu, mien);
  assert.deepEqual(mien, { results: [['a', true], ['b', false]], refused: 3, waited: new Map([['12', [3, 25]], ['13', [1, 1]]]),
    rulesUsed: new Map([['x.css', new Set(['0-1', '2-3'])]]), settled: new Map([['7', { times: 4, held: { image: 3, police: 1 } }]]),
    styleDiffs: new Map([['p', { step: 'a', times: 5 }]]) });
});

test('une part arrêtée en route, une étape faite deux fois : le contrôle le sait', async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'axolithe-parts-')),
    fichier = join(dossier, 'part.mjs');
  try {
    // La part 2 rend son bilan ; la 3 refait une étape de la 2 ; les suivantes s'arrêtent avant la fin.
    await writeFile(fichier, `import { PART, LANCEE, remettre } from ${JSON.stringify(new URL('../scripts/check-ui-parts.mjs', import.meta.url).href)};
      if (!LANCEE || process.env.AXOLITHE_CHECK_SERVEUR !== 'le-serveur') process.exit(3);
      if (PART > 3) process.exit(1);
      await remettre({ results: [['étape ' + PART, true], ['commune', true]], problems: [], seenLines: new Set([String(PART)]) });
      process.exit(0);`);
    for (const ensemble of [true, false]) {
      const bilan = { results: [['étape 1', true]], problems: [], seenLines: new Set() },
        autres = lancer(fichier, 'le-serveur', { ensemble });
      assert.deepEqual(await reunir(bilan, autres), Array.from({ length: PARTS - 3 }, (_, i) => i + 4));
      assert.deepEqual(bilan.results.map(([nom]) => nom), ['étape 1', 'étape 2', 'commune', 'étape 3', 'commune']);
      assert.deepEqual([...bilan.seenLines], ['2', '3']);
      assert.deepEqual(bilan.problems, [['commune', 'part', 'cette étape est faite par la part 3 et par une autre']]);
      await autres.arreter();
    }
  } finally {
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('arrêté, le contrôle fait finir ses parts', { timeout: 20000 }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'axolithe-parts-')),
    fichier = join(dossier, 'part.mjs');
  try {
    await writeFile(fichier, `import { sansControle } from ${JSON.stringify(new URL('../scripts/check-ui-parts.mjs', import.meta.url).href)};
      sansControle(() => process.exit(1)); setInterval(() => {}, 1000);`);
    const autres = lancer(fichier, 'le-serveur', { ensemble: true });
    await autres.arreter();
    assert.equal((await autres.bilans()).filter(({ bilan }) => bilan).length, 0);
  } finally {
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
