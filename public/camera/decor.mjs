/**
 * Le décor du plateau : l'image de début, dépliée en relief, vue de n'importe où. Une seule toile WebGL, cachée ; chaque
 * vue (le plateau, le retour, les deux vignettes) y est dessinée puis recopiée.
 *
 * L'unité est la distance du sujet. Trois couches : le fond (ce qu'on devine derrière ce qui est devant, flou), l'image
 * découpée où la profondeur saute, et le sol. Sans image, un buste neutre. Sans relief, l'image est un panneau debout.
 */

// Où l'image se découpe : comme le guide (maquette.mjs, JUMP), un peu plus large pour une grille plus grosse.
const SAUT = 1.16;
const COLONNES = 224;
const LOIN = 12;

const SOMMET = `in vec3 p;in vec2 q;uniform vec3 o,r,u,d;uniform vec3 K;uniform float tasse,droit;out vec2 i;out vec3 w;
void main(){float z=p.z;if(tasse>.5&&z>1.15)z=1.15+.85*(1.-exp((1.15-z)/.85));w=droit>.5?p:vec3(p.xy*z,-z);vec3 v=w-o;float f=dot(v,d);i=q;
gl_Position=vec4(dot(v,r)*K.x,dot(v,u)*K.y,(f*16.02-.64)/15.98,f);}`;
// L'image : ses bords se fondent, le fond est plus sombre là où on ne l'a jamais vu.
const IMAGE = `in vec2 i;out vec4 S;uniform sampler2D I;uniform float fond,tasse;void main(){vec2 e=min(i,1.-i);float m=min(e.x,e.y);
vec3 c=texture(I,clamp(i,.004,.996)).rgb;if(fond<.5){S=vec4(c*(tasse>.5?.88:1.),1.);return;}
float h=max(0.,-m);c*=.8*exp(-h*3.)*(1.-smoothstep(.1,.56,h));float a=tasse>.5?smoothstep(-.10,.0,m):1.-smoothstep(.1,.56,h);S=vec4(tasse>.5?c*a:c,a);}`;
// Le sol : noir laqué, qui reprend la lumière de l'image.
const SOL = `in vec2 i;in vec3 w;out vec4 S;uniform sampler2D I;uniform vec2 T;uniform vec3 o;void main(){float z=clamp(w.z,-1.9,-.35),L=-z*T.x;vec2 p=vec2(clamp(w.x,-L,L),z);float q=length(w.xz-p);
vec2 a=vec2(p.x,w.y)/-z/T*.5;vec3 c=texture(I,clamp(vec2(.5+a.x,.5-a.y),.05,.95),4.).rgb;c=c*c;c=c*.8*exp(-q*6.)+c*.2*exp(-q*2.);float v=dot(w.xz,w.xz);S=vec4(sqrt(c*.5)*exp(-max(v-1.8,0.)*.4),0.);}`;
const PLEIN = `in vec3 p;void main(){gl_Position=vec4(p.xy,0.,1.);}`;
// Sans image : un buste, éclairé d'en haut à gauche, un reflet de métal sur son bord.
const BUSTE = `out vec4 S;uniform vec3 o,r,u,d;uniform vec3 K;uniform vec2 R;uniform float mon,sol;
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}float el(vec3 p,vec3 r){float a=length(p/r),b=length(p/(r*r));return a*(a-1.)/b;}float ca(vec3 p,vec3 a,vec3 b,float r){p-=a;b-=a;return length(p-b*clamp(dot(p,b)/dot(b,b),0.,1.))-r;}
float m(vec3 p){p.z+=1.;p.y-=.012;p.x=abs(p.x);float a=el(p-vec3(0,.112,-.010),vec3(.080,.098,.096));a=sm(a,el(p-vec3(0,.058,.022),vec3(.058,.072,.064)),.05);a=sm(a,ca(p,vec3(0,.108,.088),vec3(0,.066,.103),.0088),.026);a=sm(a,ca(p,vec3(.010,.132,.080),vec3(.042,.128,.066),.011),.026);a=-sm(-a,el(p-vec3(.031,.100,.096),vec3(.020,.012,.018)),.028);a=sm(a,el(p-vec3(.081,.088,-.012),vec3(.011,.026,.018)),.010);
a=sm(a,ca(p,vec3(0,.02,-.014),vec3(0,-.07,-.026),.047),.040);float t=el(p-vec3(.0,-.142,-.022),vec3(.196,.074,.084));t=sm(t,el(p-vec3(0,-.232,-.006),vec3(.148,.150,.094)),.08);t=sm(t,el(p-vec3(.150,-.186,-.022),vec3(.058,.086,.064)),.06);a=sm(a,t,.060);a=-sm(-a,-(-.312-p.y),.014);a=min(a,max(length(p.xz)-.012,max(p.y+.30,-.64-p.y)));return a;}
vec3 n(vec3 p){vec2 e=vec2(.0012,0);float a=m(p);return normalize(vec3(m(p+e.xyy)-a,m(p+e.yxy)-a,m(p+e.yyx)-a));}
void main(){vec2 v=(gl_FragCoord.xy/R*2.-1.);vec3 q=normalize(d+r*v.x/K.x+u*v.y/K.y);float t=.05,h=1.;bool ok=false;vec3 b0=vec3(0,-.06,-1.)-o;float mi=dot(b0,q),de=length(b0-q*mi);if(de<.62){t=max(.02,mi-.62);for(int i=0;i<90;i++){h=m(o+q*t);if(h<.0007*t){ok=true;break;}t+=h*.85;if(t>mi+.7)break;}}
vec3 c=vec3(0);float a=0.;
if(ok){vec3 p=o+q*t,N=n(p),l=normalize(vec3(-.55,.75,.65)),f=normalize(vec3(.8,.15,-.55));float s=1.,k=.02;for(int i=0;i<18;i++){float g=m(p+N*.004+l*k);s=min(s,9.*g/k);k+=clamp(g,.01,.06);if(g<.0008||k>.6)break;}s=clamp(s,0.,1.);float ao=clamp(m(p+N*.035)/.035,0.,1.)*.6+.4;
float df=max(dot(N,l),0.)*s,rf=pow(max(dot(reflect(q,N),l),0.),26.)*s,fr=pow(1.-max(-dot(N,q),0.),3.2);vec3 iri=mix(vec3(.30,.28,1.),vec3(.12,.80,.72),smoothstep(-.35,.75,N.y+N.x*.5));c=vec3(.046,.0452,.043)*(df*2.6+.30*ao*(.6+.4*N.y))+vec3(.95,.92,.86)*rf*.13+iri*fr*(.12+.62*max(dot(N,f),0.))*ao;a=1.;}
if(mon>.5){float y=q.y*.5+.5;vec3 g=mix(vec3(.010,.010,.0097),vec3(.034,.0335,.032),smoothstep(.10,.66,y));if(q.y<0.){float T=(sol-o.y)/q.y;vec3 p=o+q*T;float z=length(p.xz-vec2(0,-1.));g=mix(vec3(.022,.0217,.021),g,smoothstep(.4,3.,z));g*=1.-.55*exp(-z*z*9.);}c=mix(g,c,a);a=1.;}
S=vec4(pow(c,vec3(.4545)),a);}`;

