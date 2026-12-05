import { randomUUID } from 'node:crypto';
import { call, CloudHttpError, dataUrl, fileUrl, mayHaveLeft, number, produced } from '../http.mjs';

/**
 * (0.6.672, cloud-moteur) Runware, pour créer avec la clé de l'utilisateur (sans accord écrit préalable selon les
 * rapports du 05/12 : « Runware · Rien », conditions du 02/12/2026). Une seule adresse, `POST /v1`, des tâches en
 * tableau : `imageInference`, `videoInference` (envoyée en `async`, suivie par `getResponse`), `audioInference`.
 * Catalogue public lu sans clé : `/docs/models/index.json` (les modèles, leurs capacités) et, modèle par modèle,
 * `/docs/models/<id>/schema.json` (ses entrées, ses durées, son prix dans `info["x-pricing"]`). Documentation lue le
 * 05/12/2026 (Pricing, Task Polling, Authentication, schémas).
 *
 * JAMAIS ESSAYÉ AVEC UNE VRAIE CLÉ : seulement contre de faux serveurs qui imitent les réponses documentées.
 */
const BASE = 'https://api.runware.ai/v1';
const DOCS = 'https://runware.ai/docs/models';
const LIMIT_RUNNING = 'Une vidéo lancée continue chez Runware et sera payée, même si Moodix cesse de la suivre.';
const LIMIT_VIDEO_INPUT = 'Une vidéo ou un son de cet ordinateur ne peut pas lui être donné ici.';

const MEDIA = { videoInference: 'video', imageInference: 'image', audioInference: 'audio' };

/** Les paires largeur × hauteur qu'un schéma autorise (`{ width: { const }, height: { const } }`). */
function pairsOf(schema) {
  const pairs = [];
  const visit = (item, depth = 0) => {
    if (!item || typeof item !== 'object' || depth > 12) return;
    const width = item.properties?.width?.const,
      height = item.properties?.height?.const;
    if (Number.isInteger(width) && Number.isInteger(height)) pairs.push({ width, height, title: item.title ?? '' });
    for (const child of Object.values(item)) visit(child, depth + 1);
  };
  visit(schema);
  return pairs;
}

/** Les durées qu'un schéma autorise, en secondes : `{ min, max, list }`, ou null. */
function durationsOf(spec) {
  if (!spec) return null;
  if (Array.isArray(spec.enum)) {
    const list = spec.enum.filter(Number.isFinite).sort((a, b) => a - b);
    return list.length ? { min: list[0], max: list.at(-1), list } : null;
  }
  const ranged = [spec, ...(spec.oneOf ?? []), ...(spec.anyOf ?? [])].find(
    item => Number.isFinite(item?.minimum) && Number.isFinite(item?.maximum),
  );
  return ranged ? { min: ranged.minimum, max: ranged.maximum } : null;
}

/** Un modèle de l'index (sans son schéma) : ce que disent ses capacités ; son prix reste à lire. */
export function indexModel(item) {
  const caps = new Set(item.capabilities ?? []);
  const uses = {};
  const base = {
    media: {},
    apart: [],
    needs: [],
    fromComputer: { video: false, audio: false },
    durations: null,
    formats: null,
  };
  if (caps.has('text-to-video') || caps.has('image-to-video'))
    uses.create_video = {
      ...base,
      roles: caps.has('image-to-video') ? { start_image: 1 } : {},
      needs: caps.has('text-to-video') ? [] : ['start_image'],
    };
  if (caps.has('text-to-image') || caps.has('image-to-image'))
    uses.create_image = {
      ...base,
      roles: caps.has('image-to-image') || caps.has('edit') ? { source: 1 } : {},
      needs: caps.has('text-to-image') ? [] : ['source'],
    };
  if (caps.has('text-to-audio')) uses.create_audio = { ...base, roles: {} };
  if (!Object.keys(uses).length || item.status !== 'live') return null;
  return {
    account: 'runware',
    providerModel: item.air,
    docId: item.id,
    name: item.name,
    maker: '',
    media: uses.create_video ? 'video' : uses.create_image ? 'image' : 'audio',
    description: '',
    sound: caps.has('audio') ? true : null,
    realPeople: null,
    limits: [],
    uses,
    price: null,
    // (0.6.774, relecture de l'interface, F) Son prix est dans son schéma, lu quand il est ajouté (detailed) : il
    // n'est pas inconnu, seulement pas encore lu.
    unread: true,
  };
}

