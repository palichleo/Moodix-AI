/**
 * (0.6.670, cloud-moteur) Ce que les adaptateurs des comptes cloud demandent au réseau : une requête, sa réponse
 * lue (JSON, texte ou octets), un délai maximal. Jamais de clé dans un message d'erreur ni dans un journal : seuls
 * l'adresse sans paramètres et le code de réponse en sortent.
 */
export class CloudHttpError extends Error {
  constructor(status, body, url) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
    this.where = url;
  }
}

const MAX_BYTES = 512 * 1024 * 1024;

/** Une requête : `json` envoie un corps JSON ; `as` : 'json' (par défaut), 'text' ou 'bytes'. */
export async function call(url, { method = 'GET', key = '', headers = {}, json, as = 'json', timeoutMs = 60000 } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      // Rien qui nomme l'utilisateur : le nom de l'application seulement.
      'User-Agent': 'Moodix',
      ...headers,
    },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const type = response.headers.get('content-type') || '';
  if (!response.ok) {
    let body = null;
    try {
      body = type.includes('json') ? await response.json() : (await response.text()).slice(0, 2000);
    } catch {
      body = null;
    }
    throw new CloudHttpError(response.status, body, String(url).split('?')[0]);
  }
  if (as === 'bytes') {
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_BYTES) throw new Error('Fichier trop volumineux.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error('Fichier trop volumineux.');
    return { bytes, mime: type.split(';')[0].trim(), headers: response.headers };
  }
  if (as === 'text') return response.text();
  if (as === 'both') {
    if (type.includes('json')) return { json: await response.json(), headers: response.headers };
    const bytes = Buffer.from(await response.arrayBuffer());
    return { bytes, mime: type.split(';')[0].trim(), headers: response.headers };
  }
  return response.json();
}

/** Un nombre lu dans un catalogue (souvent écrit en texte : "0.0000035"). */
export const number = value => {
  const read = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(read) ? read : null;
};

/** Une image en adresse `data:` (ce que les API acceptent pour un fichier de l'ordinateur). */
export const dataUrl = ({ bytes, mime }) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
