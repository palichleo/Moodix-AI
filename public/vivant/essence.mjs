/**
 * L'essence : la nappe irisée du fond (fond.css). Un triangle, un dessin, à demi-résolution. Elle coule quand Axolithe
 * travaille, ralentit quand il vous attend, bouge à peine au repos, et s'éteint dans le Studio et devant une prise.
 *
 * Elle ne calcule que ce qui se voit : 24 images par seconde quand elle coule, beaucoup moins quand elle bouge à peine,
 * aucune quand elle est éteinte, la fenêtre cachée, pendant une création locale, ou avec « moins d'animations » (elle
 * garde alors sa dernière image). Sans WebGL : la même, peinte (`.room-essence-peinte`).
 */
import { BRUIT, preparer } from './gl.mjs';

const DESSIN = `precision highp float;
uniform vec2 R;uniform float T,E,Z,F,P;uniform sampler2D C;
${BRUIT}
void main(){
vec2 s=gl_FragCoord.xy/R,q=(gl_FragCoord.xy-.5*R)/R.y*Z;
float t=T*.036;
vec2 w=vec2(b(vec3(q*.95,t)),b(vec3(q*.95+31.7,t*1.1)));
vec2 v=q+w*1.35;
vec2 x=vec2(b(vec3(v*.9+11.3,t*.8+4.)),b(vec3(v*.9+57.1,t*.9+9.)));
float g=b(vec3(v*.62+x*1.25,t*.6+20.));
float k=.30+2.35*g+q.x*.42+q.y*.10+T*.004;
vec3 c=texture2D(C,vec2(fract(k),.5)).rgb;c*=c;
float o=clamp(.62+1.25*b(vec3(v*1.35+x*.6+90.,t*.7)),0.,1.35);
c*=.30+.95*o*o;
vec2 m=vec2((s.x-.5)*1.05,s.y);
c*=mix(1.,1.-smoothstep(.10,.78,length(vec2(m.x,(m.y-.60)*.95))),F);
c*=1.-P*exp(-pow(abs(s.x-.5)/.29,4.));
c*=E;
c=mix(12.92*c,1.055*pow(max(c,vec3(.0001)),vec3(1./2.4))-.055,step(.0031308,c));
c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/200.;
gl_FragColor=vec4(c,1.);}`;
const VALEURS = ['R', 'T', 'E', 'Z', 'F', 'P'],
  FINESSE = 0.5,
  ECHELLE = 1.25 * 1.7;

/**
 * Ce que la nappe doit être, selon l'endroit et ce qu'Axolithe fait : sa vitesse, sa lumière, le creux sombre au milieu
 * (là où l'on lit). `lieu` : chat, archives, reglages, interface, studio, prise ; `etat` : travail, demande, repos.
 */
export function allure({ lieu = 'chat', etat = 'repos', vide = false } = {}) {
  if (lieu === 'studio' || lieu === 'prise') return { vitesse: 0.14, lumiere: 0, creux: 0.8 };
  const accueil = vide && lieu === 'chat',
    interfaces = lieu === 'interface';
  return {
    vitesse: etat === 'travail' ? 1.5 : etat === 'demande' ? 0.35 : accueil ? 0.6 : interfaces ? 0.8 : 0.14,
    lumiere:
      etat === 'travail' ? 0.085 : etat === 'demande' ? 0.05 : accueil ? 0.08 : interfaces ? 0.07 : lieu === 'chat' ? 0.028 : 0.022,
    creux: accueil ? 0.3 : lieu === 'reglages' || interfaces ? 0.5 : 0.8,
  };
}
/** Combien d'images par seconde pour cette vitesse : l'œil n'en voit pas plus. */
export const cadence = vitesse => (vitesse > 1 ? 24 : vitesse > 0.3 ? 18 : 8);

