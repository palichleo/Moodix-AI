/**
 * Les formes de ce qui vit, dessinées dans leur petite toile à partir de la matière commune (vif.mjs). Chacune reçoit
 * `m` : c (le contexte), l et h (en pixels), t (le temps), graine (la sienne), px (pixels par point), p (son avancée,
 * de 0 à 1, adoucie), calme (rien ne bouge) et peint(x, y, l, h, sx, sy, sl, sh) : un morceau de la matière, pris dans
 * une nappe de 640 × 400. Une forme de plus s'ajoute à la liste `formes` de vif.mjs.
 */
const TOUR = Math.PI * 2;

/** Un rond qui respire. */
export function rond(c, x, y, r, t, graine, force) {
  c.beginPath();
  for (let i = 0; i <= 44; i++) {
    const a = (i / 44) * TOUR,
      q =
        r *
        (1 +
          force *
            (0.13 * Math.sin(2 * a + graine) * Math.cos(t * 3.1 + graine) +
              0.11 * Math.sin(3 * a + 1.7 * Math.sin(t * 1.9 + graine)) * Math.sin(t * 3.7 + 2 * graine) +
              0.06 * Math.cos(5 * a - graine) * Math.sin(t * 5.3)));
    c[i ? 'lineTo' : 'moveTo'](x + q * Math.cos(a), y + q * Math.sin(a));
  }
  c.closePath();
}
function degrade(c, [x0, y0, r0, x1, y1, r1], arrets) {
  const g = c.createRadialGradient(x0, y0, r0, x1, y1, r1);
  for (const [ou, couleur] of arrets) g.addColorStop(ou, couleur);
  return g;
}

/** En cours : une goutte de métal liquide. Grande pour Moodix, petite pour un sous-agent, un onglet. */
export function goutte({ c, l, h, t, graine, peint }) {
  const r = l * 0.31,
    x = l / 2,
    y = h / 2;
  c.save();
  c.shadowColor = 'rgba(104,92,255,.8)';
  c.shadowBlur = l * 0.2;
  c.fillStyle = '#3b34c6';
  rond(c, x, y, r, t, graine, 1);
  c.fill();
  c.restore();
  c.save();
  rond(c, x, y, r, t, graine, 1);
  c.clip();
  peint(x - r * 1.3, y - r * 1.3, r * 2.6, r * 2.6, 60 + ((graine * 97) % 330), 60 + ((graine * 53) % 150), 190, 190);
  c.fillStyle = degrade(c, [x - r * 0.35, y - r * 0.45, 0, x - r * 0.35, y - r * 0.45, r * 0.75], [
    [0, 'rgba(255,255,255,.62)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(0, 0, l, h);
  c.restore();
}

/** Le trait en cours d'une frise, une barre d'avancée : contenu, sans couleur, seule la lumière y bouge. */
export function filet({ c, l, h, graine, px, peint }) {
  peint(0, 0, l, h, 20, 120 + ((graine * 31) % 90), Math.min(600, Math.max(150, (l / px) * 1.2)), 30);
  const pose = (melange, couleur) => {
    c.globalCompositeOperation = melange;
    c.fillStyle = couleur;
    c.fillRect(0, 0, l, h);
  };
  pose('color', '#eee8de');
  pose('color-dodge', 'rgba(238,232,222,.42)');
  pose('lighten', '#6f6b64');
  c.globalCompositeOperation = 'source-over';
}

/** La voix : des traits qui répondent sur place à ce qu'on dit (`p`), plus hauts au centre. Rien ne défile. */
export function voix({ c, l, h, t, p, px }) {
  const pas = 5 * px,
    n = Math.max(2, Math.floor(l / pas)),
    debut = (l - n * pas) / 2 + pas / 2;
  c.lineCap = 'round';
  c.lineWidth = 1.8 * px;
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1) - 0.5) * 2,
      centre = Math.exp(-u * u * 2.6),
      battement = 0.5 + 0.5 * Math.sin(i * 1.9 + t * 9.3 + 2 * Math.sin(i * 0.37 + t * 2.1)) * Math.cos(i * 0.61 - t * 5.7),
      force = Math.min(1, p * centre * (0.3 + 1.1 * battement)),
      demi = Math.max(0.6 * px, force * (h / 2 - 2 * px));
    c.strokeStyle = `rgba(238,232,222,${(0.24 + 0.7 * force + 0.12 * centre).toFixed(3)})`;
    c.beginPath();
    c.moveTo(debut + i * pas, h / 2 - demi);
    c.lineTo(debut + i * pas, h / 2 + demi);
    c.stroke();
  }
}

