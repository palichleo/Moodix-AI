import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FORMATS, sizesShown } from '../public/formats.mjs';
import { CADRE, formatTourne, megapixels, motsDeTaille, pointProche, poserLesPoints } from '../public/studio/format.mjs';

/** Un modèle comme le Studio le donne au cadre : les huit formats, leurs tailles, `hors` une taille hors de ses listes. */
const modele = (donne, format, hors = null) => ({
  formats: FORMATS.map(un => ({ id: un.id, ratio: un.ratio, off: '' })),
  format,
  sizes: id => [...sizesShown(FORMATS.find(un => un.id === id), donne), ...(hors && id === format ? [hors] : [])],
});
const KREA = { family: 'krea2', media: 'image', name: 'Krea 2' },
  // (Les bornes de Wan 2.2 : 1280 px de côté au plus, par pas de 16.)
  WAN = { limits: { width: { max: 1280, multipleOf: 16 }, height: { max: 1280, multipleOf: 16 } }, media: 'video', name: 'Wan 2.2' };

test('la place d’une taille ne dépend pas du format choisi : l’échelle est celle du modèle', () => {
  for (const donne of [KREA, WAN]) {
    const vues = FORMATS.map(format => poserLesPoints(modele(donne, format.id)));
    for (const autre of vues.slice(1)) assert.deepEqual(autre, vues[0], donne.name);
    // Tout tient dans le dessin, la plus large ou la plus haute à son bord, sans déformer.
    const { points, echelle } = vues[0];
    assert.ok(points.every(un => un.x <= CADRE.largeur - CADRE.marge + 0.01 && un.y <= CADRE.hauteur - CADRE.marge + 0.01), donne.name);
    assert.ok(points.every(un => Math.abs(un.x / un.y - un.taille.width / un.taille.height) < 1e-9 && un.x === un.taille.width * echelle));
    assert.deepEqual([...new Set(points.map(un => un.format))], ['9:16', '2:3', '3:4', '1:1', '4:3', '3:2', '16:9', '21:9']);
  }
});

test('les tailles refusées sont là, comptent dans l’échelle et ne se prennent pas ; une taille hors des listes ne compte pas', () => {
  const wan = poserLesPoints(modele(WAN, '16:9')),
    refusee = wan.points.find(un => un.format === '16:9' && un.taille.width === 1920);
  assert.equal(refusee.libre, false);
  assert.match(motsDeTaille(refusee.taille), /^1920 × 1088 · .+/);
  // Tiré jusque sur elle : la plus proche que le modèle sait faire ; montrée quand la souris passe dessus.
  assert.deepEqual(pointProche(wan.points, refusee, { tous: true, max: CADRE.pres }).taille, refusee.taille);
  const prise = pointProche(wan.points, refusee);
  assert.ok(prise.libre && prise.taille.width <= 1280 && prise.taille.height <= 1280);
  const hors = { width: 3840, height: 2160, off: '', outside: true };
  assert.equal(poserLesPoints(modele(WAN, '16:9', hors)).echelle, wan.echelle);
  // Un format que le modèle ne fait pas : aucun de ses points ne se prend.
  const sans = modele(KREA, '16:9');
  sans.formats.find(un => un.id === '1:1').off = 'Krea 2 ne fait pas le format 1:1.';
  assert.ok(poserLesPoints(sans).points.filter(un => un.format === '1:1').every(un => !un.libre));
});

test('la direction donne le format, la distance la taille', () => {
  const { points, echelle } = poserLesPoints(modele(KREA, '16:9')),
    vers = (large, haut) => pointProche(points, { x: large * echelle, y: haut * echelle });
  assert.deepEqual([vers(1350, 760).format, vers(1350, 760).taille.width], ['16:9', 1344]);
  assert.deepEqual([vers(760, 1350).format, vers(760, 1350).taille.height], ['9:16', 1344]);
  assert.deepEqual([vers(1040, 1000).format, vers(1040, 1000).taille.width], ['1:1', 1024]);
});

test('un modèle payant qui choisit sa taille : pas de points, ses mots seuls', () => {
  const fixe = { fixed: true, label: '720p' };
  assert.deepEqual(poserLesPoints({ ...modele(KREA, '16:9'), sizes: () => [fixe] }), { echelle: 0, points: [] });
  assert.equal(motsDeTaille(fixe), '720p');
});

test('le cadre se tourne ; un carré, un 21:9 et un format refusé disent pourquoi non', () => {
  assert.deepEqual(formatTourne(modele(KREA, '16:9')), { format: '9:16' });
  assert.deepEqual(formatTourne(modele(KREA, '2:3')), { format: '3:2' });
  assert.equal(formatTourne(modele(KREA, '1:1')).raison, 'Un carré ne se tourne pas.');
  assert.equal(formatTourne(modele(KREA, '21:9')).raison, 'Pas de 9:21.');
  const sans = modele(KREA, '16:9');
  sans.formats.find(un => un.id === '9:16').off = 'Krea 2 ne fait pas le format 9:16.';
  assert.equal(formatTourne(sans).raison, 'Krea 2 ne fait pas le format 9:16.');
});

test('les mots d’une taille : ses pixels, ses millions de pixels', () => {
  assert.deepEqual([motsDeTaille({ width: 1600, height: 896 }), megapixels({ width: 1344, height: 768 }), megapixels({ width: 512, height: 288 })], ['1600 × 896', '1,0 Mpx', '0,15 Mpx']);
});
