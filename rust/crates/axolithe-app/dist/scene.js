/**
 * (0.6.601) La scène du démarrage d'Axolithe (plan accepté par Léo le 4/12) : l'Éclipse de 104 px, dont l'ombre
 * descend du haut à mesure qu'Axolithe démarre ; quatre lumières, une lueur ivoire sous le croissant et un tramage aux
 * pixels de l'écran, sur la couleur de la salle ; une ligne quand une étape tarde, une respiration quand c'est plus
 * long que prévu. Aucun dégradé CSS ni flou : les lumières sont calculées pixel par pixel dans des canvas.
 *
 * Elle est posée à trois endroits, réglée sur une seule horloge (le lancement du programme, donné par la fenêtre) :
 * - dans l'écran de démarrage (index.html), dès sa première image ;
 * - dans la page d'Axolithe (main.rs, script d'initialisation : dansLaPage), dès sa première image : au même instant,
 *   elle y est identique à celle de l'écran de démarrage, qui se ferme alors sans que rien ne change (le relais) ;
 * Dans la page, elle se pose sous la barre de 40 px que la page dessine (`haut`) : à la même place que dans l'écran de
 * démarrage, qui est sous la barre de la fenêtre.
 * Rien n'y suit une durée fixe : les durées prévues sont les médianes des derniers lancements de cet ordinateur
 * (data/demarrage.json, notés par la fenêtre ; estimer). Les morceaux de l'accueil viennent quand il reste SEUIL
 * prévues ; la page utilisable, l'ombre finit en FIN au plus, l'Éclipse part : l'animation ne fait jamais attendre.
 * Ce qui va vite (le vol, les fondus de la fin) est joué par la carte graphique (Web Animations) sur l'horloge
 * commune : la page, qui travaille encore, ne le retient pas, et la barre en a les mêmes images au même instant.
 */