/** La boule de Moodix AI pendant un travail. */
export function boule({ c, l, h, peint }) {
  const r = l / 2;
  c.save();
  c.beginPath();
  c.arc(r, r, r - 1, 0, TOUR);
  c.clip();
  peint(0, 0, l, h, 150, 60, 280, 280);
  c.fillStyle = degrade(c, [r, r * 0.92, r * 0.25, r, r, r], [
    [0, 'rgba(6,6,8,.18)'],
    [0.7, 'rgba(6,6,8,.42)'],
    [1, 'rgba(6,6,8,.9)'],
  ]);
  c.fillRect(0, 0, l, h);
  c.fillStyle = degrade(c, [r * 0.7, r * 0.42, 0, r * 0.7, r * 0.42, r * 0.7], [
    [0, 'rgba(255,255,255,.34)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  c.fillRect(0, 0, l, h);
  c.restore();
}

const CIEL = [
    [11, 13, 34],
    [44, 40, 118],
    [112, 58, 150],
    [196, 112, 172],
  ],
  LUNE = [246, 228, 232],
  // Quand chaque nuit s'est mise à bouger.
  levees = new WeakMap();
const cielA = v => {
  const a = Math.min(2.999, Math.max(0, v * 3)),
    i = Math.floor(a);
  return CIEL[i].map((z, j) => z + (CIEL[i + 1][j] - z) * (a - i));
};
/**
 * Une nuit en carrés (Paramètres › Autorisations) : le ciel, la lune sur l'horizon, son reflet. `p` à 1 : les carrés
 * restent, s'effacent, reviennent, en douze secondes, à partir de l'image entière. `p` à 0, ou au calme : l'image entière.
 */
export function lune({ c, l, h, t, p, calme, toile, peint, brouillon }) {
  const X = 44,
    Y = Math.max(8, Math.round((X * h) / l)),
    { toile: carres, d } = brouillon(X, Y),
    horizon = Math.round(Y * 0.62),
    centre = X * 0.64,
    bouge = !calme && p > 0.5;
  if (!bouge) levees.delete(toile);
  else if (!levees.has(toile)) levees.set(toile, t - 6);
  const tour = bouge ? ((t - levees.get(toile)) % 12) / 12 : 0.7,
    venu = tour < 0.5 ? tour / 0.5 : tour < 0.84 ? 1 : 1 - (tour - 0.84) / 0.16,
    reflet = bouge ? t : 0;
  d.clearRect(0, 0, X, Y);
  peint(0, 0, X, Y, 90, 90, 440, (440 * Y) / X, d);
  d.fillStyle = 'rgba(7,7,10,.45)';
  d.fillRect(0, 0, X, Y);
  for (let y = 0; y < Y; y++)
    for (let x = 0; x < X; x++) {
      const vague = 0.5 + 0.5 * Math.sin(x * 0.33 + 1.4 * Math.sin(y * 0.55 + 2)) * Math.cos(y * 0.7 + x * 0.13);
      if ((0.5 * Math.hypot(x - centre, (y - horizon) * 1.5)) / X + 0.42 * vague > venu * 1.12 - 0.06) continue;
      let couleur;
      if (y < horizon) couleur = Math.hypot(x + 0.5 - centre, y + 0.5 - horizon) < Y * 0.36 ? LUNE : cielA(y / horizon);
      else {
        const v = (y - horizon) / (Y - horizon);
        couleur = cielA(1 - v * 0.8).map(z => z * 0.34);
        if (Math.abs(x + 0.5 - centre) < Y * 0.3 * (1 - v * 0.5) && Math.sin(y * 2.1 + x * 0.9 + reflet * 2.6) > -0.1)
          couleur = couleur.map(z => z + 92 * (1 - v * 0.6));
      }
      d.fillStyle = `rgb(${couleur.map(Math.round).join(',')})`;
      d.fillRect(x, y, 1, 1);
    }
  c.imageSmoothingEnabled = false;
  c.drawImage(carres, 0, 0, l, h);
}

/** La mise à jour : la couronne de métal liquide d'une éclipse se referme à mesure qu'elle avance. */
export function eclipse({ c, l, h, t, graine, p, peint, brouillon }) {
  const x = l / 2,
    y = h / 2,
    r = l * 0.3,
    haut = -Math.PI / 2,
    { toile, d } = brouillon(l, h);
  d.globalCompositeOperation = 'source-over';
  d.clearRect(0, 0, l, h);
  d.fillStyle = '#4a3df0';
  d.fillRect(0, 0, l, h);
  d.globalAlpha = 0.82;
  peint(x - r * 1.7, y - r * 1.7, r * 3.4, r * 3.4, 90 + 60 * Math.sin(t * 0.13), 40, 330, 330, d);
  d.globalAlpha = 1;
  d.globalCompositeOperation = 'destination-in';
  d.fillStyle = degrade(d, [x, y, r * 0.96, x, y, r * 1.62], [
    [0, '#000'],
    [0.16, 'rgba(0,0,0,.9)'],
    [0.5, 'rgba(0,0,0,.24)'],
    [1, 'rgba(0,0,0,0)'],
  ]);
  d.fillRect(0, 0, l, h);
  if (p < 0.999) {
    const g = d.createConicGradient(haut, x, y);
    g.addColorStop(0, '#000');
    g.addColorStop(Math.max(0, p - 0.02), '#000');
    g.addColorStop(Math.min(1, p + 0.05), 'rgba(0,0,0,0)');
    g.addColorStop(Math.max(0.97, Math.min(1, p + 0.05)), 'rgba(0,0,0,0)');
    g.addColorStop(1, p > 0.02 ? '#000' : 'rgba(0,0,0,0)');
    d.fillStyle = g;
    d.fillRect(0, 0, l, h);
  }
  c.save();
  rond(c, x, y, r * 1.5, t * 0.55, graine, 0.55);
  c.clip();
  c.drawImage(toile, 0, 0);
  c.globalCompositeOperation = 'lighter';
  c.globalAlpha = 0.55;
  c.drawImage(toile, 0, 0);
  c.restore();
  c.beginPath();
  c.arc(x, y, r, 0, TOUR);
  c.fillStyle = '#060606';
  c.fill();
  c.strokeStyle = 'rgba(238,232,222,.20)';
  c.lineWidth = l / 236;
  c.stroke();
  if (p > 0.01) {
    c.beginPath();
    c.arc(x, y, r, haut, haut + TOUR * Math.min(1, p));
    c.strokeStyle = 'rgba(238,232,222,.92)';
    c.lineWidth = (1.6 * l) / 236;
    c.stroke();
  }
}

/**
 * Une prise en cours, sans WebGL : la matière fixe, ouverte par le milieu à mesure que l'image vient. (Avec WebGL, la
 * même ouverture est dans le dessin de la carte : vif.mjs.)
 */
export function metalPeint({ c, l, h, graine, p, image }) {
  const k = Math.max(l / image.width, h / image.height);
  c.drawImage(image, (l - image.width * k) / 2, (h - image.height * k) / 2, image.width * k, image.height * k);
  const q = -0.22 + 1.84 * p ** 0.82;
  if (q <= 0.02) return;
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  for (let i = 0; i <= 90; i++) {
    const a = (i / 90) * TOUR,
      r = q * (1 + (1 - p) * (0.16 * Math.sin(2 * a + graine) + 0.11 * Math.sin(3 * a + 1.3) + 0.05 * Math.sin(5 * a + graine * 2)));
    c[i ? 'lineTo' : 'moveTo'](l / 2 + (Math.cos(a) * r * l) / 2, h / 2 + (Math.sin(a) * r * h) / 2);
  }
  c.fill();
  c.globalCompositeOperation = 'source-over';
}
