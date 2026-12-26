/** Étape 6, voir une prise et les Archives : les prises de la maquette, puis chaque situation. */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

export const IMAGES = join(process.env.AXOLITHE_MAQUETTE || 'F:/Programmation/local-UI/claude_design/maquette-toute-l-interface/maquette-toute-l-interface', 'page', 'images');
/** Numéro, image, largeur, hauteur, mots, favori ou avis (la maquette, page/lieux.js). */
const PRISES = [
  [12, 'aurore', 1152, 768, 'Le phare tout petit sous une immense aurore, longue pose, ciel vert et violet.', { favorite: true }],
  [11, 'large', 1536, 656, 'Ce que voit le gardien : la mer au crépuscule, et le faisceau qui passe.', { opinion: 'like' }],
  [10, 'rocher', 1152, 864, 'Le pied du phare vu de la mer, les vagues contre le rocher.', {}],
  [9, 'objet3d', 0, 0, 'La lampe du phare en 3D.', {}],
  [8, 'lampe', 1024, 1024, 'La lampe du phare en gros plan, derrière sa vitre.', {}],
  [7, 'vert', 768, 1344, 'Le même phare, en hauteur, pour une affiche.', {}],
  [6, '', 0, 0, 'Un ressac régulier, avec un peu de vent.', {}],
  [5, 'video', 1344, 768, 'Plan fixe : le faisceau tourne lentement, l’aurore ondule, la mer reste calme.', { favorite: true }],
  [4, 'jour', 1344, 768, 'Le même phare en plein jour, ciel dégagé.', {}],
  [3, 'brume', 1344, 768, 'Le même phare dans la brume, la lampe à peine visible.', { opinion: 'dislike' }],
  [2, 'soir', 1344, 768, 'Le même phare au crépuscule.', {}],
  [1, 'nuit', 1344, 768, 'Un phare isolé sur son rocher, de nuit, sous une aurore. La lampe est allumée, la mer est calme. Grain fin de pellicule.', { favorite: true, opinion: 'like' }],
];

/** Un son d'une seconde, pour la tuile et la vue d'un son. */
function son() {
  const rate = 8000,
    data = Buffer.alloc(rate * 2 * 8);
  for (let at = 0; at < rate * 8; at++)
    data.writeInt16LE(Math.round(Math.sin(at / 3) * 9000 * Math.abs(Math.sin(at / 1900))), at * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Un cube en GLB, pour la prise 3D. */
function cube() {
  const p = [], n = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
  const s = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  for (const [a, b, c, d] of n) for (const i of [a, c, b, a, d, c]) p.push(...s[i]);
  const bin = Buffer.from(new Float32Array(p).buffer);
  let json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: p.length / 3, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] }] }));
  json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const mot = n2 => { const b = Buffer.alloc(4); b.writeUInt32LE(n2); return b; };
  return Buffer.concat([Buffer.from('glTF'), mot(2), mot(28 + json.length + bin.length), mot(json.length), Buffer.from('JSON'), json, mot(bin.length), Buffer.from('BIN\0'), bin]);
}

/** Une vidéo d'une seconde faite par la page à partir de l'image de la maquette. */
async function film(a) {
  const image = (await readFile(join(IMAGES, 'p-video.webp'))).toString('base64');
  const donnee = await a.js(`(async () => {
    const i = new Image(); i.src = 'data:image/webp;base64,${image}'; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 672, height: 384 }), x = c.getContext('2d');
    const flux = c.captureStream(12), r = new MediaRecorder(flux, { mimeType: 'video/webm;codecs=vp8' }), morceaux = [];
    r.ondataavailable = e => morceaux.push(e.data);
    const fini = new Promise(f => (r.onstop = f));
    r.start();
    for (let n = 0; n < 18; n++) { x.drawImage(i, -n, 0, 690, 384); await new Promise(f => setTimeout(f, 80)); }
    r.stop(); await fini;
    const octets = new Uint8Array(await new Blob(morceaux).arrayBuffer());
    let t = ''; for (let k = 0; k < octets.length; k += 8192) t += String.fromCharCode(...octets.subarray(k, k + 8192));
    return btoa(t);
  })()`);
  return Buffer.from(donnee, 'base64');
}

