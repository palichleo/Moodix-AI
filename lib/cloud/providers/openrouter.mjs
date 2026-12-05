import { call, CloudHttpError, dataUrl, mayHaveLeft, number, produced } from '../http.mjs';

/**
 * (0.6.670, cloud-moteur) OpenRouter, pour créer : vidéos (`POST /videos`, puis suivi), images (`POST /images`,
 * réponse directe), sons (`POST /audio/speech`, octets). Formes d'appel lues le 05/12/2026 dans la documentation
 * officielle (API vidéo, guide des images, guide TTS) ; catalogue public lu sans clé (`/videos/models`,
 * `/images/models` et leurs `/endpoints`, `/models?output_modalities=all`).
 *
 * JAMAIS ESSAYÉ AVEC UNE VRAIE CLÉ : seulement contre de faux serveurs qui imitent les réponses documentées
 * (tests/cloud-providers.mjs). La clé est celle du compte de chat (data/remote-llm-keys.json, inchangé).
 */
const BASE = 'https://openrouter.ai/api/v1';
// Ce qu'OpenRouter dit de la durée la plus longue d'un son facturé à la seconde (guide TTS : solde vérifié pour
// 360 s) : le prix « au plus » d'un son.
const SPEECH_MAX_SECONDS = 360;
const LIMIT_SEEDANCE = 'Refuse les images qui peuvent montrer une vraie personne (documentation d’OpenRouter).';
const LIMIT_RUNNING = 'Une vidéo lancée ne peut plus être arrêtée : elle sera payée.';
const LIMIT_VIDEO_INPUT = 'Une vidéo de cet ordinateur ne peut pas lui être donnée (adresse publique exigée).';

const makerOf = name => (String(name).match(/^([^:]{1,40}):/)?.[1] ?? '').trim();

/** Un modèle vidéo du catalogue, normalisé pour la table (lib/model-table.mjs). */
export function videoModel(model) {
  const durations = (model.supported_durations ?? []).filter(value => Number.isFinite(value) && value > 0);
  const text = (model.input_modalities ?? []).some(item => item.type === 'text');
  // Avatars, retouche ou agrandissement d'une vidéo (sans durée à choisir) : aucun verbe de Moodix ne les demande.
  if (!text || !durations.length) return null;
  const frames = model.supported_frame_images ?? [],
    image = (model.input_modalities ?? []).find(item => item.type === 'image'),
    // Des images de référence seulement quand le catalogue n'en fait pas des images de début ou de fin.
    references = image && !image.supported_inputs?.role ? (image.supported_inputs?.references?.max ?? 1) : 0;
  const roles = {
    ...(frames.includes('first_frame') ? { start_image: 1 } : {}),
    ...(frames.includes('last_frame') ? { end_image: 1 } : {}),
    ...(references ? { reference: references } : {}),
  };
  const seedance = /seedance/i.test(model.id);
  return {
    account: 'openrouter',
    providerModel: model.id,
    name: model.name,
    maker: makerOf(model.name),
    media: 'video',
    description: model.description ?? '',
    sound: model.generate_audio === true,
    realPeople: seedance ? false : null,
    limits: [LIMIT_RUNNING, LIMIT_VIDEO_INPUT, ...(seedance ? [LIMIT_SEEDANCE] : [])],
    uses: {
      create_video: {
        roles,
        media: Object.fromEntries(Object.keys(roles).map(role => [role, ['image']])),
        // OpenRouter : ne jamais envoyer ensemble images de début ou de fin et références (guide vidéo).
        apart:
          (roles.start_image || roles.end_image) && roles.reference
            ? [['start_image', 'end_image'], ['reference']]
            : [],
        needs: [],
        fromComputer: { video: false, audio: false },
        durations: {
          min: Math.min(...durations),
          max: Math.max(...durations),
          list: [...durations].sort((a, b) => a - b),
        },
        formats: model.supported_aspect_ratios ?? null,
        resolutions: model.supported_resolutions ?? null,
      },
    },
    price: {
      kind: 'video',
      skus: model.pricing_skus ?? {},
      sizes: model.supported_sizes ?? [],
      resolutions: model.supported_resolutions ?? [],
    },
  };
}

