/** La découpe de la barre : ses tracés, son ressort, et qui est ouvert (public/fenetre/decoupe*.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ouQuoi } from '../public/fenetre/decoupe.mjs';
import { FORME, avancer, formes, mesures, traces } from '../public/fenetre/decoupe-forme.mjs';

const ONGLET = { de: 139, a: 349 },
  ROUE = { de: 26, a: 60 };
/** Les points d'un tracé, dans l'ordre : [x, y]. */
const points = d =>
  [...d.matchAll(/-?[\d.]+(?:e-?\d+)?/g)]
    .map(([nombre]) => +nombre)
    .reduce((tous, n, i) => (i % 2 ? tous.at(-1).push(n) : tous.push([n]), tous), []);
const entier = valeur => Math.abs(valeur - Math.round(valeur)) < 0.01;

test('à chaque échelle de Windows, le trait et le haut de la forme tombent sur des pixels entiers', () => {
  for (const echelle of [1, 1.1, 1.25, 1.375, 1.5, 1.75, 2, 2.5, 3]) {
    const m = mesures(echelle);
    for (const [quoi, valeur] of Object.entries({
      bas: m.bas,
      trait: m.trait,
      coin: m.bas + m.coin,
      forme: m.monte(FORME.haut),
      vague: m.monte(FORME.survol),
    }))
      assert.ok(entier(valeur * echelle), `${quoi} à ${echelle} : ${valeur * echelle}`);
    assert.ok(m.trait * echelle >= 1 && m.trait <= 1, `trait à ${echelle}`);
    // Du bloc à la forme ouverte, la hauteur monte sans saut.
    for (let h = 0, avant = 0; h <= 38; h += 0.5) {
      assert.ok(m.monte(h) - avant < 0.7 && m.monte(h) >= avant, `${h} à ${echelle}`);
      avant = m.monte(h);
    }
  }
  assert.deepEqual([mesures(1).bas, mesures(1).trait, mesures(1).monte(34)], [40, 1, 34]);
});

test('la forme ouverte a la largeur de son endroit ; le pied de la roue s’arrête au coin du bloc', () => {
  const [onglet] = formes([{ ...ONGLET, h: 34 }], 1440);
  assert.deepEqual([onglet.de, onglet.a, onglet.gauche, onglet.droite, onglet.epaule], [139, 349, 14, 14, 15]);
  const [roue] = formes([{ ...ROUE, h: 34 }], 1440);
  assert.deepEqual([roue.de, roue.a, roue.de - roue.gauche, roue.droite], [26, 60, FORME.coin, 14]);
  const { trait, noir } = traces([{ ...ONGLET, h: 34 }], 1440),
    dits = points(trait);
  assert.deepEqual(
    [dits[0], dits.at(-1)],
    [
      [0.5, 54],
      [1439.5, 54],
    ],
  );
  assert.equal(Math.min(...dits.map(([, y]) => y)), 6.5);
  assert.ok(noir.endsWith('L1440 0L0 0Z'));
});

test('le trait avance toujours, sans angle : chaque courbe repart dans la direction où la précédente arrive', () => {
  for (const places of [
    [{ ...ONGLET, h: 34 }],
    [{ ...ROUE, h: 34 }],
    [
      { ...ONGLET, h: 18 },
      { de: 353, a: 563, h: 12 },
    ],
    [
      { ...ROUE, h: 34 },
      { de: 60, a: 94, h: 5 },
    ],
  ]) {
    const { trait } = traces(places, 1440);
    const morceaux = [...trait.matchAll(/([MLC])([^MLC]*)/g)].map(([, sorte, ou]) => ({ sorte, ou: points(ou) }));
    let ici = null,
      vers = null;
    for (const { sorte, ou } of morceaux) {
      if (sorte !== 'M') {
        const suite = [ici, ...ou],
          angle = (un, autre) => Math.atan2(autre[1] - un[1], autre[0] - un[0]);
        // (Une droite d'aucune longueur ne dit pas de direction.)
        if (Math.hypot(suite.at(-1)[0] - ici[0], suite.at(-1)[1] - ici[1]) > 0.01) {
          assert.ok(sorte !== 'L' || suite[1][0] >= ici[0], 'une droite recule : ' + trait);
          const part = angle(suite[0], suite[1]);
          if (vers !== null) assert.ok(Math.abs(part - vers) < 0.03, `un angle de ${part - vers} : ${trait}`);
          vers = angle(suite.at(-2), suite.at(-1));
        }
      }
      ici = ou.at(-1);
    }
  }
});

test('la rangée qui défile coupe la forme à son bord, et l’enfonce quand il n’en reste presque rien', () => {
  const bord = { de: 139, a: 600 },
    vue = de => formes([{ de, a: de + 210, h: 34, bord }], 1440)[0];
  assert.deepEqual([vue(60).de, vue(60).a, vue(60).h], [139, 270, 34]);
  assert.equal(vue(520).a, 600);
  assert.ok(vue(-56).h < 20);
  assert.equal(vue(-80), undefined);
});

test('deux formes ne se chevauchent jamais : la plus haute reste entière', () => {
  // Un onglet fermé, sous la souris, tiré par-dessus l'ouvert.
  const [ouvert, tire] = formes(
    [
      { de: 250, a: 460, h: 5 },
      { ...ONGLET, h: 34 },
    ],
    1440,
  );
  assert.deepEqual([ouvert.de, ouvert.a], [139, 349]);
  assert.ok(tire.de >= 349);
  assert.ok(ouvert.a + ouvert.droite <= tire.de - tire.gauche + 0.01);
});

test('le ressort : posé en 0,3 s environ, sans presque dépasser, puis plus rien ne bouge', () => {
  const forme = { h: 0, v: 0, vers: 34, a: 1, versA: 0 };
  let heure = 0,
    plus = 0,
    proche = 0;
  while (avancer(forme, 1 / 60)) {
    heure += 1 / 60;
    plus = Math.max(plus, forme.h);
    if (!proche && Math.abs(forme.h - 34) < 1.7) proche = heure;
    assert.ok(heure < 1, 'elle ne se pose jamais');
  }
  assert.ok(proche > 0.12 && proche < 0.32, 'à 5 % près en ' + proche);
  assert.ok(plus < 38, 'elle dépasse : ' + plus);
  assert.deepEqual(forme, { h: 34, v: 0, vers: 34, a: 0, versA: 0 });
  assert.equal(avancer(forme, 1 / 60), false);
});

test('une seule forme ouverte, et la matière de ce qu’elle rejoint', () => {
  const dit = etat => Object.values(ouQuoi(etat) ?? {}).join(' ');
  assert.equal(dit({}), 'onglet fond');
  assert.equal(dit({ studio: true }), 'onglet noir');
  assert.equal(dit({ archives: true }), 'archives noir');
  assert.equal(dit({ archives: true, reglages: true }), 'reglages noir');
  assert.equal(dit({ studio: true, reglages: true, projets: true }), 'projets panneau');
  // Une prise ouverte, venue du Studio ou des Archives : posée sur le fond.
  assert.equal(dit({ studio: true, prise: true }), 'onglet fond');
  assert.equal(dit({ archives: true, prise: true }), 'archives fond');
  // Au lancement, la forme attend que ses boutons se montrent.
  assert.equal(dit({ arrive: () => false }), '');
  assert.equal(dit({ arrive: morceau => morceau === 'fil' }), 'onglet fond');
});
