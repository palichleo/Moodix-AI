/**
 * (0.6.690) La Distribution d'un projet : ses personnages et ses lieux (public/distribution-model.mjs pour leur forme).
 * Un fichier par projet, `distribution/<projet>.json`, { schemaVersion: 1, members: [...] }. Rien n'est copié : les
 * images d'un membre sont des prises du projet, nommées comme la bobine les nomme (conversation, création, sortie).
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { problem } from './engine.mjs';
import { projectId } from './projects.mjs';
import { atomicJson, plainFolder } from './update-files.mjs';
import { imageSize } from './image-size.mjs';
import { OUTPUT_FOLDERS, creationName } from './output-names.mjs';
import { CAST_KINDS, CAST_LIMITS, castSentence, folded } from '../public/distribution-model.mjs';

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const invalid = message => problem(message, 400);
const line = (value, label, longest, { empty = false } = {}) => {
  if (value !== undefined && typeof value !== 'string') throw invalid(`${label} invalide.`);
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text && !empty) throw invalid(`${label} : à écrire.`);
  if (text.length > longest) throw invalid(`${label} : ${longest} caractères au plus.`);
  return text;
};
function take(value, label) {
  if (!plain(value) || !ID.test(value.conversationId ?? '') || !ID.test(value.runId ?? '')) throw invalid(`${label} : prise invalide.`);
  const output = value.output ?? 0;
  if (!Number.isInteger(output) || output < 0 || output > 63) throw invalid(`${label} : prise invalide.`);
  return { conversationId: value.conversationId, runId: value.runId, output };
}
/** Un membre tel qu'il est gardé, d'après ce que la page envoie ; `id` donné quand il est nouveau. */
export function validateMember(input, { now = new Date().toISOString(), id } = {}) {
  if (!plain(input)) throw invalid('Membre de la distribution invalide.');
  const kind = input.kind ?? 'character';
  if (!CAST_KINDS.includes(kind)) throw invalid('Ni personnage ni lieu.');
  const name = line(input.name, 'Nom', CAST_LIMITS.name);
  if (input.aliases !== undefined && !Array.isArray(input.aliases)) throw invalid('Autres mots invalides.');
  const aliases = [];
  for (const word of input.aliases ?? []) {
    const text = line(word, 'Autre mot', CAST_LIMITS.alias, { empty: true });
    if (text && folded(text) !== folded(name) && !aliases.some(other => folded(other) === folded(text))) aliases.push(text);
  }
  if (aliases.length > CAST_LIMITS.aliases) throw invalid(`${CAST_LIMITS.aliases} autres mots au plus.`);
  const always = line(input.always, 'Toujours', CAST_LIMITS.always, { empty: true });
  if (input.pictures !== undefined && !Array.isArray(input.pictures)) throw invalid('Images invalides.');
  const pictures = [];
  for (const item of input.pictures ?? []) {
    const picture = take(item, 'Image');
    if (!pictures.some(other => other.conversationId === picture.conversationId && other.runId === picture.runId && other.output === picture.output))
      pictures.push(picture);
  }
  if (pictures.length > CAST_LIMITS.pictures) throw invalid(`${CAST_LIMITS.pictures} images au plus.`);
  // La voix : réservée, rien ne s'en sert encore. Une donnée simple, gardée telle qu'elle est donnée.
  let voice = null;
  if (input.voice !== undefined && input.voice !== null) {
    const said = plain(input.voice) ? JSON.stringify(input.voice) : '';
    if (!said || said.length > 4000) throw invalid('Voix invalide.');
    voice = JSON.parse(said);
  }
  const own = input.id ?? id;
  if (!ID.test(own ?? '')) throw invalid('Identifiant invalide.');
  const date = (value, fallback) => (typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)) ? value : fallback);
  return { id: own, kind, name, aliases, always, pictures, voice, createdAt: date(input.createdAt, now), updatedAt: now };
}