/** Un modèle d'image du catalogue ; `endpoints` : ses fournisseurs et leurs prix, quand ils ont été lus. */
export function imageModel(model, endpoints = null) {
  const image = (model.input_modalities ?? []).find(item => item.type === 'image'),
    span = image?.supported_inputs?.references ?? (image ? { min: 0, max: 1 } : { min: 0, max: 0 }),
    max = number(span.max) ?? 0,
    min = number(span.min) ?? 0;
  const roles = {
    ...(max >= 1 ? { source: 1 } : {}),
    ...(max >= 2 ? { reference: max - 1 } : {}),
  };
  const ratios = model.supported_parameters?.aspect_ratio?.values ?? null;
  return {
    account: 'openrouter',
    providerModel: model.id,
    name: model.name,
    maker: makerOf(model.name),
    media: 'image',
    description: model.description ?? '',
    sound: null,
    realPeople: null,
    limits: [],
    uses: {
      create_image: {
        roles,
        media: Object.fromEntries(Object.keys(roles).map(role => [role, ['image']])),
        apart: [],
        // Un modèle qui ne fait que retoucher (au moins une image exigée) : il lui faut l'image à modifier.
        needs: min >= 1 ? ['source'] : [],
        fromComputer: { video: false, audio: false },
        durations: null,
        formats: ratios ? ratios.filter(value => value !== 'auto') : null,
      },
    },
    // (Relecture, B4) Les prix de chaque fournisseur du modèle : le routage peut en prendre un autre que le premier.
    price: { kind: 'image', pricings: endpoints ? endpoints.map(item => item.pricing ?? []) : null },
  };
}

/** Un modèle de son facturé à la seconde (Seed Audio) : bruitages, ambiances, musique d'après un texte. */
export function speechModel(model) {
  const perSecond = number(model.pricing?.completion),
    perCharacter = number(model.pricing?.prompt);
  // Les voix, facturées au caractère, ne sont pas un usage de Moodix.
  if (!perSecond || perCharacter) return null;
  return {
    account: 'openrouter',
    providerModel: model.id,
    name: model.name,
    maker: makerOf(model.name),
    media: 'audio',
    description: model.description ?? '',
    sound: true,
    realPeople: null,
    limits: [LIMIT_VIDEO_INPUT],
    uses: {
      create_audio: {
        roles: {},
        media: {},
        apart: [],
        needs: [],
        fromComputer: { video: false, audio: false },
        durations: null,
        formats: null,
      },
    },
    price: { kind: 'second', usd: perSecond, maxSeconds: SPEECH_MAX_SECONDS },
  };
}

const chosenResolution = (wanted, list) =>
  list?.length ? (list.includes(wanted) ? wanted : list.includes('720p') ? '720p' : list[0]) : (wanted ?? null);
const heightOf = resolution => {
  const match = /^(\d+)p$/i.exec(String(resolution ?? ''));
  return match ? Number(match[1]) : { '2K': 1440, '4K': 2160 }[resolution] ?? 720;
};
/** La taille en pixels d'une vidéo, d'après sa résolution et son format (pour un prix au jeton vidéo). */
function pixelsOf(price, resolution, format) {
  const [a, b] = String(format || '16:9').split(':').map(Number),
    ratio = a && b ? a / b : 16 / 9,
    short = heightOf(resolution);
  const width = ratio >= 1 ? Math.round(short * ratio) : short,
    height = ratio >= 1 ? short : Math.round(short / ratio);
  const listed = price.sizes
    .map(size => size.split('x').map(Number))
    .find(([w, h]) => Math.min(w, h) === short && Math.abs(w / h - ratio) < 0.05);
  return listed ? { width: listed[0], height: listed[1] } : { width, height };
}

/**
 * Ce que coûtera une création, d'après le catalogue : `{ usd, max, detail }` ; `max` vrai quand `usd` est un
 * plafond (un son facturé à la seconde produite). Null quand le catalogue ne permet pas de le savoir avant (une
 * image facturée au jeton) : une création dont le prix est inconnu n'est jamais proposée.
 */
