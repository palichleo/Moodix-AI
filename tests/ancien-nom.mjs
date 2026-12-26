import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { avant, commencePar, donner, entendre, reprendre } from '../public/ancien-nom.mjs';
import { readInfo } from '../public/media-info.mjs';

const depot = fileURLToPath(new URL('..', import.meta.url)),
  fichiers = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: depot, encoding: 'utf8', maxBuffer: 2 ** 28 })
    .split('\0')
    .filter(nom => nom && existsSync(join(depot, nom)));

/** Les fichiers qui savent l'ancien nom : un par langage, leur essai, et le journal du portage (l'histoire). */
const SAVENT = ['rust/crates/axolithe-core/src/ancien_nom.rs', 'public/ancien-nom.mjs', 'tests/ancien-nom.mjs', 'rust/PORTAGE.md'];
/** Ce qui le garde ailleurs, un par un : le fichier, les mots exacts, combien de fois. */
const DEPOT = 'palichleo/Moodix-AI';
const GARDES = [
  // Le dépôt chez GitHub : les copies installées y lisent leurs mises à jour.
  ['Lancer-Windows.cmd', DEPOT, 2],
  ['rust/crates/axolithe-setup/src/canal.rs', DEPOT, 1],
  ['rust/outils/publier.mjs', DEPOT, 2],
  ['tests/ancienne-version.mjs', 'palichleo\\/Moodix-AI', 1],
  // Sa branche de travail.
  ['rust/juge/INTERFACE.md', 'la dernière fusion de moodix-rust', 1],
  ['.github/workflows/essais-windows.yml', 'branches: [moodix-rust]', 1],
  ['rust/outils/CLES.md', 'la branche `moodix-rust`', 1],
  // Deux noms écrits dans les bases des gens par des migrations déjà jouées (`ancien_nom` les nomme pour le reste du code).
  ['rust/crates/axolithe-store/migrations/0013.sql', "'modele', 'moodix', 'conversation'", 1],
  ['rust/crates/axolithe-store/migrations/0016.sql', 'fts5(lui, moodix, tokenize', 1],
];

test('l’ancien nom n’est qu’à sa place', () => {
  const ailleurs = [];
  for (const nom of fichiers) {
    if (/moodix/i.test(nom)) ailleurs.push(`le nom de ${nom}`);
    if (SAVENT.includes(nom)) continue;
    let texte = readFileSync(join(depot, nom)).toString('latin1');
    for (const [fichier, mots, combien] of GARDES.filter(garde => garde[0] === nom)) {
      const parts = texte.split(Buffer.from(mots).toString('latin1'));
      assert.equal(parts.length - 1, combien, `${fichier} : ${mots}`);
      texte = parts.join('');
    }
    for (const { index } of texte.matchAll(/moodix/gi)) ailleurs.push(`${nom} : ${texte.slice(Math.max(0, index - 60), index + 60).replace(/\s+/g, ' ')}`);
  }
  assert.deepEqual(ailleurs, []);
  for (const [fichier] of GARDES) assert.ok(fichiers.includes(fichier), `${fichier} n’est plus là : sa garde part avec lui`);
});

test('le nom s’élide partout, sur une ligne ou d’une ligne à l’autre', () => {
  const saut = String.raw`(?:[ \u00a0\u202f]|[ \t]*\r?\n[ \t]*(?:\/\/[\/!]?|\*(?!\*)|#+|--|>)?[ \t]*)`,
    ouvre = String.raw`(?:\*\*|\x60|«[ \u00a0\u202f]?|"|“|<b>|<strong>|<code>)*`,
    colle = new RegExp(String.raw`(?<![\p{L}\p{N}_’'-])(?:de|que|le|la|lorsque|puisque|jusque|quoique|du|au|ce|nouveau|vieux|beau|ne|se)${saut}${ouvre}axolithe`, 'giu'),
    anglais = /(?<![\p{L}\p{N}_’'-])a ["“`*]*axolithe/giu,
    manquees = [];
  for (const nom of fichiers) {
    const octets = readFileSync(join(depot, nom));
    if (octets.includes(0) || nom === 'tests/ancien-nom.mjs') continue;
    const texte = octets.toString('utf8');
    for (const forme of [colle, anglais]) for (const [vu] of texte.matchAll(forme)) manquees.push(`${nom} : ${vu.replace(/\s+/g, ' ')}`);
  }
  assert.deepEqual(manquees, []);
});

test('un nom d’avant se tire de celui d’aujourd’hui, et ce qui est écrit dans une conversation se reconnaît sous les deux', () => {
  assert.equal(avant('axolitheCreations'), 'moodixCreations');
  assert.equal(avant('Installer Axolithe'), 'Installer Moodix');
  const NOTE = 'Note from Axolithe, not written by the user:';
  assert.ok(commencePar(`${NOTE} x`, NOTE) && commencePar('Note from Moodix, not written by the user: x', NOTE));
  assert.ok(!commencePar('Une note', NOTE));
});

/** Un navigateur qui garde : ses clés se listent comme les siennes. */
function stockage(garde) {
  return Object.defineProperties({ ...garde }, {
    getItem: { value(cle) { return Object.hasOwn(this, cle) ? this[cle] : null; } },
    setItem: { value(cle, valeur) { this[cle] = String(valeur); } },
    removeItem: { value(cle) { delete this[cle]; } },
  });
}

test('ce que la page gardait passe sous le nom neuf, une fois, sans rien remplacer', () => {
  const garde = stockage({ 'moodix-derniere': 'a', 'moodix.micro': 'b', autre: 'c', 'axolithe.micro': 'neuf' });
  reprendre(garde);
  assert.deepEqual({ ...garde }, { autre: 'c', 'axolithe.micro': 'neuf', 'axolithe-derniere': 'a' });
  reprendre(garde);
  assert.deepEqual({ ...garde }, { autre: 'c', 'axolithe.micro': 'neuf', 'axolithe-derniere': 'a' });
});

test('la fenêtre d’avant, ouverte autour de la page neuve, l’entend et est entendue', () => {
  const fermer = () => 'fermée',
    page = { moodixFermer: fermer, moodix: 1 };
  entendre(page);
  assert.equal(page.axolitheFermer, fermer);
  assert.deepEqual(Object.keys(page), ['moodixFermer', 'moodix', 'axolitheFermer']);
  donner(page, 'axolitheCreations', () => 3);
  assert.deepEqual([page.moodixCreations(), page.axolitheCreations()], [3, 3]);
});

test('une création faite sous l’ancien nom garde sa fiche', async () => {
  const nombre = valeur => {
      const octets = Buffer.alloc(4);
      octets.writeUInt32BE(valeur);
      return octets;
    },
    morceau = (sorte, corps) => Buffer.concat([nombre(corps.length), Buffer.from(sorte), corps, Buffer.alloc(4)]),
    lire = octets => readInfo({ size: octets.length, read: async (a, longueur) => new Uint8Array(octets.subarray(a, a + longueur)) }),
    fiche = { moodix: 1, id: 'a', prompt: 'été' },
    corps = Buffer.from(JSON.stringify(fiche));
  const image = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    morceau('iTXt', Buffer.concat([Buffer.from('moodix'), Buffer.alloc(5), corps])),
    morceau('IEND', Buffer.alloc(0)),
  ]);
  const film = Buffer.concat([
    nombre(16), Buffer.from('ftypisom'), nombre(0),
    nombre(24 + corps.length), Buffer.from('uuidmoodix.creation!'), corps,
  ]);
  assert.deepEqual(await lire(image), fiche);
  assert.deepEqual(await lire(film), fiche);
});
