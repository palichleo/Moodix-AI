import { FORMATS } from './formats.mjs';

/**
 * (0.6.714) Un modèle CLOUD dans le Studio (public/studio.mjs) : le serveur le donne avec les modèles de cet ordinateur
 * (lib/studio-cloud.mjs), marqué `cloud`. Ici, ce que le Studio en fait, en fonctions sans état que studio.mjs appelle
 * à quelques endroits, toujours avec un modèle `cloud` (sans lui, chacune rend '' ou null et rien ne change) :
 * - dans la liste des modèles, « CLOUD » et son prix ; sur « Créer », le prix des réglages choisis (durée, format,
 *   images données), qui suit ces réglages ;
 * - ses cases et ses réglages, ceux que la table dit qu'il prend ; le reste grisé, sa raison dans sa bulle ;
 * - le garde-fou : une image qu'il ne prend pas, dans une case, grise « Créer » et propose un modèle qui la prend ;
 * - une création à la fois, un accord chacune : pas de « − 1 + » ;
 * - la demande qui part : son nom, son prompt, ses images, sa durée, son format, rien d'autre (la fenêtre
 *   d'accord, generation-runtime.mjs, dit ensuite son prix, et rien ne part sans son clic).
 */

/** Un montant comme le serveur l'écrit (lib/cloud/ledger.mjs, `dollars`) : « 0,38 $ ». */
export const dollars = value =>
  `${(Number.isFinite(value) ? value : 0).toFixed(value > 0 && value < 0.01 ? 3 : 2).replace('.', ',')} $`;

/** Ce qu'un modèle CLOUD ne prend pas, dit après « ne prend pas ». */
const NOT_TAKEN = {
  start_image: 'd’image de début',
  end_image: 'd’image de fin',
  reference: 'de référence',
  source: 'd’image à modifier',
};
/** Les mêmes, quand elles sont données (« ne prend pas l’image de début avec les références »). */
const GIVEN = {
  start_image: 'l’image de début',
  end_image: 'l’image de fin',
  reference: 'les références',
  source: 'l’image à modifier',
};
/** Les choix de « Ajouter » du Studio (ADD_CHOICES) et les places qu'ils remplissent. */
const ADD_ROLES = {
  'Image de début': ['start_image', 'source'],
  'Image de fin': ['end_image'],
  Référence: ['reference'],
};
export const FRAME = 'Une image tirée d’une vidéo ne part pas encore vers un service CLOUD.';
/** Le mot du serveur (lib/studio-cloud.mjs) : une vidéo ou un son de cet ordinateur ne part jamais. */
export const FROM_COMPUTER = 'Aucune vidéo ni aucun son de cet ordinateur ne part vers un service CLOUD.';
export const ONE_AT_A_TIME = 'En CLOUD, une création à la fois : un prix et un accord pour chacune.';

const given = (inputs, role) => (inputs?.[role] ?? []).filter(item => item?.source);

/**
 * Le prix d'une création avec ces réglages : `{ usd, label, short }` (« ≈ 0,38 $ les 5 s », « ≈ 0,38 $ »), ou null.
 * `seconds` : la durée choisie, `format` : le format choisi, `inputs` : les cases du Studio (`{ rôle: [{ source }] }`).
 */
export function cloudPrice(workflow, { seconds = null, format = null, inputs = {} } = {}) {
  const prices = workflow?.cloud?.prices;
  if (!prices || workflow.unavailable) return null;
  const length = workflow.lengths?.seconds?.length ? (seconds ?? prices.standard) : null,
    formats = workflow.cloud.formats ?? [],
    // (Sans format choisi, celui que le Studio prend d'abord : 16:9 quand il le fait, cloudSizing.)
    shape = formats.length ? (formats.includes(format) ? format : formats.includes('16:9') ? '16:9' : formats[0]) : null;
  let usd = prices.by[`${length ?? ''}|${shape ?? ''}`];
  // (Une durée ou un format hors de la table : le premier prix de cette durée, sinon le premier de tous.)
  if (usd === undefined)
    usd =
      Object.entries(prices.by).find(([key]) => key.startsWith(`${length ?? ''}|`))?.[1] ?? Object.values(prices.by)[0];
  if (usd === undefined) return null;
  for (const [role, each] of Object.entries(prices.each ?? {}))
    usd += each * Math.min(given(inputs, role).length, workflow.roles?.[role]?.count ?? 0);
  const short = prices.max ? `au plus ${dollars(usd)}` : `≈ ${dollars(usd)}`,
    label = prices.max
      ? short
      : prices.unit === 'video' && length
        ? `${short} les ${length} s`
        : prices.unit === 'image'
          ? `${short} l’image`
          : short;
  return { usd, label, short };
}

