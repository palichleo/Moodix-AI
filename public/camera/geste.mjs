/**
 * Ce que la main fait au plateau, sans rien dessiner : ce que le modèle permet, le geste, son nom, et le chemin que la
 * caméra fera vraiment. Une boule est celle de camera-gesture.mjs, `{ start, end, aim, shift, effect }`.
 *
 * Trois façons de bouger, le même geste :
 *   pied    elle tourne sur place (`aim`) ; proche ou loin, c'est un zoom
 *   rails   elle se déplace (`shift`) ; proche ou loin, c'est un travelling
 *   tour    elle tourne autour du sujet (`end`)
 * Un modèle qui ne sait faire qu'un mouvement : en commencer un autre remplace le premier. Rien ne se perd en silence.
 */
import { BALL_BOUNDS, angleOfPose, ballOf, ballPlayed, cameraFor, effectOff, gestureAmount, gesturesOf, speedOfAmount } from '../camera-gesture.mjs';
import { CAMERA_MOVES, CAMERA_SPEEDS, angleId, angleMove, cameraHasSpeed, cameraOff, cameraSpeedOver } from '../camera.mjs';
import { ORBIT_WARNS, orbitBounds, orbitRefusal, orbitWorst } from '../camera-orbit.mjs';
import { ease, poseAlong } from '../maquette.mjs';

const borne = (v, a, b) => Math.min(b, Math.max(a, v));
const FACE = { azimuth: 0, elevation: 0, distance: 1 };
const AILLEURS = 'LTX 2.5 avec une image de début, ou Wan 2.2 Caméra';

/**
 * Ce que le modèle permet. `cas` : 'video' (le mouvement d'une vidéo), 'image' (l'angle d'une image) ou 'prise'
 * (changer l'angle d'une prise). `camera` : ce que le Studio sait du modèle (camera-gesture.mjs, cameraFor) ; `guide` :
 * la vidéo suivra le relief de son image de début, et les mouvements se combinent. `raisons` : pourquoi une chose est
 * éteinte, '' quand elle ne l'est pas. `imageDeFin` : la vidéo en a une, et c'est elle qui commande l'arrivée.
 * `pourquoi` : ce qui manque pour que la vidéo suive le relief de son image.
 */
export function capacites({ cas = 'video', camera = true, guide = false, modele = '', refilm = null, imageDeFin = false, pourquoi = '' }) {
  if (cas !== 'video') {
    const bornes = cas === 'prise' ? orbitBounds(refilm) : null,
      fixe = bornes && bornes.distance.min === bornes.distance.max;
    return {
      cas,
      camera,
      modele,
      bornes,
      seul: false,
      tour: true,
      monte: true,
      raisons: { distance: fixe ? bornes.distance.unavailable || 'Ce modèle garde la distance de la prise.' : '' },
      note: '',
    };
  }
  const liste = camera?.moves,
    sait = move => (liste ? liste.includes(move) : !cameraOff(move)),
    tour = guide || sait('orbit_right'),
    monte = guide || sait('crane_up');
  return {
    cas,
    lit: Boolean(liste),
    guide,
    seul: !guide,
    tour,
    monte,
    raisons: {
      // (`pourquoi` : LTX 2.5 a son image, et pas son relief ; lui dire de prendre LTX 2.5 serait faux.)
      tour: tour ? '' : pourquoi ? 'Tourner autour du sujet demande le relief de l’image. ' + pourquoi : 'Pour tourner autour du sujet : ' + AILLEURS + '.',
      zoom: guide ? '' : effectOff(camera, 'zoom', modele),
      handheld: guide ? '' : effectOff(camera, 'handheld', modele),
      // (Essayé le 22/12 : le guide ne bouge pas, la caméra non plus.)
      follow: guide ? 'Avec une image de début, la caméra suit le trajet réglé ici, pas le sujet.' : effectOff(camera, 'follow', modele),
    },
    // (Dit en mots, un mouvement n'est pas toujours suivi : essais du 22/12, camera-defauts.md.)
    note: guide
      ? imageDeFin
        ? 'L’image de fin décide où la caméra arrive.'
        : ''
      : pourquoi
        ? 'Un seul mouvement à la fois. ' + pourquoi
        : liste
          ? 'Un seul mouvement à la fois avec ce modèle.'
          : 'Un seul mouvement à la fois, pas toujours suivi.' + (tour && monte ? '' : ' Pour monter ou tourner autour du sujet : ' + AILLEURS + '.'),
  };
}