export function estimate(model, request) {
  const price = model.price;
  if (!price) return null;
  const inputs = request.inputs ?? {},
    count = role => (Array.isArray(inputs[role]) ? inputs[role].length : Number(inputs[role]) || 0);
  if (price.kind === 'image') {
    if (!price.pricings?.length) return null;
    // Le plus cher des fournisseurs du modèle ; une ligne d'une unité inconnue (mégapixel, jeton) : prix inconnu.
    const images = count('source') + count('reference');
    let usd = null;
    // (Relecture 2, R2-9) Les variantes comprises (« high_resolution ») : rien ne dit laquelle sert sans réglage
    // envoyé ; la plus chère de chaque ligne, pour que le prix accordé ne soit pas dépassé.
    const highest = (lines, billable) =>
      Math.max(0, ...lines.filter(item => item.billable === billable).map(item => number(item.cost_usd) ?? 0));
    for (const lines of price.pricings) {
      if (lines.some(item => item.unit !== 'image')) return null;
      if (!lines.some(item => item.billable === 'output_image')) return null;
      const input = highest(lines, 'input_image') + highest(lines, 'input_reference'),
        each = highest(lines, 'output_image') + input * images;
      usd = Math.max(usd ?? 0, each);
    }
    return { usd, max: false, detail: `${usd} $ l’image${images ? ` (${images} image(s) données comprises)` : ''}` };
  }
  if (price.kind === 'second')
    return {
      usd: price.usd * price.maxSeconds,
      max: true,
      detail: `${price.usd} $ par seconde produite, ${price.maxSeconds} s au plus`,
    };
  if (price.kind !== 'video') return null;
  const skus = price.skus,
    seconds = Number(request.seconds),
    resolution = chosenResolution(request.resolution, price.resolutions),
    audio = request.audio !== false && model.sound !== false;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const pick = keys => keys.map(key => number(skus[key])).find(value => value !== null && value !== undefined) ?? null;
  const voice = audio ? 'with' : 'without';
  let usd = null,
    detail = '';
  const perSecond = pick([
    `duration_seconds_${voice}_audio_${resolution}`,
    `duration_seconds_${resolution}`,
    `duration_seconds_${voice}_audio`,
    'duration_seconds',
  ]);
  const cents = pick([
    `cents_per_video_output_second_${resolution}`,
    `cents_per_second_output_${resolution}`,
    'cents_per_second_output',
  ]);
  const token = pick([
    ...(audio ? [] : [`video_tokens_${resolution}_without_audio`, 'video_tokens_without_audio']),
    `video_tokens_${resolution}`,
    'video_tokens',
  ]);
  if (perSecond !== null) {
    usd = perSecond * seconds;
    detail = `${perSecond} $ par seconde en ${resolution}`;
  } else if (cents !== null) {
    usd = (cents / 100) * seconds;
    detail = `${cents / 100} $ par seconde en ${resolution}`;
  } else if (token !== null) {
    // La formule de la fiche du modèle : jetons = hauteur × largeur × durée × 24 / 1024.
    const { width, height } = pixelsOf(price, resolution, request.format),
      tokens = (width * height * seconds * 24) / 1024;
    usd = token * tokens;
    detail = `${Math.round(tokens)} jetons vidéo (${width} × ${height}, ${seconds} s)`;
  }
  if (usd === null) return null;
  const images = count('start_image') + count('end_image') + count('reference'),
    perImage = pick(['cents_per_image_input']);
  if (perImage !== null) usd += (perImage / 100) * images;
  const perReference = pick(['reference_images', 'reference_input_images']);
  if (perReference !== null) usd += perReference * count('reference');
  const minimum = pick(['minimum_cents_per_generation']);
  if (minimum !== null) usd = Math.max(usd, minimum / 100);
  return { usd, max: false, detail, resolution };
}

/** Le message d'une réponse d'erreur d'OpenRouter (`{ error: { message } }`), sans rien d'autre. */
const messageOf = body =>
  String(body?.error?.message ?? (typeof body === 'string' ? body : '') ?? '').slice(0, 400);

/** Une erreur d'OpenRouter, dite en français ; `sent` : la création a pu partir (ne pas la renvoyer). */
export function failure(error, { name = 'ce modèle' } = {}) {
  // (Relecture, H4) Pas de réponse après l'envoi (délai, coupure) : la création a pu partir, comptée et dite.
  if (!(error instanceof CloudHttpError))
    return mayHaveLeft(error)
      ? {
          message: 'OpenRouter n’a pas répondu à temps, ou la connexion a été coupée après l’envoi : la création a ' +
            'pu partir et être facturée. Regardez vos dépenses chez OpenRouter avant de la relancer.',
          sent: true,
        }
      : { message: `OpenRouter est injoignable : ${error.message}`, sent: false };
  const said = messageOf(error.body);
  if (/real person/i.test(said))
    return { message: `${name} refuse les images qui peuvent montrer une vraie personne.`, sent: false };
  const words = {
    400: `${name} refuse un réglage de cette création : ${said}`,
    401: 'La clé du compte OpenRouter est refusée : reconnectez le compte dans Paramètres › Cloud.',
    402: 'Crédit insuffisant sur le compte OpenRouter, ou plafond de sa clé atteint. Rien n’a été facturé.',
    403: `OpenRouter refuse cette création (plafond de la clé ou modération) : ${said} Rien n’a été facturé.`,
    404: `OpenRouter ne trouve pas ce travail : ${said}`,
    409: `OpenRouter refuse : ${said}`,
    410: 'Le fichier n’est plus chez le fournisseur : il a été effacé.',
    413: 'Une image donnée est trop lourde pour OpenRouter.',
    429: 'OpenRouter reçoit trop de demandes : réessayez dans un moment.',
  }[error.status];
  if (words) return { message: words, sent: false };
  // Après une erreur 5xx à l'envoi, la création a pu partir : ne jamais la renvoyer sans regarder (doc).
  return {
    message: `OpenRouter est indisponible (${error.status}). La création a pu partir : regardez vos dépenses chez ` +
      'OpenRouter avant de la relancer.',
    sent: error.status >= 500,
  };
}

