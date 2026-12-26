// Fabrique un ancien dossier de données avec l’ancien code, et ce que l’ancien code en lisait (attendu.json).
// Depuis la racine du dépôt : node rust/crates/axolithe-store/essais/fabriquer.mjs . rust/crates/axolithe-store/essais/ancien
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

const [depot, sortie] = process.argv.slice(2);
const charger = chemin => import(pathToFileURL(join(depot, chemin)).href);
const { Resources } = await charger('lib/resources.mjs');
const { Montages, newMontage } = await charger('lib/montages.mjs');
const { Distribution } = await charger('lib/distribution.mjs');
const { Thumbnails } = await charger('lib/thumbnails.mjs');

await rm(sortie, { recursive: true, force: true });
await mkdir(sortie, { recursive: true });
const P = '22222222-2222-4222-8222-222222222222', Q = '33333333-3333-4333-8333-333333333333';
const C = '11111111-1111-4111-8111-111111111111';
const id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=';
const octets = suite => Buffer.concat([Buffer.from(png.split(',')[1], 'base64'), Buffer.from(suite)]);

// Les références : trois projets, une supprimée (son numéro ne revient pas), une vidéo, des utilisations, une
// sans empreinte (d'avant), une abîmée, une dont l'original manque.
const refs = new Resources(join(sortie, 'resources'));
const image = async (nom, projet, origin) => {
  const r = await refs.add(Readable.from([octets(nom)]), { name: nom, mime: 'image/png', length: octets(nom).length, project: projet, origin });
  return refs.update(r.id, { description: 'Note de ' + nom, prepared: { width: 1, height: 1, frames: [{ url: png, time: null }] } });
};
const a = await image('pluie.png', 'inbox');
const b = await image('neige.png', 'inbox');
await image('brume.png', 'inbox', 'take/x/y/0/first');
await image('phare.png', P);
const e = await image('port.png', P);
await refs.remove(b.id);
const video = Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, ...Buffer.from('isom12345678')]);
const v = await refs.add(Readable.from([video]), { name: 'clip.mp4', mime: 'video/mp4', project: Q });
await refs.update(v.id, { prepared: { width: 100, height: 50, duration: 10.5, frames: [1, 5.25, 9].map(time => ({ time, url: png })) } });
await refs.add(Readable.from([octets('brouillon')]), { name: 'brouillon.png', mime: 'image/png', project: Q });
await refs.used([a.id, a.id]);
await refs.used([e.id]);
await refs.update(a.id, { enabled: false });
const manifeste = join(sortie, 'resources', e.id, 'manifest.json');
const fiche = JSON.parse(await readFile(manifeste, 'utf8'));
delete fiche.sha256;
await writeFile(manifeste, JSON.stringify(fiche));
await mkdir(join(sortie, 'resources', id(990)));
await writeFile(join(sortie, 'resources', id(990), 'manifest.json'), '{ abîmé');
const sansOriginal = await image('perdue.png', 'inbox');
await rm(join(sortie, 'resources', sansOriginal.id, 'source.png'));

// Les bobines : une mise dans les Archives puis changée, une mise de côté deux fois, une abîmée, une refusée par
// une règle d'aujourd'hui, un fichier qui n'en est pas une, un son apporté.
const bobines = new Montages({ dir: join(sortie, 'montages') });
const prise = n => ({ conversationId: C, runId: id(n), output: 0 });
const film = (n, nom, plans) => ({ ...newMontage({ id: id(n), name: nom }), plans, sounds: [] });
await bobines.save('inbox', film(900, 'Le pêcheur', [{ id: id(1), source: prise(12), kind: 'video', from: 0, to: 5 }, { id: id(2), source: prise(9), kind: 'image', to: 2 }]), { archive: true });
await bobines.save('inbox', film(900, 'Le pêcheur, changé', [{ id: id(1), source: prise(12), kind: 'video', from: 0, to: 5 }]));
await bobines.save(P, { ...film(901, 'Avec un son', []), sounds: [{ id: id(3), source: { file: id(7) + '.wav' }, track: 'music', at: 0, from: 0, to: 3 }] });
await bobines.save(P, film(902, 'Mise de côté', []));
await bobines.remove(P, id(902));
await bobines.save(P, film(902, 'Mise de côté encore', []));
await bobines.remove(P, id(902));
await writeFile(join(sortie, 'montages', P, id(903) + '.json'), `{"schemaVersion": 1, "id": "${id(903)}", "name": "L\\u2019aube", "plans": [`);
await writeFile(join(sortie, 'montages', P, id(904) + '.json'), JSON.stringify({ ...film(904, 'Ancienne règle', []), format: '2.39:1', inconnu: { garde: true } }, null, 2));
await writeFile(join(sortie, 'montages', P, 'notes.json'), '{}');
await mkdir(join(sortie, 'montages', P, 'sons'), { recursive: true });
await writeFile(join(sortie, 'montages', P, 'sons', id(7) + '.wav'), Buffer.from('RIFF....WAVE'));
// Une bobine d'avant les instants (sans `at`), avec un champ que la page d'aujourd'hui ne connaît pas.
await mkdir(join(sortie, 'montages', Q), { recursive: true });
await writeFile(join(sortie, 'montages', Q, id(905) + '.json'), JSON.stringify({
  ...film(905, 'Ancienne', [{ id: id(4), source: prise(1), kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1 }, { id: id(5), kind: 'video', todo: { prompt: 'Il se lève.' }, from: 0, to: 2, frame: 'fit', volume: 1 }]),
  futur: { champ: 1 },
}, null, 2));

