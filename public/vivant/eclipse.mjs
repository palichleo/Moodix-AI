/**
 * L'éclipse d'Axolithe : un disque noir, un anneau fin, et une couronne de lumière qui vit autour. Un seul dessin, pour
 * l'installateur (rust/crates/axolithe-setup/interface/couronne.mjs) et pour la page (vif.mjs, `vif('eclipse')`).
 *
 * Ce qu'elle dit : sa lumière (`eclairer` : 1 pleine, ATTEND elle couve et respire, 0 éteinte) et son avancée
 * (`avancer` : la couronne pousse le long de l'anneau, de 0 à 1 ; null : entière, au repos).
 *
 * D'abord son état, sans écran (tests/eclipse.mjs) ; ensuite ses deux dessins : la carte graphique (`tracer`,
 * `tracerEnDeux`), et une image fixe quand il n'y en a pas (`peindre`).
 */
import { BRUIT } from './gl.mjs';

export const ATTEND = 'attend';
/** Jusqu'où va la lumière, en rayons : au large quand la toile est grande, avant le bord d'une petite case. */
export const LOIN = { large: 3.3, case: 2.45 };
/** Dans une petite case, le rayon du disque : cette part de sa hauteur. */
export const DISQUE = 0.2;
/** La couronne entière, peinte d'avance : une image de `LOIN.large` rayons de chaque côté du centre. */
export const IMAGE = '/assets/matiere/couronne.webp';

const TOUR = Math.PI * 2,
  borne = (valeur, bas = 0, haut = 1) => Math.min(haut, Math.max(bas, valeur));

// ---------------------------------------------------------------------------------------------- son état
/** Une éclipse éteinte, prête à s'allumer. `x`, `y`, `r` : le centre et le rayon du disque, en pixels de la page. */
export function eclipse({ x = 0, y = 0, r = 1, loin = LOIN.large } = {}) {
  const ici = { x, y, r };
  return {
    loin,
    ici,
    de: ici,
    vers: ici,
    chemin: 1, // du départ (0) à l'arrivée (1)
    duree: 0.9,
    p: 0, // l'avancée montrée
    but: null, // l'avancée voulue ; null : entière
    a: 0, // de la couronne entière (0) à l'avancée (1)
    f: 0, // l'éclat de la fin
    finit: false,
    b: 0, // la lumière montrée
    lumiere: 1, // la lumière voulue
    t: 3,
    vitesse: 0.62,
  };
}

/** Le disque va ailleurs, d'un seul mouvement, d'où il est maintenant. `net` : tout de suite. */
export function placer(e, x, y, r, { net = false } = {}) {
  if (e.vers.x === x && e.vers.y === y && e.vers.r === r && !(net && e.chemin < 1)) return;
  e.de = e.ici;
  e.vers = { x, y, r };
  e.chemin = net ? 1 : 0;
  if (net) e.ici = e.vers;
}
/** Une avancée, de 0 à 1 ; null : la couronne entière. `net` : sans passage, pour la montrer où elle en était. */
export function avancer(e, but, { net = false } = {}) {
  if (but !== null) but = borne(Number(but) || 0);
  if (but !== null && (e.but === null || net)) {
    e.p = net ? but : 0;
    if (net) e.a = 1;
  }
  if (but === null && net) e.a = 0;
  // (L'éclat commencé va au bout.)
  if (!e.finit || net) {
    e.but = but;
    if (net) {
      e.finit = false;
      e.f = 0;
    }
  }
}
export function eclairer(e, lumiere) {
  e.lumiere = lumiere;
}
/** Terminé : l'anneau se ferme, un éclat part, puis la couronne revient au repos. */
export function finir(e) {
  if (e.but === null) avancer(e, 0.99, { net: true });
  e.but = 1;
  e.finit = true;
}

const voulue = e => (e.lumiere === ATTEND ? 0.14 + 0.07 * Math.sin(e.t * 2.1) : e.lumiere);

/** Un pas de `dt` secondes. */
export function pas(e, dt) {
  const doux = force => 1 - Math.exp(-dt * force),
    avance = e.but !== null;
  e.vitesse += ((avance ? 1.05 : 0.62) - e.vitesse) * doux(2);
  e.t += dt * e.vitesse;
  e.b += (voulue(e) - e.b) * doux(3.2);
  if (e.lumiere !== ATTEND && Math.abs(voulue(e) - e.b) < 0.002) e.b = voulue(e);
  if (e.chemin < 1) {
    e.chemin = Math.min(1, e.chemin + dt / e.duree);
    const k = 1 - (1 - e.chemin) ** 4,
      entre = nom => e.de[nom] + (e.vers[nom] - e.de[nom]) * k;
    e.ici = e.chemin < 1 ? { x: entre('x'), y: entre('y'), r: entre('r') } : e.vers;
  }
  if (!avance) {
    e.a = Math.max(0, e.a - dt / 0.8);
    return;
  }
  e.a = Math.min(1, e.a + dt / 0.55);
  if (e.a < 1) return;
  e.p += (e.but - e.p) * doux(12);
  if (Math.abs(e.but - e.p) < 0.0015) e.p = e.but;
  if (!e.finit || e.p < 1) return;
  e.f += dt / 1.3;
  if (e.f >= 1) Object.assign(e, { f: 0, finit: false, but: null });
}

