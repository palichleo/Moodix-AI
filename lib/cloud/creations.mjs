import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson } from '../update-files.mjs';
import { problem } from '../engine.mjs';
import { TASKS } from '../tasks.mjs';
import { cloudEntries, cloudId, cloudName } from '../model-table.mjs';
import { check, givenOf } from '../model-guard.mjs';
import { CloudHttpError } from './http.mjs';
import { creationName, modelSlug, OUTPUT_FOLDERS } from '../output-names.mjs';
import { imageSize } from '../image-size.mjs';
import { chatImageParts } from '../tool-runtime.mjs';
import { loadProviders } from './providers.mjs';
import { CloudKeys } from './keys.mjs';
import { CloudLedger, dollars, spentOf } from './ledger.mjs';
import { citedNote } from '../cited-resources.mjs';

/**
 * (0.6.675, cloud-moteur, étape 6) Les créations CLOUD de bout en bout, côté serveur :
 * - un interrupteur par compte, « Créer des images, des vidéos et des sons », ÉTEINT par défaut : sans lui, aucun
 *   modèle cloud n'apparaît nulle part (ni table, ni Moodix AI, ni chat) ; la première fois, l'accord du compte
 *   (payant, une vidéo lancée ne s'arrête plus, ce qui part et où, 18 ans, plafond) est exigé ;
 * - le prix estimé depuis le catalogue, avant la proposition ; un modèle dont le prix n'est pas publié avant n'est
 *   jamais proposé ;
 * - l'accord à CHAQUE création, images comprises, imposé ici : une création cloud n'est envoyée qu'avec le jeton de
 *   sa proposition et un accord (`cloudAgreement`) lié à cette demande et à ce prix, au clic « once » de
 *   l'utilisateur. Aucun réglage, aucun départ tout seul (« auto », « always ») ne le lève ;
 * - le plafond local du compte (10, 25, 50 $ ou aucun, décision B.10), tenu par le registre et vérifié avant l'envoi ;
 * - l'envoi, le suivi (relu toutes les `pollMs`), la récupération du fichier, la prise rangée dans les Archives comme
 *   une prise locale, sa fiche disant le modèle, le compte et le prix ; les erreurs du service dites en français ;
 * - une création à la fois, cloud compris (B.11) : le même travail que les créations locales (ToolRuntime.job).
 * Rien n'est essayé avec une vraie clé : tests/cloud-creations.mjs le fait contre de faux serveurs.
 */
export const CAPS = Object.freeze([10, 25, 50, null]);
const POLL_MS = 10000;
const POLL_LIMIT_MS = 45 * 60 * 1000;
const EMPTY_TTL_MS = 60 * 1000;
// (0.6.774) Le prix d'un modèle que son catalogue ne donne qu'une fois ajouté (Runware lit alors son schéma).
const UNREAD = 'Prix lu à l’ajout';
const AGREEMENT_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING = 32;
// (0.6.746) Une création perdue de vue est dite trois jours ; « Retrouver » attend son service dix minutes au plus.
const LOST_DAYS = 3;
const FIND_MS = 10 * 60 * 1000;
const ATTACHMENT = /^original-[0-9a-f]{64}\.(png|jpg|webp)$/;
const EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
};
const FALLBACK = { image: 'png', video: 'mp4', audio: 'wav' };

/** Ce que l'accord du compte dit avant d'activer les créations : la carte « CloudAccord » de la maquette. */
export const ACCORD = Object.freeze([
  'Chaque création est payée par ce compte : son prix est montré, puis votre accord est demandé, à chaque fois.',
  'Une vidéo lancée ne peut plus être arrêtée : elle sera payée, même si Moodix cesse de la suivre.',
  'Le prompt et les images données partent chez ce service, puis chez le fabricant du modèle.',
  'Il faut avoir 18 ans.',
  'Un plafond de dépenses par mois, tenu par Moodix pour les créations.',
]);

const capOf = value => (value === null || value === undefined || value === 'none' ? null : Number(value));
const digestOf = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/**
 * (Relecture 2, R2-7) Un prix qui borne une dépense : un nombre plus grand que zéro. Zéro ou moins (« -1 » dit un prix
 * variable dans les catalogues d'OpenRouter, « 0 » une ligne qui ne s'applique pas) n'en est pas un : jamais proposé,
 * et jamais une ligne du registre qui ferait baisser la dépense du mois sous le plafond.
 */
export const realPrice = estimate => (estimate && Number.isFinite(estimate.usd) && estimate.usd > 0 ? estimate : null);

export class CloudCreations {
  /**
   * `remotes` : lib/remote-models.mjs (la clé d'OpenRouter, celle du chat) ; `gallery`, `stamp`, `persist` : comme
   * ToolRuntime ; `bases` / `catalogBases` : l'adresse de chaque service (les tests y mettent leurs faux serveurs).
   */
  constructor({
    dataDir,
    outputDir,
    remotes,
    gallery,
    stamp = null,
    persist = () => true,
    sourceMedia = null,
    bases = {},
    catalogBases = {},
    pollMs = POLL_MS,
    pollLimitMs = POLL_LIMIT_MS,
    catalogTtlMs = 60 * 60 * 1000,
    now = () => new Date(),
  }) {
    Object.assign(this, { dataDir, outputDir, remotes, gallery, stamp, persist, sourceMedia, bases, catalogBases });
    Object.assign(this, { pollMs, pollLimitMs, catalogTtlMs, now });
    this.file = join(dataDir, 'cloud-settings.json');
    this.keys = new CloudKeys(dataDir);
    this.ledger = new CloudLedger(dataDir, { now });
    this.catalogs = new Map();
    this.pending = Promise.resolve();
    // (0.6.746) Les lignes du registre écrites par ce lancement-ci (une création suivie maintenant n'est pas perdue de
    // vue), et celles qu'un « Retrouver » lit en ce moment (un seul à la fois par ligne).
    this.mine = new Set();
    this.finding = new Set();
  }

  /** À la fermeture : les écritures en cours dans `data/` (réglages, clés, registre) finies, rien d'autre. */
  async close() {
    await Promise.allSettled([this.pending, this.keys.pending, this.ledger.pending]);
  }

  // ---------------------------------------------------------------- réglages et comptes