/** Un modèle d'après son schéma : ses modes (les entrées qui vont ensemble), ses durées, son prix. */
export function schemaModel(item, schema) {
  const info = schema?.info ?? {},
    task = schema?.components?.schemas?.RequestBody?.items ?? {},
    properties = task.properties ?? {},
    inputs = properties.inputs?.properties ?? {},
    taskType = properties.taskType?.const,
    media = MEDIA[taskType];
  if (!media) return null;
  const modes = info['x-modes'] ?? [],
    frames = new Set(modes.flatMap(mode => mode.frames ?? [])),
    framed = modes.some(mode => mode.inputs?.includes('frameImages')),
    referenced = modes.some(mode => mode.inputs?.includes('referenceImages'));
  const references = referenced ? (inputs.referenceImages?.maxItems ?? 1) : 0;
  const caps = info['x-capabilities'] ?? item.capabilities ?? [];
  let verb, roles;
  if (media === 'video') {
    verb = 'create_video';
    roles = {
      ...(framed && (frames.has('first') || !frames.size) ? { start_image: 1 } : {}),
      ...(framed && frames.has('last') ? { end_image: 1 } : {}),
      ...(references ? { reference: references } : {}),
    };
  } else if (media === 'image') {
    verb = 'create_image';
    roles = { ...(references ? { source: 1 } : {}), ...(references > 1 ? { reference: references - 1 } : {}) };
  } else {
    verb = 'create_audio';
    roles = {};
  }
  // Images de début et références ensemble : seulement si un mode les réunit.
  const together = modes.some(mode => mode.inputs?.includes('frameImages') && mode.inputs?.includes('referenceImages'));
  const apart = framed && references && !together ? [['start_image', 'end_image'], ['reference']] : [];
  const textual = modes.some(mode => !(mode.inputs ?? []).length) || !modes.length;
  const pricing = info['x-pricing'] ?? null;
  return {
    account: 'runware',
    providerModel: info['x-air-id'] ?? item.air,
    docId: item.id,
    name: item.name ?? info.title?.replace(/^Runware API - /, ''),
    maker: info['x-creator']?.name ?? '',
    media,
    description: info.summary ?? info.description ?? '',
    sound: media === 'audio' ? true : caps.includes('audio') ? true : media === 'video' ? false : null,
    realPeople: null,
    limits: [...(media === 'video' ? [LIMIT_RUNNING] : []), LIMIT_VIDEO_INPUT],
    uses: {
      [verb]: {
        roles,
        media: Object.fromEntries(Object.keys(roles).map(role => [role, ['image']])),
        apart: apart.filter(group => group.some(role => roles[role])),
        needs: textual ? [] : media === 'image' ? ['source'] : ['start_image'],
        fromComputer: { video: false, audio: false },
        // (Relecture, B5) Un son aussi : la durée envoyée est celle de son prix.
        durations: media === 'image' ? null : durationsOf(properties.duration),
        formats: null,
        resolutions: properties.resolution?.enum ?? null,
      },
    },
    price: pricing?.rates?.length ? { kind: 'rates', rates: pricing.rates } : null,
    request: {
      taskType,
      pairs: pairsOf(schema?.components?.schemas?.RequestBody),
      resolutions: properties.resolution?.enum ?? [],
      audioSetting: Boolean(properties.settings?.properties?.audio),
      durationKind: properties.duration?.type === 'number' ? 'number' : 'integer',
    },
  };
}