const memePlace = (a, b) => a.azimuth === b.azimuth && a.elevation === b.elevation && a.distance === b.distance;
/** L'angle change-t-il du début à la fin ? */
export const bouge = boule => {
  const { start, end } = ballOf(boule);
  return !memePlace(start, end);
};
/**
 * L'angle d'une image ou d'une prise, changé à un bout. Tant que la fin n'a pas bougé, elle suit le début : le même
 * angle tout du long. Remise sur le début, elle le suit de nouveau.
 */
export function deplacer(boule, pose, bout = 'start') {
  const b = ballOf(boule),
    lies = memePlace(b.start, b.end),
    neuve = { ...b[bout], ...pose };
  return ballOf({ ...b, [bout]: neuve, ...(bout === 'start' && lies && { end: { ...neuve } }) });
}
/** Un modèle à un seul mouvement : ce qui n'est pas du geste en cours revient à zéro. */
function seulement(boule, geste) {
  const b = ballOf(boule);
  if (geste !== 'pres') b.end.distance = b.start.distance;
  if (geste !== 'tour') Object.assign(b.end, { azimuth: b.start.azimuth, elevation: b.start.elevation });
  if (geste !== 'pied') b.aim = { x: 0, y: 0 };
  if (geste !== 'rails') b.shift = { x: 0, y: 0 };
  if (geste !== 'pres' || b.effect !== 'zoom') b.effect = null;
  return b;
}

const FACON_DE = { dolly: 'pres', orbit: 'tour', arc: 'tour', pan: 'pied', tilt: 'pied', truck: 'rails', crane: 'rails' };
/** De plusieurs mouvements, celui de cette sorte, seul. */
function principal(boule, kind) {
  const b = seulement(boule, FACON_DE[kind]);
  if (kind === 'orbit') b.end.elevation = b.start.elevation;
  if (kind === 'arc') b.end.azimuth = b.start.azimuth;
  if (kind === 'pan') b.aim.y = 0;
  if (kind === 'tilt') b.aim.x = 0;
  if (kind === 'truck') b.shift.y = 0;
  if (kind === 'crane') b.shift.x = 0;
  return b;
}

// Un pixel tiré, en degrés.
const PAS = { pied: 0.16, rails: 0.19, tour: 0.3 };

/**
 * La caméra tirée de (dx, dy) depuis `boule`, celle du début du geste. `pas` : des degrés par unité (les flèches) ;
 * `axe` : 'x' ou 'y' quand le geste n'en garde qu'un (deux mouvements en seraient deux) ; `bout` : celui d'une prise.
 */
export function tirer(boule, facon, dx, dy, peut, { pas = PAS[facon], axe = '', bout = 'start' } = {}) {
  const plat = peut.cas === 'video';
  if (axe === 'x' || (plat && facon === 'rails' && !peut.monte)) dy = 0;
  if (axe === 'y') dx = 0;
  // Tant que la main n'a pas choisi son sens, rien n'est remplacé.
  if (peut.seul && !axe) return ballOf(boule);
  // (Un modèle qui lit un seul mouvement ne sait pas monter autour du sujet : la grue est sur les rails.)
  if (plat && facon === 'tour' && peut.seul) dy = 0;
  if (plat && facon === 'tour' && !peut.tour) return ballOf(boule);
  const b = peut.seul && (dx || dy) ? seulement(boule, facon) : ballOf(boule),
    x = dx * pas,
    y = -dy * pas;
  // Suivre le sujet : le modèle conduit seul. Un geste reprend la main.
  if (b.effect === 'follow' && (dx || dy)) b.effect = null;
  // (De côté puis vers le haut : deux mouvements. Un modèle qui n'en fait qu'un garde le dernier.)
  const ajoute = ici => ({ x: peut.seul && y ? 0 : ici.x + x, y: peut.seul && x ? 0 : ici.y + y });
  if (facon === 'pied') b.aim = ajoute(b.aim);
  else if (facon === 'rails') b.shift = ajoute(b.shift);
  else {
    const l = peut.bornes ?? BALL_BOUNDS,
      ici = plat ? b.end : b[bout];
    let azimuth = ici.azimuth + x;
    // Une image a une seule place : passé le dos, on revient par l'autre côté. Une vidéo s'arrête derrière.
    if (peut.cas === 'image') azimuth = ((((azimuth + 180) % 360) + 360) % 360) - 180;
    const pose = {
      azimuth: borne(azimuth, l.azimuth.min, l.azimuth.max),
      elevation: borne(ici.elevation + y, l.elevation.min, l.elevation.max),
    };
    if (!plat) return deplacer(b, pose, bout);
    b.end = { ...b.end, ...pose };
  }
  return ballOf(b);
}

/** L'axe d'un geste, pour un modèle à un seul mouvement : '' tant que la main n'a pas choisi. */
export const axeDe = (dx, dy, peut) =>
  !peut.seul || Math.hypot(dx, dy) < 5 ? '' : Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';

