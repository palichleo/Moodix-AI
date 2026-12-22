/**
 * Ce qui se dessine au trait par-dessus le décor : la caméra de métal, son cadre, son chemin et ses rails, les deux
 * bouts en gris, les marques autour du sujet et les flèches. Tout est dans l'unité du décor (le sujet à 1).
 */
import { SUJET } from './geste.mjs';

const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  moins = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  fois = (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  point = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  croix = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  unite = a => fois(a, 1 / (Math.hypot(...a) || 1)),
  ecart = (a, b) => Math.hypot(...moins(a, b)),
  rad = Math.PI / 180,
  ivoire = a => `rgba(238,232,222,${a})`;

// D'où l'on regarde le plateau : derrière la caméra, un peu à droite, un peu au-dessus. Ce point ne bouge jamais.
const VUES = {
  relief: { de: [1.3, 1.12, 2.35], vers: [0.04, -0.06, -0.72], champ: 31 },
  buste: { de: [0.95, 1.35, 1.95], vers: [0.1, -0.2, -0.98], champ: 36 },
};
export function oeil(nu) {
  const { de, vers, champ } = nu ? VUES.buste : VUES.relief,
    d = unite(moins(vers, de)),
    r = unite(croix(d, [0, 1, 0]));
  return { o: de, d, r, u: croix(r, d), f: 1 / Math.tan((champ * rad) / 2) };
}
/** Un point de l'espace, sur la toile : [x, y, profondeur]. */
export const projeter = (vue, K, l, h) => p => {
  const q = moins(p, vue.o),
    z = Math.max(0.05, point(q, vue.d));
  return [((point(q, vue.r) * K[0]) / z / 2 + 0.5) * l, (0.5 - (point(q, vue.u) * K[1]) / z / 2) * h, z];
};
/** L'optique du plateau : les deux bouts du mouvement y tiennent toujours. */
export function cadrage(vue, places, sol, l, h, px) {
  const f = vue.f * Math.min(1, l / h / 1.52),
    pj = projeter(vue, [(f * h) / l, f], l, h);
  let k = 1;
  for (const place of places) {
    const [x, y] = pj(place);
    k = Math.min(k, (l / 2 - 78 * px) / Math.max(1, Math.abs(x - l / 2)), (h / 2 - 90 * px) / Math.max(1, Math.abs(y - h / 2)));
  }
  // (La place de ses flèches.) Et leurs marques au sol.
  for (const [x, , z] of places) {
    const [, y] = pj([x, sol, z]);
    k = Math.min(k, (h / 2 - 20 * px) / Math.max(1, y - h / 2));
  }
  return { f, k: Math.max(0.42, k) };
}

// La caméra : un corps, un objectif, un pare-soleil, deux bobines, un pied. `v` : les points, `f` : les faces.
const TAILLE = 0.15;
const FACES = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [1, 2, 6, 5], [0, 4, 7, 3]];
const boite = (c, m) => ({
  v: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(v => v.map((x, i) => c[i] + x * m[i])),
  f: FACES,
});
const rond = (axe, c, rayon, demi, n) => {
  const v = [],
    tour = Array.from({ length: n }, (_, i) => i);
  for (const s of [-1, 1])
    for (const i of tour) {
      const x = Math.cos((i / n) * 2 * Math.PI) * rayon,
        y = Math.sin((i / n) * 2 * Math.PI) * rayon;
      v.push(axe === 'x' ? [c[0] + s * demi, c[1] + x, c[2] + y] : [c[0] + x, c[1] + y, c[2] + s * demi]);
    }
  return { v, f: [[...tour].reverse(), tour.map(i => i + n)] };
};
const evase = (z0, l0, h0, z1, l1, h1) => ({
  v: [[-l1, -h1, z1], [l1, -h1, z1], [l1, h1, z1], [-l1, h1, z1], [-l0, -h0, z0], [l0, -h0, z0], [l0, h0, z0], [-l0, h0, z0]],
  f: FACES,
});
const CORPS = [
  boite([0, 0, 0], [0.25, 0.29, 0.44]),
  rond('z', [0, 0, -0.58], 0.17, 0.15, 18),
  evase(-0.72, 0.2, 0.17, -1, 0.36, 0.28),
  rond('x', [0, 0.64, 0.28], 0.35, 0.1, 26),
  rond('x', [0, 0.58, -0.36], 0.29, 0.1, 24),
  boite([0, -0.37, 0.02], [0.09, 0.09, 0.09]),
];
const LUMIERE = unite([-0.35, 0.8, 0.5]);
/** Le contour d'un nuage de points de l'écran. */
function contour(points) {
  const l = points.map(p => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    cote = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]),
    moitie = liste => {
      const bord = [];
      for (const q of liste) {
        while (bord.length > 1 && cote(bord.at(-2), bord.at(-1), q) <= 0) bord.pop();
        bord.push(q);
      }
      return bord.slice(0, -1);
    };
  return [...moitie(l), ...moitie([...l].reverse())];
}

