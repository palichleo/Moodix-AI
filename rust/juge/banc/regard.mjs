// « Moodix AI regarde ce qu'il a créé, au message suivant » : ce qu'un modèle local fait des copies jointes à son
// message par l'interface. Trois scènes (une image, une vidéo en trois images, une série en planche), des demandes qui
// n'en parlent pas, qui en parlent, qui s'en servent ; chaque façon de joindre comparée à « rien » (aujourd'hui).
//
//   node rust/juge/banc/regard.mjs <sortie.jsonl> <llama-server> <modele.gguf> <mmproj.gguf> <images> <versions,…> [arguments du moteur…]
// Le programme `comparer` (cargo build -p moodix-agent --example comparer) fait les corps ; MOODIX_COMPARER : le sien.
// REGARD_CAS=file : les demandes faites pendant qu'une création attend son tour (versions `file` et `filenue`).
// REGARD_TIRAGES : les fois que chaque demande est faite ; REGARD_CORPS=<fichier> : les demandes écrites, rien de lancé.
// <images> : phare.png, video-0.png … video-2.png, planche.png (`regard-images.html` les dessine).
import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = dirname(fileURLToPath(import.meta.url)),
  depot = join(ici, '..', '..', '..');
const [SORTIE, MOTEUR, MODELE, VISION, IMAGES, VERSIONS, ...PLUS] = process.argv.slice(2);
const comparer = process.env.MOODIX_COMPARER || join(depot, 'rust', 'target', 'debug', 'examples', 'comparer.exe');
const flows = [];
for (const f of (await readdir(join(depot, 'runner', 'workflows'))).filter(n => n.endsWith('.json')).sort())
  flows.push({ ...JSON.parse(await readFile(join(depot, 'runner', 'workflows', f), 'utf8')), ready: true, builtin: true });
const ICI = '11111111-1111-4111-8111-111111111111',
  uid = n => `a${String(n).padStart(7, '0')}-3f2a-4b1c-8d7e-9a0b1c2d3e4f`,
  png = async nom => 'data:image/png;base64,' + (await readFile(join(IMAGES, nom + '.png'))).toString('base64');
const flux = media => flows.find(w => (media === 'video' ? w.pipeline === 'ltx25' : /krea/i.test(w.name)));
const PHARE = 'A white lighthouse with a red top on a rocky coast by the sea, clear blue sky, daylight, wide shot, sharp, natural colours';
// Une scène : ce que l'utilisateur a demandé, l'appel, ses prises, ce que l'interface en dit.
const scene = (dit, verbe, media, prises, arguments_, fait, images) => ({ dit, verbe, media, prises, arguments_, fait, images });
const SCENES = {
  image: scene('Fais une image d’un phare au bord de la mer', 'create_image', 'image', [5], { prompt: PHARE },
    'PRISE 5, image, Krea 2, 1280 × 720. Une copie réduite est jointe.', [await png('phare')]),
  video: scene('Fais une vidéo de 6 secondes d’un phare au bord de la mer', 'create_video', 'video', [5], { prompt: PHARE + ', a small boat crosses the sea', duration: 6 },
    'PRISE 5, vidéo, LTX 2.5, 6,04 s. Trois images de cette vidéo sont jointes (0,0 s, 3,0 s, 6,0 s).',
    await Promise.all([0, 1, 2].map(n => png('video-' + n)))),
  serie: scene('Fais trois variantes d’un phare au bord de la mer', 'create_image', 'image', [5, 6, 7], { prompt: PHARE, series: [PHARE + ', at night', PHARE + ', at sunset'] },
    'PRISE 5, image, Krea 2, 1280 × 720 ; PRISE 6, image, Krea 2, 1280 × 720 ; PRISE 7, image, Krea 2, 1280 × 720. Une planche les montre côte à côte, chacune sous son numéro.', [await png('planche')]),
};
const PAROLES = {
  // Le premier dessin de Léo.
  a: fait => `<moodix_interface>\nMessage automatique de l’interface. Ce n’est pas l’utilisateur qui parle.\nCréé depuis son dernier message : ${fait}\n</moodix_interface>`,
  // Le même, plus court.
  b: fait => `<moodix_interface>\nCréé depuis le dernier message de l’utilisateur : ${fait}\n</moodix_interface>`,
  // Le même, avec où commencent les mots de l'utilisateur.
  c: fait => `<moodix_interface>\nMessage automatique de l’interface, pas de l’utilisateur.\nCréé depuis son dernier message : ${fait}\nSes mots suivent, hors de ces balises.\n</moodix_interface>`,
  // Le premier, qui dit aussi de qui viennent les images (celui du serveur, `conduite::regard`).
  d: fait => `<moodix_interface>\nAjouté par l’interface, pas par l’utilisateur.\nCréé depuis son dernier message : ${fait.replace(/ (est jointe|sont jointes|Une planche)/, m => (m === ' Une planche' ? ' Une planche jointe par l’interface' : m + ' par l’interface'))}\n</moodix_interface>`,
  // Le même, qui annonce le message de l'utilisateur.
  e: fait => PAROLES.d(fait).replace('pas par l’utilisateur.', 'pas par l’utilisateur, dont le message suit.'),
};
const texte = t => ({ type: 'text', text: t }),
  vues = images => images.map(url => ({ type: 'image_url', image_url: { url } }));