/**
 * (Relecture du 05/12, C2) La résolution qui part, la même pour le prix et pour l'envoi : celle de la demande quand
 * le modèle la fait, sinon 720p, sinon la première qu'il dit.
 */
export function resolutionOf(model, request) {
  const list = model.request?.resolutions ?? [];
  if (!list.length) return null;
  return list.includes(request.resolution) ? request.resolution : list.includes('720p') ? '720p' : list[0];
}

/** Le prix d'une création d'après les tarifs publiés : le plus prudent de ceux qui peuvent s'appliquer. */
export function estimate(model, request) {
  const rates = model.price?.rates;
  if (!rates?.length) return null;
  const inputs = request.inputs ?? {},
    count = role => (Array.isArray(inputs[role]) ? inputs[role].length : Number(inputs[role]) || 0),
    resolution = resolutionOf(model, request) ?? '',
    audio = request.audio !== false,
    label = rate => String(rate.label ?? '').toLowerCase();
  const fits = rate => {
    const said = label(rate);
    if (!said) return true;
    if (/video to video/.test(said)) return false;
    if (/without audio/.test(said) && audio && model.sound) return false;
    if (/with audio/.test(said) && !/without/.test(said) && !audio) return false;
    const mentions = /\d+p|\dk/.test(said);
    return !mentions || !resolution || said.includes(String(resolution).toLowerCase()) || /up to/.test(said);
  };
  const highest = list => (list.length ? Math.max(...list.map(rate => number(rate.amount) ?? 0)) : null);
  let usd = null,
    detail = '';
  if (model.media === 'video' || model.media === 'audio') {
    // (Relecture 2, R2-6) À la seconde, le prix n'est connu que pour la durée envoyée : sans durée dans la demande (un
    // schéma qui ne la dit pas), le service choisit la sienne, et le prix d'avant n'en est pas un.
    const perSecond = rates.filter(rate => rate.unit === 'durationSecond'),
      chosen = highest(perSecond.filter(fits)) ?? highest(perSecond),
      seconds = Number(request.seconds);
    if (chosen === null || !(seconds > 0)) return null;
    usd = chosen * seconds;
    detail = `${chosen} $ par seconde, ${seconds} s`;
  } else {
    const outputs = rates.filter(rate => rate.unit === 'output'),
      chosen = highest(outputs.filter(fits)) ?? highest(outputs);
    if (chosen === null) return null;
    usd = chosen;
    detail = `${chosen} $ l’image`;
  }
  const perImage = highest(rates.filter(rate => rate.unit === 'inputImage'));
  if (perImage) usd += perImage * (count('source') + count('reference') + count('start_image') + count('end_image'));
  return { usd, max: false, detail };
}

/** Le message d'une erreur de Runware (`{ errors: [{ code, message }] }`), en français. */
export function failure(error, { name = 'ce modèle' } = {}) {
  if (!(error instanceof CloudHttpError))
    return mayHaveLeft(error)
      ? {
          message: 'Runware n’a pas répondu à temps, ou la connexion a été coupée après l’envoi : la création a pu ' +
            'partir et être facturée. Regardez vos dépenses chez Runware avant de la relancer.',
          sent: true,
        }
      : { message: `Runware est injoignable : ${error.message}`, sent: false };
  const first = error.body?.errors?.[0] ?? error.body?.data?.[0]?.error ?? {},
    said = String(first.message ?? '').slice(0, 300);
  const words = {
    400: `${name} refuse un réglage de cette création : ${said}`,
    401: 'La clé Runware est refusée : vérifiez-la dans Paramètres › Cloud.',
    402: 'Solde insuffisant sur le compte Runware. Rien n’a été facturé.',
    403: `Runware refuse cette création : ${said}`,
    429: 'Runware reçoit trop de demandes : réessayez dans un moment.',
  }[error.status];
  if (words) return { message: words, sent: false };
  return {
    message: `Runware est indisponible (${error.status}). La création a pu partir : regardez vos dépenses chez ` +
      'Runware avant de la relancer.',
    sent: error.status >= 500,
  };
}