/** Tout de suite à sa place, à son avancée et à sa lumière : sans animations, ou sans carte graphique. */
export function poser(e) {
  const fini = e.finit;
  Object.assign(e, { ici: e.vers, chemin: 1, f: 0, finit: false });
  if (fini) e.but = null;
  Object.assign(e, { a: e.but === null ? 0 : 1, p: e.but ?? e.p, b: e.lumiere === ATTEND ? 0.16 : e.lumiere });
}

/** Elle va quelque part, change de lumière ou avance : la pleine cadence se voit. Sinon, elle vit seulement. */
export const bouge = e =>
  e.chemin < 1 ||
  e.f > 0 ||
  (e.but === null ? e.a > 0 : e.a < 1 || Math.abs(e.but - e.p) > 0.012) ||
  (e.lumiere === ATTEND ? e.b > 0.3 : Math.abs(e.lumiere - e.b) > 0.03);
/** Éteinte, arrivée : il ne reste que l'anneau, plus rien ne vit. */
export const morte = e => e.lumiere === 0 && e.b === 0 && !bouge(e) && (e.but === null || e.p === e.but);

// ---------------------------------------------------------------------------------------------- la carte graphique
/*
 * Les voiles de lumière coûtent, les bords non. Dans une petite case, tout se dessine en une fois (ENTIERE). En grand,
 * les voiles sont dessinés à part, à la finesse de l'écran (VOILES), puis repris sous un disque et un anneau deux ou trois
 * fois plus fins (BORDS) : le même dessin, quatre fois moins de travail.
 *
 * O : le centre, K : le rayon, en pixels de la toile (l'origine en bas) ; T : le temps ; P, A, F, B : p, a, f, b ; Z : les
 * pixels de la toile pour un de la page ; X : jusqu'où va la lumière, en rayons ; G : le rayon qui règle la finesse des
 * voiles ; C : la rampe ; M, V : les voiles dessinés, et où les lire. (gl.mjs a pris h, n et b.)
 */
const ENTETE = `precision highp float;uniform vec2 O,V;uniform float K,T,P,A,F,B,Z,X,G;uniform sampler2D C,M;
vec3 en(vec3 c){return mix(12.92*c,1.055*pow(max(c,vec3(.0001)),vec3(1./2.4))-.055,step(.0031308,c));}
float grain(){return (fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233))+T)*43758.5453)-.5)/255.;}
// l'avancée : ses deux bouts se fondent, sans couture
float ouverte(vec2 s){float an=atan(s.x,s.y)/6.2831853;an=an<0.?an+1.:an;float so=.10,fr=P*(1.+so)-.004;
return mix(1.,max(max(smoothstep(0.,so,fr-an),smoothstep(.93,1.,an)*smoothstep(0.,so,fr)),smoothstep(.90,1.,P)),A);}
`,
  // Des voiles soufflés depuis le bord du disque ; les plus fins partent quand il est petit : pas de grain dans la lumière.
  SOUFFLE = `${BRUIT}
vec3 ra(float k){vec3 c=texture2D(C,vec2(fract(k),.5)).rgb;return c*c;}
mat2 ro(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
vec3 vive(vec3 c,float k){float l=dot(c,vec3(.25,.6,.15));return max(mix(vec3(l),c,k),0.);}
vec3 voiles(vec2 s,float d,float g){float t=T;
float po=mix(.30,1.,g)*(1.+.8*smoothstep(0.,.25,F)*(1.-smoothstep(.25,1.,F)));
float n3=.42*smoothstep(40.,170.,G),n4=.20*smoothstep(110.,260.,G);
float w1=b(vec3(s*.9,t*.33)),tw=.9*w1+d*(.35+1.1*b(vec3(s*.7+4.,t*.2)));vec2 a=ro(tw)*s;
float L=(.13+.62*pow(clamp(b(vec3(a*1.5+2.,t*.40))+.38,0.,1.),1.4))*po;
float v1=b(vec3(a*1.8,d*.5-t*.46)),v2=n(vec3(a*5.2+v1*1.3,d*.6-t*.66)),v3=0.,v4=0.;
if(n3>.004)v3=n(vec3(a*15.+v2*1.7,d*.8-t*.74));
if(n4>.004)v4=n(vec3(a*34.+v3*1.5,d-t*.8));
float f=max(.52+1.0*v1+.66*v2+n3*v3+n4*v4,0.);f*=f;
float I=exp(-d/L*1.25)*(.16+1.9*f)+.75*exp(-d*10.)*(.4+f);
float k=.13+1.12*b(vec3(a*.72+9.,t*.22))+.40*b(vec3(a*1.9+d*.6,t*.3+d*.5))-.16*d+.05*v2;
vec3 c=vive(ra(k),1.14)*I*1.75+vec3(.84,.90,1.)*(.60*exp(-d*26.)*(.35+f));
c+=ra(.13+1.3*b(vec3(a*.6+9.,t*.2)))*.055*exp(-d*1.5)*(.5+w1);
c*=mix(.02,1.,g*g)*B;
// l'éclat de la fin : une vague part de l'anneau et s'éteint
c*=1.+2.6*exp(-pow((d-F*1.7)*3.4,2.))*smoothstep(0.,.06,F)*(1.-smoothstep(.5,1.,F));
c*=1.-smoothstep(X*.7,X,d+1.);return c/(1.+.14*c);}
`,
  CONTOUR = couronne => `void main(){
vec2 e=gl_FragCoord.xy-O;float l=length(e),q=l/K,px=1./K;
if(q>X){gl_FragColor=vec4(0.);return;}
vec2 s=e/max(l,1e-4);float g=ouverte(s);vec3 c=vec3(0.);
if(q>1.-2.*px&&B>0.)c=${couronne}*smoothstep(1.-px,1.+px,q);
vec3 r=vec3(.86,.80,.72)*mix(.045,.92,g*smoothstep(0.,.55,B));
c=mix(c,r/(1.+.14*r),smoothstep(.75*px,-.75*px,abs(q-1.)-.62*Z*px));
vec3 o=clamp(en(c)+grain()*step(.002,c.r+c.g+c.b),0.,1.);
gl_FragColor=vec4(o,max(max(o.r,o.g),max(o.b,smoothstep(1.+px,1.-px,q))));}`;