/** Plus près, plus loin : `combien` de -1 (deux fois plus loin) à 1 (deux fois plus près). */
export function approcher(boule, combien, facon, peut, bout = 'start') {
  const pied = peut.cas === 'video' && facon === 'pied';
  if (peut.raisons.distance || (pied && peut.raisons.zoom)) return ballOf(boule);
  const b = peut.seul ? seulement(boule, 'pres') : ballOf(boule);
  const distance = 2 ** -borne(combien, -1, 1);
  if (peut.cas !== 'video') return deplacer(b, { distance }, bout);
  b.end = { ...b.end, distance };
  if (pied) b.effect = 'zoom';
  else if (b.effect === 'zoom' || b.effect === 'follow') b.effect = null;
  return ballOf(b);
}
export const combienPres = (boule, bout = 'end') => Math.log2(1 / ballOf(boule)[bout].distance);

/** « À l'épaule », « Suit le sujet » : mis ou retiré. Seul le relief permet de trembler en se déplaçant. */
export function basculerEffet(boule, effet, peut) {
  const b = ballOf(boule);
  if (peut.raisons[effet]) return b;
  if (b.effect === effet) return { ...b, effect: null };
  if (peut.seul || effet === 'follow') return ballOf({ effect: effet });
  return { ...b, effect: effet, ...(b.effect === 'zoom' && { end: { ...b.end, distance: b.start.distance } }) };
}

/**
 * La boule une fois lâchée : un petit mouvement revient à zéro ; une image prend l'angle le plus proche. Pour un modèle
 * à un seul mouvement, ce qu'un autre combinait se réduit au geste qui partira.
 */
export function poser(boule, peut) {
  const b = ballOf(boule);
  if (peut.cas === 'video') {
    if (b.effect === 'zoom' && !gesturesOf(b).some(({ kind }) => kind === 'dolly')) {
      b.effect = null;
      b.end.distance = b.start.distance;
    }
    const joue = ballPlayed(b),
      gestes = gesturesOf(joue);
    if (!peut.seul || !gestes.length) return joue;
    if (joue.effect === 'handheld' || joue.effect === 'follow') return ballOf({ effect: joue.effect });
    return gestes.length > 1 ? principal(joue, gestes[0].kind) : joue;
  }
  const l = peut.bornes,
    pres = pose => {
      const { azimuth, elevation, distance } = angleMove(angleId('angle', angleOfPose(pose)));
      return {
        azimuth: l ? borne(azimuth, l.azimuth.min, l.azimuth.max) : azimuth,
        elevation: l ? borne(elevation, l.elevation.min, l.elevation.max) : elevation,
        distance: l ? borne(distance, l.distance.min, l.distance.max) : distance,
      };
    };
  return ballOf({ start: pres(b.start), end: pres(b.end) });
}
export const auRepos = boule => {
  const b = ballOf(boule);
  return !b.effect && !gesturesOf(b).length && !b.start.azimuth && !b.start.elevation && b.start.distance === 1;
};
/** Toutes les images partent d'une place : la boule d'un angle gardé pour un modèle ou pour l'autre. */
export const placer = boule => {
  const b = ballOf(boule),
    face = p => !p.azimuth && !p.elevation && p.distance === 1,
    ici = face(b.end) ? b.start : b.end;
  return ballOf({ start: ici, end: ici });
};
/** Pourquoi cet angle ne sera pas fait, '' quand il le sera : une prise trop près (camera-orbit.mjs), une image de dos. */
export const refus = (boule, peut) => {
  if (peut.bornes) return orbitRefusal(camerasDe(boule), peut.bornes);
  if (peut.camera !== 'angle' && peut.camera !== 'turn') return '';
  const { state, why } = cameraFor(peut.camera, ballOf(boule), peut.modele);
  return state === 'off' ? why : '';
};
/** Ce que le modèle risque d'en faire, quand il la fait : un angle qu'il connaît moins bien. */
export const doute = (boule, peut) =>
  peut.bornes && orbitWorst(camerasDe(boule), peut.bornes) === 'maybe' ? ORBIT_WARNS.maybe : '';
/** La caméra d'une prise comme camera-orbit.mjs la lit : tenue, ou du début à la fin. */
export const camerasDe = boule => {
  const { start, end } = ballOf(boule);
  return memePlace(start, end) ? { mode: 'fixed', fixed: end } : { mode: 'move', start, end };
};
export const bouleDe = ({ mode, fixed, start, end }) => ballOf(mode === 'move' ? { start, end } : { start: fixed, end: fixed });

// Monter ou descendre en tournant autour du sujet : le modèle guidé le fait, ce n'est pas une grue.
const nomDe = ({ kind, move }) =>
  kind === 'arc'
    ? move === 'crane_up'
      ? 'Plongée'
      : 'Contre-plongée'
    : CAMERA_MOVES.find(({ id }) => id === move).name;
