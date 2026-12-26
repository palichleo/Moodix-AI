/**
 * (0.6.690) La Distribution : les personnages et les lieux d'un projet (maquette « Distribution » du 05/12, D1 à D5,
 * claude_design/maquette-distribution). Ce qui est commun à la page et au serveur : les limites, la forme d'un membre,
 * qui une prise de la bobine contient d'après son texte, et la phrase « Toujours » ajoutée au prompt.
 *
 * Un membre : { id, kind: 'character' | 'place', name, aliases: [mots], always: texte, pictures: [prises], voice }
 * - `pictures` : des prises du projet (comme les sujets d'une prise à créer, axolithe-store/bobines/modele.rs), la première est
 *   l'image de référence, celle que reçoivent les cases « Sujet » du modèle ;
 * - `aliases` : les « autres mots » qui le nomment aussi dans un texte (« lighthouse » pour le Phare : les textes des
 *   prises sont écrits en anglais) ;
 * - `always` : ce qui ne change pas d'une prise à l'autre, ajouté au prompt de chaque prise où il figure ;
 * - `voice` : (0.6.723) sa voix, `{ builtin }` (une voix du modèle) ou `{ sample, name }` (un enregistrement gardé avec
 *   l'accord de l'utilisateur, data/voices), ou `null` ; choisie dans la fiche (public/cast-voice.mjs), prise par le
 *   serveur pour une réplique qu'il dit (axolithe-server/routes/moteurs.rs).
 *
 * Qui une prise contient : les membres nommés dans son texte (leur nom ou un de leurs autres mots, en mots entiers,
 * sans tenir compte des majuscules ni des accents), plus ceux posés à la main (`hand`), moins ceux retirés à la main
 * (`off`). Rien n'est demandé à un modèle de chat : la Distribution tient sans lui.
 */
export const CAST_LIMITS = Object.freeze({
  members: 60,
  name: 40,
  aliases: 8,
  alias: 40,
  always: 400,
  pictures: 6,
  // Ceux qu'une prise à créer peut contenir (autant que de sujets, axolithe-store/bobines/modele.rs).
  perTake: 9,
});
export const CAST_KINDS = Object.freeze(['character', 'place']);
export const KIND_WORDS = Object.freeze({ character: 'Personnage', place: 'Lieu' });

/** Un mot comparé : sans accents, sans majuscules, les espaces réduits. */
export function folded(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Les mots qui nomment un membre : son nom puis ses autres mots, sans doublon. */
export function namesOf(member) {
  const seen = new Set(),
    out = [];
  for (const word of [member?.name, ...(member?.aliases ?? [])]) {
    const key = folded(word);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(word);
    }
  }
  return out;
}
/**
 * Où un texte nomme un membre : la liste des { start, end, id } de chaque mention, en mots entiers (une lettre ou un
 * chiffre de part et d'autre n'en est pas une : « Mia » n'est pas dans « Miami »). Le mot le plus long l'emporte quand
 * deux se chevauchent.
 */
