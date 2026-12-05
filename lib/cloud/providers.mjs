import { readdir } from 'node:fs/promises';

/**
 * (0.6.674, cloud-moteur, étape 5) Les comptes de création, comme une liste de fournisseurs : un fichier par
 * fournisseur dans lib/cloud/providers/, lu ici. Ajouter un fournisseur = un fichier de plus, qui rend par défaut un
 * objet de cette forme (rien d'autre à toucher) :
 *
 * { id, name, key: 'remote' | 'own', region, tried: false, docs: [..], base, reads,
 *   models({ base, catalogBase, detailed }), estimate(model, request), body(model, request),
 *   submit({ key, base, model, request }), poll({ key, base, job, model }), failure(error, { name }),
 *   spending?({ key, base }) }
 *
 * `key: 'remote'` : la clé de la connexion de chat de ce fournisseur (data/remote-llm-keys.json, inchangé) ;
 * `'own'` : une clé collée pour créer seulement, rangée de la même façon (data/cloud-keys.json).
 * `tried: false` : jamais essayé avec une vraie clé (dit dans Paramètres › Cloud).
 */
const REQUIRED = ['id', 'name', 'key', 'models', 'estimate', 'submit', 'poll', 'failure'];
const folder = new URL('./providers/', import.meta.url);

/** Vrai pour un fournisseur bien formé ; les autres sont laissés de côté (et le journal le dit). */
export function wellFormed(provider) {
  return (
    provider &&
    typeof provider === 'object' &&
    REQUIRED.every(key => provider[key] !== undefined) &&
    /^[a-z][a-z0-9-]{1,30}$/.test(provider.id) &&
    ['remote', 'own'].includes(provider.key) &&
    ['models', 'estimate', 'submit', 'poll', 'failure'].every(key => typeof provider[key] === 'function')
  );
}

let cache = null;
/** Les fournisseurs, par leur identifiant, dans l'ordre de leurs fichiers (OpenRouter d'abord). */
export async function loadProviders() {
  if (cache) return cache;
  const files = (await readdir(folder)).filter(name => name.endsWith('.mjs')).sort();
  const found = new Map();
  for (const file of files) {
    const provider = (await import(new URL(file, folder))).default;
    if (!wellFormed(provider)) {
      console.error(`Fournisseur cloud mal formé, laissé de côté : ${file}`);
      continue;
    }
    found.set(provider.id, provider);
  }
  // OpenRouter en tête : celui que Moodix connaît déjà par le chat.
  const rank = id => (id === 'openrouter' ? 0 : 1);
  cache = new Map([...found].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)));
  return cache;
}