/** Le nom du geste, `{ nom, suite, tout }` : « Orbite droite » puis « , lente » ou « + 1 mouvement ». */
export function nommer(boule, peut) {
  const b = ballOf(boule);
  if (peut.cas !== 'video') {
    const [nom, fin] = [b.start, b.end].map(pose => angleMove(angleId('angle', angleOfPose(pose))).name),
      suite = nom === fin ? '' : ' → ' + fin;
    return { nom, suite, tout: nom + suite };
  }
  const gestes = gesturesOf(b),
    effet = b.effect === 'handheld' || b.effect === 'follow' ? CAMERA_MOVES.find(({ id }) => id === b.effect).name : '',
    noms = [...gestes.map(nomDe), ...(effet ? [effet] : [])];
  if (!noms.length) return { nom: 'Plan fixe', suite: '', tout: 'Plan fixe' };
  const tout = noms.join(' + ');
  if (noms.length > 1) return { nom: noms[0], suite: noms.length === 2 ? ' + ' + noms[1] : ` + ${noms.length - 1} mouvements`, tout };
  const [geste] = gestes;
  if (!geste || !cameraHasSpeed(geste.move)) return { nom: noms[0], suite: '', tout };
  const vitesse = CAMERA_SPEEDS.find(({ id }) => id === speedOfAmount(Math.abs(geste.amount))),
    elle = geste.kind === 'arc' || CAMERA_MOVES.find(({ id }) => id === geste.move).she,
    dit = vitesse.said[elle ? 1 : 0];
  return { nom: noms[0], suite: dit ? ', ' + dit : '', tout: dit ? tout + ', ' + dit : tout };
}

/**
 * Ce que la caméra fera vraiment : `part`, ce qu'elle parcourt du geste avant la fin de la vidéo ; `doux`, si elle part
 * et s'arrête doucement. Un modèle qui lit la caméra va d'un pas égal, et n'accélère que jusqu'à un point : sur un plan
 * très court, il s'arrête avant (runner/video/camera.py, `poses`).
 */
export function allure(boule, peut, images = 81) {
  if (peut.cas !== 'video' || !peut.lit) return { part: 1, doux: true };
  const voulu = gestureAmount(boule);
  if (!voulu) return { part: 1, doux: false };
  const fait = (cameraSpeedOver(voulu, images) * Math.max(1, images - 1)) / 81;
  return { part: Math.min(1, fait / voulu), doux: false };
}
export const noteDe = (peut, { part }) =>
  part < 0.93 ? `Plan court : la caméra n’ira qu’à ${Math.round(part * 100)} % de ce mouvement.` : peut.note;

const v3 = {
  moins: (a, b) => a.map((v, i) => v - b[i]),
  unite: a => a.map(v => v / (Math.hypot(...a) || 1)),
  croix: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
};
export const SUJET = [0, 0, -1];
/**
 * Où est la caméra à l'instant `t` (de 0 à 1) d'un plan de `duree` secondes, le sujet à une unité devant l'image de
 * début : `{ o, d, r, u, fov }`, sa place, ses trois axes (devant, à droite, en haut) et son champ en degrés.
 * C'est le trajet du guide que le modèle reçoit (maquette.mjs).
 */
export function poseA(boule, t, { fov, duree = 5, allure: { part, doux } = { part: 1, doux: true } }) {
  const { position, target, fov: champ } = poseAlong(boule, {
      eye: [0, 0, 0],
      subject: SUJET,
      fov,
      gone: (doux ? ease(t) : t) * part,
      at: t * duree,
    }),
    d = v3.unite(v3.moins(target, position)),
    r = v3.unite(v3.croix(d, [0, 1, 0]));
  return { o: position, d, r, u: v3.croix(r, d), fov: champ };
}
/** Le champ d'une image sans relief connu : son grand côté sous 63° (runner/scene.py, LONG_SIDE_FOV). */
export const champDe = ({ width, height }) =>
  (Math.atan((Math.tan((63 * Math.PI) / 360) * height) / Math.max(width, height)) * 360) / Math.PI;
export { FACE };
/** Le sol, quand rien n'en donne un. */
export const SOL = -0.62;
/** La façon de bouger où ouvrir le plateau : celle du geste déjà fait. */
export function faconDe(boule, peut) {
  const [premier] = gesturesOf(boule);
  if (premier?.kind === 'pan' || premier?.kind === 'tilt' || ballOf(boule).effect === 'zoom') return 'pied';
  return peut.tour && (premier?.kind === 'orbit' || premier?.kind === 'arc') ? 'tour' : 'rails';
}