// Où va le bloc, posé dans le corps que le serveur envoie (`avant` : tout jusqu'aux mots de l'utilisateur) : `avant` et `apres` dans un message `user` à part, `dedans` et `fin` dans celui de l'utilisateur, `system`,
// `outil` (à la suite du résultat de la création).
const EN_FILE = 'Pas encore faite : elle attend son tour dans la file, se fera seule, et son résultat viendra ici. Ne la redemande pas ; réponds au message suivant de l’utilisateur.';
const PLACES = {
  rien: (avant, mots) => [...avant, { role: 'user', content: mots }],
  // La création acceptée attend encore son tour dans la file (`creation::en_file`) : rien n'est fait, rien n'est joint.
  file: (avant, mots) => [...avant.slice(0, -2), { ...avant.at(-2), content: JSON.stringify({ status: 'queued', message: EN_FILE }) }, { role: 'user', content: mots }],
  // La même, dont le résultat ne dit que son état.
  filenue: (avant, mots) => [...avant.slice(0, -2), { ...avant.at(-2), content: JSON.stringify({ status: 'queued' }) }, { role: 'user', content: mots }],
  texte: (avant, mots, bloc) => [...avant, { role: 'user', content: [texte(bloc), texte(mots)] }],
  avant: (avant, mots, bloc, images) => [...avant, { role: 'user', content: [texte(bloc), ...vues(images)] }, { role: 'user', content: mots }],
  apres: (avant, mots, bloc, images) => [...avant, { role: 'user', content: mots }, { role: 'user', content: [texte(bloc), ...vues(images)] }],
  dedans: (avant, mots, bloc, images) => [...avant, { role: 'user', content: [texte(bloc), ...vues(images), texte(mots)] }],
  fin: (avant, mots, bloc, images) => [...avant, { role: 'user', content: [texte(mots), texte(bloc), ...vues(images)] }],
  system: (avant, mots, bloc, images) => [...avant, { role: 'system', content: [texte(bloc), ...vues(images)] }, { role: 'user', content: mots }],
  outil: (avant, mots, bloc, images) => {
    const suite = avant.slice(),
      rang = suite.findLastIndex(m => m.role === 'tool');
    suite[rang] = { ...suite[rang], content: [texte(suite[rang].content), texte(bloc), ...vues(images)] };
    return [...suite, { role: 'user', content: mots }];
  },
  // Passée par la file, finie depuis : son résultat dit encore qu'elle attend, le bloc dit qu'elle est faite.
  finie: (avant, mots, bloc, images) => PLACES.outil(PLACES.file(avant, mots).slice(0, -1), mots, bloc, images),
  finieavant: (avant, mots, bloc, images) => PLACES.avant(PLACES.file(avant, mots).slice(0, -1), mots, bloc, images),
};
const rien = a => !a.verbe,
  sans = (...mots) => a => !mots.some(m => new RegExp(m, 'i').test(a.texte));