/** Les prises dans le serveur d'essai, par la reprise d'un ancien dossier (comme le contrôle d'interface). */
export async function poser(a, nombre = 0) {
  const ancien = join(a.donnees, 'ancien'),
    conversation = randomUUID(),
    ids = {},
    at = Date.now() - 3600_000;
  await mkdir(join(a.donnees, 'output', 'image'), { recursive: true });
  await mkdir(join(a.donnees, 'output', 'son'), { recursive: true });
  await mkdir(ancien, { recursive: true });
  await writeFile(join(ancien, 'config.json'), JSON.stringify({ enginePath: join(a.donnees, 'llama-server.exe'), modelPath: join(a.donnees, 'modele.gguf'), projectorPath: '', contextSize: 8192, maxOutputTokens: 4096, gpuLayers: 999 }));
  for (const [, image] of PRISES) if (image && !['video', 'objet3d'].includes(image)) await copyFile(join(IMAGES, `p-${image}.webp`), join(a.donnees, 'output', 'image', `p-${image}.webp`));
  await writeFile(join(a.donnees, 'output', 'son', 'ressac.wav'), son());
  await mkdir(join(a.donnees, 'output', 'video'), { recursive: true });
  await mkdir(join(a.donnees, 'output', 'objet'), { recursive: true });
  await writeFile(join(a.donnees, 'output', 'video', 'p-video.webm'), await film(a));
  await writeFile(join(a.donnees, 'output', 'objet', 'lampe.glb'), cube());
  // L'image d'un objet : le PNG du même nom, une seule vue (celle de la maquette en range seize, 4 × 4, pour la faire tourner).
  const objet = (await readFile(join(IMAGES, 'p-objet.webp'))).toString('base64');
  const png = await a.js(`(async () => {
    const i = new Image(); i.src = 'data:image/webp;base64,${objet}'; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: i.width / 4, height: i.height / 4 });
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height, 0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1];
  })()`);
  await writeFile(join(a.donnees, 'output', 'objet', 'lampe.png'), Buffer.from(png, 'base64'));
  const liste = nombre
    ? Array.from({ length: nombre }, (_, n) => [nombre - n, ...PRISES[n % PRISES.length].slice(1)])
    : PRISES;
  for (const [rang, [numero, image, width, height, prompt, avis]] of liste.entries()) {
    const id = (ids[numero] = randomUUID()),
      dossier = join(ancien, 'history', conversation, 'generated', id);
    await mkdir(dossier, { recursive: true });
    const media = image === 'video' ? 'video' : image === 'objet3d' ? 'object' : image ? 'image' : 'audio',
      source = {
        video: { filename: 'p-video.webm', subfolder: 'video' },
        object: { filename: 'lampe.glb', subfolder: 'objet' },
        image: { filename: `p-${image}.webp`, subfolder: 'image' },
        audio: { filename: 'ressac.wav', subfolder: 'son' },
      }[media];
    await writeFile(join(dossier, 'manifest.json'), JSON.stringify({
      version: 1,
      mediaType: media,
      id,
      conversationId: conversation,
      provider: 'native',
      workflowId: 'verification',
      workflowName: { image: 'Krea 2', video: 'Wan 2.2', audio: 'MOSS-SoundEffect v2', object: 'Trellis 2' }[media],
      prompt,
      parameters: media === 'audio' ? { seed: 7, seconds: 8, pipeline: 'moss_sfx' } : { seed: 41 + numero, ...(width ? { width, height } : {}) },
      createdAt: new Date(at - rang * 60_000).toISOString(),
      outputs: [{ source: { ...source, type: 'output' }, take: numero, ...(width ? { width, height } : {}), ...avis }],
    }));
  }
  await a.poster('/api/essai/reprendre', { dossier: ancien });
  await a.poster('/api/history/save', { id: conversation, messages: [{ role: 'user', content: 'Le phare, de nuit' }] });
  return { conversation, ids };
}

async function archives(a) {
  await poser(a);
  await a.js('location.reload()');
  await a.pause(2500);
  await a.js("document.getElementById('library-open').click()");
  await a.attendre("document.querySelectorAll('#library-grid .library-tile').length > 8", 8000);
  await a.js("document.getElementById('library-filters').hasAttribute('data-folded') && document.getElementById('library-filters-fold').click()");
  await a.pause(2500);
}
const ouvrir = async (a, numero) => {
  await a.js(`document.querySelector('#library-grid .library-pick[aria-label^="Prise ${numero} "]').click()`);
  await a.attendre("document.getElementById('original-dialog').open", 5000);
  await a.pause(1500);
};

export default {
  'l-archives': archives,
  'l-choix': async a => {
    await archives(a);
    for (const numero of [11, 4, 8])
      await a.js(`[...document.querySelectorAll('#library-grid .library-number')].find(b => b.textContent === '${numero}').click()`);
  },
  'l-prise': async a => {
    await archives(a);
    await ouvrir(a, 1);
  },
  'l-infos': async a => {
    await archives(a);
    await ouvrir(a, 1);
    await a.touche('i');
  },
  // La prise 1 faite personnage : sa fiche dans le panneau.
  'l-perso': async a => {
    await archives(a);
    await ouvrir(a, 1);
    await a.js(`document.querySelector('#media-take-actions [data-action="person"]').click()`);
    await a.pause(2500);
  },
  'l-pvideo': async a => {
    await archives(a);
    await ouvrir(a, 5);
  },
  'l-pobjet': async a => {
    await archives(a);
    await ouvrir(a, 9);
  },
  'l-pson': async a => {
    await archives(a);
    await ouvrir(a, 6);
  },
};
