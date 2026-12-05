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
// Ce qui dit qu'une requête n'a jamais atteint le service (nom inconnu, connexion refusée) : rien n'a pu partir.
const NEVER_SENT = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'EHOSTUNREACH']);

/**
 * (Relecture du 05/12, H4) Une erreur qui n'est pas une réponse du service, une fois la demande partie (délai
 * dépassé, connexion coupée, arrêt) : la création « a pu partir » et peut être facturée. Seule une connexion jamais
 * établie dit le contraire.
 */
export function mayHaveLeft(error) {
  const code = error?.cause?.code ?? error?.code;
  return !NEVER_SENT.has(code);
}

/**
 * (Relecture 2, R2-2) Une erreur arrivée en récupérant le fichier d'une création que le service dit faite : elle est
 * due (son coût, quand il est dit, la compte), jamais « refusée » ni « ratée ». `cost` : ce que le service en dit.
 */
export const produced = (error, cost = null) => {
  const marked = error instanceof Error ? error : new Error(String(error));
  return Object.assign(marked, { produced: true, cost: Number.isFinite(cost) ? cost : null });
};

/**
 * (Relecture, M6) Une adresse de fichier donnée par un service, qui peut être téléchargée sans clé : en https, vers un
 * nom public (ni cet ordinateur, ni le réseau de la maison, ni une adresse interne) ; ou l'adresse du service
 * lui-même (`trusted`, celle que Moodix lui donne : les faux services des tests y sont).
 */
export function fileUrl(url, trusted = '') {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  try {
    if (trusted && parsed.origin === new URL(trusted).origin) return true;
  } catch {
    // (Une adresse de service mal écrite ne vaut rien ici.)
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal'))
    return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host))
    return (
      !/^(0\.|10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host) &&
      !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    );
  if (host.includes(':')) return !/^(::1?$|fe80:|f[cd][0-9a-f]{2}:|::ffff:)/.test(host);
  return host.includes('.');
}

/** Le corps d'une réponse lu au plus jusqu'à `limit` octets : au-delà, refusé avant d'être gardé en mémoire. */
async function bounded(response, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new Error('Fichier trop volumineux.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Une requête : `json` envoie un corps JSON ; `as` : 'json' (par défaut), 'text' ou 'bytes'. */
export async function call(
  url,
  {
    method = 'GET',
    key = '',
    headers = {},
    json,
    as = 'json',
    timeoutMs = 60000,
    signal = null,
    limit = MAX_BYTES,
    hops = 0,
  } = {},
) {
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
    // (Relecture, M6) Un fichier : une redirection n'est suivie que vers une adresse publique, et sans la clé.
    // (Relecture 2, R2-5) Aucune redirection suivie d'elle-même : fetch renvoyait la demande (prompt, images) à
    // l'hôte nommé par la réponse. Elle est vérifiée ici avant d'être suivie.
    redirect: 'manual',
    // (Relecture, M5) Arrêté avec la création (fermer Moodix n'attend pas la fin d'un délai de dix minutes).
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  });
  if (as === 'bytes' && response.status >= 300 && response.status < 400) {
    const next = new URL(response.headers.get('location') || '', url).href;
    if (hops >= 3 || !fileUrl(next)) throw new Error('Le service renvoie le fichier vers une adresse refusée.');
    return call(next, { as, timeoutMs, signal, limit, hops: hops + 1 });
  }
  if (response.status >= 300 && response.status < 400) {
    // Chez le même service, la même demande ; ailleurs, seulement une lecture sans clé ni corps (un catalogue public)
    // vers une adresse publique en https. Le reste n'est jamais suivi : rien ne part vers un autre hôte.
    // (Comme fetch : 307 et 308 gardent la demande ; les autres deviennent une lecture, sans corps.)
    const next = new URL(response.headers.get('location') || '', url).href,
      keep = [307, 308].includes(response.status),
      same = new URL(next).origin === new URL(url).origin,
      bare = (keep ? method : 'GET') === 'GET' && !key && (keep ? json : undefined) === undefined;
    if (hops >= 3 || !(same || (bare && fileUrl(next))))
      throw new Error('Le service renvoie la demande vers une autre adresse : elle n’est pas suivie.');
    return call(next, {
      ...(keep ? { method, json } : {}),
      key,
      headers,
      as,
      timeoutMs,
      signal,
      limit,
      hops: hops + 1,
    });
  }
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
    if (length > limit) throw new Error('Fichier trop volumineux.');
    const bytes = await bounded(response, limit);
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
