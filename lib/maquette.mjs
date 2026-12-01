/**
 * (0.6.548 to 0.6.550) The grey mock-up of a video of LTX 2.5 (« Maquette », the mock-up A of the screen accepted
 * on 1/12: F:\Programmation\essai-3d\plateau-3d-30-11; the measures of essai H, claude_design/essai-plateau-30-11).
 * The Studio films the scene of its start image along the camera of the ball, shows it in grey, and the take is
 * guided by it with the IC-LoRA « Layout to Render ».
 *
 * - The scene of an image: the engine (runner/scene.py, make_scene) from a copy of its original file, with the depth
 *   model Depth Anything V2 Small, on the processor. The page reads its depths (scene.f32) to draw it.
 * - The guide: the frames the page drew, sent as they are (PNG), checked here (count, size), written as a video by the
 *   engine's ffmpeg (runner/video/guide.py) with the essay's settings, then given to the proposal it was drawn for
 *   (lib/tool-runtime.mjs, attachGuide), which checks its size and its length against the job.
 * - The LoRA: found by its exact size (its sheet, runner/families/ltx25.json) anywhere in the folders the LoRAs are
 *   read from, under whatever name; missing, the cube is greyed and its bubble says where to put it.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { problem } from './engine.mjs';
import { family } from './families.mjs';

/** The folder of the depth model among those of the « 3d » files, and the three files it holds (runner/scene.py). */
export const DEPTH_FOLDER = 'depth-anything-v2-small';
const DEPTH_FILES = ['config.json', 'preprocessor_config.json', 'model.safetensors'];
// The frames of a guide: 24 a second, as the job; at most 20 s of 4096 × 4096 PNG, which no take reaches.
export const GUIDE_FPS = 24;
export const GUIDE_MOST_FRAMES = 481;
export const GUIDE_MOST_BYTES = 1536 * 1024 * 1024;
// The copies of start images and the guides kept for the engine: the most recent, for six hours.
const KEPT_IMAGES = 16;
const GUIDE_HOURS = 6;
const SCENE_KEY = /^[0-9a-f]{64}$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export const MAQUETTE_SAID = {
  lora: folder =>
    `Il manque le LoRA « Layout to Render » de LTX 2.5 (Lightricks, Hugging Face) : posez son fichier dans ${folder}.`,
  depth: folder => `Il manque le modèle de profondeur Depth Anything V2 Small : posez son dossier dans ${folder}.`,
  engine: 'Le moteur de Moodix n’est pas prêt : la maquette viendra avec lui.',
  frames: 'Les images de la maquette sont illisibles.',
  scene: 'La maquette de cette image n’a pas pu être faite.',
};

/** The sheet of « Layout to Render » (runner/families/ltx25.json, icLoras), or null. */
export const layoutSheet = () => family('ltx25')?.icLoras?.find(sheet => sheet?.name === 'Layout to Render') ?? null;

/**
 * (0.6.549, relecture du 1/12, point 3) An IC-LoRA LTX 2.5 knows by its sheet, found by its size among the files of the
 * loras folders: no style. Greyed in the list of the Studio (`held`), refused in these words if it comes all the same.
 */
export const icSheetOfSize = (size, sheets = family('ltx25')?.icLoras) =>
  sheets?.find(sheet => sheet?.size === size) ?? null;
export const ICLORA_SAID = {
  held: name => `« ${name} » guide une vidéo par sa maquette : ce n’est pas un style.`,
  refused: name => `« ${name} » guide une vidéo par sa maquette : retirez-le de vos LoRA.`,
};