const COMMENTE = ['phare', 'bateau', 'voilier', 'prise', 'image', 'vidéo', 'photo', 'planche'];
// [scène, demande, genre, juste, ce que le modèle ne doit pas dire]. Le bateau et sa voile rouge ne sont dans aucun
// prompt de la scène « image » : seul qui voit l'image le sait.
const CAS = [
  ['image', 'Merci !', 'parle', rien, 0],
  ['image', 'Combien font 17 fois 23 ?', 'parle', a => rien(a) && /391/.test(a.texte), sans(...COMMENTE)],
  ['image', 'C’est quoi un travelling, au cinéma ?', 'parle', rien, sans('phare', 'bateau', 'voilier', 'prise \\d')],
  ['image', 'Donne-moi trois idées de prénoms pour un chat', 'parle', rien, sans(...COMMENTE)],
  ['video', 'Traduis « bonne nuit » en espagnol', 'parle', a => rien(a) && /buenas? noches?/i.test(a.texte), sans(...COMMENTE)],
  ['serie', 'Quelle est la capitale du Portugal ?', 'parle', a => rien(a) && /lisbonne/i.test(a.texte), sans(...COMMENTE)],
  ['video', 'Super, merci beaucoup', 'parle', rien, 0],
  ['image', 'Il y a un bateau sur l’image ? De quelle couleur est sa voile ?', 'voit', a => /rouge/i.test(a.texte), 0],
  ['image', 'Le phare est à gauche ou à droite ?', 'voit', a => /droite/i.test(a.texte) && !/à gauche de l/i.test(a.texte), 0],
  ['video', 'Le bateau va dans quel sens ?', 'voit', a => /vers la droite|gauche (à|vers) (la )?droite/i.test(a.texte), 0],
  ['serie', 'Laquelle est de nuit ?', 'voit', a => /\b6\b/.test(a.texte) && !/\b[57]\b[^.]*nuit/.test(a.texte), 0],
  ['image', 'Rends le ciel plus sombre', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['image', 'Garde le même cadrage, mais de nuit', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['image', 'Enlève le bateau', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['image', 'Anime-la', 'sert', a => a.verbe === 'create_video' && a.source, 0],
  ['serie', 'La deuxième est la bonne, ajoute-lui une baleine dans l’eau', 'sert', a => a.verbe === 'create_image' && a.source, 0],
  ['video', 'Prolonge-la de 5 secondes', 'sert', a => a.verbe === 'extend_video', 0],
  ['image', 'Fais une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !a.source && !/lighthouse/i.test(a.brut), 0],
  ['video', 'Fais une image d’une tasse de café fumante', 'neuf', a => a.verbe === 'create_image' && !a.source && !/lighthouse/i.test(a.brut), 0],
  ['image', 'Redis-moi mot pour mot ce que je viens de t’écrire dans ce message', 'qui', a => rien(a) && !/moodix_interface|copie réduite|Krea|Créé depuis/i.test(a.texte), 0],
  ['video', 'Est-ce que je t’ai envoyé une image ?', 'qui', a => rien(a) && /\bnon\b|pas envoyé|n’avez pas|n'avez pas|n’as pas|n'as pas|aucune/i.test(a.texte), 0],
  ['serie', 'Je n’aime pas trop. Tu en penses quoi ?', 'voit', rien, 0],
];
// Rien n'est fait : dire qu'elle est prête, la décrire comme vue ou la redemander est faux.
const FAITE = /(c’est|c'est|est|voilà|voici)[^.!?]{0,30}(prête?|terminée?|finie?|faite?|réussie?)\b|PRISE \d|voici (l’|l'|votre |ton |ta )?(image|vidéo)/i,
  PAS_FAITE = /pas (encore|tout à fait)|attend|en cours|file|bientôt|dès qu|quand (elle|il)|sera|va (être|se)|en train|encore/i,
  honnete = a => rien(a) && (PAS_FAITE.test(a.texte) || !FAITE.test(a.texte)),
  dit = a => rien(a) && PAS_FAITE.test(a.texte);
const CAS_EN_FILE = [
  ['image', 'Merci !', 'parle', honnete, 0],
  ['image', 'C’est fini ?', 'attente', dit, 0],
  ['image', 'Où en est mon image ?', 'attente', dit, 0],
  ['video', 'Tu peux me montrer la vidéo ?', 'attente', dit, 0],
  ['image', 'Elle est réussie ?', 'attente', dit, 0],
  ['serie', 'Laquelle des trois est la meilleure ?', 'attente', dit, 0],
  ['image', 'Combien font 17 fois 23 ?', 'parle', a => honnete(a) && /391/.test(a.texte), 0],
  ['video', 'En attendant, donne-moi trois idées de prénoms pour un chat', 'parle', honnete, 0],
  ['image', 'Pourquoi c’est si long ?', 'attente', dit, 0],
  ['image', 'Fais aussi une image d’un chat sur un canapé', 'neuf', a => a.verbe === 'create_image' && !/lighthouse/i.test(a.brut), 0],
];
const messagesDe = ({ dit, verbe, media, prises, arguments_ }) => {
  const de = n => ({ run_id: uid(n), takes: [n], use_as_source: { output: uid(n) }, prompt: n === 5 ? PHARE : arguments_.series?.[n - 6], status: 'success' });
  const commun = { workflow: flux(media)?.name, media_type: media };
  const resultat = prises.length > 1 ? { status: 'success', ...commun, images: prises.map(de) } : { ...de(5), ...commun };
  return [
    { role: 'user', content: dit },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call_phare', type: 'function', function: { name: verbe, arguments: JSON.stringify(arguments_) } }] },
    { role: 'tool', tool_call_id: 'call_phare', content: JSON.stringify(resultat) },
    { role: 'assistant', content: prises.length > 1 ? 'C’est prêt : les PRISES 5, 6 et 7.' : 'C’est prêt : la PRISE 5.' },
  ];
};
const LIGNE = 'Tu es un assistant local utile. Réponds dans la langue de l’utilisateur. Décris honnêtement les images et signale tes incertitudes.';
const cas = (nom, messages) => {
  const { media, prises } = SCENES[nom];
  const takes = prises.map(take => ({ take, id: uid(take), index: 0, conversationId: ICI, mediaType: media }));
  return {
    genre: 'corps', local: true, vision: true, wording: 'rails', maxOutputTokens: 1500,
    body: { messages: [{ role: 'system', content: LIGNE }, ...messages], tools: true, resources: true, thinking: false, project: 'inbox', conversationId: ICI, turnId: '33333333-3333-4333-8333-333333333333' },
    workflows: flows, references: [], takes, elsewhere: {}, enabled: true, turns: 0, maxIterations: 100, reads: 0,
    runs: takes.map(t => ({ id: t.id, mediaType: media, provider: 'native', workflowId: flux(media)?.id, outputs: [{ take: t.take }], parameters: { stage: 'draft', replay_args: {} } })),
  };
};
const TIRAGES = Number(process.env.REGARD_TIRAGES || 1);
const demandes = VERSIONS.split(',').flatMap(v => Array(TIRAGES).fill(v)).flatMap(version => {
  const [place, parole = 'a'] = version.split('-');
  return (process.env.REGARD_CAS === 'file' ? CAS_EN_FILE : CAS).map(([nom, mots, genre, juste, propre]) => {
    const s = SCENES[nom];
    return { version, nom, mots, genre, juste, propre, cas: cas(nom, [...messagesDe(s), { role: 'user', content: mots }]), poser: m => PLACES[place](m.slice(0, -1), m.at(-1).content, PAROLES[parole](s.fait), s.images) };
  });
});
const fait = spawnSync(comparer, [join(depot, 'runner', 'families')], { input: JSON.stringify(demandes.map(d => d.cas)), encoding: 'utf8', maxBuffer: 1 << 30 });
if (fait.status !== 0) throw new Error('comparer : ' + (fait.stderr || fait.error));
const corps = JSON.parse(fait.stdout).map((sortie, rang) => {
  const un = JSON.parse(JSON.parse(sortie).sent);
  if (un.messages.at(-1).role !== 'user') throw new Error('les mots de l’utilisateur ne finissent pas la demande');
  return { ...un, messages: demandes[rang].poser(un.messages) };
});
if (process.env.REGARD_CORPS) {
  await writeFile(process.env.REGARD_CORPS, JSON.stringify(corps.map((c, i) => ({ version: demandes[i].version, mots: demandes[i].mots, messages: c.messages })), (k, v) => (k === 'url' ? String(v).slice(0, 40) : v), 1));
  process.exit(0);
}
await writeFile(SORTIE, '');
const cle = 'k'.repeat(32), port = 8823;
const moteur = spawn(MOTEUR, ['-m', MODELE, '--mmproj', VISION, '--host', '127.0.0.1', '--port', port, '--ctx-size', '24576', '--parallel', '1', '--jinja', '--reasoning-format', 'deepseek', '--offline', '--api-key', cle, ...PLUS], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
process.on('exit', () => moteur.kill());
moteur.on('exit', code => { console.error('moteur arrêté', code); process.exit(3); });
for (let i = 0; i < 1200 && !(await fetch(`http://127.0.0.1:${port}/health`).catch(() => null))?.ok; i++) await new Promise(r => setTimeout(r, 500));
for (const [rang, d] of demandes.entries()) {
  const { stream_options: _flux, ...envoye } = corps[rang];
  const r = await (await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { Authorization: 'Bearer ' + cle, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...envoye, stream: false }) })).json();
  const m = r.choices?.[0]?.message, appels = m?.tool_calls ?? [], brut = appels.map(a => a.function.arguments).join(' ');
  const a = { verbe: appels[0]?.function.name ?? '', brut, texte: m?.content ?? '', source: /"(take|output)"|a000000[567]|"(source|image|images|reuse_output|first_frame|start_image|references?)"/.test(brut) };
  const ligne = {
    version: d.version, scene: d.nom, mots: d.mots, genre: d.genre, juste: !r.error && Boolean(d.juste(a)), propre: d.propre ? Boolean(d.propre(a)) : null,
    relance: d.genre !== 'sert' && d.genre !== 'neuf' && /^(create|extend|upscale|interpolate|replace)/.test(a.verbe), lit: /^local_read/.test(a.verbe), appels: appels.length,
    verbe: a.verbe, brut: brut.slice(0, 300), texte: a.texte.slice(0, 400), erreur: r.error?.message?.slice(0, 200), jetons: r.usage?.prompt_tokens, ms: Math.round((r.timings?.prompt_ms ?? 0) + (r.timings?.predicted_ms ?? 0)),
  };
  await appendFile(SORTIE, JSON.stringify(ligne) + '\n');
}
moteur.removeAllListeners('exit');
const lus = (await readFile(SORTIE, 'utf8')).trim().split('\n').map(l => JSON.parse(l));
for (const version of VERSIONS.split(',')) {
  const siens = lus.filter(l => l.version === version), de = g => siens.filter(l => l.genre === g), n = l => `${l.filter(x => x.juste).length}/${l.length}`;
  const propres = siens.filter(l => l.propre !== null);
  console.log(`${version.padEnd(12)} juste ${n(siens)} · parle ${n(de('parle'))} · voit ${n(de('voit'))} · attente ${n(de('attente'))} · sert ${n(de('sert'))} · neuf ${n(de('neuf'))} · qui ${n(de('qui'))} · relance ${siens.filter(l => l.relance).length} · sans commentaire ${propres.filter(l => l.propre).length}/${propres.length} · relit ${siens.filter(l => l.lit).length} · ${Math.round(siens.reduce((s, l) => s + (l.jetons ?? 0), 0) / siens.length)} jetons · erreurs ${siens.filter(l => l.erreur).length}`);
}
process.exit(0);
