/**
 * (0.6.527, 0.6.528) Objets 3D, lots 2 and 3: a take whose `mediaType` is « object », made by TRELLIS from one
 * image (runner/pipelines/trellis.py). Its file is a GLB (`originalUrl`, what « Télécharger » gives, what the window
 * of a take turns: object-viewer.mjs); its picture, a PNG the engine wrote beside it, is shown wherever a take is
 * shown small (`pictureUrl`, and `thumbUrl` until the page keeps one: server.mjs galleryView).
 * What it may not do is said here once, in the words shown in a bubble where it is greyed: it never goes on the
 * timeline of the Bobine, is never the image of the start, of the end or a subject of a take, is never enlarged or
 * animated, and never joined to a message of the chat as an image. A list that shows only images leaves it out.
 */
export const isObject = record => record?.mediaType === 'object';
/** Its small mark, where the format of an image is written (« 1:1 ») and the length of a clip. */
export const OBJECT_MARK = '3D';
/** Its kind, as « Image », « Vidéo », « Son » are written. */
export const OBJECT_KIND = 'Objet 3D';
/** The fineness it was made at (`detail` of its settings, runner/families/trellis.json), in words. */
export const DETAILS = { light: 'Légère', normal: 'Normale', fine: 'Fine', max: 'Maximale' };
export const detailWord = value => DETAILS[value] ?? '';
/** Why it is greyed, said in its bubble. */
export const OBJECT_REFUSED = {
  bobine: 'Un objet 3D ne va pas sur la bobine.',
  picture: 'Un objet 3D ne sert pas d’image.',
  studio: 'Le Studio ne montre pas encore les objets 3D.',
  chat: 'Un objet 3D ne se joint pas comme une image.',
};
/** The picture of an object, for an `<img>`: never its GLB. */
export const objectPicture = output => output?.pictureUrl || output?.thumbUrl || '';
