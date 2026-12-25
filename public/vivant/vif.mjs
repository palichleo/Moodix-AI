/**
 * Ce qui vit : les gouttes, les boules, les prises en cours, l'éclipse. Une seule petite nappe de métal liquide
 * (640 × 400, WebGL), calculée une fois par image, sert à tous les signes de la page : chacun en recopie un morceau
 * dans sa propre toile. Jamais un contexte WebGL par signe.
 *
 *   const signe = vif('goutte');                     // un <canvas>, à poser où l'on veut ; sa taille vient du style
 *   const prise = vif('metal', { p: 0.2 });          // une prise en cours ; `avancer(prise, 0.4)` quand elle avance
 *   const astre = vif('eclipse');                    // entière ; `avancer(astre, 0.4)`, `avancer(astre, null, { lumiere: 0 })`
 *
 * Rien à arrêter ni à défaire : une toile retirée de la page, cachée ou hors de l'écran n'est plus dessinée, et quand
 * il n'en reste aucune, ou que la fenêtre est cachée, tout s'arrête. Avec « moins d'animations », ou sans WebGL : une
 * belle image fixe, redessinée seulement quand une avancée change. La même en attendant que la nappe soit prête ;
 * `preparerLeVif` la prépare d'avance, une fois la page ouverte (fond.mjs).
 */
import * as astre from './eclipse.mjs';
import { BRUIT, ajouter, preparer } from './gl.mjs';
import * as dessins from './formes.mjs';

const LARGE = 640,
  HAUT = 400,
  // 30 images par seconde au plus.
  PAS = 1000 / 30,
  IMAGE = '/assets/matiere/nappe.webp';
const DESSIN = `precision highp float;uniform vec2 R;uniform float T,P,Z,S;uniform sampler2D C;
${BRUIT}
vec3 en(vec3 c){return mix(12.92*c,1.055*pow(max(c,vec3(.0001)),vec3(1./2.4))-.055,step(.0031308,c));}
void main(){
vec2 u=(gl_FragCoord.xy-.5*R)/R.y,q=u*Z+S;float t=T;
vec2 w=vec2(b(vec3(q*.95,t)),b(vec3(q*.95+31.7,t*1.1)));vec2 v=q+w*1.35;
vec2 x=vec2(b(vec3(v*.9+11.3,t*.8+4.)),b(vec3(v*.9+57.1,t*.9+9.)));
float g=b(vec3(v*.62+x*1.25,t*.6+20.)),k=.30+2.35*g+q.x*.42+q.y*.10+T*.12;
float a=1.,rim=0.;
if(P>-.5){vec2 e=(gl_FragCoord.xy-.5*R)/(.5*R);float an=atan(e.y,e.x),q=length(e);vec2 s=vec2(cos(an),sin(an));
float bo=b(vec3(s*1.15+S,t*.9))*.62+b(vec3(s*2.7+S+9.,t*1.5))*.26,r=mix(-.22,1.62,pow(P,.82)),o=q-r*(1.+bo*(1.-smoothstep(.75,1.,P)*.75));
float px=2.4/R.y;k+=.75*exp(-max(o,0.)*6.);a=smoothstep(0.,px*2.,o);rim=smoothstep(0.,px*3.,o)*(1.-smoothstep(px*3.,.085,o));}
vec3 c=texture2D(C,vec2(fract(k),.5)).rgb;c*=c;float o=clamp(.70+1.2*b(vec3(v*1.35+x*.6+90.,t*.7)),0.,1.35);
c*=.38+.92*o*o;c=mix(c*(P<-.5?1.35:1.05),vec3(.78,.88,1.),rim*.45);
gl_FragColor=vec4(en(c)*a,a);}`;

const formes = new Map(Object.entries({ goutte: dessins.goutte, filet: dessins.filet, boule: dessins.boule, voix: dessins.voix, lune: dessins.lune, metal: null, eclipse: null })),
  // Combien de fois par seconde une forme rattrape son avancée : la voix répond tout de suite.
  VITESSE = { voix: 16, lune: 60 };

