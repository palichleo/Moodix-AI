/**
 * (0.6.583) Whether the file of a take is still in the folder of the outputs. A file the user deleted there
 * by hand (`output\objet\…glb`) left its take in the Sortie of the Studio, the Bibliothèque and the Archives,
 * an empty box with a broken picture (capture of 2/12, PRISE 168 to 178): « S'il l'a supprimé, c'est qu'il
 * voulait le supprimer ». Such a take is no longer shown; its record stays in the history, untouched, and
 * the take comes back with its file.
 *
 * One reading of each folder (the folder of the outputs, then image, video, son, objet) per listing, not one
 * per file: 2 000 names read in 0.5 ms where 2 000 lstat took 50 ms (measured on F:, 2/12). In doubt, a take
 * is shown: the folder of the outputs that cannot be read (gone, moved, a disk unplugged), a folder of a kind
 * that answers anything but « absent ». Only a folder of a kind absent from a folder of the outputs that is
 * there says that its files are gone (the user deleted `objet` itself).
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { OUTPUT_FOLDERS } from './output-names.mjs';

// Windows and macOS compare names without their case: a name written otherwise is the same file there.
const folded = process.platform === 'linux' ? name => name : name => name.toLowerCase();

async function names(directory) {
  try {
    return new Set((await readdir(directory)).map(folded));
  } catch (error) {
    return error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'absent' : null;
  }
}

/**
 * Reads `root` once. `gone(record, index)` checks the requested output, defaulting to the first.
 * Files of an earlier ComfyUI are outside this folder and cannot be checked here.
 */
export async function outputPresence(root) {
  const top = await names(root);
  if (!(top instanceof Set)) return { gone: (record, index = 0) => record?.outputs?.[index]?.removed === true };
  const folders = new Map([['', top]]);
  await Promise.all(
    Object.values(OUTPUT_FOLDERS).map(async folder => {
      const read = await names(join(root, folder));
      folders.set(folder, read === 'absent' ? new Set() : read);
    }),
  );
  return {
    gone(record, index = 0) {
      const output = record?.outputs?.[index];
      if (output?.removed) return true;
      if (record?.provider !== 'native') return false;
      const source = output?.source;
      if (typeof source?.filename !== 'string' || typeof source.subfolder !== 'string') return false;
      const listed = folders.get(source.subfolder);
      return listed instanceof Set && !listed.has(folded(source.filename));
    },
  };
}