/** The first .safetensors file of exactly `size` bytes in these folders, two levels of sub-folders deep, or null. */
export async function findBySize(folders, size) {
  const look = async (folder, depth) => {
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries)
      if (entry.isFile() && /\.safetensors$/i.test(entry.name)) {
        const path = join(folder, entry.name);
        if ((await stat(path).catch(() => null))?.size === size) return path;
      }
    if (depth >= 2) return null;
    for (const entry of entries)
      if (entry.isDirectory()) {
        const found = await look(join(folder, entry.name), depth + 1);
        if (found) return found;
      }
    return null;
  };
  for (const folder of folders) {
    const found = await look(folder, 0);
    if (found) return found;
  }
  return null;
}

/** The folder of the depth model with its three files in the first of these folders that has them, or null. */
export async function findDepth(folders) {
  for (const folder of folders) {
    const candidate = join(folder, DEPTH_FOLDER);
    const sizes = await Promise.all(
      DEPTH_FILES.map(name => stat(join(candidate, name)).then(info => info.isFile() && info.size, () => 0)),
    );
    if (sizes.every(Boolean)) return candidate;
  }
  return null;
}

/**
 * The frames of a guide as the page sends them: one after the other, each a length (4 bytes, big-endian) and a PNG.
 * `{ frames, width, height }`, all of one size; refused otherwise.
 */
export function readFrames(body) {
  const frames = [];
  let at = 0,
    width = 0,
    height = 0;
  while (at < body.length) {
    if (at + 4 > body.length || frames.length >= GUIDE_MOST_FRAMES) throw problem(MAQUETTE_SAID.frames);
    const length = body.readUInt32BE(at),
      frame = body.subarray(at + 4, at + 4 + length);
    at += 4 + length;
    // A PNG whose first chunk is its header: its size, read there.
    const png = frame.length === length && length >= 33 && frame.subarray(0, 8).equals(PNG);
    if (!png || frame.toString('latin1', 12, 16) !== 'IHDR') throw problem(MAQUETTE_SAID.frames);
    const w = frame.readUInt32BE(16),
      h = frame.readUInt32BE(20);
    if (!frames.length) [width, height] = [w, h];
    else if (w !== width || h !== height) throw problem(MAQUETTE_SAID.frames);
    frames.push(frame);
  }
  if (frames.length < 2 || width < 64 || height < 64) throw problem(MAQUETTE_SAID.frames);
  return { frames, width, height };
}

/** A source of the Studio (`{ output, index, conversation }`, `{ resource }`) as the runtime reads its original. */
export function sourceRef(source) {
  if (typeof source?.resource === 'string') return { resource_id: source.resource };
  if (typeof source?.output !== 'string') throw problem('Image de début invalide.');
  return {
    output_id: source.output,
    ...(Number.isInteger(source.index) ? { output_index: source.index } : {}),
    ...(typeof source.conversation === 'string' ? { output_conversation: source.conversation } : {}),
  };
}