/** Le moteur : un seul par page (`vif`, plus bas) ; les essais font le leur. */
export function creerMoteur(vue = globalThis) {
  const page = vue.document,
    calme = vue.matchMedia?.('(prefers-reduced-motion: reduce)') ?? { matches: false },
    // Chaque toile : sa forme, sa graine, son avancée voulue et montrée.
    etats = new WeakMap(),
    visibles = new Set();
  let nappe = null, // { toile, gl, programme, u }, et `eclipse`, son second dessin, à la première éclipse
    image = null, // la matière fixe
    couronne = null, // celle de l'éclipse, fixe
    demandee = false,
    essaye = false,
    demande = 0,
    dernier = 0,
    temps = 7,
    seconde = 3,
    compte = 0;

  function ouvrir() {
    essaye = true;
    const toile = page.createElement('canvas');
    toile.width = LARGE;
    toile.height = HAUT;
    const lancer = () =>
      preparer(
        toile,
        DESSIN,
        ['R', 'T', 'P', 'Z', 'S'],
        { alpha: true, premultipliedAlpha: true },
        prete => {
          if (!prete) return;
          nappe = { toile, ...prete };
          reveiller();
        },
        vue,
      );
    // La carte graphique reprise par Windows ou par une création : l'image fixe, puis la nappe dès qu'elle revient.
    toile.addEventListener('webglcontextlost', evenement => {
      evenement.preventDefault();
      nappe = null;
      chargerImage();
    });
    toile.addEventListener('webglcontextrestored', lancer);
    lancer();
  }
  function chargerImage() {
    if (image) return reveiller();
    if (demandee) return;
    demandee = true;
    const chargee = new vue.Image();
    chargee.onload = () => {
      image = chargee;
      reveiller();
    };
    chargee.src = IMAGE;
  }
  function passe(l, h, t, p, zoom, graine) {
    const { gl, programme, u } = nappe;
    gl.useProgram(programme);
    gl.viewport(0, 0, l, h);
    gl.uniform2f(u.R, l, h);
    gl.uniform1f(u.T, t);
    gl.uniform1f(u.P, p);
    gl.uniform1f(u.Z, zoom);
    gl.uniform1f(u.S, graine);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const bouge = () => !calme.matches && Boolean(nappe);

  /** L'éclipse a son propre dessin et son propre état (eclipse.mjs) : au milieu de sa case, plus fine que l'écran. */
  function dessinerEclipse(toile, e, etat, dt) {
    const large = toile.clientWidth,
      haut = toile.clientHeight;
    if (large < 2 || haut < 2) return;
    const fin = Math.min(3, LARGE / large, HAUT / haut, Math.max(2, vue.devicePixelRatio || 1)),
      l = Math.round(large * fin),
      h = Math.round(haut * fin);
    if (toile.width !== l || toile.height !== h) {
      toile.width = l;
      toile.height = h;
    }
    if (nappe && nappe.eclipse === undefined) {
      const celle = nappe;
      celle.eclipse = null;
      ajouter(celle.gl, astre.ENTIERE.fragment, astre.ENTIERE.valeurs, prete => ((celle.eclipse = prete ?? false), reveiller()), vue);
    }
    const c = (etat.c ??= toile.getContext('2d')),
      dessin = nappe?.eclipse;
    astre.placer(e, large / 2, haut / 2, haut * astre.DISQUE, { net: true });
    if (dessin && bouge()) astre.pas(e, dt);
    // (Pendant que la carte se prépare : l'anneau seul, et la lumière monte ensuite.)
    else if (calme.matches || !nappe || dessin === false) astre.poser(e);
    c.clearRect(0, 0, l, h);
    if (dessin) {
      dessin.gl.clear(dessin.gl.COLOR_BUFFER_BIT);
      astre.tracer(dessin, e, fin, h);
      return c.drawImage(nappe.toile, 0, HAUT - h, l, h, 0, 0, l, h);
    }
    if (!couronne && e.b > 0) {
      couronne = new vue.Image();
      couronne.onload = () => ((couronne.prete = true), reveiller());
      couronne.src = astre.IMAGE;
    }
    astre.peindre(c, e, fin, couronne?.prete ? couronne : null, (large, haut) => brouillon(etat, large, haut));
  }
  function brouillon(etat, large, haut) {
    const b = (etat.brouillon ??= page.createElement('canvas'));
    if (b.width !== large || b.height !== haut) {
      b.width = large;
      b.height = haut;
    }
    return { toile: b, d: b.getContext('2d') };
  }

  function dessinerUne(toile, etat, dt, px) {
    if (etat.astre) return dessinerEclipse(toile, etat.astre, etat, dt);
    const l = Math.round(toile.clientWidth * px),
      h = Math.round(toile.clientHeight * px);
    if (l < 2 || h < 2) return;
    if (toile.width !== l || toile.height !== h) {
      toile.width = l;
      toile.height = h;
    }
    etat.p = bouge() ? etat.p + (etat.but - etat.p) * Math.min(1, dt * (VITESSE[etat.forme] ?? 4)) : etat.but;
    const c = etat.c ?? (etat.c = toile.getContext('2d'));
    c.clearRect(0, 0, l, h);
    const matiere = nappe?.toile ?? image,
      m = { c, l, h, px, t: seconde, graine: etat.graine, p: etat.p, calme: !bouge(), image, toile };
    if (etat.forme === 'metal') {
      if (!nappe) return dessins.metalPeint(m);
      // La sienne : la même matière, ouverte par le milieu, à la taille de la prise (640 de large au plus).
      let large = Math.min(LARGE, l),
        haut = Math.round((large * h) / l);
      if (haut > HAUT) {
        haut = HAUT;
        large = Math.round((haut * l) / h);
      }
      nappe.gl.clearColor(0, 0, 0, 0);
      nappe.gl.clear(nappe.gl.COLOR_BUFFER_BIT);
      passe(large, haut, temps * 0.55, etat.p, 2.1, etat.graine);
      c.imageSmoothingQuality = 'high';
      c.drawImage(nappe.toile, 0, HAUT - haut, large, haut, 0, 0, l, h);
      return;
    }
    const ex = matiere.width / LARGE,
      ey = matiere.height / HAUT;
    m.peint = (x, y, large, haut, sx, sy, sl, sh, ou = c) => ou.drawImage(matiere, sx * ex, sy * ey, sl * ex, sh * ey, x, y, large, haut);
    m.brouillon = (large, haut) => brouillon(etat, large, haut);
    formes.get(etat.forme)?.(m);
  }
  function dessiner(dt) {
    if (!essaye) ouvrir();
    if (!nappe && !image) return void chargerImage();
    const px = Math.min(2, vue.devicePixelRatio || 1),
      seules = [],
      autres = [];
    for (const toile of visibles) {
      const etat = etats.get(toile);
      if (etat) (formes.get(etat.forme) ? autres : seules).push([toile, etat]);
    }
    // La matière commune une fois pour tous les signes ; puis chaque prise en cours, chaque éclipse, qui a la sienne.
    if (autres.length && nappe) passe(LARGE, HAUT, temps, -1, 1.5, 3.1);
    for (const [toile, etat] of [...autres, ...seules]) dessinerUne(toile, etat, dt, px);
  }
  function tour(heure) {
    demande = 0;
    if (page.hidden || !visibles.size) return;
    if (heure - dernier >= PAS - 2) {
      const dt = Math.min(0.08, (heure - dernier) / 1000);
      dernier = heure;
      if (bouge()) {
        temps += dt * 0.62;
        seconde += dt;
      }
      dessiner(dt);
    }
    // Rien ne bouge (moins d'animations, sans WebGL) : une image suffit, jusqu'au prochain changement.
    if (bouge()) demande = vue.requestAnimationFrame(tour);
  }
  function reveiller() {
    if (!demande && !page.hidden && visibles.size) {
      if (!bouge()) dernier = 0;
      demande = vue.requestAnimationFrame(tour);
    }
  }
  const regard = new vue.IntersectionObserver(entrees => {
    for (const { target, isIntersecting } of entrees) visibles[isIntersecting ? 'add' : 'delete'](target);
    reveiller();
  });
  // Une toile qui change de taille se redessine, même quand rien ne bouge.
  const taille = vue.ResizeObserver ? new vue.ResizeObserver(() => reveiller()) : null;
  page.addEventListener('visibilitychange', reveiller);
  calme.addEventListener?.('change', reveiller);

  return {
    /** Prépare la nappe avant le premier signe. */
    preparer() {
      if (!essaye) ouvrir();
    },
    vif(forme, { p = 0, classe = '' } = {}) {
      if (!formes.has(forme)) throw new Error(`Forme inconnue : ${forme}`);
      const toile = page.createElement('canvas');
      toile.className = `vif ${forme}${classe ? ' ' + classe : ''}`;
      toile.setAttribute('aria-hidden', 'true');
      const etat = { forme, graine: ++compte * 1.7, but: p, p };
      if (forme === 'eclipse') etat.astre = astre.eclipse({ loin: astre.LOIN.case });
      etats.set(toile, etat);
      regard.observe(toile);
      taille?.observe(toile);
      return toile;
    },
    /**
     * L'avancée d'une prise en cours ou de l'éclipse, de 0 à 1 : elle y glisse. `net` : tout de suite. L'éclipse : null, elle
     * est entière ; `lumiere` (eclipse.mjs, `eclairer`) : 1, 'attend' ou 0.
     */
    avancer(toile, p, { net = false, lumiere } = {}) {
      const etat = etats.get(toile);
      if (!etat) return;
      etat.but = Math.min(1, Math.max(0, Number(p) || 0));
      if (net) etat.p = etat.but;
      if (etat.astre) {
        astre.avancer(etat.astre, p, { net });
        if (lumiere !== undefined) astre.eclairer(etat.astre, lumiere);
      }
      if (visibles.has(toile)) reveiller();
    },
    /** Pour les essais et la mesure : ce qui tourne maintenant. */
    etat: () => ({ visibles: visibles.size, tourne: demande !== 0, webgl: Boolean(nappe) }),
  };
}

let moteur = null;
const leMoteur = () => (moteur ??= creerMoteur());
export const vif = (forme, options) => leMoteur().vif(forme, options);
export const avancer = (toile, p, options) => leMoteur().avancer(toile, p, options);
export const preparerLeVif = () => leMoteur().preparer();