export function mentions(text, members) {
  // (0.6.744, relecture) Gardées pour la même liste de membres (la page en fait une nouvelle à chaque changement de la
  // Distribution) : la bobine relit le texte de chaque prise à chaque changement, 50 ms pour 200 prises et 50 membres.
  const list = Array.isArray(members) ? members : null,
    key = String(text ?? ''),
    kept = list && mentioned.get(list);
  if (kept?.has(key)) return kept.get(key);
  const found = Object.freeze(mentionsOf(key, members));
  if (list) {
    const known = kept ?? new Map();
    if (known.size >= 2000) known.clear();
    mentioned.set(list, known.set(key, found));
  }
  return found;
}
const mentioned = new WeakMap();
/** Un accent décomposé : ce que `folded` retire. */
const MARK = /^[̀-ͯ]$/u;
function mentionsOf(text, members) {
  // On cherche dans une copie repliée lettre par lettre ; chaque lettre de la copie garde sa place dans le texte
  // (`from`, `to`), pour le soulignement. (0.6.768, relecture A1) Un accent décomposé (NFD, un texte collé depuis un
  // Mac) est sauté dans la copie et compté avec sa lettre : le texte se compare comme en NFC (« Léon » n'y était pas).
  const source = String(text ?? ''),
    from = [],
    to = [];
  let haystack = '';
  for (let at = 0; at < source.length; ) {
    const letter = String.fromCodePoint(source.codePointAt(at)),
      next = at + letter.length;
    if (MARK.test(letter) && to.length) to[to.length - 1] = next;
    else {
      const one = folded(letter),
        kept = one.length === 1 ? one : letter.length === 1 ? (one[0] ?? letter) : letter;
      for (let unit = 0; unit < kept.length; unit++) from.push(at), to.push(next);
      haystack += kept;
    }
    at = next;
  }
  const found = [];
  for (const member of members ?? [])
    for (const word of namesOf(member)) {
      const needle = folded(word);
      if (!needle) continue;
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped(needle)})(?=$|[^\\p{L}\\p{N}])`, 'gu');
      for (const match of haystack.matchAll(pattern)) {
        const start = match.index + match[1].length;
        found.push({ start: from[start], end: to[start + match[2].length - 1], id: member.id });
      }
    }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const item of found) if (!kept.some(other => item.start < other.end && other.start < item.end)) kept.push(item);
  return kept;
}
/** Les membres nommés dans un texte, dans l'ordre de leur première mention. */
export function named(text, members) {
  const ids = [];
  for (const { id } of mentions(text, members)) if (!ids.includes(id)) ids.push(id);
  return ids;
}
/**
 * Qui une prise contient : `cast` est ce que la prise garde ({ hand: [ids], off: [ids] }), `text` son texte. Les
 * nommés d'abord, dans l'ordre du texte, puis ceux posés à la main ; jamais ceux retirés à la main ; jamais un membre
 * qui n'existe plus. Les personnages avant les lieux : ce sont eux que les cases « Sujet » reçoivent d'abord.
 */
export function castOf(text, cast, members) {
  const known = new Map((members ?? []).map(member => [member.id, member])),
    off = new Set(cast?.off ?? []),
    ids = [];
  for (const id of [...named(text, members), ...(cast?.hand ?? [])])
    if (known.has(id) && !off.has(id) && !ids.includes(id)) ids.push(id);
  const people = ids.filter(id => known.get(id).kind !== 'place'),
    places = ids.filter(id => known.get(id).kind === 'place');
  return [...people, ...places].slice(0, CAST_LIMITS.perTake).map(id => known.get(id));
}
/**
 * Qui une prise à créer contient (son `todo`). `dAilleurs(source)` : une prise d'un autre projet que celui où l'on est. La
 * distribution d'un autre projet y a mis ses images : les noms de son texte sont ceux de là-bas, seuls ceux posés à la main
 * sont d'ici.
 */
export const castDe = (todo, members, dAilleurs = () => false) =>
  castOf((todo.cast?.given ?? []).some(dAilleurs) ? '' : todo.prompt, todo.cast, members);
/** Ce qu'une prise garde de sa distribution, sans les listes vides : `null` quand il n'y a rien. */
export function keptCast(cast) {
  const hand = [...new Set(cast?.hand ?? [])].slice(0, CAST_LIMITS.perTake),
    off = [...new Set(cast?.off ?? [])].slice(0, 60);
  return hand.length || off.length ? { ...(hand.length ? { hand } : {}), ...(off.length ? { off } : {}) } : null;
}
/** Posé à la main sur une prise : il y est, même si son texte ne le nomme pas. */
export function castWith(cast, id) {
  const hand = [...(cast?.hand ?? []).filter(item => item !== id), id],
    off = (cast?.off ?? []).filter(item => item !== id);
  return keptCast({ hand, off });
}
/** Retiré à la main d'une prise : il n'y est plus, même si son texte le nomme. */
export function castWithout(cast, id) {
  const hand = (cast?.hand ?? []).filter(item => item !== id),
    off = [...(cast?.off ?? []).filter(item => item !== id), id];
  return keptCast({ hand, off });
}
/** La prise qui sert d'image à un membre (la première de ses images), ou null. */
export const pictureOf = member => member?.pictures?.[0] ?? null;
/** Deux prises sont la même : même conversation, même création, même sortie. */
export const sameTake = (a, b) =>
  Boolean(a && b) && a.conversationId === b.conversationId && a.runId === b.runId && (a.output ?? 0) === (b.output ?? 0);
/**
 * (0.6.897) Le membre de `members` dont la prise `record` est une image, et ce qu'elle est pour lui : sa référence
 * (la première), sa planche, une autre ; null quand elle n'est à personne.
 */
export function memberOfTake(members, record) {
  if (!record) return null;
  const source = { conversationId: record.conversationId, runId: record.id, output: record.outputIndex ?? 0 };
  for (const member of members ?? []) {
    const at = member.pictures.findIndex(picture => sameTake(picture, source));
    if (at >= 0) return { member, role: isSheet(record) ? 'sheet' : at === 0 ? 'reference' : 'picture' };
  }
  return null;
}
/** (0.6.907) Ce que la tuile d'une telle image en dit : « character », « place », « sheet » (une planche) ; '' sinon. */
export const castWord = found => (!found ? '' : found.role === 'sheet' ? 'sheet' : found.member.kind);
/**
 * La phrase ajoutée au prompt pour ceux d'une prise qui ont une ligne « Toujours » : « Mia: young lighthouse keeper…
 * Léon: … » (le nom, deux points, la ligne telle qu'elle est écrite, un point à la fin). '' quand il n'y a rien.
 * Montrée telle quelle par la page (« Ajouté au prompt : ») et ajoutée telle quelle par le serveur : ce qui est montré
 * est ce qui part.
 */
export function castSentence(cast) {
  return (cast ?? [])
    .filter(member => String(member?.always ?? '').trim())
    .map(member => {
      const line = String(member.always).replace(/\s+/g, ' ').trim();
      return `${String(member.name).trim()}: ${/[.!?…]$/.test(line) ? line : line + '.'}`;
    })
    .join(' ');
}
/**
 * Une prise à créer de la bobine (son `todo`) dont les sujets suivent sa distribution : les images de ceux qu'elle
 * contient (castOf) d'abord, puis ses sujets à elle, sans doublon, neuf au plus. `todo.cast.given` dit les images que la
 * distribution y a mises : celles qui n'y sont plus ont été retirées à la main (le × d'une case, ou de la piste), et
 * leur membre est retiré de la prise (`off`) ; celles d'un membre qui n'y est plus sont reprises. Le même objet quand
 * rien ne change. Celles que la distribution d'un autre projet a mises (`dAilleurs`) restent.
 */
export function recastTodo(todo, members, dAilleurs = () => false) {
  if (!todo || !Array.isArray(members)) return todo;
  const subjects = todo.subjects ?? [],
    given = todo.cast?.given ?? [];
  let cast = keptCast(todo.cast);
  // Retirées à la main : leur membre ne revient pas tant qu'on ne le repose pas.
  for (const picture of given)
    if (!subjects.some(item => sameTake(item, picture)))
      for (const member of members) if (sameTake(pictureOf(member), picture)) cast = castWithout(cast, member.id);
  const etrangeres = given.filter(dAilleurs),
    own = subjects.filter(item => !given.some(picture => sameTake(item, picture)) || etrangeres.some(picture => sameTake(item, picture))),
    pictures = [];
  for (const member of castDe({ prompt: todo.prompt, cast: { ...cast, given } }, members, dAilleurs)) {
    const picture = pictureOf(member);
    if (picture && !pictures.some(item => sameTake(item, picture))) pictures.push(picture);
  }
  const placed = pictures.slice(0, CAST_LIMITS.perTake),
    next = [...placed, ...own.filter(item => !placed.some(picture => sameTake(item, picture)))].slice(0, CAST_LIMITS.perTake),
    kept = [...etrangeres, ...placed].filter(picture => next.some(item => sameTake(item, picture))),
    whole = cast || kept.length ? { ...(cast ?? {}), ...(kept.length ? { given: kept } : {}) } : null;
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (same(next, todo.subjects ?? []) && same(whole, todo.cast ?? null)) return todo;
  const { subjects: _subjects, cast: _cast, ...rest } = todo;
  return { ...rest, ...(next.length ? { subjects: next } : {}), ...(whole ? { cast: whole } : {}) };
}
/** La bobine dont chaque prise à créer suit sa distribution (recastTodo) ; la même quand rien ne change. */
export function recastMontage(montage, members, dAilleurs) {
  if (!montage || !Array.isArray(members)) return montage;
  let changed = false;
  const plans = montage.plans.map(plan => {
    if (!plan.todo || plan.source) return plan;
    const todo = recastTodo(plan.todo, members, dAilleurs);
    if (todo === plan.todo) return plan;
    changed = true;
    return { ...plan, todo };
  });
  return changed ? { ...montage, plans } : montage;
}
/** « A », « A and B », « A, B and C » : des noms dits en anglais, comme les prompts. */
const listed = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
/**
 * (« Comment le lieu tient avec LTX 2.5 ») La consigne donnée à Qwen-Image-Edit pour composer l'image de début d'une
 * prise : le lieu en image à modifier (la première), les personnages en autres images (la deuxième, la troisième),
 * puis ce qui se passe dans la prise et leurs lignes « Toujours ». En anglais, comme les prompts.
 */
export function composePrompt(text, place, people = []) {
  const said = line => String(line ?? '').replace(/\s+/g, ' ').trim(),
    who = people.map((member, at) => `${said(member.name)} from image ${at + 2}`);
  return [
    `Keep the place of the first image${place?.name ? `, ${said(place.name)}` : ''}${said(place?.always) ? ` (${said(place.always).replace(/[.!?…]+$/, '')})` : ''}.`,
    who.length ? `Put ${listed(who)} in it, exactly as they look in their images.` : '',
    said(text) ? `The scene: ${said(text)}` : '',
    castSentence(people),
    'One still picture, the first frame of the shot.',
  ]
    .filter(Boolean)
    .join(' ');
}
/**
 * (0.6.695, « Amener la bobine ») L'image d'un personnage ou d'un lieu décrit dans sa fiche, demandée au modèle d'images :
 * la description telle qu'elle est écrite, sa ligne « Toujours », puis le cadre d'une image de référence (en pied sur un
 * fond uni pour un personnage, un plan large sans personne pour un lieu).
 */
export function describePrompt(kind, text, always = '') {
  const said = line => String(line ?? '').replace(/\s+/g, ' ').trim().replace(/[.!?…]+$/, ''),
    frame =
      kind === 'place'
        ? 'Wide establishing shot of this place, nobody in it, natural light, sharp details.'
        : 'Full-body character reference, standing, facing the camera, plain light grey background, even studio light.';
  return [said(text), said(always)].filter(Boolean).map(part => part + '.').concat(frame).join(' ');
}
/**
 * (0.6.695) La planche d'un personnage, demandée à Qwen-Image-Edit sur son image (mesurée le 05/12 : quatre vues en pied,
 * face, deux profils, dos ; « three-quarter view » donne un second profil et n'est pas demandé), puis sa ligne « Toujours ».
 */
export const SHEET_PROMPT =
  'Create a character reference sheet of this exact character on a plain light grey background: four full-body views side by side, from left to right front view, side profile facing right, side profile facing left and back view. Same face, same hair, same clothes, same proportions in every view. Even studio light, no text.';
export const sheetPrompt = (always = '') => {
  const said = String(always ?? '').replace(/\s+/g, ' ').trim();
  return said ? `${SHEET_PROMPT} ${/[.!?…]$/.test(said) ? said : said + '.'}` : SHEET_PROMPT;
};
/** (0.6.843) Une prise faite par « Planche » : son texte commence par celui d'une planche. */
export const isSheet = record => String(record?.prompt ?? '').startsWith(SHEET_PROMPT);
/**
 * (0.6.760) Ce que « Planche » demande pour un personnage : son nom, sa ligne « Toujours », le modèle (Qwen-Image-Edit)
 * et son image de référence. Sans largeur ni hauteur : la planche a le format de son image de départ. Mesuré le 05/12
 * (claude_design/essais-reels, essai F : deux personnages, deux graines, 2048 × 848, 1536 × 640, 1344 × 576 et sans
 * taille) : en large, un personnage cadré aux genoux le reste, avec des motifs en blocs sur un vêtement sombre
 * (2048 × 848, 1344 × 576) et des profils souvent du même côté ; sans taille, les quatre vues sont en pied et les deux
 * profils opposés, sur les huit planches. Les entrées facultatives de Qwen-Image-Edit (0.6.697) restent.
 */
export const sheetArgs = ({ name, always, tool, source }) => ({
  prompt: sheetPrompt(always),
  intention: `Planche de ${name} : quatre vues en pied, pour la distribution.`,
  workflow: tool,
  source,
});