(() => {
  'use strict';
  if (globalThis.axolitheScene) return;

  // ---------------------------------------------------------------- les réglages, chacun en un seul endroit
  // Décision de Léo (4/12) : à la fin, l'Éclipse rejoint la barre ('barre'). Depuis les onglets en haut (21/12,
  // décision 12), la barre n'a plus de logo : elle s'efface sur place, comme après une mise à jour, « Redémarrer » ou F5.
  const SORTIE = 'place';
  // Sa décision (4/12) : les morceaux de l'accueil viennent quand il reste environ 1,3 s prévues (plus tôt si la page
  // est utilisable avant).
  const SEUIL = 1300;
  // La page utilisable : ce qui reste de l'ombre finit vite, puis l'Éclipse part, en FIN au plus (démarrage rapide),
  // FIN_COURTE au moins ; PAUSE (l'Éclipse entière, un instant) est comprise dans FIN.
  const FIN = 550;
  const FIN_COURTE = 120;
  const PAUSE = 80;
  // Après son départ : la saisie, puis les récentes ; l'exemple qui s'écrit et son icône, EXEMPLE après la saisie.
  const SAISIE = 220;
  const RECENTES = 470;
  const EXEMPLE = 500;
  // Son vol ; l'icône de la barre qui prend le relais.
  const VOL = 900;
  const RELAIS = 160;
  // Elle s'efface sur place ; les lumières laissent la place à celle de la salle.
  const EFFACE = 450;
  const LUMIERES_FIN = 1200;
  // La ligne d'une étape qui dépasse de tant ce qui était prévu ; son fondu.
  const RETARD = 800;
  const FONDU = 300;
  // Les lumières qui viennent ; la respiration.
  const ENTREE = 900;
  const SOUFFLE = 2600;
  // Une page jamais utilisable (une erreur) : la scène part quand même.
  const LIMITE = 30000;
  // L'Éclipse : sa taille, la hauteur de son centre dans la vue, où commence l'ombre (0 : au-dessus de la sphère,
  // 1 : le croissant du logo), au lancement et en court, et où elle attend la page quand c'est plus long que prévu.
  const TAILLE = 104;
  const HAUTEUR = 0.46;
  const DEBUT = 0.18;
  const DEBUT_COURT = 0.62;
  const ATTENTE = 0.86;
  // Les étapes, et leur ligne (en capitales à l'écran).
  const ETAPES = ['serveur', 'page', 'utilisable'];
  const LIGNES = {
    serveur: 'Démarrage du serveur',
    page: 'Ouverture de la page',
    utilisable: 'Préparation de l’accueil',
  };
  // Les morceaux de l'accueil (public/app.js, data-pret) : utilisable dès les quatre premiers. La scène dit lesquels
  // peuvent se montrer (data-montre), et quand l'exemple de la saisie peut s'écrire (« exemple »).
  const PIECES = ['barre', 'capsule', 'fil', 'saisie', 'recentes'];
  const UTILES = PIECES.slice(0, 4);
  const MONTRES = [...PIECES, 'exemple'];
  // Au premier lancement d'une sorte sur cet ordinateur, des valeurs prudentes (ms depuis le lancement) ; ensuite, la
  // médiane de ses derniers lancements de la même sorte.
  const PRUDENT = {
    froid: { serveur: 2500, page: 3200, utilisable: 5000 },
    ouvert: { serveur: 300, page: 1500, utilisable: 2600 },
    maj: { serveur: 6000, page: 6800, utilisable: 9000 },
    // Une page rechargée (F5, « Redémarrer », après une mise à jour), depuis le début de son document.
    recharge: { serveur: 0, page: 300, utilisable: 1600 },
  };
  const DERNIERS = 5;
  // Les quatre lumières : écart au centre de l'Éclipse (px), couleur (× FORCE), périodes de leur dérive (ms), phase.
  const LUMIERES = [
    [-150, -40, [95, 154, 74], 9000, 11300, 0.4],
    [-90, 120, [200, 166, 64], 11000, 13700, 2.1],
    [120, -70, [74, 95, 208], 13000, 9800, 3.7],
    [170, 90, [154, 74, 192], 15000, 12400, 5.2],
  ];
  // Un canvas de 384 px, montré sur 480 ; la dérive, ±10 px.
  const COTE = 384;
  const LUMIERE = 480;
  const FORCE = 0.5;
  const DERIVE = 10;
  // La lueur ivoire sous le croissant.
  const LUEUR = { x: 0, y: 22, taille: 240, couleur: [238, 232, 222], force: 0.16 };
  // Le vol : courbé de 12 % de sa longueur, vers le haut ; joué en 36 images clés.
  const COURBE = 0.12;
  const IMAGES = 36;

  // ---------------------------------------------------------------- le temps
  /** L'heure (ms depuis 1970), précise et la même dans toutes les vues de la fenêtre. */
  const horloge = () => performance.timeOrigin + performance.now();
  const borne = x => Math.min(1, Math.max(0, x));
  const lisse = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  /** Une courbe cubic-bezier, comme celles des feuilles de style : x de 0 à 1, sa valeur. */
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1,
      bx = 3 * (x2 - x1) - cx,
      ax = 1 - cx - bx,
      cy = 3 * y1,
      by = 3 * (y2 - y1) - cy,
      ay = 1 - cy - by,
      X = u => ((ax * u + bx) * u + cx) * u,
      Y = u => ((ay * u + by) * u + cy) * u;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let bas = 0,
        haut = 1,
        u = x;
      for (let fois = 0; fois < 32; fois++) {
        if (X(u) < x) bas = u;
        else haut = u;
        u = (bas + haut) / 2;
      }
      return Y(u);
    };
  }
  const courbeVol = bezier(0.45, 0, 0.2, 1);

  // ---------------------------------------------------------------- ce que cet ordinateur met à démarrer
  const duree = v => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 600000;
  function mediane(valeurs) {
    const v = [...valeurs].sort((a, b) => a - b),
      m = v.length >> 1;
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  /**
   * Les durées prévues de chaque étape (ms depuis le départ) : la médiane des cinq derniers lancements de la même
   * sorte (« froid » : le serveur démarré par la fenêtre ; « ouvert » : il tournait déjà ; « maj » : le premier après
   * une mise à jour), des valeurs prudentes sans eux ; « recharge » : ce que la page met ici de son dessin à l'accueil.
   */
  function estimer(historique, sorte) {
    const lancements = (Array.isArray(historique) ? historique : []).filter(l => l && typeof l === 'object');
    if (sorte === 'recharge') {
      const base = PRUDENT.recharge,
        ecarts = lancements
          .filter(l => duree(l.page) && duree(l.utilisable) && l.utilisable > l.page)
          .slice(-DERNIERS)
          .map(l => l.utilisable - l.page);
      const reste = ecarts.length ? mediane(ecarts) : base.utilisable - base.page;
      return { serveur: 0, page: base.page, utilisable: Math.round(base.page + Math.max(400, reste)) };
    }
    const prudent = PRUDENT[sorte] ?? PRUDENT.froid,
      memes = lancements.filter(l => l.sorte === sorte),
      prevu = {};
    for (const etape of ETAPES) {
      const vus = memes
        .filter(l => duree(l[etape]))
        .slice(-DERNIERS)
        .map(l => l[etape]);
      prevu[etape] = vus.length ? Math.round(mediane(vus)) : prudent[etape];
    }
    // Dans l'ordre : le serveur, la page, l'accueil.
    prevu.page = Math.max(prevu.page, prevu.serveur + 100);
    prevu.utilisable = Math.max(prevu.utilisable, prevu.page + 300);
    return prevu;
  }

  // ---------------------------------------------------------------- ce que la scène montre à un instant
  /** Ce que met la fin de l'ombre depuis `d` : FIN − PAUSE quand presque tout reste (démarrage rapide), moins sinon. */
  const finDescente = (d, court = false) =>
    Math.round(FIN_COURTE + (FIN - PAUSE - FIN_COURTE) * borne((1 - d) / (1 - (court ? DEBUT_COURT : DEBUT))));
  /**
   * L'ombre à `t` (ms depuis le départ) : de DEBUT vers ATTENTE sur le temps prévu, où elle attend la page si c'est
   * plus long ; la page utilisable, elle finit le croissant du logo en finDescente (jamais en arrière).
   */
  function descente(t, prevu, utilisable, court) {
    const debut = court ? DEBUT_COURT : DEBUT,
      avant = x => debut + (ATTENTE - debut) * lisse(x / Math.max(prevu.utilisable, 1));
    if (!Number.isFinite(utilisable) || t <= utilisable) return avant(t);
    const depuis = avant(utilisable);
    return depuis + (1 - depuis) * lisse((t - utilisable) / finDescente(depuis, court));
  }
  /** Le départ de l'Éclipse : FIN au plus après la page utilisable ; tout de suite si on la presse (touche, clic). */
  function envolDe(utilisable, prevu, court, { reduit = false, presse = false } = {}) {
    if (reduit || presse) return utilisable;
    return utilisable + finDescente(descente(utilisable, prevu, utilisable, court), court) + PAUSE;
  }
  /**
   * Ce qui peut se montrer de l'accueil à `t` : la barre, la capsule et le fil quand il reste SEUIL prévues (ou dès la
   * page utilisable) ; la saisie SAISIE après le départ de l'Éclipse, les récentes ensuite, l'exemple EXEMPLE après la
   * saisie ; tout, tout de suite, quand on l'a pressée.
   */
  function montres(t, prevu, utilisable, envol, presse = false) {
    const vus = [],
      porte = Math.min(prevu.utilisable - SEUIL, Number.isFinite(utilisable) ? utilisable : Infinity);
    if (t >= porte || presse) vus.push('barre', 'capsule', 'fil');
    const apres = Number.isFinite(envol) ? t - envol : -Infinity;
    if (apres >= (presse ? 0 : SAISIE)) vus.push('saisie');
    if (apres >= (presse ? 0 : RECENTES)) vus.push('recentes');
    if (apres >= (presse ? 0 : SAISIE + EXEMPLE)) vus.push('exemple');
    return vus;
  }
  /** Quand `etape` est faite : à son signal, ou à celui d'une étape après elle arrivé avant (Infinity : pas encore). */
  function faite(etape, faites) {
    let quand = Infinity;
    for (const suivante of ETAPES.slice(ETAPES.indexOf(etape)))
      if (Number.isFinite(faites?.[suivante])) quand = Math.min(quand, faites[suivante]);
    return quand;
  }
  /**
   * La ligne à `t` : l'étape en cours quand elle dépasse de RETARD ce qui était prévu, qui apparaît en FONDU ; faite,
   * elle s'efface en FONDU, et la suivante ne vient qu'ensuite.
   */
  function ligne(t, prevu, faites) {
    let libre = -Infinity;
    for (const etape of ETAPES) {
      const fin = faite(etape, faites),
        debut = Math.max(prevu[etape] + RETARD, libre);
      if (debut >= fin) continue;
      if (t < debut) break;
      if (t < fin) return { etape, opacite: borne((t - debut) / FONDU) };
      const reste = borne((fin - debut) / FONDU) * (1 - (t - fin) / FONDU);
      if (reste > 0) return { etape, opacite: reste };
      libre = fin + FONDU;
    }
    return { etape: null, opacite: 0 };
  }
  /** La respiration à `t`, de 0 à 1 : quand une étape est plus longue que prévu, jusqu'à la page utilisable. */
  function respiration(t, prevu, faites) {
    let depuis = Infinity;
    for (const etape of ETAPES)
      if (prevu[etape] < faite(etape, faites)) {
        depuis = prevu[etape];
        break;
      }
    if (!(t > depuis)) return 0;
    const fin = faite('utilisable', faites),
      force = lisse((t - depuis) / 1000) * (t > fin ? 1 - lisse((t - fin) / 600) : 1);
    return force * (0.5 - 0.5 * Math.cos((2 * Math.PI * (t - depuis)) / SOUFFLE));
  }
  /**
   * L'Éclipse en vol à `maintenant` : son centre et sa taille (px), dans les coordonnées de `p` (celles de la
   * fenêtre). Elle ne fait que rapetisser ; son chemin se courbe vers le haut, loin du coin de la page.
   */
  function trajet(p, maintenant) {
    const x = borne((maintenant - p.depart) / VOL),
      e = courbeVol(x),
      dx = p.x1 - p.x0,
      dy = p.y1 - p.y0,
      l = Math.hypot(dx, dy) || 1;
    let nx = -dy / l,
      ny = dx / l;
    if (ny > 0) (nx = -nx), (ny = -ny);
    const mx = (p.x0 + p.x1) / 2 + nx * COURBE * l,
      my = (p.y0 + p.y1) / 2 + ny * COURBE * l,
      u = 1 - e;
    return {
      x: u * u * p.x0 + 2 * u * e * mx + e * e * p.x1,
      y: u * u * p.y0 + 2 * u * e * my + e * e * p.y1,
      taille: p.s0 * Math.pow(p.s1 / p.s0, e),
      fini: x >= 1,
    };
  }
  /**
   * L'Éclipse (son bloc de TAILLE px, transform-origin en haut à gauche) à `x`, `y` (son centre), réduite à `taille`.
   * `ox`, `oy` : où est posée la vue qui la dessine dans la fenêtre.
   */
  const place = (x, y, taille, ox = 0, oy = 0) =>
    `translate(${n(x - ox - taille / 2)}px, ${n(y - oy - taille / 2)}px) scale(${n(taille / TAILLE)})`;
  /** Les images clés du vol, les mêmes pour la page et pour la barre. */
  function imagesDuVol(vol, ox = 0, oy = 0) {
    const images = [];
    for (let k = 0; k <= IMAGES; k++) {
      const lieu = trajet(vol, vol.depart + (VOL * k) / IMAGES);
      images.push({ transform: place(lieu.x, lieu.y, lieu.taille, ox, oy) });
    }
    return images;
  }
  /**
   * Une animation jouée par la carte graphique, calée sur l'horloge commune (`debut`, ms depuis 1970) : dans une vue en
   * retard, elle est déjà où elle doit être. Rien sans Web Animations.
   */
  function jouer(element, images, debut, duree, easing = 'linear') {
    const animation = element.animate?.(images, { duration: duree, easing, fill: 'forwards' });
    if (animation) animation.startTime = debut - performance.timeOrigin;
    return animation ?? null;
  }

  // ---------------------------------------------------------------- l'Éclipse
  // La sphère (r 15,2) et le disque de son ombre (r 14), dans le carré de 32 du logo. L'ombre part de là où elle
  // touche le haut de la sphère, et finit là où elle laisse le croissant du logo (qui coupe la sphère en y 10,06).
  const R = 15.2,
    RO = 14,
    HAUT = 16 - R - RO,
    BAS = 10.06 - Math.sqrt(RO * RO - (16 - 2.01) ** 2);
  const n = v => Math.round(v * 1000) / 1000;
  /** La part éclairée de la sphère, `d` de 0 à 1 : le centre de l'ombre, et le chemin SVG de ce qu'elle laisse. */
  function croissant(d) {
    const yc = HAUT + (BAS - HAUT) * borne(d),
      yi = (R * R - RO * RO - 256 + yc * yc) / (2 * yc - 32),
      hw = Math.sqrt(Math.max(0, R * R - (yi - 16) ** 2)),
      sphere = `A${R} ${R} 0 1 0`;
    // L'ombre ne fait que toucher la sphère : elle est entière.
    if (hw < 0.01) return { yc, chemin: `M${n(16 - R)} 16${sphere} ${n(16 + R)} 16${sphere} ${n(16 - R)} 16Z` };
    // De la gauche, le bas de la sphère, puis le bas du disque de l'ombre, à rebours.
    const gauche = `${n(16 - hw)} ${n(yi)}`;
    return { yc, chemin: `M${gauche}${sphere} ${n(16 + hw)} ${n(yi)}A${RO} ${RO} 0 0 1 ${gauche}Z` };
  }
  /**
   * L'Éclipse en SVG : la sphère dans le dégradé de l'ombre (#27262F, #1A1920, #121116, centré sur le disque de
   * l'ombre, qui descend avec lui), la part éclairée en ivoire, l'anneau de 1 px non grossi à 24 %. `poser(d)`.
   */
  function eclipse(doc, nom) {
    const NS = 'http://www.w3.org/2000/svg',
      el = (balise, attributs = {}) => {
        const element = doc.createElementNS(NS, balise);
        for (const [cle, valeur] of Object.entries(attributs)) element.setAttribute(cle, String(valeur));
        return element;
      };
    const svg = el('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true', 'shape-rendering': 'geometricPrecision' }),
      defs = el('defs'),
      ombre = el('radialGradient', { id: nom + '-ombre', gradientUnits: 'userSpaceOnUse', cx: 16, r: 23.7 });
    for (const [offset, couleur] of [
      [0, '#27262f'],
      [0.5, '#1a1920'],
      [1, '#121116'],
    ])
      ombre.append(el('stop', { offset, 'stop-color': couleur }));
    defs.append(ombre);
    const eclairee = el('path', { fill: '#eee8de' });
    svg.append(
      defs,
      el('circle', { cx: 16, cy: 16, r: R, fill: `url(#${nom}-ombre)` }),
      eclairee,
      el('circle', {
        cx: 16,
        cy: 16,
        r: R,
        fill: 'none',
        stroke: '#eee8de',
        'stroke-opacity': 0.24,
        'stroke-width': 1,
        'vector-effect': 'non-scaling-stroke',
      }),
    );
    return {
      svg,
      poser(d) {
        const forme = croissant(d);
        eclairee.setAttribute('d', forme.chemin);
        ombre.setAttribute('cy', String(n(forme.yc - 0.8)));
      },
    };
  }

  // ---------------------------------------------------------------- les lumières
  // Le même hasard partout (des graines fixes) : la page et l'écran de démarrage ont les mêmes pixels.
  const hasard = graine => () => {
    graine = (graine + 0x6d2b79f5) | 0;
    let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let profilFait = null;
  /** exp(−3·r²)·(1−r²)², en flottants, sur COTE × COTE : 1 au centre, 0 au bord du cercle et au-delà. */
  function profil() {
    if (profilFait) return profilFait;
    const f = new Float32Array(COTE * COTE),
      demi = COTE / 2;
    for (let y = 0; y < COTE; y++)
      for (let x = 0; x < COTE; x++) {
        const dx = (x + 0.5 - demi) / demi,
          dy = (y + 0.5 - demi) / demi,
          r2 = dx * dx + dy * dy;
        f[y * COTE + x] = r2 >= 1 ? 0 : Math.exp(-3 * r2) * (1 - r2) ** 2;
      }
    return (profilFait = f);
  }
  /** Une lumière : sa couleur × force × profil, tramée à ±1 niveau (jamais de marches), opaque, noire au bord. */
  function toile(doc, couleur, force, graine, classe) {
    const canvas = doc.createElement('canvas');
    canvas.width = canvas.height = COTE;
    canvas.className = classe;
    const contexte = canvas.getContext('2d');
    if (!contexte) return canvas;
    const image = contexte.createImageData(COTE, COTE),
      px = image.data,
      f = profil(),
      alea = hasard(graine),
      [r, g, b] = couleur.map(c => c * force);
    for (let i = 0, j = 0; i < f.length; i++, j += 4) {
      const v = f[i],
        bruit = alea();
      px[j] = Math.floor(r * v + bruit);
      px[j + 1] = Math.floor(g * v + bruit);
      px[j + 2] = Math.floor(b * v + bruit);
      px[j + 3] = 255;
    }
    contexte.putImageData(image, 0, 0);
    return canvas;
  }

  // ---------------------------------------------------------------- la scène dans une page
  const STYLE = tuile => `
    :host { all: initial; position: fixed; inset: 0; display: block; pointer-events: none; contain: strict; }
    :host([data-calque='fond']) { z-index: -1; }
    :host([data-calque='avant']) { z-index: 2147483646; }
    div, canvas { position: absolute; left: 0; top: 0; display: block; }
    .fond { inset: 0; background: var(--fond, #0c0b0e); }
    canvas { mix-blend-mode: screen; opacity: 0; will-change: transform, opacity; }
    .lumiere { width: ${LUMIERE}px; height: ${LUMIERE}px; }
    .lueur { width: ${LUEUR.taille}px; height: ${LUEUR.taille}px; }
    .tramage, .tramage-salle { inset: 0; background-image: url(${JSON.stringify(tuile)}); background-repeat: repeat; }
    .tramage { mix-blend-mode: overlay; opacity: .07; image-rendering: pixelated;
      background-size: calc(64px / var(--dpr, 1)) calc(64px / var(--dpr, 1)); }
    .tramage-salle { opacity: .018; }
    .eclipse { width: ${TAILLE}px; height: ${TAILLE}px; transform-origin: 0 0; will-change: transform; }
    .eclipse svg { display: block; width: 100%; height: 100%; overflow: visible; }
    .ligne { width: 100%; color: #85818b; text-align: center; white-space: nowrap; opacity: 0; letter-spacing: .1em;
      text-transform: uppercase; font: 400 10.5px/1 'Axolithe Scene Mono', ui-monospace, 'Cascadia Mono', Consolas,
      monospace; }
    .echec { display: none; left: 50%; width: min(520px, calc(100% - 32px)); transform: translateX(-50%);
      color: #e7b76a; text-align: center; font: 400 14px/1.5 'Segoe UI', system-ui, sans-serif; }
    .echec.est-dite { display: block; }
  `;
  let numero = 0;
  /**
   * La scène dans `o.document` (ce document par défaut), sous deux calques sans souris : derrière (le fond, les
   * lumières, la lueur et le tramage) et devant (l'Éclipse, la ligne, l'échec). `o` : depart (ms depuis 1970),
   * historique et sorte (ou prevu), court, fond, calques ('ecran' : l'écran de démarrage, qui reprend aussi le tramage
   * de la page), haut (la place laissée en haut, en px : la barre que la page dessine), tuile et police (leurs adresses
   * ici), faites, bord, barre et cible (le vol), limite, et ce qu'elle
   * dit : dessinee(quand), montrer(morceaux), envol(vol), calme(), fin().
   */
  function poser(o = {}) {
    const doc = o.document ?? document,
      vue = doc.defaultView ?? globalThis,
      reduit = Boolean(vue.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
      court = Boolean(o.court),
      depart = Number.isFinite(o.depart) ? o.depart : horloge(),
      prevu = o.prevu ?? estimer(o.historique, court ? 'recharge' : o.sorte),
      sortie = court || reduit ? 'place' : (o.sortie ?? SORTIE),
      haut = Math.max(0, Number(o.haut) || 0),
      faites = { ...o.faites },
      nom = 'axolithe-scene-' + ++numero;
    let enPlace = sortie === 'place',
      utilisable = null,
      envol = null,
      vol = null,
      presse = false,
      parti = false,
      echec = null,
      arretee = false,
      finie = false,
      signalee = false,
      montree = -1,
      vus = '';
    const feuille = new vue.CSSStyleSheet();
    feuille.replaceSync(STYLE(o.tuile ?? 'tramage-64.png'));
    const calque = nomCalque => {
      const hote = doc.createElement('axolithe-scene');
      // Sous la barre : la règle de la page passe devant celle du calque (:host).
      if (haut) hote.style.top = haut + 'px';
      // Les lumières ne disent rien ; devant, la ligne d'une étape et l'échec se lisent.
      if (nomCalque === 'fond') hote.setAttribute('aria-hidden', 'true');
      hote.setAttribute('data-calque', nomCalque);
      const racine = hote.attachShadow({ mode: 'closed' });
      racine.adoptedStyleSheets = [feuille];
      return { hote, racine };
    };
    const div = classe => {
      const element = doc.createElement('div');
      element.className = classe;
      return element;
    };
    const derriere = calque('fond'),
      devant = calque('avant');
    if (o.fond) derriere.hote.style.setProperty('--fond', o.fond);
    const lumieres = LUMIERES.map(([x, y, couleur, px, py, phase], i) => ({
      x,
      y,
      px,
      py,
      phase,
      toile: toile(doc, couleur, FORCE, 7 + i, 'lumiere'),
    }));
    const lueur = toile(doc, LUEUR.couleur, LUEUR.force, 3, 'lueur');
    derriere.racine.append(div('fond'), ...lumieres.map(l => l.toile), lueur, div('tramage'));
    if (o.calques === 'ecran') devant.racine.append(div('tramage-salle'));
    const dessin = eclipse(doc, nom),
      boite = div('eclipse'),
      texte = div('ligne'),
      mot = div('echec');
    mot.setAttribute('role', 'alert');
    texte.setAttribute('role', 'status');
    boite.append(dessin.svg);
    devant.racine.append(boite, texte, mot);
    (o.parent ?? doc.documentElement).append(derriere.hote, devant.hote);
    const echelle = () => derriere.hote.style.setProperty('--dpr', String(vue.devicePixelRatio || 1));
    echelle();
    vue.addEventListener?.('resize', echelle);
    // La police de la ligne (celle de la page, JetBrains Mono) et la tuile du tramage : la scène se dit dessinée
    // quand elles sont là (au relais, rien ne doit changer), une demi-seconde au plus.
    let police = null;
    if (o.police && vue.FontFace && doc.fonts) {
      try {
        police = new vue.FontFace('Axolithe Scene Mono', `url(${JSON.stringify(o.police)})`, { weight: '100 800' });
        doc.fonts.add(police);
      } catch {
        police = null;
      }
    }
    const tuile = vue.Image ? new vue.Image() : null;
    if (tuile) tuile.src = o.tuile ?? 'tramage-64.png';
    const attendre = ms => new Promise(fait => vue.setTimeout(fait, ms));
    Promise.race([
      Promise.all([police?.load().catch(() => {}), tuile?.decode?.().catch(() => {})]),
      attendre(500),
    ]).then(() => vue.requestAnimationFrame(() => vue.requestAnimationFrame(signaler)));
    // Une vue cachée ne dessine rien : dite dessinée quand même.
    vue.setTimeout(signaler, 1200);
    function signaler() {
      if (signalee || finie) return;
      signalee = true;
      o.dessinee?.(horloge() - depart);
    }
    /** `faire` à l'instant `t` (ms depuis le départ) de l'horloge commune, ou tout de suite s'il est passé. */
    const quandOn = (t, faire) => vue.setTimeout(faire, Math.max(0, t - (horloge() - depart)));
    if (o.limite) quandOn(LIMITE, () => scene.utilisable());
    // Les morceaux de l'accueil qui peuvent se montrer (dansLaPage : data-montre) : vus à chaque image, et à chaque
    // instant où cela change, même sans image (une vue cachée).
    function regarderMontres(t = horloge() - depart) {
      const liste = finie ? MONTRES : montres(t, prevu, utilisable, envol, presse);
      if (liste.join(' ') === vus) return;
      vus = liste.join(' ');
      o.montrer?.(liste);
    }
    quandOn(prevu.utilisable - SEUIL, () => regarderMontres());

    /** L'Éclipse part (le vol, ou effacée sur place), les lumières laissent la place : joué par la carte graphique. */
    function partir() {
      if (parti || envol === null || finie) return;
      parti = true;
      const debut = depart + envol,
        largeur = vue.innerWidth,
        cx = largeur / 2,
        cy = Math.round((vue.innerHeight - haut) * HAUTEUR);
      dessin.poser(1);
      montree = 1;
      if (!enPlace && Array.isArray(o.cible)) {
        // La cible, calculée au départ du vol : l'Éclipse de la barre, dans les coordonnées de la fenêtre ; la page
        // est dans son cadre, ou va jusqu'aux bords de la fenêtre agrandie (main.rs, FRAMED).
        const plein = doc.documentElement.dataset.fenetre === 'plein',
          ox = plein ? 0 : Number(o.bord) || 0,
          oy = Number(o.barre) || 0;
        vol = {
          depart: debut,
          x0: n(ox + cx),
          y0: n(oy + cy),
          s0: TAILLE,
          x1: Number(o.cible[0]),
          y1: Number(o.cible[1]),
          s1: Number(o.cible[2]),
        };
        jouer(boite, imagesDuVol(vol, ox, oy), debut, VOL);
      } else {
        // Sur place : elle ne fait que rapetisser, et s'efface.
        const petite = TAILLE * 0.88;
        jouer(
          boite,
          [
            { transform: place(cx, cy, TAILLE), opacity: 1 },
            { transform: place(cx, cy, petite), opacity: 0 },
          ],
          debut,
          EFFACE,
          'ease-in-out',
        );
      }
      jouer(derriere.hote, [{ opacity: 1 }, { opacity: 0 }], debut, LUMIERES_FIN, 'ease-in-out');
      o.envol?.(vol, debut);
      quandOn(envol + (vol ? VOL : EFFACE), () => o.calme?.());
      for (const delai of [SAISIE, RECENTES, SAISIE + EXEMPLE]) quandOn(envol + delai, () => regarderMontres());
      quandOn(envol + Math.max(vol ? VOL + RELAIS : EFFACE, LUMIERES_FIN), terminer);
    }
    function terminer() {
      if (finie) return;
      finie = true;
      vue.removeEventListener?.('resize', echelle);
      derriere.hote.remove();
      devant.hote.remove();
      regarderMontres();
      o.fin?.();
    }
    function dessiner(maintenant) {
      const t = maintenant - depart,
        cx = vue.innerWidth / 2,
        cy = Math.round((vue.innerHeight - haut) * HAUTEUR),
        toutes = utilisable === null ? faites : { ...faites, utilisable };
      regarderMontres(t);
      if (!parti) {
        const ombre = reduit ? 1 : descente(t, prevu, utilisable, court);
        if (Math.abs(ombre - montree) > 0.0005) {
          dessin.poser(ombre);
          montree = ombre;
        }
        boite.style.transform = place(cx, cy, TAILLE);
      }
      const entree = reduit ? 1 : lisse(t / ENTREE),
        souffle = reduit || echec !== null ? 0 : respiration(t, prevu, toutes);
      for (const l of lumieres) {
        const dx = reduit ? 0 : DERIVE * Math.sin((2 * Math.PI * t) / l.px + l.phase),
          dy = reduit ? 0 : DERIVE * Math.sin((2 * Math.PI * t) / l.py + l.phase * 1.7);
        l.toile.style.transform = `translate(${n(cx + l.x + dx - LUMIERE / 2)}px, ${n(cy + l.y + dy - LUMIERE / 2)}px)`;
        l.toile.style.opacity = String(n(entree * (1 - 0.15 * souffle)));
      }
      const demi = LUEUR.taille / 2;
      lueur.style.transform = `translate(${n(cx + LUEUR.x - demi)}px, ${n(cy + LUEUR.y - demi)}px)`;
      lueur.style.opacity = String(n(entree * (1 - 0.4 * souffle)));
      const dite = echec !== null || parti ? { etape: null, opacite: 0 } : ligne(t, prevu, toutes);
      if (dite.etape && texte.textContent !== LIGNES[dite.etape]) texte.textContent = LIGNES[dite.etape];
      texte.style.opacity = String(n(dite.opacite));
      texte.style.transform = `translateY(${cy + TAILLE / 2 + 34}px)`;
      mot.style.transform = `translate(-50%, ${cy + TAILLE / 2 + 30}px)`;
      if (envol !== null && t >= envol) partir();
    }
    // Chaque image à l'heure de l'image (le même instant dans chaque vue de la fenêtre), pas à celle où la page a pu
    // la calculer.
    const image = moment => {
      if (arretee || finie) return;
      dessiner(performance.timeOrigin + moment);
      vue.requestAnimationFrame(image);
    };
    const scene = {
      prevu,
      sortie,
      /** Une étape faite (ms depuis le départ) : le serveur répond, la page est dessinée. */
      etape(nom, quand = horloge() - depart) {
        if (ETAPES.includes(nom) && Number.isFinite(Number(quand)) && !Number.isFinite(faites[nom]))
          faites[nom] = Number(quand);
      },
      /** La page utilisable : la fin de l'ombre, puis le départ, FIN au plus après. Vrai la première fois. */
      utilisable(quand = horloge() - depart) {
        if (utilisable !== null || echec !== null || finie || !Number.isFinite(Number(quand))) return false;
        utilisable = Number(quand);
        envol = envolDe(utilisable, prevu, court, { reduit, presse });
        regarderMontres();
        quandOn(envol, partir);
        return true;
      },
      /** Une touche, un clic : la scène ne fait plus rien attendre, l'accueil vient en entier dès qu'il est là. */
      presser() {
        if (presse || finie || echec !== null) return;
        presse = true;
        const maintenant = horloge() - depart;
        if (envol !== null && !parti) {
          envol = Math.max(utilisable, maintenant);
          quandOn(envol, partir);
        }
        regarderMontres(maintenant);
      },
      /** Une page qui ne pose pas la scène (l'écran de démarrage) : l'Éclipse s'efface sur place, tout de suite. */
      effacer() {
        if (echec !== null || finie || envol !== null) return;
        enPlace = true;
        envol = horloge() - depart;
        utilisable ??= envol;
        partir();
      },
      /** Le serveur n'a pas démarré : tout s'immobilise, la raison s'écrit en ambre. */
      echec(raison) {
        echec = String(raison ?? '');
        mot.textContent = echec;
        mot.classList.add('est-dite');
        dessiner(horloge());
        arretee = true;
      },
      fond(couleur) {
        derriere.hote.style.setProperty('--fond', couleur);
      },
      dessiner,
      terminer,
      get finie() {
        return finie;
      },
    };
    dessiner(horloge());
    vue.requestAnimationFrame(image);
    return scene;
  }

  // ---------------------------------------------------------------- dans la page d'Axolithe (main.rs)
  /** `faire(x)` dès que `trouver()` rend quelque chose, pendant que la page se lit. */
  function quand(trouver, faire) {
    const trouve = trouver();
    if (trouve) return void faire(trouve);
    const regard = new MutationObserver(() => {
      const vu = trouver();
      if (!vu) return;
      regard.disconnect();
      faire(vu);
    });
    regard.observe(document, { childList: true, subtree: true });
  }
  /** Utilisable : la barre, la capsule, le fil et la saisie sont là, ou la page s'est dite prête (data-ready). */
  const estUtilisable = (pret, ready) =>
    ready === 'true' || UTILES.every(piece => String(pret ?? '').split(/\s+/).includes(piece));
  /** Le vol, tel que la page le dit dans son titre : « vol » et sept nombres, ou « vol place ». */
  const motsDuVol = vol =>
    vol ? 'vol ' + [vol.depart, vol.x0, vol.y0, vol.s0, vol.x1, vol.y1, vol.s1].map(v => n(v)).join(' ') : 'vol place';
  /**
   * Posée par la fenêtre dans la page d'Axolithe, à sa création (`o` : ce que la fenêtre sait au lancement). Dès la
   * première image, la même scène que l'écran de démarrage, à la même horloge ; elle le dit à la fenêtre par le titre
   * (« scène » : dessinée, l'écran de démarrage se ferme ; « utilisable » ; « vol … »). Les morceaux de l'accueil
   * attendent d'être prêts et que la scène les montre (`data-scene`, `data-montre` sur <html>, public/axolithe.css) ;
   * `data-scene` vaut « fin » quand l'Éclipse ne bouge plus (public/app.js y attend pour le travail lourd). Rechargée
   * (F5, après une mise à jour), la même scène en court, à son horloge à elle, et l'Éclipse s'efface sur place. Une
   * page qui ne la reçoit pas (sans `<meta name="axolithe-scene">`, d'avant la 0.6.601) reste comme avant.
   */
  function dansLaPage(o = {}) {
    if (location.hostname !== '127.0.0.1') return;
    const CLE = 'axolithe-scene',
      SALLE = 'axolithe-scene-salle',
      lire = cle => {
        try {
          return sessionStorage.getItem(cle);
        } catch {
          return null;
        }
      },
      ecrire = (cle, valeur) => {
        try {
          sessionStorage.setItem(cle, valeur);
        } catch {
          // (Sans stockage : chaque page reprend la scène entière.)
        }
      },
      dire = (cle, mots) => globalThis.axolitheDire?.(cle, mots);
    // Déjà dessinée dans cet onglet depuis ce lancement : une page rechargée.
    const court = lire(CLE) === String(o.depart);
    let gardee = null;
    try {
      gardee = JSON.parse(lire(SALLE) || 'null');
    } catch {
      gardee = null;
    }
    const salle = court ? gardee?.salle : o.salle,
      fond = (court && gardee?.fond) || o.fond,
      depart = court ? performance.timeOrigin : o.depart;
    // Avant toute image : <html> marqué, dans la salle enregistrée (son fond et les coins du cadre, dès le début).
    quand(
      () => document.documentElement,
      racine => {
        racine.dataset.scene = court ? 'court' : 'lancement';
        racine.dataset.montre = '';
        if (salle) racine.dataset.room = salle;
      },
    );
    quand(
      () => document.body,
      () => {
        const racine = document.documentElement;
        const sans = () => {
          delete racine.dataset.scene;
          delete racine.dataset.montre;
        };
        if (!document.querySelector('meta[name="axolithe-scene"]')) return void sans();
        let pretes = false,
          regard = null,
          scene = null;
        // Ce qui a été montré, et quand (repères « axolithe:montre-… », pour les mesures et la vérification).
        const dejaMontres = new Set();
        // La salle de la page, gardée pour la scène en court d'une page rechargée (elle a pu en changer depuis le
        // lancement), à chacun de ses changements.
        const garderSalle = () => {
          const couleur = getComputedStyle(racine).getPropertyValue('--room-bg').trim().toLowerCase();
          if (racine.dataset.room && /^#[0-9a-f]{6}$/.test(couleur))
            ecrire(SALLE, JSON.stringify({ salle: racine.dataset.room, fond: couleur }));
        };
        new MutationObserver(garderSalle).observe(racine, { attributes: true, attributeFilter: ['data-room'] });
        garderSalle();
        // Une touche, un clic avant la fin : plus rien n'attend.
        const presser = () => scene?.presser();
        addEventListener('keydown', presser, { capture: true, passive: true });
        addEventListener('pointerdown', presser, { capture: true, passive: true });
        // La scène partie, et tous les morceaux là : la page redevient la page de tous les jours.
        const nettoyer = () => {
          if (!scene?.finie || !pretes) return;
          regard?.disconnect();
          removeEventListener('keydown', presser, { capture: true });
          removeEventListener('pointerdown', presser, { capture: true });
          sans();
        };
        try {
          scene = poser({
            ...o,
            depart,
            court,
            fond,
            calques: 'page',
            // La barre de la fenêtre, dessinée par la page au-dessus de la scène (public/fenetre/fenetre.mjs).
            haut: o.barre,
            tuile: '/assets/tramage-64.png',
            police: '/fonts/JetBrainsMono-Variable.ttf',
            // Le serveur a répondu avant que la page soit demandée.
            faites: { serveur: court ? 0 : Math.max(0, performance.timeOrigin - o.depart) },
            limite: true,
            dessinee: moment => {
              ecrire(CLE, String(o.depart));
              scene?.etape('page', moment);
              performance.mark?.('axolithe:scene');
              dire('scene', 'scène');
            },
            montrer: liste => {
              for (const morceau of liste)
                if (!dejaMontres.has(morceau)) dejaMontres.add(morceau), performance.mark?.('axolithe:montre-' + morceau);
              if (racine.dataset.scene) racine.dataset.montre = liste.join(' ');
            },
            // Le repère du départ à son heure prévue, celle du vol joué par la carte graphique.
            envol: (vol, debut) => {
              performance.mark?.('axolithe:envol', { startTime: Math.max(0, debut - performance.timeOrigin) });
              dire('vol', motsDuVol(vol));
            },
            calme: () => {
              if (racine.dataset.scene) racine.dataset.scene = 'fin';
            },
            fin: () => nettoyer(),
          });
        } catch (erreur) {
          // Jamais un accueil caché pour une scène qui n'a pas pu se poser.
          sans();
          throw erreur;
        }
        const regarder = () => {
          const pret = racine.dataset.pret,
            ready = racine.dataset.ready;
          if (estUtilisable(pret, ready) && scene.utilisable()) {
            performance.mark?.('axolithe:utilisable');
            dire('utilisable', 'utilisable');
          }
          pretes = ready === 'true' || PIECES.every(piece => String(pret ?? '').split(/\s+/).includes(piece));
          nettoyer();
        };
        regard = new MutationObserver(regarder);
        regard.observe(racine, { attributes: true, attributeFilter: ['data-pret', 'data-ready'] });
        regarder();
      },
    );
  }

  globalThis.axolitheScene = {
    SORTIE,
    SEUIL,
    FIN,
    FIN_COURTE,
    PAUSE,
    SAISIE,
    RECENTES,
    EXEMPLE,
    VOL,
    RELAIS,
    EFFACE,
    LUMIERES_FIN,
    RETARD,
    FONDU,
    LIMITE,
    TAILLE,
    HAUTEUR,
    DEBUT,
    DEBUT_COURT,
    ATTENTE,
    ETAPES,
    LIGNES,
    PIECES,
    UTILES,
    MONTRES,
    PRUDENT,
    DERNIERS,
    horloge,
    bezier,
    estimer,
    finDescente,
    descente,
    envolDe,
    montres,
    ligne,
    respiration,
    trajet,
    place,
    imagesDuVol,
    jouer,
    croissant,
    eclipse,
    poser,
    dansLaPage,
    estUtilisable,
    motsDuVol,
  };
})();