  async settings() {
    await this.pending;
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      const accounts = data?.accounts && typeof data.accounts === 'object' ? data.accounts : {};
      return { accounts, via: data?.via ?? {} };
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return { accounts: {}, via: {} };
      throw error;
    }
  }
  #change(change) {
    const run = this.pending.then(async () => {
      let data;
      try {
        data = JSON.parse(await readFile(this.file, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        data = {};
      }
      data.accounts ??= {};
      data.via ??= {};
      change(data);
      await atomicJson(this.file, { version: 1, ...data });
    });
    this.pending = run.catch(() => {});
    return run;
  }
  async #provider(id) {
    const provider = (await loadProviders()).get(id);
    if (!provider) throw problem('Compte inconnu.', 404);
    return provider;
  }
  /** La clé d'un compte, pour le serveur seulement ; '' sans clé. Jamais renvoyée à la page. */
  async keyOf(provider) {
    if (provider.key === 'remote') return (await this.remotes?.provider?.(provider.id))?.key || '';
    return this.keys.get(provider.id);
  }
  #base(provider) {
    return this.bases[provider.id] ?? provider.base;
  }

  /** Les comptes, comme la page Cloud les montre : jamais une clé, jamais une adresse e-mail. */
  async accounts() {
    const [providers, settings, totals] = await Promise.all([loadProviders(), this.settings(), this.ledger.totals()]);
    const list = [];
    for (const provider of providers.values()) {
      const own = settings.accounts[provider.id] ?? {},
        connected = Boolean(await this.keyOf(provider)),
        spent = totals.accounts[provider.id] ?? { today: 0, week: 0, month: 0, ever: 0 },
        cap = own.cap ?? null;
      list.push({
        id: provider.id,
        name: provider.name,
        // Où sa clé est : celle de la connexion de chat (OpenRouter), ou une clé collée pour créer.
        keyFrom: provider.key,
        connected,
        serves: [
          ...(provider.key === 'remote' && connected ? ['MOODIX AI'] : []),
          ...(own.creations && connected ? ['CRÉATIONS'] : []),
        ],
        creations: Boolean(own.creations && connected),
        accord: own.accord ?? null,
        cap,
        spent,
        spentLabel: { today: dollars(spent.today), week: dollars(spent.week), month: dollars(spent.month) },
        remaining: cap === null ? null : Math.max(0, cap - spent.month),
        data: { training: own.training === 'allow' ? 'allow' : 'deny', visible: own.visible === true },
        // (0.6.685) Les réglages de « Vos données » que ce service connaît (OpenRouter : les deux ; Runware : aucun).
        privacy: provider.privacy ?? [],
        reads: provider.reads ?? '',
        region: provider.region ?? '',
        tried: provider.tried === true,
        docs: provider.docs ?? [],
      });
    }
    return list;
  }
  /** Au moins un compte qui crée : sans lui, rien de cloud nulle part. */
  async creating() {
    const settings = await this.settings();
    if (!Object.values(settings.accounts).some(account => account?.creations)) return false;
    for (const provider of (await loadProviders()).values())
      if (settings.accounts[provider.id]?.creations && (await this.keyOf(provider))) return true;
    return false;
  }
  /**
   * L'interrupteur « Créer des images, des vidéos et des sons ». La première fois, l'accord du compte est exigé :
   * `accord: { adult: true, understood: true, cap: 10 | 25 | 50 | null }`.
   */
  async setCreations(id, on, accord = null) {
    const provider = await this.#provider(id);
    if (on && !(await this.keyOf(provider)))
      throw problem(`Connectez d’abord le compte ${provider.name} (Paramètres › Cloud).`, 409);
    const settings = await this.settings(),
      before = settings.accounts[id] ?? {};
    let given = null;
    if (on && !before.accord) {
      if (!accord || accord.adult !== true || accord.understood !== true)
        throw problem('L’accord est nécessaire avant la première création : payant, 18 ans, ce qui part et où.', 400);
      // (Relecture 2, R2-4) Un plafond choisi : « aucun » se dit (null), il n'est jamais pris d'un plafond oublié.
      if (!Object.hasOwn(accord, 'cap')) throw problem('Choisissez un plafond : 10, 25, 50 $, ou aucun.', 400);
      const cap = capOf(accord.cap);
      if (!CAPS.includes(cap)) throw problem('Plafond invalide : 10, 25, 50 $, ou aucun.');
      given = { at: this.now().toISOString(), cap };
    }
    await this.#change(data => {
      const account = (data.accounts[id] ??= {});
      account.creations = on === true;
      if (given) Object.assign(account, { accord: given, cap: given.cap });
    });
    return this.accounts();
  }
  async setCap(id, value) {
    await this.#provider(id);
    // (Relecture 2, R2-4) Un plafond absent de la demande ne retire jamais le plafond : « aucun » se dit (null).
    if (value === undefined) throw problem('Choisissez un plafond : 10, 25, 50 $, ou aucun.', 400);
    const cap = capOf(value);
    if (!CAPS.includes(cap)) throw problem('Plafond invalide : 10, 25, 50 $, ou aucun.');
    await this.#change(data => {
      (data.accounts[id] ??= {}).cap = cap;
    });
    return this.accounts();
  }
  /** « Vos données » : apprendre des images envoyées (refusé par défaut), apparaître dans les classements. */
  async setData(id, { training, visible } = {}) {
    await this.#provider(id);
    await this.#change(data => {
      const account = (data.accounts[id] ??= {});
      if (training !== undefined) account.training = training === 'allow' ? 'allow' : 'deny';
      if (visible !== undefined) account.visible = visible === true;
    });
    return this.accounts();
  }
  /** La clé d'un compte qui ne sert qu'à créer ; celle d'OpenRouter se donne par sa connexion de chat. */
  async setKey(id, key) {
    const provider = await this.#provider(id);
    if (provider.key !== 'own')
      throw problem(`La clé de ${provider.name} est celle de sa connexion : Paramètres › Cloud.`, 409);
    await this.keys.set(id, typeof key === 'string' ? key : '');
    if (!key) await this.#change(data => void ((data.accounts[id] ??= {}).creations = false));
    this.#forget(id);
    return this.accounts();
  }
  /**
   * (0.6.748, relecture 2, C-1 : décision prise pour Léo) La clé de la connexion de chat d'un compte qui crée
   * (OpenRouter) retirée, ou remplacée par une autre (lib/remote-models.mjs les compare au moment du remplacement, en
   * mémoire) : ses créations sont coupées, comme celles de Runware quand sa clé est retirée. L'utilisateur les rallume
   * lui-même, par le même interrupteur (la clé d'un autre compte ne crée jamais sans lui).
   */
  async keyChanged(preset) {
    const provider = (await loadProviders()).get(preset);
    if (provider?.key !== 'remote') return;
    this.#forget(provider.id);
    if (!(await this.settings()).accounts[provider.id]?.creations) return;
    await this.#change(data => void ((data.accounts[provider.id] ??= {}).creations = false));
  }
  /**
   * (0.6.774, relecture de l'interface, E) Les catalogues d'un seul compte oubliés, quand sa clé part ou change : les
   * autres restent. Tous l'étaient, et la table de Modèles perdait jusqu'aux modèles du compte resté connecté.
   */
  #forget(id) {
    for (const key of [...this.catalogs.keys()]) if (key.startsWith(id + '|')) this.catalogs.delete(key);
  }
  /** (0.6.774) Un catalogue en cours de lecture : la table le dit, la page la redemande quand il est lu. */
  readingCatalogs() {
    return Boolean(this.reading?.size || this.incomplete);
  }
  /** Par quel compte passe un modèle que deux comptes ont. */
  async setVia(modelId, account) {
    await this.#provider(account);
    await this.#change(data => {
      data.via[modelId] = account;
    });
  }

  // ---------------------------------------------------------------- catalogue

  /** Le catalogue d'un compte, relu en direct (gardé une heure en mémoire) ; `detailed` : à lire en entier. */
  async catalogOf(id, detailed = [], { wait = true } = {}) {
    const provider = await this.#provider(id),
      key = `${id}|${[...detailed].sort().join(',')}`,
      kept = this.catalogs.get(key);
    // (Relecture, M8) Ce qui est gardé sert tout de suite ; périmé, il est relu à part (une seule relecture à la
    // fois), sans faire attendre la table, le Studio ni un message. Un catalogue vide (service injoignable) est gardé
    // une minute : on ne retente pas le réseau à chaque requête.
    const fresh = kept && Date.now() - kept.at < (kept.models.length ? this.catalogTtlMs : EMPTY_TTL_MS);
    if (fresh) return kept.models;
    const reading = (this.reading ??= new Map());
    if (!reading.has(key))
      reading.set(
        key,
        provider
          .models({ base: this.#base(provider), catalogBase: this.catalogBases[id] ?? provider.catalogBase, detailed })
          .catch(() => [])
          .then(models => {
            // (Un catalogue lu, même vide, remplace un catalogue plus vieux ; un vide ne chasse pas un plein.)
            if (models.length || !kept?.models.length) this.catalogs.set(key, { at: Date.now(), models });
            else kept.at = Date.now() - this.catalogTtlMs + EMPTY_TTL_MS;
            return models.length ? models : (kept?.models ?? []);
          })
          .finally(() => reading.delete(key)),
      );
    if (kept && !wait) return kept.models;
    if (!wait) return [];
    return reading.get(key);
  }
  /** Les modèles des comptes qui créent, lus en entier pour ceux que l'utilisateur a ajoutés (ModelDirector). */
  async models(choices, { wait = true } = {}) {
    if (!(await this.creating())) {
      if (!wait) this.incomplete = false;
      return [];
    }
    const settings = await this.settings(),
      list = [];
    // (0.6.774) Un catalogue qui n'était pas encore gardé : la table rendue sans lui le dit (readingCatalogs).
    let missing = false;
    const kept = (id, detailed) => this.catalogs.has(`${id}|${[...detailed].sort().join(',')}`);
    for (const provider of (await loadProviders()).values()) {
      if (!settings.accounts[provider.id]?.creations || !(await this.keyOf(provider))) continue;
      missing ||= !kept(provider.id, []);
      const brief = await this.catalogOf(provider.id, [], { wait }).catch(() => []),
        wanted = brief.filter(model => choices.added.includes(cloudId(model.name))).map(model => model.providerModel);
      missing ||= wanted.length > 0 && !kept(provider.id, wanted);
      const full = wanted.length ? await this.catalogOf(provider.id, wanted, { wait }).catch(() => []) : [];
      list.push(...(full.length ? full : brief));
    }
    if (!wait) this.incomplete = missing;
    // Un même modèle par deux comptes : le compte choisi d'abord (sa page dit par lequel passer).
    return list.sort((a, b) => {
      const pick = model => (settings.via[cloudId(model.name)] === model.account ? 0 : 1);
      return pick(a) - pick(b);
    });
  }
  /** La demande type d'un modèle, pour son prix publié : 5 s de vidéo quand il les fait, une image, un son. */
  #standard(entry) {
    const use = Object.values(entry.uses)[0] ?? {},
      list = use.durations?.list,
      seconds = list?.length ? (list.includes(5) ? 5 : list[0]) : use.durations ? Math.max(use.durations.min, 5) : null;
    return { verb: Object.keys(entry.uses)[0], seconds, inputs: {} };
  }
  /** Le prix publié d'un modèle de la table, compte par compte : `priceFrom`, `priceLabel`, chaque route. */
  async priceAll(entries) {
    const providers = await loadProviders();
    for (const entry of entries.filter(item => item.where === 'cloud')) {
      const request = this.#standard(entry);
      for (const route of entry.routes) {
        const provider = providers.get(route.account);
        const estimate = realPrice(provider?.estimate({ ...entry, price: route.price }, request));
        route.estimate = estimate;
        route.label = estimate
          ? priceLabel(estimate, entry, request)
          : route.unread
            ? UNREAD
            : 'Prix connu seulement après la création';
      }
      const priced = entry.routes.filter(route => route.estimate);
      const best = priced.sort((a, b) => a.estimate.usd - b.estimate.usd)[0];
      entry.priceFrom = best ? best.estimate.usd : null;
      // (0.6.774, relecture de l'interface, F) Pas encore lu (Runware, avant l'ajout) : dit tel quel, pas « inconnu ».
      entry.unread = !best && entry.routes.every(route => route.unread);
      entry.priceLabel = best ? best.label : entry.unread ? UNREAD : 'Prix inconnu avant la création : jamais proposé';
      // Sans prix publié avant, jamais proposé : ni dit à Moodix AI, ni pris à la place d’un autre (grisé, sa raison).
      if (!best) Object.assign(entry, { ready: false, reason: entry.priceLabel });
    }
  }
  // ---------------------------------------------------------------- proposition

  /** Le compte par lequel passe un modèle : celui choisi, sinon le premier de ses comptes qui crée. */
  async #routeOf(entry) {
    const settings = await this.settings(),
      providers = await loadProviders(),
      open = [];
    for (const route of entry.routes)
      if (settings.accounts[route.account]?.creations && (await this.keyOf(providers.get(route.account))))
        open.push(route);
    return open.find(route => route.account === settings.via[entry.id]) ?? open[0] ?? null;
  }
  /** Le modèle du catalogue d'une route, lu en entier. */
  async #modelOf(route) {
    const models = await this.catalogOf(route.account, [route.providerModel]);
    const model = models.find(item => item.providerModel === route.providerModel);
    if (!model) throw problem('Ce modèle n’est plus au catalogue de ce compte.', 409);
    return model;
  }
  /**
   * (0.6.714, le Studio en CLOUD) Le compte par lequel passerait une création, et la demande telle qu'elle partirait :
   * lus par lib/studio-cloud.mjs pour que le prix montré dans le Studio soit celui de la fenêtre d'accord.
   */
  routeFor(entry) {
    return this.#routeOf(entry);
  }
  requestOf(verb, args, model) {
    return this.#request(verb, args, model);
  }
  /** La demande telle qu'elle part : prompt, durée (une de celles du modèle), format, entrées (comptées). */
  #request(verb, args, model) {
    const use = model.uses[verb],
      durations = use?.durations,
      asked = Number(args.duration);
    let seconds = null;
    if (model.media === 'video' && durations) {
      const list = durations.list ?? null,
        wanted = Number.isFinite(asked) && asked > 0 ? asked : list?.includes(5) ? 5 : Math.max(durations.min, 5);
      seconds = list?.length
        ? list.reduce((best, value) => (Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best))
        : Math.min(durations.max, Math.max(durations.min, Math.round(wanted)));
    }
    // (Relecture, B5) Un son qui dit ses durées : la plus longue, celle qui est envoyée et qui fait son prix.
    if (model.media === 'audio' && durations)
      seconds = Math.min(
        durations.max,
        Math.max(durations.min, Number.isFinite(asked) && asked > 0 ? asked : durations.max),
      );
    // (Relecture, C2) La résolution choisie une fois, ici : le prix et l'envoi lisent la même (720p quand le modèle
    // la fait, sinon la première qu'il dit).
    const resolutions = use?.resolutions ?? [],
      resolution = resolutions.length ? (resolutions.includes('720p') ? '720p' : resolutions[0]) : null;
    const sources = {};
    for (const role of Object.keys(TASKS[verb]?.roles ?? {})) {
      const value = args[role];
      if (value === undefined || value === null) continue;
      sources[role] = (Array.isArray(value) ? value : [value]).filter(item => item && typeof item === 'object');
    }
    // Ce que le modèle ne fait pas de ce qui est demandé (une durée, un format) : dit sur la carte, jamais en silence.
    const notes = [],
      ratio = typeof args.format === 'string' ? args.format : null,
      ratioTaken = ratio && (!use?.formats || use.formats.includes(ratio)),
      formats = use?.formats ?? [],
      // (Relecture 2, R2-9) Une vidéo part toujours avec le format de son prix : sans format envoyé, le service prend
      // le sien (celui de l'image donnée chez ByteDance), et un prix au jeton compté en 16:9 pouvait être dépassé.
      fallback = model.media === 'video' && formats.length ? (formats.includes('16:9') ? '16:9' : formats[0]) : null,
      format = ratioTaken ? ratio : fallback,
      formatTaken = Boolean(format);
    if (Number.isFinite(asked) && asked > 0 && seconds !== null && Math.abs(seconds - asked) > 0.05)
      notes.push(`${cloudName(model.name)} ne fait pas ${shown(asked)} s : la proposition est de ${shown(seconds)} s.`);
    if (ratio && !ratioTaken)
      notes.push(
        `${cloudName(model.name)} ne fait pas le format ${ratio} : ` +
          (format ? `la proposition est en ${format}.` : 'il garde le sien.'),
      );
    return {
      verb,
      prompt: String(args.prompt ?? '').trim(),
      seconds,
      ...(resolution ? { resolution } : {}),
      ...(formatTaken ? { format } : {}),
      ...(Number.isInteger(args.seed) ? { seed: args.seed } : {}),
      audio: true,
      sources,
      inputs: Object.fromEntries(Object.entries(sources).map(([role, list]) => [role, list.length])),
      notes,
    };
  }

  /**
   * Une proposition CLOUD (ToolRuntime.request, quand ModelDirector.steer la demande) : rangée dans les propositions
   * du runtime avec son prix et son accord à donner ; rendue sous la forme d'une proposition locale, avec `cloud`.
   */
  async propose(runtime, { call, entry, args, notes = [], conversationId, turnId, messages, cited = [] }) {
    if (!(await this.creating())) throw problem('Aucun compte ne crée : rien de CLOUD n’est proposé.', 409);
    const verb = call.function.name;
    // (Relecture, B1) Une image tirée d'une vidéo ne part pas encore en CLOUD : refusée avant le prix, pas après.
    for (const role of Object.keys(TASKS[verb]?.roles ?? {}))
      for (const source of [args[role]].flat())
        if (source && typeof source === 'object' && source.frame !== undefined)
          throw problem('Une image tirée d’une vidéo ne peut pas encore être donnée à un modèle CLOUD.', 400);
    const route = await this.#routeOf(entry);
    if (!route) throw problem(`Aucun compte qui crée ne donne ${entry.name}.`, 409);
    const providers = await loadProviders(),
      provider = providers.get(route.account),
      model = await this.#modelOf(route),
      request = this.#request(verb, args, model);
    if (!request.prompt && TASKS[verb]?.prompt) throw problem('Il faut un prompt.', 400);
    // Le garde-fou encore, sur le modèle lu en entier : jamais avec une entrée qu'il ne prend pas. (Ce que chaque
    // entrée est, image ou vidéo, ModelDirector.steer l'a lu ; ici les rôles et leur nombre.)
    const given = await givenOf(verb, args, async () => 'image');
    const refusal = check({ ...entry, uses: model.uses, name: entry.name }, verb, given);
    if (!refusal.ok) throw problem(`${refusal.said} : rien n’est proposé.`, 400);
    const estimate = realPrice(provider.estimate(model, request));
    if (!estimate)
      throw problem(`Le prix de ${entry.name} n’est pas publié avant la création : Moodix ne la propose pas.`, 400);
    const settings = await this.settings(),
      cap = settings.accounts[route.account]?.cap ?? null,
      totals = await this.ledger.totals(),
      month = totals.accounts[route.account]?.month ?? 0;
    if (totals.setAside) throw problem(setAsideSaid(totals.setAside), 409);
    if (cap !== null && month + estimate.usd > cap + 1e-9)
      throw problem(
        `Plafond de ${dollars(cap)} atteint pour ${provider.name} ce mois-ci : ${dollars(month)} dépensés, cette ` +
          `création coûterait ${dollars(estimate.usd)}. Changez le plafond dans Paramètres › Cloud.`,
        403,
      );
    const requestId = randomUUID(),
      approvalToken = randomUUID(),
      agreement = randomUUID(),
      { sources, notes: said, ...sent } = request;
    const cloud = {
      entryId: entry.id,
      name: entry.name,
      account: route.account,
      accountName: provider.name,
      providerModel: route.providerModel,
      media: model.media,
      request: sent,
      sources,
      price: {
        usd: estimate.usd,
        max: estimate.max === true,
        detail: estimate.detail,
        label: priceLabel(estimate, model, request),
      },
      // (0.6.770, relecture de l'interface) Ce que dit le compte qui crée, pas l'union de tous ses comptes : une
      // création d'OpenRouter ne dit plus « continue chez Runware ».
      limits: model.limits ?? entry.limits ?? [],
      agreement,
    };
    cloud.digest = digestOf({ ...sent, account: cloud.account, providerModel: cloud.providerModel, usd: estimate.usd });
    // (Relecture, M4) Rien de laissé de côté sans le dire : une série demandée (une création CLOUD à la fois, un accord
    // et un prix chacune), les images que l'utilisateur nomme et que la demande ne passe pas.
    const told = [];
    if (Array.isArray(args.series) && args.series.length)
      told.push(
        `En CLOUD, une création à la fois : seule la première image est proposée ; les ${args.series.length} autres ` +
          'se demandent ensuite, chacune avec son prix.',
      );
    const passed = new Set(Object.values(sources).flat().map(source => source.resource).filter(Boolean));
    const left = Object.values(sources).flat().some(source => source.image !== undefined)
      ? []
      : cited.filter(item => !passed.has(item.id));
    if (left.length)
      told.push(
        citedNote(left, { workflow: entry.name, none: !Object.keys(model.uses[verb]?.roles ?? {}).length }),
      );
    // (Relecture, B2) Les propositions CLOUD vieillies sont retirées, et jamais plus de MAX_PENDING à la fois.
    for (const [id, held] of runtime.pending)
      if (held?.cloud && Date.now() - held.created > AGREEMENT_TTL_MS) runtime.pending.delete(id);
    const kept = [...runtime.pending].filter(([, held]) => held?.cloud);
    for (const [id] of kept.slice(0, Math.max(0, kept.length - MAX_PENDING + 1))) runtime.pending.delete(id);
    runtime.pending.set(requestId, {
      cloud,
      call,
      conversationId,
      turnId,
      messages,
      media: model.media,
      video: model.media === 'video',
      approvalToken,
      created: Date.now(),
      auto: false,
      waits: true,
      notes: [...notes, ...said, ...told],
      args: { workflow_id: cloudWorkflowId(entry.name), prompt: request.prompt },
    });
    return this.view(requestId, runtime.pending.get(requestId), { entry });
  }

  /** Ce que la page reçoit d'une proposition CLOUD : la forme d'une proposition locale, et `cloud`. */
  view(requestId, pending, { entry = null } = {}) {
    const { cloud } = pending,
      request = cloud.request;
    return structuredClone({
      requestId,
      call: pending.call,
      tool: pending.call.function.name,
      workflowName: cloud.name,
      args: {
        prompt: request.prompt,
        ...(request.seconds ? { duration: request.seconds } : {}),
        ...(request.format ? { format: request.format } : {}),
      },
      ...(pending.notes?.length ? { notes: pending.notes } : {}),
      // Jamais de départ tout seul : ni par un réglage, ni par la page.
      autoAllow: false,
      ...(cloud.media !== 'image' ? { mediaType: cloud.media } : {}),
      approvalToken: pending.approvalToken,
      expiresIn: AGREEMENT_TTL_MS,
      referenceCount: Object.values(cloud.request.inputs).reduce((sum, count) => sum + count, 0),
      plan: {
        defaultReferences: [],
        prompt: request.prompt,
        intention: pending.call ? parseIntention(pending.call) : '',
        parameters: {
          ...(request.seconds ? { duration: request.seconds } : {}),
          ...(request.format ? { format: request.format } : {}),
        },
        references: [],
        editable: { references: [], prompt: true, stages: [], parameters: [] },
      },
      cloud: {
        where: 'CLOUD',
        model: cloud.name,
        modelId: cloud.entryId,
        account: cloud.account,
        accountName: cloud.accountName,
        price: cloud.price.usd,
        max: cloud.price.max,
        priceLabel: cloud.price.label,
        detail: cloud.price.detail,
        limits: cloud.limits,
        // Ce que le clic « Générer » renvoie, et rien d'autre : l'accord de cette demande, à ce prix.
        agreement: { token: cloud.agreement, usd: cloud.price.usd },
        ...(entry?.routes?.length > 1 ? { accounts: entry.routes.map(route => route.account) } : {}),
      },
    });
  }

  /** Une proposition CLOUD revue sur sa carte : son prompt seulement ; un nouveau prix, un nouvel accord. */
  async revise(runtime, requestId, pending, edits) {
    const allowed = ['prompt'];
    if (Object.keys(edits).some(key => !allowed.includes(key)))
      throw problem('Une création CLOUD se change par son prompt ; pour le reste, redemandez-la.', 400);
    if (typeof edits.prompt === 'string') {
      const prompt = edits.prompt.trim();
      if (!prompt || prompt.length > 8000) throw problem('Prompt invalide.');
      pending.cloud.request = { ...pending.cloud.request, prompt };
      const { request, account, providerModel, price } = pending.cloud;
      pending.cloud.digest = digestOf({ ...request, account, providerModel, usd: price.usd });
    }
    pending.approvalToken = randomUUID();
    pending.cloud.agreement = randomUUID();
    pending.created = Date.now();
    return this.view(requestId, pending);
  }

  // ---------------------------------------------------------------- création

  /**
   * « Générer » d'une proposition CLOUD (ToolRuntime.execute) : seulement au clic de l'utilisateur (`once`), avec le
   * jeton de cette proposition et l'accord de cette demande à ce prix. Puis le plafond, le compte, le garde-fou.
   */
  async execute(runtime, { requestId, permission, approvalToken, cloudAgreement, tab = '' }) {
    // Tout ce qui se vérifie sans attendre, puis la place prise AVANT le premier `await` (relecture du 05/12, C1) :
    // deux « Générer » simultanés avec le même accord, ou deux créations, ne partent jamais tous les deux.
    if (runtime.closing) throw problem('L’application est en cours de fermeture.', 409);
    if (runtime.active || runtime.engine?.busy) throw problem('Une création est déjà en cours : une à la fois.', 409);
    const pending = runtime.pending.get(requestId);
    if (!pending?.cloud || Date.now() - pending.created > AGREEMENT_TTL_MS)
      throw problem('Cet appel a expiré. Relancez la demande.', 409);
    const cloud = pending.cloud;
    if (permission !== 'once' || approvalToken !== pending.approvalToken)
      throw problem('Chaque création CLOUD demande votre accord, à chaque fois : « Générer » sur sa carte.', 403);
    if (
      !cloudAgreement ||
      cloudAgreement.token !== cloud.agreement ||
      typeof cloudAgreement.usd !== 'number' ||
      Math.abs(cloudAgreement.usd - cloud.price.usd) > 1e-9
    )
      throw problem('L’accord ne correspond pas à cette création et à ce prix : rien n’est envoyé.', 403);
    const { request, account, providerModel, price } = cloud;
    if (digestOf({ ...request, account, providerModel, usd: price.usd }) !== cloud.digest)
      throw problem('Cette création a changé depuis son prix : une nouvelle proposition est nécessaire.', 409);
    if ((runtime.turns.get(pending.turnId) || 0) >= (runtime.getConfig?.().maxIterations ?? Infinity))
      throw problem('La limite de générations pour ce message est atteinte.');
    const before = runtime.job,
      controller = new AbortController();
    let finish;
    runtime.pending.delete(requestId);
    runtime.finished = new Promise(resolve => {
      finish = resolve;
    });
    const job = (runtime.job = {
      id: randomUUID(),
      requestId,
      state: 'checking',
      progress: 'Vérification du compte…',
      controller,
      conversationId: pending.conversationId,
      media: cloud.media,
      workflowName: cloud.name,
      callId: pending.call?.id,
      cloud: { account, accountName: account, price: price.usd },
      ...(typeof tab === 'string' && tab ? { tab: tab.slice(0, 64), tabSeen: Date.now() } : {}),
      began: runtime.now(),
    });
    let provider, own, key, model;
    try {
      provider = await this.#provider(account);
      job.cloud.accountName = provider.name;
      job.progress = `Envoi à ${provider.name}…`;
      own = (await this.settings()).accounts[account] ?? {};
      if (!own.creations) throw problem(`Les créations sont coupées pour ${provider.name}.`, 409);
      key = await this.keyOf(provider);
      if (!key) throw problem(`Le compte ${provider.name} n’est plus connecté.`, 409);
      const totals = await this.ledger.totals();
      if (totals.setAside) throw problem(setAsideSaid(totals.setAside), 409);
      const month = totals.accounts[account]?.month ?? 0;
      if (own.cap !== null && own.cap !== undefined && month + price.usd > own.cap + 1e-9)
        throw problem(
          `Plafond de ${dollars(own.cap)} atteint pour ${provider.name} ce mois-ci : ${dollars(month)} dépensés, ` +
            `cette création coûterait ${dollars(price.usd)}.`,
          403,
        );
      model = await this.#modelOf({ account, providerModel });
      // (Relecture 2, R2-1) Le catalogue relu depuis la proposition (gardé une heure) : la demande qui part est faite
      // d'après lui (sa résolution, ses tarifs). Son prix est compté de nouveau ; autre que l'accordé, rien ne part.
      const now = realPrice(provider.estimate(model, request));
      if (!now || Math.abs(now.usd - price.usd) > 1e-9)
        throw problem(
          `Le prix de ${cloud.name} a changé chez ${provider.name} depuis la proposition` +
            (now ? ` (${dollars(now.usd)} au lieu de ${dollars(price.usd)})` : '') +
            ' : rien n’est envoyé, redemandez-la.',
          409,
        );
      // (0.6.866, repris du travail de GPT du 10/12) Au même prix, le service ne fait peut-être plus la résolution, le
      // format ou la durée accordés (un prix forfaitaire) : la demande partirait autre que celle montrée. Rien ne part.
      const current = this.requestOf(request.verb, { format: request.format, duration: request.seconds }, model);
      if (
        (current.resolution ?? null) !== (request.resolution ?? null) ||
        (current.format ?? null) !== (request.format ?? null) ||
        (current.seconds ?? null) !== (request.seconds ?? null)
      )
        throw problem(
          `${cloud.name} ne fait plus chez ${provider.name} ce qui a été accordé` +
            (current.resolution !== request.resolution && request.resolution
              ? ` (${request.resolution} demandé, ${current.resolution ?? 'aucune résolution'} maintenant)`
              : '') +
            ' : rien n’est envoyé, redemandez-la.',
          409,
        );
      const given = Object.fromEntries(
        Object.entries(cloud.sources).map(([role, list]) => [role, list.map(() => ({ media: 'image' }))]),
      );
      const refusal = check({ name: cloud.name, where: 'cloud', uses: model.uses }, request.verb, given);
      if (!refusal.ok) throw problem(`${refusal.said} : rien n’est envoyé.`, 400);
      if (controller.signal.aborted) throw problem('Création arrêtée avant son envoi.', 409);
    } catch (error) {
      // Refusée avant l'envoi : la place est rendue, la proposition aussi (son accord vaut encore).
      runtime.job = before;
      runtime.pending.set(requestId, pending);
      finish();
      throw error;
    }
    runtime.turns.set(pending.turnId, (runtime.turns.get(pending.turnId) || 0) + 1);
    void this.#run(runtime, pending, job, { provider, model, key, own }).finally(finish);
    return runtime.status();
  }

  /** Les fichiers des entrées, lus de cet ordinateur : `{ rôle: [{ bytes, mime }] }`. */
  async #files(pending) {
    const files = {},
      parts = chatImageParts(pending.messages);
    for (const [role, list] of Object.entries(pending.cloud.sources)) {
      files[role] = [];
      for (const source of list) {
        let file;
        if (source.image !== undefined) {
          const part = parts[source.image];
          if (part?.file && ATTACHMENT.test(part.file)) file = await this.#read({ attachment: part.file }, pending);
          else {
            const match = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(part?.image_url?.url ?? '');
            if (!match) throw problem('Une image de la demande est introuvable.');
            file = { bytes: Buffer.from(match[2], 'base64'), mime: match[1] };
          }
        } else if (source.output !== undefined)
          file = await this.#read(
            {
              output_id: source.output,
              output_index: source.index ?? 0,
              ...(source.conversation ? { output_conversation: source.conversation } : {}),
            },
            pending,
          );
        else if (source.resource !== undefined && source.frame === undefined)
          file = await this.#read({ resource_id: source.resource }, pending);
        else throw problem('Une image d’une vidéo ne peut pas encore être donnée à un modèle CLOUD.');
        if (!file.mime.startsWith('image/'))
          throw problem('Un modèle CLOUD ne reçoit ici que des images de cet ordinateur.');
        files[role].push(file);
      }
    }
    return files;
  }
  async #read(ref, pending) {
    if (!this.sourceMedia) throw problem('Le fichier de cette entrée est indisponible.');
    const file = await this.sourceMedia(ref, pending.conversationId);
    try {
      return { bytes: await file.handle.readFile(), mime: file.mime };
    } finally {
      await file.handle.close();
    }
  }

  async #run(runtime, pending, job, { provider, model, key, own }) {
    const cloud = pending.cloud,
      signal = job.controller.signal,
      base = this.#base(provider),
      name = cloud.name;
    let line = null,
      settled = false,
      result = null;
    // (Relecture 2, R2-2) Son issue, une seule fois ; une ligne restée « sent » à la fin devient « unknown » (comptée).
    const settle = async change => {
      await this.ledger.settle(line.id, change);
      settled = true;
    };
    // Faite chez le service, son fichier perdu : due, au coût dit quand il l'est, jamais « ratée ».
    const lost = async error => {
      await settle({ state: 'unknown', cost: error.cost ?? null });
      const said =
        `${provider.name} a fait la création, mais son fichier n’a pas pu être récupéré : elle est comptée dans ` +
        `vos dépenses. Regardez vos créations chez ${provider.name} avant de la redemander.`;
      return Object.assign(new Error(said), { said: true });
    };
    try {
      const inputs = await this.#files(pending);
      signal.throwIfAborted();
      const request = { ...cloud.request, inputs, dataCollection: own.training === 'allow' ? 'allow' : 'deny' };
      // Sa ligne au registre avant l'envoi : une panne du service pendant l'envoi la compte quand même.
      line = await this.ledger.add({
        account: cloud.account,
        model: cloud.entryId,
        modelName: name,
        providerModel: cloud.providerModel,
        estimate: cloud.price.usd,
        requestId: job.requestId,
        runId: job.id,
        conversationId: pending.conversationId,
        // (0.6.746) De quoi la retrouver après un arrêt de Moodix (find) : son genre, son appel dans la conversation,
        // ce que sa fiche dira (jamais une clé, ni une adresse).
        media: cloud.media,
        ...(pending.call?.id ? { callId: pending.call.id } : {}),
        prompt: cloud.request.prompt,
        ...(cloud.request.seconds ? { seconds: cloud.request.seconds } : {}),
        ...(cloud.request.format ? { format: cloud.request.format } : {}),
        ...(cloud.price.max ? { priceMax: true } : {}),
      });
      this.mine.add(line.id);
      job.state = 'generating';
      job.progress = `Chez ${provider.name}…`;
      let sent;
      try {
        // (Arrêtée pendant que sa ligne s'écrivait : rien n'est parti.)
        if (signal.aborted) {
          await settle({ state: 'refused' });
          throw signal.reason;
        }
        sent = await provider.submit({ key, base, model, request, visible: own.visible === true, signal });
      } catch (error) {
        if (settled) throw error;
        if (error?.produced) {
          const said = await lost(error);
          throw signal.aborted ? error : said;
        }
        const said = provider.failure(error, { name });
        await settle({ state: said.sent ? 'unknown' : 'refused' });
        throw Object.assign(new Error(said.message), { said: true });
      }
      result = sent.done ?? null;
      if (!result) {
        await this.ledger.settle(line.id, { job: sent.job.id });
        const started = Date.now();
        for (;;) {
          await wait(this.pollMs, signal);
          let state;
          try {
            state = await provider.poll({ key, base, job: sent.job, model, signal });
          } catch (error) {
            if (signal.aborted) throw error;
            // (Relecture 2, R2-2) Faite, son fichier refusé ou effacé : due, et dite ; le réseau seul : relu plus tard.
            const network =
              error?.name === 'TimeoutError' ||
              error instanceof TypeError ||
              (error instanceof CloudHttpError && (error.status >= 500 || error.status === 429));
            if (error?.produced && !network) throw await lost(error);
            // (Relecture, H3) Le service refuse le suivi : la clé (401, 403), la création continue peut-être chez lui,
            // comptée et dite ; une autre réponse 4xx (sauf 409, 429) dit un travail raté, non compté.
            if (error instanceof CloudHttpError && [401, 403].includes(error.status)) {
              await settle({ state: 'unknown' });
              const refusedKey = provider.failure(error, { name }).message;
              const said = `${refusedKey} La création a pu continuer chez ${provider.name}.`;
              throw Object.assign(new Error(said), { said: true });
            }
            const refused =
              error instanceof CloudHttpError &&
              error.status >= 400 &&
              error.status < 500 &&
              ![409, 429].includes(error.status);
            if (refused) {
              await settle({ state: 'failed' });
              throw Object.assign(new Error(provider.failure(error, { name }).message), { said: true });
            }
            // Un suivi qui échoue une fois (le réseau) n'arrête rien : la création continue chez le service.
            if (Date.now() - started > this.pollLimitMs) {
              await settle({ state: 'unknown', cost: error?.cost ?? null });
              throw Object.assign(new Error(`${provider.name} ne répond plus : regardez vos créations chez lui.`), {
                said: true,
              });
            }
            continue;
          }
          if (state.state === 'done') {
            result = state;
            break;
          }
          if (state.state === 'failed') {
            await settle({ state: 'failed' });
            throw Object.assign(new Error(state.error), { said: true });
          }
          job.progress =
            `Chez ${provider.name} : en cours` +
            (Number.isFinite(state.progress) ? ` (${Math.round(state.progress)} %)` : '…');
          if (Number.isFinite(state.progress)) job.fraction = state.progress / 100;
          if (Date.now() - started > this.pollLimitMs) {
            await settle({ state: 'unknown' });
            const late = `${provider.name} n’a pas fini en 45 minutes : regardez vos créations chez lui.`;
            throw Object.assign(new Error(late), { said: true });
          }
        }
      }
      job.ended = runtime.now();
      // (Relecture 2, R2-10) Facturée plus que l'accord : la dépense réelle est comptée (registre, plafond du mois), la
      // fiche de la prise le dit, la page et Moodix AI aussi. Jamais en silence.
      const over = overrun(cloud.price.usd, result.cost, provider.name);
      if (over) {
        pending.notes = [...(pending.notes ?? []), over];
        Object.assign(job.cloud, { cost: result.cost, over });
      }
      job.record = await this.#save(runtime, pending, job, result, provider);
      const complete = {
        state: 'done',
        cost: Number.isFinite(result.cost) ? result.cost : null,
        take: job.record.outputs?.[0]?.take ?? null,
      };
      await settle(complete).catch(() => settle(complete));
      job.state = 'done';
      job.progress = 'Terminé.';
    } catch (error) {
      job.ended ??= runtime.now();
      // (Relecture 2, R2-2) Partie et jamais réglée (arrêtée, fichier d'un autre genre, prise non écrite) : due.
      if (line && !settled)
        await this.ledger
          .settle(line.id, { state: 'unknown', cost: Number.isFinite(result?.cost) ? result.cost : null })
          .catch(() => {});
      if (signal.aborted) {
        job.state = 'cancelled';
        job.error =
          cloud.media === 'video' && line
            ? `Moodix ne suit plus cette vidéo : elle continue chez ${provider.name} et sera payée.`
            : line
              ? `Création arrêtée : elle a pu partir chez ${provider.name} et être facturée.`
              : 'Création arrêtée.';
      } else {
        job.state = 'error';
        job.error = error.said ? error.message : `La création CLOUD a échoué : ${error.message}`;
      }
    }
  }

  /** La prise : son fichier dans le dossier de son genre, sa fiche (modèle, compte, prix), son numéro. */
  async #save(runtime, pending, job, result, provider) {
    const cloud = pending.cloud,
      folder = OUTPUT_FOLDERS[cloud.media],
      outputs = [];
    await mkdir(join(this.outputDir, folder), { recursive: true });
    for (const file of result.files ?? []) {
      // (Relecture, M6) Un fichier d'un autre genre que la création (une page d'erreur) n'est jamais rangé comme une
      // prise.
      if (!String(file.mime ?? '').startsWith(cloud.media + '/'))
        throw Object.assign(
          new Error(`${provider.name} a rendu un fichier qui n'est pas du genre attendu (${file.mime || '?'}).`),
          { said: true },
        );
      const extension = EXTENSIONS[file.mime] ?? FALLBACK[cloud.media],
        filename = `${creationName(cloud.name)}.${extension}`;
      await writeFile(join(this.outputDir, folder, filename), file.bytes, { flag: 'wx' });
      const size = cloud.media === 'image' ? safeSize(file.bytes) : null;
      outputs.push({ source: { filename, subfolder: folder, type: 'output' }, ...(size ?? {}) });
    }
    if (!outputs.length) throw new Error(`${provider.name} n’a rendu aucun fichier.`);
    const took = Math.round(job.ended - job.began);
    const record = {
      ...(cloud.media !== 'image' ? { mediaType: cloud.media } : {}),
      provider: 'native',
      id: job.id,
      conversationId: pending.conversationId,
      ...(pending.call?.id ? { callId: pending.call.id } : {}),
      workflowId: cloudWorkflowId(cloud.name),
      workflowName: cloud.name,
      prompt: cloud.request.prompt || cloud.name,
      parameters: {
        // La fiche de la prise : le modèle, le compte, le prix (jamais une clé, ni une adresse).
        cloud: {
          where: 'CLOUD',
          model: cloud.name,
          modelId: cloud.entryId,
          account: cloud.account,
          accountName: provider.name,
          providerModel: cloud.providerModel,
          price: cloud.price.usd,
          ...(cloud.price.max ? { priceMax: true } : {}),
          ...(Number.isFinite(result.cost) ? { cost: result.cost } : {}),
          ...(overrun(cloud.price.usd, result.cost, provider.name) ? { over: true } : {}),
        },
        ...(cloud.request.seconds ? { duration: cloud.request.seconds } : {}),
        ...(cloud.request.format ? { format: cloud.request.format } : {}),
        generation_time: { total_ms: took, prepare_ms: 0, engine_ms: took },
        generation_duration_ms: took,
        references: Object.entries(cloud.sources).flatMap(([role, list]) => list.map(() => ({ role }))),
        ...(pending.notes?.length ? { routing_notes: [...pending.notes] } : {}),
      },
      createdAt: new Date().toISOString(),
      outputs,
    };
    const persist = this.persist();
    let saved;
    try {
      saved = await this.gallery.put(record, { persist });
    } catch (error) {
      if (!persist) throw error;
      saved = await this.gallery.put(record, { persist: false });
    }
    if (this.stamp)
      try {
        await this.stamp(saved);
      } catch (error) {
        console.error('Fiche de la création non écrite dans son fichier :', error.message);
      }
    return saved;
  }

  // ---------------------------------------------------------------- perdues de vue (0.6.746, relecture 2, D-2)

  /**
   * Les créations parties chez un service et perdues de vue quand Moodix s'est arrêté : une ligne du registre `sent`
   * (un arrêt brutal) ou `unknown`, avec son travail chez le service (`job`), sans prise, écrite par un lancement
   * d'avant et de moins de trois jours. Rien n'est repris de lui-même : elles sont dites dans Paramètres › Cloud, avec
   * « Retrouver » (une lecture chez le service, jamais un nouvel envoi) et « J'ai vu ». `all` : vues ou non, sans
   * limite d'âge (ce que la conversation dit de leur appel).
   */
  async lost({ all = false } = {}) {
    const providers = await loadProviders(),
      since = this.now().getTime() - LOST_DAYS * 24 * 60 * 60 * 1000;
    return (await this.ledger.entries())
      .filter(
        line =>
          ['sent', 'unknown'].includes(line.state) &&
          typeof line.job === 'string' &&
          line.job &&
          !line.take &&
          !this.mine.has(line.id) &&
          (all || (!line.seen && Date.parse(line.at) >= since)),
      )
      .map(line => ({
        id: line.id,
        at: line.at,
        account: line.account,
        accountName: providers.get(line.account)?.name ?? line.account,
        model: line.modelName ?? '',
        media: line.media ?? null,
        price: dollars(spentOf(line)),
        ...(line.callId ? { callId: line.callId } : {}),
        said: lostSaid(line.media),
      }));
  }
  /** « J'ai vu » : la ligne quitte la page ; le registre garde ce qu'elle compte. */
  async seenLost(id) {
    const line = (await this.ledger.entries()).find(entry => entry.id === id);
    if (!line) throw problem('Cette création n’est plus au registre.', 404);
    await this.ledger.note(id, { seen: true });
  }
  /**
   * « Retrouver » : où en est cette création chez son service, par la demande de suivi d'une création suivie
   * (OpenRouter `GET /videos/{id}`, Runware `getResponse`), jamais un nouvel envoi : rien de payé de plus. Faite, son
   * fichier est rangé comme une prise ordinaire (sa fiche, son appel dans la conversation), et sa ligne mise au coût
   * réel (la même ligne : jamais comptée deux fois). Mêmes gardes que le suivi : l'hôte du service, ses redirections,
   * la taille et le genre du fichier. Rend `{ state: 'done' | 'running' | 'failed' | 'missing' | 'lost' | 'error',
   * said, take? }`.
   */
  async find(id) {
    if (this.finding.has(id)) throw problem('Moodix la cherche déjà chez son service.', 409);
    this.finding.add(id);
    try {
      const line = (await this.ledger.entries()).find(entry => entry.id === id);
      const open =
        line && ['sent', 'unknown'].includes(line.state) && typeof line.job === 'string' && line.job && !line.take;
      if (!open || this.mine.has(id)) throw problem('Cette création n’est plus à retrouver.', 409);
      const runId = line.runId ?? randomUUID();
      const existing = line.runId
        ? await this.gallery.get(line.conversationId, runId, { includeImages: false }).catch(error => {
            if (error.status !== 404) throw error;
            return null;
          })
        : null;
      if (existing) {
        const take = existing.outputs?.[0]?.take ?? null;
        await this.ledger.settle(id, { state: 'done', cost: existing.parameters?.cloud?.cost ?? line.cost, take });
        return {
          state: 'done',
          said: 'Retrouvée, dans les Archives.',
          ...(Number.isInteger(take) ? { take } : {}),
          record: { id: existing.id, conversationId: existing.conversationId },
        };
      }
      const provider = await this.#provider(line.account),
        name = provider.name,
        key = await this.keyOf(provider);
      if (!key) throw problem(`Le compte ${name} n’est plus connecté : connectez-le pour la retrouver.`, 409);
      const media = line.media ?? 'video',
        model = { media },
        signal = AbortSignal.timeout(FIND_MS);
      let state;
      try {
        state = await provider.poll({ key, base: this.#base(provider), job: { id: line.job }, model, signal });
      } catch (error) {
        if (error?.produced) {
          // Faite, son fichier ne se récupère pas : toujours due, au coût dit quand il l'est.
          const cost = Number.isFinite(error.cost) ? error.cost : line.cost;
          await this.ledger.settle(id, { state: 'unknown', cost });
          return {
            state: 'lost',
            said: `${name} l’a faite, mais son fichier ne se récupère pas : regardez vos créations chez ${name}.`,
          };
        }
        if (error instanceof CloudHttpError && [404, 410].includes(error.status))
          return {
            state: 'missing',
            said: `${name} ne la connaît pas (ou plus) avec cette clé : regardez vos créations chez ${name}.`,
          };
        if (error instanceof CloudHttpError && [401, 403].includes(error.status))
          return { state: 'error', said: provider.failure(error, { name }).message };
        return { state: 'error', said: `${name} ne répond pas : réessayez plus tard.` };
      }
      if (state.state === 'running')
        return {
          state: 'running',
          said:
            `Encore en cours chez ${name}` +
            (Number.isFinite(state.progress) ? ` (${Math.round(state.progress)} %)` : '') +
            ' : réessayez plus tard.',
        };
      if (state.state === 'failed') {
        // Ratée chez le service, comme au suivi : comptée pour rien (en général non facturée).
        await this.ledger.settle(id, { state: 'failed' });
        return { state: 'failed', said: state.error };
      }
      const pending = {
        conversationId: line.conversationId,
        call: line.callId ? { id: line.callId } : null,
        notes: [`Retrouvée chez ${name} après un arrêt de Moodix.`],
        cloud: {
          name: line.modelName || name,
          media,
          entryId: line.model,
          account: line.account,
          providerModel: line.providerModel,
          price: { usd: line.estimate, max: line.priceMax === true },
          request: { prompt: line.prompt ?? '', seconds: line.seconds ?? null, format: line.format ?? null },
          sources: {},
        },
      };
      const over = overrun(line.estimate, state.cost, name);
      if (over) pending.notes.push(over);
      let record;
      try {
        if (!line.runId) await this.ledger.note(id, { runId });
        record = await this.#save(null, pending, { id: runId, began: 0, ended: 0 }, state, provider);
      } catch (error) {
        const said = error.said ? error.message : `La prise n’a pas pu être rangée : ${error.message}`;
        return { state: 'error', said };
      }
      const take = record.outputs?.[0]?.take ?? null;
      await this.ledger.settle(id, {
        state: 'done',
        cost: Number.isFinite(state.cost) ? state.cost : (line.cost ?? null),
        take,
      });
      return {
        state: 'done',
        // Facturée plus que l'accord : « 0,37 $ (accordé 0,30 $) », comme sa fiche ; la phrase entière à part.
        said:
          (Number.isInteger(take) ? `Retrouvée : prise ${take}, dans les Archives` : 'Retrouvée, dans les Archives') +
          (over ? ` · ${dollars(state.cost)} (accordé ${dollars(line.estimate)}).` : '.'),
        ...(over ? { over } : {}),
        ...(Number.isInteger(take) ? { take } : {}),
        record: { id: record.id, conversationId: record.conversationId },
      };
    } finally {
      this.finding.delete(id);
    }
  }

  // ---------------------------------------------------------------- routes (claude_design/cloud/CONTRAT.md)

  async summary() {
    const [accounts, totals, lost, gone] = await Promise.all([
      this.accounts(),
      this.ledger.totals(),
      this.lost(),
      this.lost({ all: true }),
    ]);
    return {
      accounts,
      // Le montant à droite de « Cloud » : la dépense du mois, « 0,00 $ » tant que rien n'est dépensé, même sans
      // aucun compte (décision B.12).
      month: { usd: totals.month, label: dollars(totals.month) },
      totals: { today: totals.today, week: totals.week, month: totals.month },
      creating: await this.creating(),
      accord: ACCORD,
      caps: CAPS,
      // (Relecture, M7) Le registre illisible mis de côté : dit ici, les créations attendent « J'ai vu ».
      ...(totals.setAside ? { setAside: { ...totals.setAside, said: setAsideSaid(totals.setAside) } } : {}),
      // (0.6.746) Les créations perdues de vue à dire (lost), et la phrase de chaque appel qui en est une, vue ou non :
      // la conversation la dit à la place de « génération interrompue » (app.js).
      ...(lost.length ? { lost } : {}),
      ...(gone.some(line => line.callId)
        ? { lostCalls: Object.fromEntries(gone.filter(line => line.callId).map(line => [line.callId, line.said])) }
        : {}),
    };
  }

  async route(method, path, query, body) {
    if (method === 'GET' && path === '/api/cloud') return this.summary();
    if (method === 'POST' && path === '/api/cloud/spending/seen') {
      await this.ledger.acknowledge();
      return this.summary();
    }
    // (0.6.746) Une création perdue de vue : « J'ai vu », « Retrouver » (jamais un nouvel envoi).
    if (method === 'POST' && path === '/api/cloud/lost/seen') {
      await this.seenLost(String(body?.id ?? ''));
      return this.summary();
    }
    if (method === 'POST' && path === '/api/cloud/lost/find') {
      const found = await this.find(String(body?.id ?? ''));
      return { found, ...(await this.summary()) };
    }
    if (method === 'GET' && path === '/api/cloud/spending') {
      const entries = (await this.ledger.entries()).slice(-200).reverse();
      return { entries, totals: await this.ledger.totals() };
    }
    if (method === 'GET' && path === '/api/cloud/catalog') {
      const id = query.get('account');
      if (!(await this.creating())) throw problem('Activez d’abord les créations d’un compte.', 409);
      const models = await this.catalogOf(id);
      const entries = cloudEntries(models, {});
      await this.priceAll(entries);
      return { account: id, models: entries.map(({ kindText, ...entry }) => entry) };
    }
    if (method === 'POST' && path === '/api/cloud/creations')
      return { accounts: await this.setCreations(body?.account, body?.on === true, body?.accord ?? null) };
    if (method === 'POST' && path === '/api/cloud/cap')
      return { accounts: await this.setCap(body?.account, body?.cap) };
    if (method === 'POST' && path === '/api/cloud/data')
      return { accounts: await this.setData(body?.account, body ?? {}) };
    if (method === 'POST' && path === '/api/cloud/key')
      return { accounts: await this.setKey(body?.account, body?.key ?? '') };
    if (method === 'POST' && path === '/api/cloud/via') {
      await this.setVia(body?.model, body?.account);
      return { ok: true };
    }
    if (method === 'POST' && path === '/api/cloud/spent') {
      // Ce que le service dit de ses dépenses (OpenRouter : GET /key) ; rien n'est déduit du registre.
      const provider = await this.#provider(body?.account);
      if (!provider.spending) return { account: provider.id, reads: null };
      const key = await this.keyOf(provider);
      if (!key) throw problem(`Le compte ${provider.name} n’est pas connecté.`, 409);
      try {
        return { account: provider.id, reads: await provider.spending({ key, base: this.#base(provider) }) };
      } catch (error) {
        throw problem(provider.failure(error, { name: provider.name }).message, 502);
      }
    }
    return null;
  }
}

/** L'identifiant de workflow d'une prise CLOUD : « cloud-seedance-2-0-mini » (lib/gallery.mjs l'accepte). */
export const cloudWorkflowId = name => `cloud-${modelSlug(cloudName(name).replace(/(\d)\.(\d)/g, '$1-$2'))}`;

/** Le prix comme la carte le dit : « ≈ 0,38 $ les 5 s », « 0,02 $ l'image », « au plus 0,90 $ ». */
export function priceLabel(estimate, model, request) {
  if (estimate.max) return `au plus ${dollars(estimate.usd)}`;
  if (model.media === 'video' && request.seconds) return `≈ ${dollars(estimate.usd)} les ${request.seconds} s`;
  if (model.media === 'image') return `≈ ${dollars(estimate.usd)} l’image`;
  return `≈ ${dollars(estimate.usd)}`;
}

/**
 * (Relecture 2, R2-10) Ce qui est dit quand le service a facturé plus que le prix accordé (d'un demi-centime au moins,
 * ce que la page montre) ; null sinon. Aucun des deux services ne reçoit de borne de prix (aucune n'est documentée
 * pour ces routes dans ce que le code cite) : le prix accordé est le plus haut que son catalogue publie.
 */
export const overrun = (agreed, cost, name) =>
  Number.isFinite(cost) && Number.isFinite(agreed) && cost - agreed >= 0.005
    ? `Accordé ${dollars(agreed)}, facturé ${dollars(cost)} par ${name} : la dépense réelle est comptée dans vos ` +
      'dépenses et votre plafond du mois.'
    : null;

/** (Relecture, M7) Ce qui est dit quand le registre des dépenses illisible a été mis de côté. */
/** (0.6.746, D-2) Ce qui est dit d'une création perdue de vue, selon sa sorte. */
export const lostSaid = media =>
  `${{ video: 'Une vidéo', image: 'Une image', audio: 'Un son' }[media] ?? 'Une création'} CLOUD ` +
  `était en cours quand Moodix s’est arrêté : ${media === 'audio' ? 'il a pu être payé' : 'elle a pu être payée'}.`;
export const setAsideSaid = setAside =>
  `Le registre des dépenses CLOUD ne se lisait plus : il est gardé de côté (data/${setAside.file}). Les créations ` +
  'CLOUD attendent que vous l’ayez vu, dans Paramètres › Cloud.';
const shown = value => String(Math.round(value * 10) / 10).replace('.', ',');
const parseIntention = call => {
  try {
    const args = JSON.parse(call.function.arguments || '{}');
    return typeof args.intention === 'string' ? args.intention : '';
  } catch {
    return '';
  }
};
const safeSize = bytes => {
  try {
    const size = imageSize(bytes);
    return size?.width && size?.height ? { width: size.width, height: size.height } : null;
  } catch {
    return null;
  }
};
const wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
  });
