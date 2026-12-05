import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { problem } from './engine.mjs';

/**
 * (0.6.683, Paramètres › Modèles › Localiser mes modèles) « Ouvrir » a folder of the models in the explorer of the
 * system (maquette du 05/12: « Dossier des modèles : le chemin en mono, Changer, Ouvrir »). Only one of the folders
 * the settings name (`allowed`: the folder of the models and those set apart), and only when it is there: the page
 * cannot have any other path opened. Nothing is read or written in it.
 */
export async function openFolder(path, allowed, { platform = process.platform, spawnProcess = spawn } = {}) {
  if (typeof path !== 'string' || !path.trim()) throw problem('Aucun dossier à ouvrir.');
  const asked = resolve(path.trim()),
    same = item => (platform === 'win32' ? item.toLowerCase() === asked.toLowerCase() : item === asked);
  if (!(allowed ?? []).filter(item => typeof item === 'string' && item).map(item => resolve(item)).some(same))
    throw problem('Seuls les dossiers des modèles s’ouvrent d’ici.');
  const found = await stat(asked).catch(() => null);
  if (!found?.isDirectory()) throw problem('Ce dossier n’existe pas encore sur cet ordinateur.', 404);
  const command = platform === 'win32' ? 'explorer.exe' : platform === 'darwin' ? 'open' : 'xdg-open',
    child = spawnProcess(command, [asked], { stdio: 'ignore', detached: true, shell: false });
  child.once?.('error', () => {});
  child.unref?.();
  return { opened: asked };
}