/** Le prix des réglages du Studio (`draft` : ceux du mode). */
export const draftPrice = (workflow, draft) =>
  cloudPrice(workflow, { seconds: draft?.length ?? null, format: draft?.format ?? null, inputs: draft?.inputs });

/** Ce que la liste des modèles dit d'un modèle CLOUD après son nom : « CLOUD · ≈ 0,38 $ les 5 s ». */
export function cloudNote(workflow) {
  if (!workflow?.cloud) return '';
  const price = cloudPrice(workflow);
  return price ? `CLOUD · ${price.label}` : 'CLOUD';
}
/** Une option de la liste des modèles (un `<option>` habillé par glass-menu.mjs) : son nom, puis « CLOUD · prix ». */
export function cloudOption(option, workflow) {
  if (!option || !workflow?.cloud) return;
  option.textContent = workflow.name;
  option.dataset.note = cloudNote(workflow);
  option.dataset.face = workflow.name;
  option.dataset.faceMore = 'CLOUD';
}

/** Le mot de « Créer » avec un modèle CLOUD : « Créer · ≈ 0,38 $ » ; '' sans lui. */
export function cloudGo(workflow, draft) {
  const price = workflow?.cloud ? draftPrice(workflow, draft) : null;
  return price ? `Créer · ${price.short}` : '';
}
/** Sa bulle : le modèle, CLOUD, le compte, le prix, et l'accord demandé avant tout envoi. */
export function cloudGoTip(workflow, draft) {
  const price = workflow?.cloud ? draftPrice(workflow, draft) : null;
  if (!price) return '';
  const account = workflow.cloud.accountName ? ` · ${workflow.cloud.accountName}` : '';
  return `${workflow.name} · CLOUD${account} · ${price.label} · votre accord est demandé avant l’envoi`;
}
/** Le prix sur « Créer », quand une durée bouge sans que le Studio se redessine (son `readout`). */
export function paintCloudGo(workflow, draft, root = globalThis.document) {
  const label = cloudGo(workflow, draft);
  if (!label) return;
  const go = root?.querySelector?.('#studio-view .studio-go:not(.is-next):not(.is-again):not([role="progressbar"])');
  const word = go?.querySelector?.('.studio-go-label');
  if (word && word.textContent.startsWith('Créer')) word.textContent = label;
}

/**
 * Pourquoi ce qui est dans les cases ne peut pas partir avec ce modèle CLOUD : une image à une place qu'il ne prend
 * pas, plus d'images qu'il n'en prend, des images qui ne vont pas ensemble chez lui, une image tirée d'une vidéo.
 * '' quand tout peut partir. Jamais une création payante qui laisse de côté une image sans le dire.
 */
export function cloudRefusal(workflow, inputs, extending = null) {
  if (!workflow?.cloud || extending) return '';
  const name = workflow.name;
  for (const [role, list] of Object.entries(inputs ?? {})) {
    const items = given({ [role]: list }, role);
    if (!items.length) continue;
    // (Une place que son verbe n'a pas : la vidéo à suivre d'un autre modèle du mode, une vidéo de cet ordinateur.)
    if (!(role in (workflow.roles ?? {}))) return workflow.cloud.off?.[role] ?? FROM_COMPUTER;
    const count = workflow.roles[role].count ?? 0;
    if (!count) return `${name} ne prend pas ${NOT_TAKEN[role] ?? 'cette entrée'}.`;
    if (items.length > count)
      return `${name} prend ${count} ${count > 1 ? 'références' : 'image'} au plus à cette place.`;
    if (items.some(item => item.source?.frame !== undefined)) return FRAME;
  }
  const filled = (workflow.cloud.apart ?? []).filter(group => group.some(role => given(inputs, role).length));
  if (filled.length > 1) {
    const words = group =>
      group
        .filter(role => given(inputs, role).length)
        .map(role => GIVEN[role] ?? role)
        .join(' et ');
    return `${name} ne prend pas ${filled.map(words).join(' avec ')}.`;
  }
  return '';
}