/**
 * (Relecture, M2) Où la clé peut aller : l'adresse d'OpenRouter que Moodix connaît, ou un hôte régional d'OpenRouter
 * en https (la documentation dit d'utiliser l'adresse de suivi « as returned »).
 */
export function openRouterUrl(url, base) {
  if (sameOrigin(url, base)) return true;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'openrouter.ai' || parsed.hostname.endsWith('.openrouter.ai')) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}
const sameOrigin = (url, base) => {
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
};

export default {
  id: 'openrouter',
  name: 'OpenRouter',
  // La clé : celle de la connexion OpenRouter du chat (remote-models.mjs, `provider('openrouter')`).
  key: 'remote',
  region: 'États-Unis',
  tried: false,
  docs: [
    'https://openrouter.ai/docs/api_reference/videos.md',
    'https://openrouter.ai/docs/guides/overview/multimodal/image-generation.md',
    'https://openrouter.ai/docs/guides/overview/multimodal/tts.md',
  ],
  base: BASE,
  // Ce qu'un compte de ce service permet de lire en plus : le plafond restant de la clé et ses dépenses du jour, de
  // la semaine et du mois (`GET /key`). Le solde du compte, non (il faut une clé de gestion).
  reads: 'Plafond restant de la clé, dépenses du jour, de la semaine et du mois (GET /key) ; pas le solde.',
  // (0.6.685) « Vos données » : refuser l'apprentissage (`provider.data_collection`), apparaître dans les classements.
  privacy: ['training', 'visible'],

  /** Le catalogue public, relu en direct, sans clé. `detailed` : les identifiants dont lire aussi le prix. */
  async models({ base = BASE, detailed = [] } = {}) {
    const [videos, images, all] = await Promise.all([
      call(`${base}/videos/models`).catch(() => ({ data: [] })),
      call(`${base}/images/models`).catch(() => ({ data: [] })),
      call(`${base}/models?output_modalities=all`).catch(() => ({ data: [] })),
    ]);
    const models = [];
    for (const model of videos.data ?? []) {
      const made = videoModel(model);
      if (made) models.push(made);
    }
    for (const model of images.data ?? []) {
      const wanted = detailed.includes(model.id);
      const endpoints = wanted
        ? ((await call(`${base}/images/models/${model.id}/endpoints`).catch(() => null))?.endpoints ?? null)
        : null;
      models.push(imageModel(model, endpoints));
    }
    for (const model of all.data ?? [])
      if ((model.architecture?.output_modalities ?? []).includes('speech')) {
        const made = speechModel(model);
        if (made) models.push(made);
      }
    return models;
  },

  estimate,

  /** Le corps envoyé pour une création (lu par les tests). */
  body(model, request) {
    const inputs = request.inputs ?? {},
      image = file => ({ type: 'image_url', image_url: { url: dataUrl(file) } });
    if (model.media === 'video') {
      const resolution = chosenResolution(request.resolution, model.price?.resolutions);
      return {
        model: model.providerModel,
        prompt: request.prompt,
        duration: request.seconds,
        ...(resolution ? { resolution } : {}),
        ...(request.format ? { aspect_ratio: request.format } : {}),
        ...(model.sound ? { generate_audio: request.audio !== false } : {}),
        ...(Number.isInteger(request.seed) ? { seed: request.seed } : {}),
        ...((inputs.start_image?.length || inputs.end_image?.length)
          ? {
              frame_images: [
                ...(inputs.start_image ?? []).map(file => ({ ...image(file), frame_type: 'first_frame' })),
                ...(inputs.end_image ?? []).map(file => ({ ...image(file), frame_type: 'last_frame' })),
              ],
            }
          : {}),
        ...(inputs.reference?.length ? { input_references: inputs.reference.map(image) } : {}),
        // Refuser que les fabricants apprennent des images envoyées (réglage « Vos données »).
        provider: { data_collection: request.dataCollection === 'allow' ? 'allow' : 'deny' },
      };
    }
    if (model.media === 'image')
      return {
        model: model.providerModel,
        prompt: request.prompt,
        n: 1,
        ...(request.format ? { aspect_ratio: request.format } : {}),
        ...(Number.isInteger(request.seed) ? { seed: request.seed } : {}),
        response_format: 'b64_json',
        ...([...(inputs.source ?? []), ...(inputs.reference ?? [])].length
          ? { input_references: [...(inputs.source ?? []), ...(inputs.reference ?? [])].map(image) }
          : {}),
        provider: { data_collection: request.dataCollection === 'allow' ? 'allow' : 'deny' },
      };
    // (Relecture, M1) `wav` n'est accepté que par Gemini TTS : les exemples de Seed Audio demandent `mp3`.
    return { model: model.providerModel, input: request.prompt, response_format: 'mp3' };
  },

  /**
   * Envoie la création. Une image et un son reviennent tout de suite (`done`) ; une vidéo donne son travail
   * (`job`), suivi par `poll`.
   */
  async submit({ key, base = BASE, model, request, visible = false, signal = null }) {
    const headers = visible ? {} : { 'X-OpenRouter-App-Visibility': 'hidden' },
      body = this.body(model, request);
    if (model.media === 'video') {
      const job = await call(`${base}/videos`, { method: 'POST', key, json: body, headers, signal });
      if (!job?.id) throw new Error('OpenRouter n’a pas donné de travail.');
      return { job: { id: String(job.id), polling: String(job.polling_url ?? '') } };
    }
    if (model.media === 'image') {
      const sent = { method: 'POST', key, json: body, headers, timeoutMs: 300000, signal };
      const answer = await call(`${base}/images`, sent);
      const item = answer?.data?.[0];
      if (!item?.b64_json) throw new Error('OpenRouter n’a rendu aucune image.');
      return {
        done: {
          files: [{ bytes: Buffer.from(item.b64_json, 'base64'), mime: item.media_type || 'image/png' }],
          cost: number(answer.usage?.cost),
        },
      };
    }
    const answer = await call(`${base}/audio/speech`, {
      method: 'POST',
      key,
      json: body,
      headers,
      as: 'bytes',
      timeoutMs: 600000,
      signal,
    });
    return {
      done: {
        files: [{ bytes: answer.bytes, mime: answer.mime || 'audio/wav' }],
        cost: null,
        generationId: answer.headers.get('x-generation-id') || null,
      },
    };
  },

  /** Où en est une vidéo : `{ state: 'running' | 'done' | 'failed', progress, files, cost, error }`. */
  async poll({ key, base = BASE, job, signal = null }) {
    // La clé ne part que vers l'adresse d'OpenRouter : une adresse de suivi ailleurs est remplacée par la sienne.
    const own = `${base}/videos/${encodeURIComponent(job.id)}`,
      url = job.polling && openRouterUrl(job.polling, base) ? job.polling : own;
    const answer = await call(url, { key, signal });
    if (answer.status === 'completed') {
      const urls = (answer.unsigned_urls ?? []).filter(item => openRouterUrl(item, base));
      const content = urls.length ? urls : [`${base}/videos/${encodeURIComponent(job.id)}/content?index=0`];
      const files = [];
      // (Relecture 2, R2-2) Faite chez OpenRouter : un fichier qui ne se récupère plus ne la rend pas gratuite.
      try {
        for (const item of content) files.push(await call(item, { key, as: 'bytes', timeoutMs: 600000, signal }));
      } catch (error) {
        throw produced(error, number(answer.usage?.cost));
      }
      return { state: 'done', files, cost: number(answer.usage?.cost) };
    }
    if (['failed', 'cancelled', 'expired'].includes(answer.status))
      return {
        state: 'failed',
        error:
          answer.status === 'expired'
            ? 'La vidéo a dépassé le temps maximal chez le fournisseur.'
            : /real person/i.test(answer.error ?? '')
              ? 'Le fournisseur refuse les images qui peuvent montrer une vraie personne.'
              : `Le fournisseur a refusé ou raté la vidéo : ${String(answer.error ?? answer.status).slice(0, 300)}`,
      };
    return { state: 'running', progress: number(answer.progress), detail: answer.status_detail ?? answer.status };
  },

  failure,

  /** Ce que la clé dit de ses dépenses (`GET /key`) ; null quand rien ne se lit. */
  async spending({ key, base = BASE }) {
    const answer = await call(`${base}/key`, { key });
    const data = answer?.data ?? {};
    return {
      limitRemaining: number(data.limit_remaining),
      limit: number(data.limit),
      today: number(data.usage_daily),
      week: number(data.usage_weekly),
      month: number(data.usage_monthly),
    };
  },
};

