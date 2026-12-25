/**
 * Ce que les dessins de la carte graphique partagent (vif.mjs, eclipse.mjs, essence.mjs) : les couleurs du métal, le
 * bruit, et un seul triangle qui couvre la toile.
 */
// Titane anodisé, essence sur l'eau : bleus, violets, magentas, verts d'eau, des creux presque noirs. Ni or, ni ambre.
const COULEURS = [
  [0, '#0a1030'], [0.08, '#1b2f9e'], [0.16, '#3f4be8'], [0.25, '#7a3df0'], [0.33, '#c13be0'], [0.4, '#ee6cc4'],
  [0.45, '#f3b8dc'], [0.51, '#5a2a5e'], [0.57, '#08161c'], [0.65, '#0c5f66'], [0.73, '#1fc0a6'], [0.79, '#a6f0d6'],
  [0.85, '#2fa6e6'], [0.92, '#2446c8'], [1, '#0a1030'],
];

/** La rampe : 512 couleurs, passées dans l'espace OKLab pour ne pas ternir entre deux teintes ; en racine carrée. */
export function rampe() {
  const lineaire = hex =>
    [1, 3, 5].map(i => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
  const versOk = c => {
    const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2]),
      m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2]),
      s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2]);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const deOk = o => {
    const l = (o[0] + 0.3963377774 * o[1] + 0.2158037573 * o[2]) ** 3,
      m = (o[0] - 0.1055613458 * o[1] - 0.0638541728 * o[2]) ** 3,
      s = (o[0] - 0.0894841775 * o[1] - 1.291485548 * o[2]) ** 3;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  };
  const points = COULEURS.map(([, hex]) => versOk(lineaire(hex))),
    donnees = new Uint8Array(512 * 4);
  for (let i = 0; i < 512; i++) {
    const t = i / 511;
    let k = 0;
    while (k < COULEURS.length - 2 && t > COULEURS[k + 1][0]) k++;
    let u = (t - COULEURS[k][0]) / (COULEURS[k + 1][0] - COULEURS[k][0]);
    u = u * u * (3 - 2 * u);
    const couleur = deOk([0, 1, 2].map(j => points[k][j] * (1 - u) + points[k + 1][j] * u));
    for (let j = 0; j < 3; j++) donnees[i * 4 + j] = Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, couleur[j]))));
    donnees[i * 4 + 3] = 255;
  }
  return donnees;
}

/** Le bruit commun aux dessins. */
export const BRUIT = `vec3 h(vec3 p){p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6)));return -1.+2.*fract(sin(p)*43758.5453);}
float n(vec3 p){vec3 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(mix(dot(h(i),f),dot(h(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),mix(dot(h(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(h(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
mix(mix(dot(h(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(h(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),mix(dot(h(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(h(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z);}
float b(vec3 p){return n(p)*.62+n(p*2.03+7.1)*.27;}`;

/**
 * Prépare `toile` : le dessin `fragment`, son triangle, la rampe. `suite` reçoit { gl, programme, u } (u : l'adresse de
 * chaque valeur de `noms`), ou null quand la carte graphique ne le peut pas : à l'appelant de montrer son image fixe.
 *
 * La première fois sur un ordinateur, la carte met un quart de seconde ou plus à traduire un dessin (elle le garde
 * ensuite). La page ne l'attend pas : elle demande plus tard si c'est fini. `suite` vient tout de suite quand le
 * navigateur ne sait pas le dire.
 */
export function preparer(toile, fragment, noms, options, suite, vue = globalThis) {
  let gl = null;
  try {
    // Sans carte graphique utilisable, le navigateur ferait tout calculer au processeur : autant dire non.
    gl = toile.getContext('webgl', { antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true, ...options });
  } catch {
    // Refusé : comme s'il n'existait pas.
  }
  if (!gl || gl.isContextLost()) return void suite(null);
  ajouter(gl, fragment, noms, prete => suite(prete && garnir(prete)), vue);
}
/**
 * Un dessin de plus dans un contexte déjà préparé, avec le même triangle et la même rampe : il se choisit par
 * `gl.useProgram(programme)`. `suite` comme dans `preparer`.
 */
export function ajouter(gl, fragment, noms, suite, vue = globalThis) {
  const morceau = (genre, source) => {
    const objet = gl.createShader(genre);
    gl.shaderSource(objet, source);
    gl.compileShader(objet);
    return objet;
  };
  const programme = gl.createProgram();
  gl.attachShader(programme, morceau(gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'));
  gl.attachShader(programme, morceau(gl.FRAGMENT_SHADER, fragment));
  gl.bindAttribLocation(programme, 0, 'a');
  gl.linkProgram(programme);
  const fini = gl.getExtension('KHR_parallel_shader_compile')?.COMPLETION_STATUS_KHR;
  // Chaque question attend la carte si elle travaille encore : on la pose peu, de moins en moins souvent.
  const demander = delai => vue.setTimeout(() => (gl.isContextLost() || gl.getProgramParameter(programme, fini) ? conclure() : demander(delai * 2)), delai);
  const conclure = () =>
    suite(
      !gl.isContextLost() && gl.getProgramParameter(programme, gl.LINK_STATUS)
        ? { gl, programme, u: Object.fromEntries(noms.map(nom => [nom, gl.getUniformLocation(programme, nom)])) }
        : null,
    );
  if (fini) demander(100);
  else conclure();
}
/** Le triangle et la rampe, une fois par contexte. */
function garnir(prete) {
  const { gl, programme } = prete;
  gl.useProgram(programme);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rampe());
  for (const bord of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, bord, gl.CLAMP_TO_EDGE);
  for (const filtre of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filtre, gl.LINEAR);
  return prete;
}
