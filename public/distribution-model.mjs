/**
 * (0.6.690) La Distribution : les personnages et les lieux d'un projet (maquette « Distribution » du 05/12, D1 à D5,
 * claude_design/maquette-distribution). Ce qui est commun à la page et au serveur : les limites, la forme d'un membre,
 * qui une prise de la bobine contient d'après son texte, et la phrase « Toujours » ajoutée au prompt.
 *
 * Un membre : { id, kind: 'character' | 'place', name, aliases: [mots], always: texte, pictures: [prises], voice }
 * - `pictures` : des prises du projet (comme les sujets d'une prise à créer, lib/montages.mjs), la première est
 *   l'image de référence, celle que reçoivent les cases « Sujet » du modèle ;
 * - `aliases` : les « autres mots » qui le nomment aussi dans un texte (« lighthouse » pour le Phare : les textes des
 *   prises sont écrits en anglais) ;
 * - `always` : ce qui ne change pas d'une prise à l'autre, ajouté au prompt de chaque prise où il figure ;
 * - `voice` : réservé, rien ne s'en sert encore (aucun modèle de voix dans Moodix), toujours `null` aujourd'hui.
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
  // Ceux qu'une prise à créer peut contenir (autant que de sujets, lib/montages.mjs TODO_LIMITS.subjects).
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
  const source = String(text ?? ''),
    flat = folded(source),
    // (Le texte replié garde la longueur du texte tant qu'il n'a ni accent décomposé ni espaces doubles : on cherche
    // donc dans une copie repliée lettre par lettre, de même longueur.)
    same = [...source]
      .map(letter => {
        const one = folded(letter);
        return one.length === 1 ? one : letter.length === 1 ? (one[0] ?? letter) : letter;
      })
      .join(''),
    haystack = same.length === source.length ? same : flat,
    found = [];
  for (const member of members ?? [])
    for (const word of namesOf(member)) {
      const needle = folded(word);
      if (!needle) continue;
      const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped(needle)})(?=$|[^\\p{L}\\p{N}])`, 'gu');
      for (const match of haystack.matchAll(pattern)) {
        const start = match.index + match[1].length;
        found.push({ start, end: start + match[2].length, id: member.id });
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
/** Le prompt avec la phrase de la distribution après lui, sur une ligne à part ; tel quel quand il n'y a rien. */
export function withCast(prompt, sentence) {
  const said = String(sentence ?? '').trim();
  if (!said) return prompt;
  const text = String(prompt ?? '').trimEnd();
  // (Déjà là, par une prise refaite qui l'avait : jamais deux fois.)
  if (text.endsWith(said)) return text;
  return text ? `${text}\n\n${said}` : said;
}