/** Le sol d'un relief : là où pose le bas de ce qui est proche. Le buste a le sien. */
export const SOL_BUSTE = -0.62;
export function solDe({ info, depths }) {
  const { width, height, distance, fov } = info,
    tan = Math.tan((fov * Math.PI) / 360),
    pas = Math.max(1, Math.round(width / 128)),
    bas = [];
  for (let y = Math.floor(height / 2); y < height; y += pas)
    for (let x = 0; x < width; x += pas) {
      const z = depths[y * width + x] / distance;
      if (z > 0.2 && z < 1.6) bas.push((1 - ((y + 0.5) / height) * 2) * tan * z);
    }
  if (bas.length < 20) return -tan;
  bas.sort((a, b) => a - b);
  return Math.min(-0.1, Math.max(-0.7, bas[Math.floor(bas.length * 0.04)] - 0.01));
}

/**
 * Le fond d'un relief, sur une petite grille : `{ z, couleur }` sans ce qui est devant. Une case nettement plus proche
 * que sa rangée est remplacée par ce qu'on voit de chaque côté d'elle, fondu de l'un à l'autre.
 */
export function derriere(z, couleurs, l, h) {
  const loin = new Float32Array(z),
    teintes = new Float32Array(couleurs),
    portee = Math.round(l * 0.3);
  for (let y = 0; y < h; y++) {
    const fond = [];
    for (let x = 0; x < l; x++) {
      let max = 0;
      for (let k = Math.max(0, x - portee); k <= Math.min(l - 1, x + portee); k++) max = Math.max(max, z[y * l + k]);
      fond.push(z[y * l + x] * 1.3 >= max);
    }
    for (let x = 0; x < l; x++) {
      if (fond[x]) continue;
      let a = x,
        b = x;
      while (a >= 0 && !fond[a]) a--;
      while (b < l && !fond[b]) b++;
      if (a < 0 && b >= l) continue;
      const g = a < 0 ? b : a,
        d = b >= l ? a : b,
        k = d === g ? 0 : (x - g) / (d - g),
        ici = y * l + x;
      loin[ici] = Math.max(z[ici], z[y * l + g] * (1 - k) + z[y * l + d] * k);
      for (let c = 0; c < 3; c++) teintes[ici * 3 + c] = couleurs[(y * l + g) * 3 + c] * (1 - k) + couleurs[(y * l + d) * 3 + c] * k;
    }
  }
  return { z: loin, couleurs: teintes };
}