/** { fragment, valeurs } : ce que gl.mjs prépare. */
export const ENTIERE = {
    fragment: ENTETE + SOUFFLE + CONTOUR('voiles(s,max(q-1.,0.),g)'),
    valeurs: ['O', 'K', 'T', 'P', 'A', 'F', 'B', 'Z', 'X', 'G'],
  },
  VOILES = {
    fragment: `${ENTETE}${SOUFFLE}void main(){
vec2 e=gl_FragCoord.xy-O;float l=length(e),q=l/K;
if(q>X||q<1.-3./K){gl_FragColor=vec4(0.);return;}
vec2 s=e/l;gl_FragColor=vec4(sqrt(voiles(s,max(q-1.,0.),ouverte(s)))+grain(),1.);}`,
    valeurs: ['O', 'K', 'T', 'P', 'A', 'F', 'B', 'X', 'G'],
  },
  BORDS = {
    fragment: `${ENTETE}vec3 lus(vec2 e){vec3 c=texture2D(M,V.x+e/K*V.y).rgb;return c*c;}
` + CONTOUR('lus(e)'),
    valeurs: ['O', 'K', 'T', 'P', 'A', 'B', 'Z', 'X', 'M', 'V'],
  };

/** Les valeurs de `e` pour un dessin préparé ({ gl, programme, u }), son centre en (`x`, `y`), `fin` pixels pour un de la page. */
function regler({ gl, programme, u }, e, x, y, fin) {
  gl.useProgram(programme);
  gl.uniform2f(u.O, x, y);
  gl.uniform1f(u.K, e.ici.r * fin);
  for (const [nom, valeur] of [['T', e.t], ['P', e.p], ['A', e.a], ['F', e.f], ['B', e.b], ['Z', fin], ['X', e.loin]])
    if (u[nom]) gl.uniform1f(u[nom], valeur);
}
/** Le carré où va la lumière de `e`, et lui seul. */
function cadrer(gl, x, y, demi) {
  gl.viewport(Math.floor(x) - demi, Math.floor(y) - demi, 2 * demi + 1, 2 * demi + 1);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** Dessine `e` d'une fois (ENTIERE) dans la toile courante, haute de `haut` pixels, `fin` fois plus fine que la page. */
export function tracer(entiere, e, fin, haut) {
  const { gl, u } = entiere,
    x = e.ici.x * fin,
    y = haut - e.ici.y * fin;
  regler(entiere, e, x, y, fin);
  gl.uniform1f(u.G, e.ici.r * fin);
  cadrer(gl, x, y, Math.ceil(e.ici.r * e.loin * fin) + 1);
}

/**
 * La même en deux temps. `d` : { voiles, bords, nappe } (les deux dessins préparés, puis la nappe où vont les voiles, tenue
 * ici) ; `souffle` : les pixels des voiles pour un de la page.
 */
export function tracerEnDeux(d, e, fin, haut, souffle) {
  const { gl } = d.voiles,
    x = e.ici.x * fin,
    y = haut - e.ici.y * fin,
    demi = Math.ceil(e.ici.r * e.loin * souffle) + 2;
  if (e.b > 0) {
    if (!d.nappe || d.nappe.cote < 2 * demi) d.nappe = nappe(gl, 2 * demi, d.nappe);
    gl.bindFramebuffer(gl.FRAMEBUFFER, d.nappe.vers);
    regler(d.voiles, e, demi, demi, souffle);
    gl.uniform1f(d.voiles.u.G, e.ici.r * fin);
    cadrer(gl, demi, demi, demi);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  gl.clear(gl.COLOR_BUFFER_BIT);
  regler(d.bords, e, x, y, fin);
  if (d.nappe) {
    gl.uniform1i(d.bords.u.M, 1);
    gl.uniform2f(d.bords.u.V, demi / d.nappe.cote, (e.ici.r * souffle) / d.nappe.cote);
  }
  cadrer(gl, x, y, Math.ceil(e.ici.r * e.loin * fin) + 1);
}
/** Une image de `cote` pixels de côté où dessiner, à la place d'`avant` ; elle reste sur la prise 1 (la rampe est sur la 0). */
function nappe(gl, cote, avant) {
  if (avant) {
    gl.deleteFramebuffer(avant.vers);
    gl.deleteTexture(avant.image);
  }
  const image = gl.createTexture(),
    vers = gl.createFramebuffer();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, image);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cote, cote, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const bord of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, bord, gl.CLAMP_TO_EDGE);
  for (const filtre of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filtre, gl.LINEAR);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, vers);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, image, 0);
  return { image, vers, cote };
}