/** Pose l'essence sur `toile` (index.html, `#room-essence`). `peinte` : l'image fixe, sans WebGL. */
export function poserEssence(toile, peinte, vue = globalThis) {
  const page = vue.document,
    calme = vue.matchMedia?.('(prefers-reduced-motion: reduce)') ?? { matches: false };
  let dessin = null,
    attend = false, // elle se prépare (gl.mjs)
    mise = false,
    fige = false,
    but = allure({ vide: true }),
    demande = 0,
    dernier = 0,
    images = 0,
    temps = 40;
  const montre = { ...but, lumiere: 0 };

  const cachee = () => page.hidden || !mise;
  function dessiner() {
    const { gl, u } = dessin,
      l = Math.max(2, Math.round(toile.clientWidth * FINESSE)),
      h = Math.max(2, Math.round(toile.clientHeight * FINESSE));
    if (toile.width !== l || toile.height !== h) {
      toile.width = l;
      toile.height = h;
    }
    gl.viewport(0, 0, l, h);
    gl.uniform2f(u.R, l, h);
    gl.uniform1f(u.T, temps);
    gl.uniform1f(u.E, montre.lumiere);
    gl.uniform1f(u.Z, ECHELLE);
    gl.uniform1f(u.F, 1);
    gl.uniform1f(u.P, montre.creux);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    images++;
  }
  const loin = () => ['lumiere', 'creux', 'vitesse'].some(nom => Math.abs(montre[nom] - but[nom]) > (nom === 'lumiere' ? 0.0004 : 0.004));
  function tour(heure) {
    demande = 0;
    if (cachee() || !dessin) return;
    const passe = loin(),
      immobile = calme.matches || fige;
    // Un passage d'une lumière à l'autre se voit : il garde 24 images par seconde.
    const pas = 1000 / (passe ? 24 : cadence(montre.vitesse));
    if (heure - dernier >= pas - 2) {
      const dt = Math.min(0.15, (heure - dernier) / 1000);
      dernier = heure;
      const k = calme.matches ? 1 : 1 - Math.exp(-dt * 1.6);
      for (const nom of ['vitesse', 'lumiere', 'creux']) montre[nom] = passe ? montre[nom] + (but[nom] - montre[nom]) * k : but[nom];
      if (!immobile) temps += dt * montre.vitesse;
      toile.hidden = montre.lumiere < 0.0006 && but.lumiere === 0;
      if (!toile.hidden) dessiner();
    }
    // Éteinte, ou immobile à sa lumière : elle garde sa dernière image.
    if (!loin() && (immobile || toile.hidden)) return;
    // Entre deux images, elle dort : elle ne se réveille pas à chaque image de l'écran.
    demande = vue.setTimeout(() => (demande = vue.requestAnimationFrame(tour)), Math.max(0, dernier + pas - heure - 18));
  }
  function reveiller() {
    if (!demande && !cachee() && dessin) demande = vue.requestAnimationFrame(tour);
  }
  function peindre() {
    if (!peinte) return;
    // Pendant qu'elle se prépare : rien. Elle monte ensuite du noir, comme à chaque ouverture.
    peinte.hidden = !mise || attend || Boolean(dessin);
    peinte.style.opacity = but.lumiere ? String(Math.min(1, but.lumiere / 0.085)) : '0';
  }
  function ouvrir() {
    attend = true;
    toile.hidden = true;
    preparer(
      toile,
      DESSIN,
      VALEURS,
      { alpha: false },
      prete => {
        attend = false;
        dessin = prete;
        toile.hidden = !dessin || !mise;
        peindre();
        reveiller();
      },
      vue,
    );
  }
  toile.addEventListener('webglcontextlost', evenement => {
    evenement.preventDefault();
    dessin = null;
    toile.hidden = true;
    peindre();
  });
  toile.addEventListener('webglcontextrestored', () => {
    if (mise) ouvrir();
  });
  page.addEventListener('visibilitychange', reveiller);
  calme.addEventListener?.('change', reveiller);
  // La fenêtre change de taille : l'image fixe aussi se refait.
  if (vue.ResizeObserver)
    new vue.ResizeObserver(() => {
      if (dessin && mise && !toile.hidden && !demande) dessiner();
    }).observe(toile);

  return {
    /** Le fond choisi est l'essence, ou non : ailleurs, elle ne coûte rien. */
    mettre(oui) {
      if (oui === mise) return;
      mise = oui;
      if (mise && !dessin && !attend) ouvrir();
      else if (!mise) toile.hidden = true;
      peindre();
      if (mise && dessin) toile.hidden = false;
      reveiller();
    },
    /** Où l'on est et ce qu'Axolithe fait (allure). */
    suivre(ou) {
      but = allure(ou);
      peindre();
      reveiller();
    },
    /** Une création locale tourne : la carte est à elle. */
    figer(oui) {
      fige = Boolean(oui);
      reveiller();
    },
    etat: () => ({ mise, tourne: demande !== 0, images, webgl: Boolean(dessin), ...montre }),
  };
}