const toileDe = (l, h) => Object.assign(document.createElement('canvas'), { width: l, height: h });
/** L'image cadrée comme la vidéo la prendra : agrandie pour couvrir, le reste coupé de chaque côté. */
function cadrer(image, l, h) {
  const toile = toileDe(l, h),
    c = toile.getContext('2d', { willReadFrequently: true }),
    il = image.naturalWidth || image.width,
    ih = image.naturalHeight || image.height,
    k = Math.max(l / il, h / ih);
  c.drawImage(image, (l - il * k) / 2, (h - ih * k) / 2, il * k, ih * k);
  return { toile, c };
}

/** Le décor. `perdu()` : la carte graphique l'a repris. Rend null quand ce navigateur ne sait pas dessiner en 3D. */
export function creerDecor({ perdu = () => {} } = {}) {
  const toile = toileDe(8, 8);
  let gl = null;
  try {
    gl = toile.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  } catch {}
  if (!gl) return null;
  const partie = (genre, source) => {
    const s = gl.createShader(genre);
    gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + source);
    gl.compileShader(s);
    return s;
  };
  const programme = (sommet, fragment) => {
    const p = gl.createProgram();
    gl.attachShader(p, partie(gl.VERTEX_SHADER, sommet));
    gl.attachShader(p, partie(gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(p, 0, 'p');
    gl.bindAttribLocation(p, 1, 'q');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Plateau : ' + gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(p, i);
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  };
  const forme = (donnees, indices) => {
    const objet = gl.createVertexArray();
    gl.bindVertexArray(objet);
    const points = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, points);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(donnees), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    const ordre = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ordre);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { objet, n: indices.length, jeter: () => (gl.deleteVertexArray(objet), gl.deleteBuffer(points), gl.deleteBuffer(ordre)) };
  };
  const texture = source => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  };
  const P = { image: programme(SOMMET, IMAGE), sol: programme(SOMMET, SOL), buste: programme(PLEIN, BUSTE) },
    ecran = forme([-1, -1, 0, 0, 0, 3, -1, 0, 0, 0, -1, 3, 0, 0, 0], [0, 1, 2]);
  let relief = null,
    ferme = false;
  toile.addEventListener('webglcontextlost', evenement => {
    evenement.preventDefault();
    if (!ferme) perdu();
  });

  function vider() {
    if (!relief) return;
    for (const f of [relief.devant, relief.fond, relief.sol]) f.jeter();
    for (const t of [relief.image, relief.flou]) gl.deleteTexture(t);
    relief = null;
  }
  /**
   * `{ image, info, depths }` (le relief du guide), `{ image, format }` (un panneau debout), ou null (le buste).
   * Une grille : un point tous les quelques pixels, sur son rayon depuis l'image de début.
   */
  function poser(donnee) {
    vider();
    if (!donnee?.image) return;
    const { info, depths, image } = donnee,
      large = info?.width ?? donnee.format.width,
      haut = info?.height ?? donnee.format.height,
      tanY = Math.tan(((info?.fov ?? donnee.champ) * Math.PI) / 360),
      tanX = (tanY * large) / haut,
      prof = (x, y) => {
        if (!depths) return 1;
        const z = depths[Math.min(haut - 1, y) * large + Math.min(large - 1, x)] / info.distance;
        return z > 0 ? Math.max(0.05, z) : LOIN;
      };
    const pas = Math.max(1, large / COLONNES),
      cols = Math.floor((large - 1) / pas) + 1,
      rangs = Math.floor((haut - 1) / pas) + 1,
      points = new Float32Array(cols * rangs * 5),
      z = new Float32Array(cols * rangs),
      indices = [];
    for (let j = 0; j < rangs; j++)
      for (let i = 0; i < cols; i++) {
        // (Les deux bords compris : l'image va jusqu'à son bord.)
        const a = i / (cols - 1),
          b = j / (rangs - 1),
          k = j * cols + i;
        z[k] = prof(Math.round(a * (large - 1)), Math.round(b * (haut - 1)));
        points.set([(a * 2 - 1) * tanX, (1 - b * 2) * tanY, z[k], a, b], k * 5);
      }
    for (let j = 0; j < rangs - 1; j++)
      for (let i = 0; i < cols - 1; i++) {
        const a = j * cols + i,
          coins = [a, a + 1, a + cols, a + cols + 1],
          zs = coins.map(k => z[k]),
          pres = Math.min(...zs);
        if (Math.max(...zs) / pres > SAUT && pres < LOIN * 0.9) continue;
        indices.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
      }
    // Le fond : une petite grille, qui dépasse de l'image d'une largeur de chaque côté.
    const fl = 96,
      fh = Math.max(8, Math.round((fl * haut) / large)),
      petit = cadrer(image, fl, fh).c.getImageData(0, 0, fl, fh).data,
      teintes = new Float32Array(fl * fh * 3),
      fz = new Float32Array(fl * fh);
    for (let k = 0; k < fl * fh; k++) {
      for (let c = 0; c < 3; c++) teintes[k * 3 + c] = petit[k * 4 + c];
      fz[k] = prof(Math.round((((k % fl) + 0.5) / fl) * large), Math.round(((Math.floor(k / fl) + 0.5) / fh) * haut));
    }
    const dos = derriere(fz, teintes, fl, fh),
      flou = toileDe(fl, fh),
      fc = flou.getContext('2d'),
      pixels = fc.createImageData(fl, fh);
    for (let k = 0; k < fl * fh; k++) pixels.data.set([dos.couleurs[k * 3], dos.couleurs[k * 3 + 1], dos.couleurs[k * 3 + 2], 255], k * 4);
    fc.putImageData(pixels, 0, 0);
    const marge = depths ? Math.round(fl * 0.6) : 0,
      gl_ = fl + 2 * marge,
      gh = fh + 2 * marge,
      fp = new Float32Array(gl_ * gh * 5),
      fi = [];
    for (let j = 0; j < gh; j++)
      for (let i = 0; i < gl_; i++) {
        const x = i - marge,
          y = j - marge,
          a = x / (fl - 1),
          b = y / (fh - 1),
          ici = Math.min(fh - 1, Math.max(0, y)) * fl + Math.min(fl - 1, Math.max(0, x));
        fp.set([(a * 2 - 1) * tanX, (1 - b * 2) * tanY, dos.z[ici] * 1.01, a, b], (j * gl_ + i) * 5);
        if (i < gl_ - 1 && j < gh - 1) {
          const k = j * gl_ + i;
          fi.push(k, k + gl_, k + 1, k + 1, k + gl_, k + gl_ + 1);
        }
      }
    const sol = depths ? solDe(donnee) : -tanY,
      net = cadrer(image, Math.min(1280, Math.round(large)), Math.min(Math.round((1280 * haut) / large), Math.round(haut))).toile;
    relief = {
      sol: { ...plancher(sol), y: sol },
      image: texture(net),
      flou: texture(flou),
      devant: forme(points, indices),
      fond: forme(fp, fi),
      tan: [tanX, tanY],
      panneau: !depths,
    };
  }
  const plancher = y => forme([[-6, 3], [6, 3], [6, -7], [-6, -7]].flatMap(([x, z]) => [x, y, z, 0, 0]), [0, 1, 2, 0, 2, 3]);

  /** Dessine `vue` ({ o, d, r, u }) avec l'optique `K` (x, y), en `l` × `h`. `retour` : ce que la caméra voit. */
  function dessiner(vue, K, l, h, retour) {
    if (gl.isContextLost()) return false;
    if (toile.width < l || toile.height < h) {
      toile.width = Math.max(toile.width, l);
      toile.height = Math.max(toile.height, h);
    }
    gl.viewport(0, 0, l, h);
    gl.clearColor(...(retour ? [0.02, 0.022, 0.026, 1] : [0, 0, 0, 0]));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const avec = ({ p, u }) => {
      gl.useProgram(p);
      for (const n of ['o', 'r', 'u', 'd']) if (u[n]) gl.uniform3fv(u[n], vue[n]);
      gl.uniform3f(u.K, K[0], K[1], 0);
      return u;
    };
    const peindre = f => {
      gl.bindVertexArray(f.objet);
      gl.drawElements(gl.TRIANGLES, f.n, gl.UNSIGNED_INT, 0);
    };
    // (Sans relief, une image vue de profil ou de dos n'est qu'un trait, ou se lit à l'envers : le buste dit l'angle.)
    if (!relief || (retour && relief.panneau && vue.d[2] > -0.45)) {
      gl.disable(gl.DEPTH_TEST);
      const u = avec(P.buste);
      gl.uniform2f(u.R, l, h);
      gl.uniform1f(u.mon, retour ? 1 : 0);
      gl.uniform1f(u.sol, SOL_BUSTE);
      peindre(ecran);
      return true;
    }
    const lier = (u, t) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.uniform1i(u.I, 0);
    };
    if (!retour) {
      gl.disable(gl.DEPTH_TEST);
      const u = avec(P.sol);
      gl.uniform1f(u.tasse, 0);
      gl.uniform1f(u.droit, 1);
      gl.uniform2f(u.T, ...relief.tan);
      lier(u, relief.flou);
      peindre(relief.sol);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    const u = avec(P.image);
    gl.uniform1f(u.tasse, retour ? 0 : 1);
    gl.uniform1f(u.droit, 0);
    gl.uniform1f(u.fond, 1);
    lier(u, relief.flou);
    peindre(relief.fond);
    gl.uniform1f(u.fond, 0);
    lier(u, relief.image);
    peindre(relief.devant);
    return true;
  }
  return {
    poser,
    dessiner,
    get sol() {
      return relief ? relief.sol.y : SOL_BUSTE;
    },
    get nu() {
      return !relief;
    },
    /** Recopie la dernière vue dessinée. */
    verser: (c, l, h) => c.drawImage(toile, 0, toile.height - h, l, h, 0, 0, l, h),
    fermer() {
      ferme = true;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
