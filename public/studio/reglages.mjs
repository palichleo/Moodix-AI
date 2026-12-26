/**
 * Les réglages d'un modèle, sans rien dessiner ni garder : la valeur qu'une création en prend, ceux qui sont sur une glissière,
 * ceux qui se lisent avec une entrée seulement, ceux que « Garder ces réglages » retient. Le Studio les montre (studio.mjs).
 */
/**
 * (0.6.102) A value of a setting as a creation takes it: a switch is true or false; a number within
 * the bounds of its workflow (the nearest one when it is beyond them), whole and in its steps when it
 * must be; '' when nothing is typed (the workflow's own value then). The Studio shows what it sends.
 */
export function settingValue(setting, value) {
  if (value === undefined || value === null || value === '') return '';
  if (setting.type === 'boolean') return value === true || value === 'true' || value === 1 || value === '1';
  if (setting.type !== 'number' && setting.type !== 'integer') return String(value);
  if (setting.choices?.length) {
    const number = Number(value);
    return setting.choices.includes(number) ? number : value;
  }
  let number = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(number)) return value;
  if (Number.isFinite(setting.min)) number = Math.max(setting.min, number);
  if (Number.isFinite(setting.max)) number = Math.min(setting.max, number);
  if (setting.multipleOf) {
    const base = Number.isFinite(setting.min) ? setting.min : 0;
    number = base + Math.round((number - base) / setting.multipleOf) * setting.multipleOf;
    if (Number.isFinite(setting.max) && number > setting.max) number -= setting.multipleOf;
  }
  if (setting.type === 'integer') {
    number = Math.round(number);
    if (Number.isFinite(setting.max) && number > setting.max) number = Math.floor(setting.max);
    if (Number.isFinite(setting.min) && number < setting.min) number = Math.ceil(setting.min);
  }
  return Math.round(number * 1e6) / 1e6;
}
// What the values of a setting on a bar do, said under it (measured on Krea 2, 17/11).
export const BAR_HELP = { denoise: '0,6 garde la composition et change l’ambiance ; 0,7 laisse la composition changer.' };
// Why a setting the model only reads with an input is greyed while the case of that input is empty.
export const ONLY_WITH = { source: 'Sert seulement avec une image à modifier.' };
// The settings on a bar that « Enregistrer » keeps for a model (axolithe-create/prereglages.rs checks each).
const KEPT_SETTINGS = ['denoise'];
// Who is who, for a character put in a video: said in a few words, not among the rare settings. Read by a
// detector that knows English words. (0.6.204) Each in the window of its piece (`piece`, the role of that
// piece: the video to follow, the character), no longer in a block of their own beside the inputs.
export const WHO = {
  subject: {
    piece: 'source',
    hint: 'girl, handkerchief',
    help:
      'La personne ou l’animal de la vidéo à remplacer, en quelques mots d’anglais : « girl », « penguin », ' +
      'ou « man in red jacket » quand la vidéo montre plusieurs personnes.\n' +
      'Après une virgule, un objet qu’elle tient reste tel quel : « girl, handkerchief ».\n' +
      '« person » suffit quand il n’y a qu’une personne.',
  },
  reference_subject: {
    piece: 'reference',
    hint: 'woman',
    help:
      'Le personnage à prendre dans l’image, en un ou deux mots d’anglais : « woman », « robot », « cartoon cat ». ' +
      'Le décor de l’image est laissé de côté.\n' +
      '« person » suffit pour un humain.',
  },
};
/**
 * (0.6.206) Whether a setting of a workflow is one of « Plus de réglages »: not the lyrics of a song (under the
 * prompt), nor who is who (in the windows of its pieces), nor the length of a sound (on the bar of Durée). One
 * rule for its lines and for Axolithe, which opens its window for them.
 */
export const rareSetting = setting =>
  !(setting.key === 'lyrics' && setting.type === 'string') &&
  !(WHO[setting.key] && setting.type === 'string') &&
  !(setting.key === 'seconds' && setting.type === 'number');
export const SETTING_HELP = { lyrics: 'Vide pour un morceau instrumental. Balises : [Verse], [Chorus], [Bridge]…' };
export const strengthText = value => (Math.round(value * 100) / 100).toFixed(2).replace('.', ',');
/**
 * A decimal setting between two close bounds (the denoise of Krea 2, 0.6 to 0.7): the Studio shows
 * it on a bar, by hundredths. A wider one, or a whole number, keeps its field.
 */
export const fineSetting = setting =>
  setting.type === 'number' &&
  !setting.choices &&
  Number.isFinite(setting.min) &&
  Number.isFinite(setting.max) &&
  setting.max > setting.min &&
  setting.max - setting.min <= 1;
/** A value of such a setting within its bounds, at a hundredth; its default when there is none. */
export function fineValue(setting, value) {
  const given = value === undefined || value === null || value === '' ? (setting.default ?? setting.min) : value,
    number = Number(given);
  if (!Number.isFinite(number)) return setting.min;
  return Math.round(Math.min(setting.max, Math.max(setting.min, number)) * 100) / 100;
}
/**
 * Whether a setting is read with these inputs (`roles`: their roles, as the family names its slots):
 * one the engine only reads with an input (`onlyWith`: the denoise of Krea 2 with an image to
 * modify) is none of a creation made without it, whose record then says another value (1).
 */
const onlyRoles = setting => (setting.onlyWith ? (setting.onlyWith.roles ?? [setting.onlyWith.role]) : []);
export const settingRead = (setting, roles) => !setting.onlyWith || onlyRoles(setting).some(role => roles.includes(role));
/**
 * The case of the input a setting is only read with (by the role the Studio gives that input:
 * `inputs` of its workflow), or null for a setting read whatever the inputs.
 */
export const onlyInputs = (workflow, setting) => onlyRoles(setting).map(role => workflow.inputs?.[role] ?? role);
export const onlyRole = (workflow, setting) => onlyInputs(workflow, setting)[0] ?? null;
/** The settings on a bar of a model that « Enregistrer » keeps. */
export const keptSettings = workflow =>
  (workflow.settings ?? []).filter(setting => KEPT_SETTINGS.includes(setting.key) && fineSetting(setting));
/** The choices of a strength, at 0.05 apart between its ends. */
export function strengths(min, max) {
  const list = [];
  for (let step = 0; min + step * 0.05 <= max + 1e-9; step++) list.push(Math.round((min + step * 0.05) * 100) / 100);
  return list;
}
/**
 * (0.6.205, captures 99 and 109; his decision N2 of 21/11) The piece a setting is set with, by its role: one
 * the engine reads with a single input (`onlyWith`, one role) that the model in hand takes lives in the window
 * of that piece (« Débruitage » with the image to modify of Krea 2, « Influence de l’image de fin » with the
 * end of LTX 2.5), no longer under « Plus de réglages », greyed there while its case was empty: a setting is
 * shown where it is read. null for any other setting (one read with two inputs stays under « Plus de
 * réglages »). (0.6.207) The clip of a continuation is a piece too, « À prolonger »: « Images de
 * chevauchement » is set in its window.
 */
export function pieceOf(workflow, setting) {
  if (!setting?.onlyWith) return null;
  const inputs = [...new Set(onlyInputs(workflow, setting))],
    [role] = inputs;
  return inputs.length !== 1 || !workflow.roles?.[role]?.count ? null : role;
}
/** Whether the strength of a LoRA of the workflow is left to whoever asks (a range) or fixed there. */
export const freeStrength = lora => !Object.hasOwn(lora.strength, 'value');
