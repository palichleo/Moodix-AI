import { statfs as fsStatfs } from 'node:fs/promises';
import { dirname, parse, resolve } from 'node:path';
import { preparable, preparationBytes } from './python-environment.mjs';

/**
 * (0.6.591) What the first launch reads of the server (public/first-launch.mjs, claude_design/premier-lancement):
 * the folder of the models with the free room of its disk (« Où ranger les modèles ? »), and Python and its
 * libraries (« Installation »), prepared there for every model, a local one or one on line.
 * - Python is prepared where its preparation is defined (lib/python-environment.mjs, PREPARATION: Windows and Linux
 *   x64); elsewhere (a Mac) its line is not shown: nothing is made up for it.
 * - A Python of the user's (Paramètres › Génération) is ready as it is.
 */

/**
 * The free room of the disk that holds `path`, read on the nearest folder that is there (a folder of the models not
 * made yet); null when none can be read. `disk`: « D: » on Windows, « / » elsewhere.
 */
export async function diskSpace(path, { statfs = fsStatfs } = {}) {
  let at = resolve(path);
  for (;;) {
    try {
      const info = await statfs(at);
      return {
        free: Number(info.bavail) * Number(info.bsize),
        total: Number(info.blocks) * Number(info.bsize),
        disk: parse(at).root.replace(/[\\/]+$/, '') || '/',
      };
    } catch {
      const up = dirname(at);
      if (up === at) return null;
      at = up;
    }
  }
}

/** Python and its libraries as the first launch shows them: whether they are prepared here, their preparation. */
export async function pythonView(generation, { platform = process.platform, arch = process.arch } = {}) {
  const own = Boolean(generation.config.pythonPath),
    available = own || preparable(platform, arch),
    environment = generation.environment,
    status = environment.status?.() ?? { state: 'idle', progress: '', error: '' };
  let state = own ? 'ready' : status.state;
  if (available && state === 'idle' && (await environment.prepared?.().catch(() => false))) state = 'ready';
  return {
    available,
    state,
    progress: state === 'installing' ? status.progress || '' : '',
    error: state === 'error' ? status.error || '' : '',
    bytes: own ? 0 : preparationBytes(platform),
  };
}

/** All of it: Python, the folder of the models and its disk. */
export async function setupView(generation, { platform, arch, statfs } = {}) {
  const folder = generation.modelsDir();
  return {
    python: await pythonView(generation, { platform, arch }),
    folder: { path: folder, ...((await diskSpace(folder, { statfs })) ?? { free: null, total: null, disk: '' }) },
  };
}