/** Le pinceau d'une image : `c` la toile, `vue` et `pj` d'où l'on regarde, `px` les points par pixel, `metal` l'image. */
export function pinceau({ c, vue, pj, px, sol, metal }) {
  const bas = p => [p[0], sol, p[2]];
  const chemin = (points, ferme) => {
    c.beginPath();
    points.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    if (ferme) c.closePath();
  };
  const ligne = (points, couleur, epais, ferme) => {
    chemin(points, ferme);
    c.strokeStyle = couleur;
    c.lineWidth = epais;
    c.stroke();
  };
  const trait = (points, a, epais = 1, tirets = null) => {
    if (tirets) c.setLineDash(tirets.map(v => v * px));
    ligne(points.map(pj), ivoire(a), epais * px);
    if (tirets) c.setLineDash([]);
  };
  const mot = (texte, x, y, a, sens = 'center') => {
    c.save();
    c.font = `${13.5 * px}px Jost, sans-serif`;
    c.textAlign = sens;
    c.fillStyle = ivoire(a);
    c.shadowColor = '#000';
    c.shadowBlur = 5 * px;
    c.fillText(texte, x, y);
    c.restore();
  };

  /** La caméra, pleine (métal) ou en silhouette. Rend sa boîte à l'écran, [x0, y0, x1, y1]. */
  function camera(P, pleine, opacite) {
    const place = v => plus(P.o, plus(plus(fois(P.r, v[0] * TAILLE), fois(P.u, v[1] * TAILLE)), fois(P.d, -v[2] * TAILLE))),
      pieces = CORPS.map(({ v, f }) => {
        const w = v.map(place),
          e = w.map(pj);
        return { f, w, e, z: point(moins(fois(w.reduce(plus, [0, 0, 0]), 1 / w.length), vue.o), vue.d) };
      }).sort((a, b) => b.z - a.z),
      tous = pieces.flatMap(({ e }) => e),
      xs = tous.map(p => p[0]),
      ys = tous.map(p => p[1]),
      [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    c.save();
    c.globalAlpha = opacite;
    c.lineJoin = 'round';
    for (const { f, w, e } of pieces) {
      const bord = contour(e);
      chemin(bord, true);
      c.fillStyle = pleine ? '#15152e' : 'rgba(11,12,14,.80)';
      c.fill();
      if (pleine && metal?.width) {
        c.save();
        chemin(bord, true);
        c.clip();
        c.drawImage(metal, 60, 0, 520, metal.height, x0 - 4, y0 - 4, x1 - x0 + 8, y1 - y0 + 8);
        c.restore();
      }
      for (const face of f) {
        const s = face.map(i => w[i]),
          n = unite(croix(moins(s[1], s[0]), moins(s[2], s[0])));
        if (point(n, moins(s[0], vue.o)) >= 0) continue;
        chemin(face.map(i => e[i]), true);
        if (pleine) {
          const l = 0.3 + 0.7 * Math.max(0, point(n, LUMIERE));
          c.fillStyle = l > 0.8 ? `rgba(255,255,255,${(l - 0.8) * 0.9})` : `rgba(4,4,10,${(0.8 - l) * 1.15})`;
          c.fill();
        }
        c.strokeStyle = ivoire(pleine ? 0.42 : 0.3);
        c.lineWidth = 0.8 * px;
        c.stroke();
      }
      ligne(bord, ivoire(pleine ? 0.95 : 0.55), (pleine ? 1.25 : 1) * px, true);
    }
    c.restore();
    return [x0, y0, x1, y1];
  }

  /** Ce que la caméra prend, à `loin` devant elle. */
  function cadre(P, ratio, a, loin) {
    const h = Math.tan((P.fov * rad) / 2),
      coins = [[-h * ratio, h], [h * ratio, h], [h * ratio, -h], [-h * ratio, -h]].map(([x, y]) =>
        plus(P.o, fois(plus(P.d, plus(fois(P.r, x), fois(P.u, y))), loin)),
      ),
      e = coins.map(pj),
      g = pj(P.o);
    for (const y of e) {
      const teinte = c.createLinearGradient(g[0], g[1], y[0], y[1]);
      teinte.addColorStop(0, ivoire(a * 0.1));
      teinte.addColorStop(1, ivoire(a * 0.62));
      ligne([g, y], teinte, px);
    }
    chemin(e, true);
    c.fillStyle = ivoire(a * 0.035);
    c.fill();
    ligne(e, ivoire(a * 0.5), px, true);
    const vers = (m, n, k) => [m[0] + (n[0] - m[0]) * k, m[1] + (n[1] - m[1]) * k];
    e.forEach((m, i) => ligne([vers(m, e[(i + 1) % 4], i % 2 ? 0.16 : 0.1), m, vers(m, e[(i + 3) % 4], i % 2 ? 0.1 : 0.16)], ivoire(a), 2 * px));
  }

  /** Un pied, pour lire la hauteur : un fil jusqu'au sol, et un rond. */
  function pied(P, a) {
    const s = bas(P.o);
    if (P.o[1] - sol > 0.05) trait([plus(P.o, [0, -0.07, 0]), s], a * 0.8, 1, [1, 4]);
    trait(Array.from({ length: 33 }, (_, i) => plus(s, [Math.cos((i / 16) * Math.PI) * 0.05, 0, Math.sin((i / 16) * Math.PI) * 0.05])), a);
  }

  /** Le chemin d'un bout à l'autre, du bleu au vert, et ses rails au sol. */
  function trajet(places) {
    const n = places.length - 1,
      a = places[0],
      z = places[n];
    let long = 0;
    for (let i = 1; i <= n; i++) long += Math.hypot(places[i][0] - places[i - 1][0], places[i][2] - places[i - 1][2]);
    if (Math.hypot(z[0] - a[0], z[2] - a[2]) > 0.02) {
      const cote = (i, s) => {
        const sens = croix(moins(bas(places[Math.min(n, i + 1)]), bas(places[Math.max(0, i - 1)])), [0, 1, 0]);
        return plus(bas(places[i]), fois(unite(sens), s * 0.034));
      };
      for (const s of [-1, 1]) trait(places.map((_, i) => cote(i, s)), 0.42);
      const traverses = Math.max(2, Math.round(long / 0.05));
      for (let k = 0; k <= traverses; k++) {
        const i = Math.round((k / traverses) * n);
        trait([cote(i, -1.35), cote(i, 1.35)], 0.26);
      }
    }
    const e = places.map(pj),
      teintes = [[122, 107, 255], [193, 91, 224], [63, 208, 184]];
    c.save();
    c.shadowColor = 'rgba(122,107,255,.7)';
    c.shadowBlur = 10 * px;
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2,
        k = Math.min(1, Math.floor(u));
      ligne([e[i], e[i + 1]], `rgb(${teintes[k].map((v, j) => Math.round(v + (teintes[k + 1][j] - v) * (u - k)))})`, 2.6 * px);
    }
    c.restore();
  }

  /** Les ronds autour du sujet et leurs marques : `[{ azimuth, x, y }]`, là où un clic l'envoie. */
  function marques(azimuts, ici, rayon, choisi) {
    const autour = (degres, r) => [Math.sin(degres * rad) * r, sol, SUJET[2] + Math.cos(degres * rad) * r];
    for (const r of [0.6, 1, 1.6])
      trait(Array.from({ length: 73 }, (_, i) => autour(i * 5, r)), Math.abs(r - rayon) < 0.12 ? 0.34 : 0.1);
    return azimuts.map(({ azimuth, nom, eteint }) => {
      const p = autour(azimuth, rayon),
        e = pj(p),
        la = azimuth === ici;
      for (const s of [-1, 1]) trait([plus(p, [-0.035, 0, -0.035 * s]), plus(p, [0.035, 0, 0.035 * s])], eteint ? 0.16 : la ? 0.95 : 0.5, la ? 2 : 1.4);
      if (azimuth === choisi) mot(nom, e[0], e[1] + 24 * px, eteint ? 0.45 : 0.95);
      return { azimuth, x: e[0] / px, y: e[1] / px };
    });
  }

  /** L'angle d'une flèche de côté : celui du mouvement, sans jamais se coucher sur « haut » ou « bas ». */
  const penche = (x, y, cote) => {
    const large = Math.abs(x) || 1;
    return Math.atan2(Math.max(-0.5 * large, Math.min(0.5 * large, y)), x || cote);
  };
  /** Les flèches autour de la caméra : `[{ sens, x, y }]`. `vise` : celle qui est sous la souris. */
  function fleches(P, sens, vise) {
    const vers = { gauche: fois(P.r, -1), droite: P.r, haut: [0, 1, 0], bas: [0, -1, 0] };
    return sens.map(nom => {
      const droit = nom === 'haut' || nom === 'bas',
        o = pj(P.o),
        v = pj(plus(P.o, fois(vers[nom], nom === 'haut' ? 0.25 : 0.185))),
        long = Math.hypot(v[0] - o[0], v[1] - o[1]),
        angle = droit ? (nom === 'haut' ? -Math.PI / 2 : Math.PI / 2) : long > 3 * px ? penche(v[0] - o[0], v[1] - o[1], nom === 'droite' ? 1 : -1) : nom === 'droite' ? 0 : Math.PI,
        m = Math.max(long, (nom === 'haut' ? 74 : 60) * px),
        x = o[0] + Math.cos(angle) * m,
        y = o[1] + Math.sin(angle) * m,
        s = 5.5 * px,
        dessus = vise === nom;
      c.save();
      c.translate(x, y);
      c.rotate(angle);
      c.beginPath();
      c.arc(0, 0, 12 * px, 0, 2 * Math.PI);
      c.fillStyle = dessus ? '#eee8de' : 'rgba(9,9,8,.72)';
      c.fill();
      ligne([[-s * 0.45, -s], [s * 0.55, 0], [-s * 0.45, s]], dessus ? '#0b0b0a' : ivoire(0.92), 1.7 * px);
      c.restore();
      return { sens: nom, x: x / px, y: y / px };
    });
  }
  return { camera, cadre, pied, trajet, marques, fleches, mot, profondeur: P => point(moins(P.o, vue.o), vue.d) };
}
export { ecart, point };