// ---------------------------------------------------------------------------------------------- sans carte graphique
/**
 * La même, fixe, dans une toile ordinaire `c` : l'image peinte, ouverte à son avancée, puis le disque et l'anneau.
 * `brouillon(large, haut)` rend une toile de travail et son contexte.
 */
export function peindre(c, e, fin, image, brouillon) {
  const x = e.ici.x * fin,
    y = e.ici.y * fin,
    r = e.ici.r * fin,
    demi = r * LOIN.large,
    cote = Math.max(2, Math.ceil(demi * 2)),
    avance = e.a > 0 && e.p < 1,
    debut = -Math.PI / 2;
  if (image && e.b > 0) {
    const { toile, d } = brouillon(cote, cote);
    d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, cote, cote);
    d.drawImage(image, 0, 0, cote, cote);
    d.globalCompositeOperation = 'destination-in';
    if (avance) {
      // Comme sur la carte graphique : le bout qui pousse se fond, le début aussi.
      const tour = d.createConicGradient(debut, cote / 2, cote / 2),
        plein = 'rgba(0,0,0,1)',
        vide = 'rgba(0,0,0,.02)';
      tour.addColorStop(0, e.p > 0.01 ? plein : vide);
      tour.addColorStop(borne(e.p * 1.1 - 0.1), e.p > 0.01 ? plein : vide);
      tour.addColorStop(borne(e.p * 1.1), vide);
      tour.addColorStop(Math.max(0.93, borne(e.p * 1.1)), vide);
      tour.addColorStop(1, e.p > 0.01 ? plein : vide);
      d.fillStyle = tour;
      d.fillRect(0, 0, cote, cote);
    }
    if (e.loin < LOIN.large) {
      const bord = d.createRadialGradient(cote / 2, cote / 2, r * e.loin * 0.7, cote / 2, cote / 2, r * e.loin);
      bord.addColorStop(0, '#000');
      bord.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = bord;
      d.fillRect(0, 0, cote, cote);
    }
    c.globalAlpha = borne(e.b);
    c.drawImage(toile, x - cote / 2, y - cote / 2);
    c.globalAlpha = 1;
  }
  const rond = (de, a, force) => {
    c.beginPath();
    c.arc(x, y, r, de, a);
    c.strokeStyle = `rgba(238,232,222,${force})`;
    c.lineWidth = 1.24 * fin;
    c.stroke();
  };
  c.beginPath();
  c.arc(x, y, r, 0, TOUR);
  c.fillStyle = '#000';
  c.fill();
  rond(0, TOUR, avance || e.b < 0.05 ? 0.24 : 0.24 + 0.72 * borne(e.b / 0.55));
  if (avance && e.p > 0.005) rond(debut, debut + TOUR * e.p, 0.24 + 0.72 * borne(e.b / 0.55));
}