// La Distribution : deux projets, un membre qui ne se lit plus, un fichier abîmé.
const cast = new Distribution({ dir: join(sortie, 'distribution') });
await cast.save('inbox', { name: 'Mia', aliases: ['the keeper'], always: 'red raincoat', pictures: [prise(7)] });
await cast.save('inbox', { kind: 'place', name: 'Phare' });
await cast.save(P, { name: 'Léon' });
const fichierCast = join(sortie, 'distribution', P + '.json');
const lu = JSON.parse(await readFile(fichierCast, 'utf8'));
lu.members.push({ id: 'x', name: '' });
await writeFile(fichierCast, JSON.stringify(lu));
await writeFile(join(sortie, 'distribution', Q + '.json'), '{ abîmé');

// Les vignettes : trois, des couleurs, le film d'une prise, un fichier perdu là.
const vignettes = await new Thumbnails(join(sortie, 'thumbnails')).load();
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
for (const n of [0, 1, 2]) await vignettes.write(Thumbnails.key(C, id(20), n), jpeg);
vignettes.paint(Thumbnails.key(C, id(20), 0), ['#010203', '#040506']);
vignettes.paint(Thumbnails.key(C, id(21), 0), ['#111111', '#222222', '#333333']);
await vignettes.flush();
await writeFile(join(sortie, 'thumbnails', Thumbnails.key(C, id(20), 1) + '.wave.json'), '{}');
await writeFile(join(sortie, 'thumbnails', 'notes.jpg'), jpeg);

// Ce que l'ancien code en lit.
const relu = new Resources(join(sortie, 'resources'));
const attendu = {
  references: (await relu.list()).filter(r => !r.broken).map(({ id, project, reference, label, name, enabled, ready, uses, sha256 }) => ({ id, project, reference, label, name, enabled, ready, uses: uses ?? null, sha256: sha256 ?? null })),
  references_brisees: (await relu.list()).filter(r => r.broken).length,
  catalogues: Object.fromEntries(await Promise.all(['inbox', P, Q].map(async p => [p, (await relu.catalog(p)).map(({ uses, usedAt, ...item }) => item)]))),
  bobines: Object.fromEntries(await Promise.all(['inbox', P, Q].map(async p => [p, (await new Montages({ dir: join(sortie, 'montages') }).list(p)).map(({ updatedAt, ...item }) => item)]))),
  bobine_ancienne: await new Montages({ dir: join(sortie, 'montages') }).read(Q, id(905)),
  distribution: Object.fromEntries(await Promise.all(['inbox', P].map(async p => [p, (await new Distribution({ dir: join(sortie, 'distribution') }).read(p)).members.map(({ updatedAt, ...m }) => m)]))),
  vignettes: [0, 1, 2, 3].map(n => (vignettes.has(Thumbnails.key(C, id(20), n)))),
  couleurs: vignettes.colors(Thumbnails.key(C, id(21), 0)),
};
await writeFile(join(sortie, 'attendu.json'), JSON.stringify(attendu, null, 2));
console.log('fabriqué :', sortie);