export class Distribution {
  constructor({ dir }) {
    this.dir = dir;
    this.pending = Promise.resolve();
  }
  #file(project) {
    return join(this.dir, `${projectId(project)}.json`);
  }
  /** Les membres d'un projet, les personnages d'abord, chacun dans l'ordre où il a été ajouté. */
  async #read(project) {
    let data;
    try {
      data = JSON.parse(await readFile(this.#file(project), 'utf8'));
      if (!Array.isArray(data?.members)) throw new SyntaxError('Invalid distribution');
    } catch (error) {
      if (error.code === 'ENOENT') return { members: [], skipped: [] };
      if (error instanceof SyntaxError) throw problem('La distribution de ce projet ne se lit pas.', 500);
      throw error;
    }
    const members = [],
      skipped = [];
    for (const item of data.members) {
      try {
        members.push(validateMember(item, { now: item?.updatedAt }));
      } catch {
        skipped.push(item);
      }
    }
    return { members, skipped };
  }
  async read(project) {
    const { members } = await this.#read(project);
    return { members };
  }
  #queue(task) {
    const run = this.pending.then(task);
    this.pending = run.catch(() => {});
    return run;
  }
  async #write(project, members) {
    await plainFolder(this.dir, true);
    await atomicJson(this.#file(project), { schemaVersion: 1, members });
  }
  /** Ajoute un membre (sans `id`) ou change celui qui a cet `id`. Le membre gardé. */
  save(project, input) {
    projectId(project);
    return this.#queue(async () => {
      const { members, skipped } = await this.#read(project),
        at = input?.id ? members.findIndex(item => item.id === input.id) : -1;
      if (input?.id && at < 0) throw problem('Ce personnage ou ce lieu n’est plus dans la distribution.', 404);
      if (at < 0 && members.length >= CAST_LIMITS.members) throw invalid(`${CAST_LIMITS.members} personnages et lieux au plus.`);
      const member = validateMember(at < 0 ? { ...input, id: undefined } : { ...input, createdAt: members[at].createdAt }, {
        id: at < 0 ? randomUUID() : input.id,
      });
      // Un nom ou un autre mot ne nomme qu'un membre : sinon un texte joindrait l'un pour l'autre.
      const taken = new Map();
      for (const other of members)
        if (other.id !== member.id) for (const word of [other.name, ...other.aliases]) taken.set(folded(word), other.name);
      for (const word of [member.name, ...member.aliases])
        if (taken.has(folded(word)))
          throw invalid(`« ${word} » nomme déjà ${taken.get(folded(word)) === word ? 'un autre membre' : `« ${taken.get(folded(word))} »`} de la distribution.`);
      const next = at < 0 ? [...members, member] : members.map(item => (item.id === member.id ? member : item));
      await this.#write(project, [...next, ...skipped]);
      return member;
    });
  }
  /** Retire un membre : les prises de la bobine qui le contenaient ne le contiennent plus (leur texte reste). */
  remove(project, id) {
    projectId(project);
    if (!ID.test(id ?? '')) throw invalid('Identifiant invalide.');
    return this.#queue(async () => {
      const { members, skipped } = await this.#read(project);
      if (!members.some(item => item.id === id)) throw problem('Ce personnage ou ce lieu n’est plus dans la distribution.', 404);
      await this.#write(project, [...members.filter(item => item.id !== id), ...skipped]);
      return { removed: id };
    });
  }
  /**
   * Un projet supprimé : sa distribution rejoint celle de `to` (« Sans projet »), comme ses bobines. Un membre dont un
   * mot nomme déjà un membre de `to` y garde son nom suivi de « (2) », et perd ses autres mots qui y sont pris.
   */
  moveProject(from, to) {
    projectId(from);
    projectId(to);
    return this.#queue(async () => {
      const { members: leaving, skipped: unread } = await this.#read(from);
      if (!leaving.length && !unread.length) return void (await rm(this.#file(from), { force: true }));
      const { members: staying, skipped } = await this.#read(to),
        taken = new Set(staying.flatMap(item => [item.name, ...item.aliases].map(folded)));
      const moved = [];
      // (0.6.740, relecture) Tous, même au-delà de CAST_LIMITS.members : le fichier du projet est effacé ensuite, et
      // ceux qui passaient la limite étaient perdus. La limite refuse seulement d'en ajouter un de plus (save).
      for (const member of leaving) {
        let name = member.name;
        for (let n = 2; taken.has(folded(name)); n++) name = `${member.name.slice(0, CAST_LIMITS.name - 5)} (${n})`;
        const aliases = member.aliases.filter(word => !taken.has(folded(word)));
        for (const word of [name, ...aliases]) taken.add(folded(word));
        moved.push({ ...member, name, aliases });
      }
      await this.#write(to, [...staying, ...moved, ...skipped, ...unread]);
      await rm(this.#file(from), { force: true });
    });
  }
}

/**
 * (0.6.690) La distribution d'une prise de la bobine, donnée par la main de l'utilisateur avec la création
 * (lib/tool-runtime.mjs, comme la caméra) : `[{ name, always }]`, ceux de la prise qui ont une ligne « Toujours ». La
 * phrase ajoutée à son prompt (castSentence), '' quand il n'y a rien. Ce que la page a montré (« Ajouté au prompt : »)
 * est ce qui part.
 */
export function castArgument(given) {
  if (given === null) return '';
  if (!Array.isArray(given) || given.length > CAST_LIMITS.perTake) throw invalid('Distribution : valeur invalide.');
  const members = given.map(item => {
    if (!plain(item)) throw invalid('Distribution : valeur invalide.');
    return { name: line(item.name, 'Distribution, nom', CAST_LIMITS.name), always: line(item.always, 'Distribution, toujours', CAST_LIMITS.always, { empty: true }) };
  });
  return castSentence(members);
}

/**
 * (0.6.695, « Amener la bobine ») Une image de l'ordinateur donnée à la fiche d'un personnage ou d'un lieu : gardée dans
 * le dossier des sorties, dossier « image », comme une création (la Distribution ne garde que des prises du projet).
 * PNG ou JPEG, 64 Mio au plus. `{ source, width, height }` ; le serveur en fait une prise de sa conversation.
 */
export async function keepPicture(stream, { mime, length, folder, at = new Date() }) {
  const kinds = { 'image/png': '.png', 'image/jpeg': '.jpg' },
    most = 64 * 1024 ** 2;
  if (!kinds[mime]) throw invalid('Une image PNG ou JPEG.');
  if (Number(length) > most) throw problem('Image trop volumineuse : 64 Mio au plus.', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > most) throw problem('Image trop volumineuse : 64 Mio au plus.', 413);
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks),
    png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    jpeg = bytes[0] === 0xff && bytes[1] === 0xd8,
    measured = imageSize(bytes);
  if (!(mime === 'image/png' ? png : jpeg) || !measured?.width || !measured?.height)
    throw invalid('Le contenu ne correspond pas à une image PNG ou JPEG.');
  const place = join(folder, OUTPUT_FOLDERS.image);
  await plainFolder(place, true);
  const filename = creationName('image importee', { at }) + kinds[mime];
  await writeFile(join(place, filename), bytes, { flag: 'wx', mode: 0o600 });
  return { source: { filename, subfolder: OUTPUT_FOLDERS.image, type: 'output' }, width: measured.width, height: measured.height };
}