export class Maquette {
  /**
   * `generation`: lib/generation-service.mjs (its folders, the engine's make_scene and its ffmpeg); `original(ref,
   * conversationId)`: the original file of a source, `{ handle, mime }` (the runtime's sourceMedia).
   */
  constructor({ generation, dataDir, original }) {
    this.generation = generation;
    this.original = original;
    this.inputDir = join(dataDir, 'runner-input', 'maquette');
    this.scenes = join(dataDir, 'generation-cache', 'scenes');
  }
  /** What the cube needs and lacks: `{ lora, depth }`, each '' when it is there, else why, said in its bubble. */
  async status() {
    const sheet = layoutSheet(),
      loraFolders = this.generation.foldersOf('', 'lora'),
      depthFolders = this.generation.foldersNamed('3d');
    const [lora, depth] = await Promise.all([
      sheet ? findBySize(loraFolders, sheet.size) : null,
      findDepth(depthFolders),
    ]);
    return {
      lora: lora ? '' : MAQUETTE_SAID.lora(loraFolders[0] ?? 'loras'),
      depth: depth ? '' : MAQUETTE_SAID.depth(depthFolders[0] ?? '3d'),
    };
  }
  /** The file of the LoRA, or null (generation-service.mjs, ownJob). */
  async layoutLora() {
    const sheet = layoutSheet();
    return sheet ? findBySize(this.generation.foldersOf('', 'lora'), sheet.size) : null;
  }
  /**
   * The scene of a start image at the size of the take: `{ key, width, height, info, cached }`; its depths are read
   * with `depths(key)`. The image is a copy of its original file, named by what it holds (the engine keys its scene
   * on the bytes too: the same image gives the same scene, read back).
   */
  async scene({ source, conversationId, width, height }) {
    if (![width, height].every(value => Number.isInteger(value) && value >= 64 && value <= 4096 && value % 32 === 0))
      throw problem('Taille de maquette invalide.');
    const depth = await findDepth(this.generation.foldersNamed('3d'));
    if (!depth) throw problem(MAQUETTE_SAID.depth(this.generation.foldersNamed('3d')[0] ?? '3d'), 409);
    const file = await this.original(sourceRef(source), conversationId);
    let bytes;
    try {
      if (!IMAGE_TYPES[file.mime]) throw problem('La maquette part d’une image.');
      bytes = await file.handle.readFile();
    } finally {
      await file.handle.close();
    }
    await mkdir(this.inputDir, { recursive: true });
    const image = join(this.inputDir, createHash('sha256').update(bytes).digest('hex') + '.' + IMAGE_TYPES[file.mime]);
    if (!(await stat(image).catch(() => null))) await writeFile(image, bytes);
    await this.#prune();
    let made;
    try {
      made = await this.generation.makeScene({ image, width, height, depth });
    } catch (error) {
      if (error?.status === 503) throw problem(MAQUETTE_SAID.engine, 503);
      throw error;
    }
    const key = String(made?.scene ?? '').split(/[\\/]/).at(-2) ?? '';
    if (!SCENE_KEY.test(key) || !made?.info) throw problem(MAQUETTE_SAID.scene, 502);
    return { key, width: made.info.width, height: made.info.height, info: made.info, cached: made.cached === true };
  }
  /** Where the depths of a scene are (W × H float32), for the page to read them. */
  depths(key) {
    if (!SCENE_KEY.test(key)) throw problem('Maquette introuvable.', 404);
    return join(this.scenes, key, 'scene.f32');
  }
  /** The frames the page drew (readFrames), written as a video for the engine: `{ path, width, height, frames }`. */
  async guide(body, { signal } = {}) {
    const { frames, width, height } = readFrames(body),
      name = randomUUID(),
      folder = join(this.inputDir, 'guides', name),
      path = join(this.inputDir, 'guides', name + '.mp4');
    await mkdir(folder, { recursive: true });
    try {
      for (const [index, frame] of frames.entries())
        await writeFile(join(folder, String(index).padStart(4, '0') + '.png'), frame);
      await this.generation.encodeGuide(folder, path, { signal });
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
    await this.#pruneGuides(path);
    return { path, width, height, frames: frames.length };
  }
  async #prune() {
    const names = await readdir(this.inputDir).catch(() => []),
      images = [];
    for (const name of names) {
      if (!/^[0-9a-f]{64}\.(png|jpg|webp)$/.test(name)) continue;
      const info = await stat(join(this.inputDir, name)).catch(() => null);
      if (info) images.push({ name, at: info.mtimeMs });
    }
    images.sort((a, b) => b.at - a.at);
    for (const { name } of images.slice(KEPT_IMAGES))
      await rm(join(this.inputDir, name), { force: true }).catch(() => {});
  }
  async #pruneGuides(kept) {
    const folder = join(this.inputDir, 'guides'),
      before = Date.now() - GUIDE_HOURS * 3600 * 1000;
    for (const name of await readdir(folder).catch(() => [])) {
      const path = join(folder, name);
      if (path === kept || !/\.mp4$/.test(name)) continue;
      const info = await stat(path).catch(() => null);
      if (info && info.mtimeMs < before) await rm(path, { force: true }).catch(() => {});
    }
  }
}