/** Ce qu'un modèle prend de ce qui est donné : chaque image à sa place, rien qui n'aille pas ensemble. */
function takesAll(workflow, inputs) {
  for (const [role, list] of Object.entries(inputs ?? {})) {
    const items = given({ [role]: list }, role);
    if (items.length > (workflow.roles?.[role]?.count ?? 0)) return false;
    if (workflow.cloud && items.some(item => item.source?.frame !== undefined)) return false;
  }
  const groups = workflow.cloud ? (workflow.cloud.apart ?? []) : (workflow.exclusive ?? []);
  return groups.filter(group => group.some(role => given(inputs, role).length)).length < 2;
}
/** Un modèle du même mode qui prend ce qui est donné : un modèle LOCAL prêt d'abord, puis un modèle CLOUD. */
export function cloudAlternative(list, workflow, inputs) {
  const able = (list ?? []).filter(
    item => item.id !== workflow?.id && !item.unavailable && !item.missing && takesAll(item, inputs),
  );
  return able.find(item => !item.cloud) ?? able[0] ?? null;
}
/**
 * La ligne sous les pièces quand un modèle CLOUD ne prend pas ce qui est donné : pourquoi, et « Prendre LTX 2.5 »
 * quand un autre modèle de la liste le prend. `make` : le `node` du Studio ; `pick` : choisir un modèle (choose).
 */
export function cloudOffLine(workflow, { inputs, list, make, glyph = null, pick }) {
  const said = cloudRefusal(workflow, inputs);
  if (!said) return null;
  const line = make('p', 'studio-plateau-note is-cloud');
  line.setAttribute('role', 'note');
  if (glyph) line.append(glyph);
  const words = make('span', '', said);
  const other = cloudAlternative(list, workflow, inputs);
  if (other) {
    const take = make('button', 'studio-cloud-switch', `Prendre ${other.name}`);
    take.type = 'button';
    take.title = `${other.name}${other.cloud ? ' · CLOUD' : ''} prend ce qui est donné`;
    take.onclick = () => pick(other.id);
    words.append(' ', take);
  }
  line.append(words);
  return line;
}

/** Pourquoi un choix de « Ajouter » est grisé avec un modèle CLOUD ; '' sans lui. */
export function cloudAddOff(workflow, name) {
  if (!workflow?.cloud) return '';
  const roles = ADD_ROLES[name];
  // (« Vidéo d’entrée » : une vidéo de cet ordinateur.)
  if (!roles) return FROM_COMPUTER;
  const role = roles.find(item => item in (workflow.roles ?? {})) ?? roles[0];
  if (workflow.roles?.[role]?.count) return '';
  return `${workflow.name} ne prend pas ${NOT_TAKEN[role] ?? 'cette entrée'}.`;
}

/** « − 1 + » grisé avec un modèle CLOUD : une création, un accord. */
export const cloudTriesHeld = workflow => (workflow?.cloud ? ONE_AT_A_TIME : '');

/**
 * Les formats d'un modèle CLOUD (ceux que la table dit, parmi ceux du Studio), le format du mode gardé quand il le
 * fait : ce que `sizing` du Studio rend pour un modèle de cet ordinateur. Aucune taille à choisir : le service la
 * choisit d'après le format et sa résolution.
 */
export function cloudSizing(workflow, draft) {
  const formats = FORMATS.filter(format => (workflow.cloud.formats ?? []).includes(format.id));
  if (formats.length && !formats.some(format => format.id === draft.format))
    draft.format = (formats.find(format => format.id === '16:9') ?? formats[0]).id;
  return { formats, sizes: [], final: null };
}
/** Pourquoi le format est grisé : un modèle CLOUD qui ne dit pas ses formats choisit le sien. */
export const cloudShapeHeld = workflow =>
  workflow?.cloud && !(workflow.cloud.formats ?? []).length ? `${workflow.name} choisit lui-même son format.` : '';
/** La résolution, grisée : celle qui part (720p quand le modèle la fait), choisie par Moodix pour son prix. */
export function cloudResolutionMenu(workflow, make) {
  const menu = make('select', 'studio-bar-size'),
    named = workflow.cloud.resolution ?? 'Auto';
  menu.setAttribute('aria-label', 'Résolution');
  menu.add(new Option(named, 'held'));
  menu.disabled = true;
  menu.title = workflow.cloud.resolution
    ? `${workflow.name} crée en ${named} : son prix est compté ainsi.`
    : `${workflow.name} choisit lui-même sa résolution.`;
  return menu;
}

/**
 * La demande du Studio (`request` de studio.mjs) pour un modèle CLOUD : son identifiant, le prompt, les images de ses
 * places, la durée, le format qu'il fait. Sans taille, graine, LoRA, caméra ni maquette, qu'il ne prend pas ; rien à
 * changer après la proposition (son prix est celui de cette demande).
 */