const heightOf = resolution => {
  const match = /^(\d+)p$/i.exec(String(resolution ?? ''));
  return match ? Number(match[1]) : 720;
};

export default {
  id: 'runware',
  name: 'Runware',
  // Une clé collée par l'utilisateur, gardée dans data/cloud-keys.json comme les clés du chat.
  key: 'own',
  region: 'États-Unis, Allemagne, Roumanie (sans choix)',
  tried: false,
  docs: [
    'https://runware.ai/docs/models-api/pricing.md',
    'https://runware.ai/docs/models-api/task-polling.md',
    'https://runware.ai/docs/models/index.json',
  ],
  base: BASE,
  catalogBase: DOCS,
  reads: 'Le coût de chaque création (includeCost) ; le solde du compte n’est pas lu par Moodix.',

  /** L'index public ; pour les modèles `detailed` (leurs identifiants AIR), leur schéma aussi. */
  async models({ catalogBase = DOCS, detailed = [] } = {}) {
    const index = await call(`${catalogBase}/index.json`).catch(() => []);
    const models = [];
    for (const item of Array.isArray(index) ? index : []) {
      if (detailed.includes(item.air)) {
        const schema = await call(`${catalogBase}/${encodeURIComponent(item.id)}/schema.json`).catch(() => null);
        const made = schema ? schemaModel(item, schema) : null;
        if (made) {
          models.push(made);
          continue;
        }
      }
      const made = indexModel(item);
      if (made) models.push(made);
    }
    return models;
  },

  estimate,

  /** La tâche envoyée pour une création (lue par les tests). */
  body(model, request, taskUUID = randomUUID()) {
    const inputs = request.inputs ?? {},
      shape = model.request ?? {},
      media = model.media;
    const task = {
      taskType: shape.taskType ?? { video: 'videoInference', image: 'imageInference', audio: 'audioInference' }[media],
      taskUUID,
      model: model.providerModel,
      positivePrompt: request.prompt,
      includeCost: true,
      numberResults: 1,
      ...(Number.isInteger(request.seed) ? { seed: request.seed } : {}),
    };
    const frames = [
        ...(inputs.start_image ?? []).map(file => ({ image: dataUrl(file), frame: 'first' })),
        ...(inputs.end_image ?? []).map(file => ({ image: dataUrl(file), frame: 'last' })),
      ],
      references = [...(inputs.source ?? []), ...(inputs.reference ?? [])].map(dataUrl);
    if (frames.length || references.length)
      task.inputs = {
        ...(frames.length ? { frameImages: frames } : {}),
        ...(references.length ? { referenceImages: references } : {}),
      };
    if (media === 'video') {
      task.deliveryMethod = 'async';
      task.outputType = 'URL';
      task.outputFormat = 'MP4';
      if (request.seconds) task.duration = Math.round(request.seconds);
      const resolution = resolutionOf(model, request);
      if (task.inputs) {
        if (resolution) task.resolution = resolution;
      } else {
        // Sans image donnée, la largeur et la hauteur (une paire que le schéma autorise, du format demandé).
        const [a, b] = String(request.format || '16:9').split(':').map(Number),
          ratio = a && b ? a / b : 16 / 9,
          short = heightOf(resolution);
        const pair = shape.pairs?.find(
          item => Math.min(item.width, item.height) === short && Math.abs(item.width / item.height - ratio) < 0.05,
        );
        task.width = pair?.width ?? (ratio >= 1 ? Math.round((short * ratio) / 16) * 16 : short);
        task.height = pair?.height ?? (ratio >= 1 ? short : Math.round(short / ratio / 16) * 16);
      }
      if (shape.audioSetting) task.settings = { audio: request.audio !== false };
    } else if (media === 'image') {
      task.outputType = 'base64Data';
      task.outputFormat = 'PNG';
      if (shape.resolutions?.length) task.resolution = resolutionOf(model, request);
      else if (!task.inputs) Object.assign(task, { width: 1024, height: 1024 });
    } else {
      task.outputType = 'base64Data';
      task.outputFormat = 'WAV';
      if (request.seconds) task.duration = request.seconds;
    }
    return task;
  },

  /** Envoie la tâche : une vidéo part en `async` et se suit ; une image ou un son revient tout de suite. */
  async submit({ key, base = BASE, model, request, signal = null }) {
    const task = this.body(model, request);
    const answer = await call(base, { method: 'POST', key, json: [task], timeoutMs: 180000, signal });
    // (Relecture, H3) Une tâche refusée revient dans `errors`, même avec une réponse 200 : dite, jamais suivie.
    const refused = (answer?.errors ?? []).find(row => !row.taskUUID || row.taskUUID === task.taskUUID);
    if (refused) throw new CloudHttpError(400, { errors: [refused] }, base);
    const item = (answer?.data ?? []).find(row => row.taskUUID === task.taskUUID) ?? answer?.data?.[0];
    if (model.media === 'video' || item?.status === 'processing')
      return { job: { id: task.taskUUID } };
    return { done: await this.result(item, model, { base, signal }) };
  },

  /** Le fichier d'une tâche finie : en base64 dans la réponse, ou à son adresse (sans la clé). */
  async result(item, model, { base = BASE, signal = null } = {}) {
    const data = item?.imageBase64Data ?? item?.audioBase64Data ?? item?.videoBase64Data,
      url = item?.videoURL ?? item?.imageURL ?? item?.audioURL;
    const mime = { video: 'video/mp4', image: 'image/png', audio: 'audio/wav' }[model.media];
    if (data) return { files: [{ bytes: Buffer.from(data, 'base64'), mime }], cost: number(item.cost) };
    if (url) {
      // L'adresse d'un fichier fini : téléchargée tout de suite, jamais avec la clé, et seulement une adresse publique
      // en https (relecture, M6) ; un fichier qui n'est pas du genre attendu est refusé (#save).
      // (Relecture 2, R2-2) La création est faite chez Runware : un fichier qui ne se récupère pas reste dû.
      if (!fileUrl(url, base)) {
        const refused = new Error('Runware donne le fichier à une adresse refusée (ni https, ni publique).');
        throw produced(refused, number(item.cost));
      }
      let file;
      try {
        file = await call(url, { as: 'bytes', timeoutMs: 600000, signal });
      } catch (error) {
        throw produced(error, number(item.cost));
      }
      return { files: [{ bytes: file.bytes, mime: file.mime || mime }], cost: number(item.cost) };
    }
    throw new Error('Runware n’a rendu aucun fichier.');
  },

  async poll({ key, base = BASE, job, model, signal = null }) {
    const ask = [{ taskType: 'getResponse', taskUUID: job.id }];
    const answer = await call(base, { method: 'POST', key, json: ask, signal });
    // (Relecture, H3) Une tâche ratée revient dans `errors` : ratée, pas « en cours ».
    const failed = (answer?.errors ?? []).find(row => row.taskUUID === job.id);
    if (failed)
      return { state: 'failed', error: `Runware a raté la création : ${String(failed.message ?? '').slice(0, 300)}` };
    const item = (answer?.data ?? []).find(row => row.taskUUID === job.id) ?? answer?.data?.[0];
    if (!item || item.status === 'processing') return { state: 'running', progress: number(item?.progress) };
    if (item.status === 'error' || item.error)
      return {
        state: 'failed',
        error: `Runware a raté la création : ${String(item.error?.message ?? '').slice(0, 300)}`,
      };
    return { state: 'done', ...(await this.result(item, model, { base, signal })) };
  },

  failure,
};