export function cloudWanted(wanted, workflow, draft) {
  if (!workflow?.cloud) return wanted;
  const args = { ...wanted.args, workflow: workflow.id };
  for (const key of ['maquette', 'camera', 'camera_speed', 'loras', 'stage', 'width', 'height', 'seed', 'size'])
    delete args[key];
  if ((workflow.cloud.formats ?? []).includes(draft?.format)) args.format = draft.format;
  const { maquette, ...rest } = wanted;
  return { ...rest, args, edits: {}, styles: [] };
}
/**
 * Ce que le serveur a proposé n'est pas ce qui a été demandé (un modèle CLOUD demandé, un autre proposé par le
 * garde-fou, ou l'inverse) : rien ne part, et pourquoi. '' quand c'est bien lui.
 */
export function cloudMismatch(wanted, proposed) {
  const asked = Boolean(wanted?.model?.cloud),
    came = Boolean(proposed?.cloud),
    // (Un autre modèle CLOUD que celui choisi : le garde-fou du serveur l'a pris, la fenêtre le dirait ; rien ne part.)
    other = asked && came && proposed.cloud.modelId && proposed.cloud.modelId !== wanted.model.id;
  if (asked === came && !other) return '';
  if (asked)
    return (
      (proposed?.notes ?? []).find(Boolean) ??
      `${wanted.model.name} n’a pas été proposé : rien n’est parti. Choisissez un autre modèle.`
    );
  return 'Le serveur a proposé une création CLOUD à la place du modèle choisi : rien n’est parti.';
}

/**
 * Ce que la fiche d'une prise CLOUD dit d'elle (sa fiche du serveur, `parameters.cloud`) : le compte et ce qu'elle a
 * coûté (son coût réel quand le service l'a dit, sinon le prix accordé). Null pour une prise de cet ordinateur.
 */
export function cloudTake(record) {
  const cloud = record?.parameters?.cloud;
  if (!cloud || typeof cloud !== 'object') return null;
  const paid = Number.isFinite(cloud.cost) ? cloud.cost : Number.isFinite(cloud.price) ? cloud.price : null,
    // (Relecture 2, R2-10) Facturée plus que l'accord : dit à côté du coût, jamais en silence.
    over = cloud.over === true && Number.isFinite(cloud.cost) && Number.isFinite(cloud.price),
    agreed = over ? ` (accordé ${dollars(cloud.price)})` : '',
    amount = paid === null ? '' : (Number.isFinite(cloud.cost) ? '' : '≈ ') + dollars(paid) + agreed,
    account = String(cloud.accountName || cloud.account || '');
  return {
    account,
    amount,
    ...(over ? { over: true } : {}),
    // « OpenRouter · 0,37 $ » ; sa bulle : par quel compte, et le prix accordé quand le coût réel est connu.
    value: [account, amount].filter(Boolean).join(' · '),
    title:
      `Créée chez ${account || 'un service CLOUD'}` +
      (Number.isFinite(cloud.price) ? ` · prix accordé ${dollars(cloud.price)}` : '') +
      (Number.isFinite(cloud.cost) ? ` · coût ${dollars(cloud.cost)}` : '') +
      (over ? ' · facturée plus que le prix accordé : la dépense réelle est comptée' : ''),
  };
}

/**
 * (0.6.747, relecture 2, R2-10) La fin d'une création du Studio facturée plus que l'accord, dite sous l'écran :
 * « Prise 7 : 0,37 $ (accordé 0,30 $) chez OpenRouter. La dépense réelle est comptée. » ; '' sinon.
 */
export function cloudBilled(record) {
  const cloud = cloudTake(record);
  if (!cloud?.over) return '';
  const take = record.outputs?.[0]?.take;
  return (
    (Number.isInteger(take) ? `Prise ${take} : ` : '') +
    `${cloud.amount} chez ${cloud.account || 'le service'}. La dépense réelle est comptée.`
  );
}

/**
 * Un catalogue encore en lecture quand les outils du Studio ont été lus (`cloudLater`) : relus un peu plus tard,
 * quelques fois au plus, sans faire attendre l'ouverture du Studio.
 */
let again = null,
  tried = 0;
export function cloudAgain(info, reload, delay = 1500) {
  if (!info?.cloudLater) {
    tried = 0;
    return;
  }
  if (again || tried >= 6) return;
  tried++;
  again = setTimeout(() => {
    again = null;
    reload();
  }, delay);
}
