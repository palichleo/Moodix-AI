/**
 * (0.6.528) Objets 3D, lot 3: the viewer of an object in the window of its take (capture 2a of objets-3d-30-11).
 * Written for Axolithe (from the viewer of the mock-up, outil/visionneur.js): WebGL 2, no library. It reads the GLB
 * TRELLIS gives (runner/objects/glb.py: one mesh, POSITION, NORMAL, COLOR_0, indices) and shows it lit.
 * Dragged: it turns; the wheel: nearer or further; a double click: back to where it started. It draws only when
 * something changes: nothing turns by itself, nothing blinks.
 * (0.6.576) Or the GLB with a texture: TEXCOORD_0 and the image of its material.
 * (0.6.578) Read in the image itself, never in its smaller versions (mipmaps): each triangle has a cell of a few
 * texels of its own (runner/objects/texture.py), and a smaller version mixes it with the cells beside it, the colours
 * of other places of the object (white dots on a dark shirt, dark lines on a neck: his takes of 2/12). And with the
 * precision of a computer's card (highp): the place in the image, in mediump, can fall a texel away. For the viewer
 * of 3D only.
 * (0.6.580) Lit on the side of the surface the camera sees, read from its normal, not from the way its triangle
 * turns: the reduction of a mesh folds a few small triangles over (runner/objects/reduce.py), and lit as the inside
 * of the object they were dark dots on a shirt (his take of 2/12, measured on his card).
 */
const VERTEX = `#version 300 es
in vec3 p; in vec3 n; in vec4 c; in vec2 t;
uniform mat4 mvp; uniform mat4 mv; uniform mat3 nm;
out vec3 vn; out vec3 vc; out vec2 vt; out vec3 vp;
void main() {
  gl_Position = mvp * vec4(p, 1.0); vn = nm * n; vc = c.rgb; vt = t; vp = (mv * vec4(p, 1.0)).xyz;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vn; in vec3 vc; in vec2 vt; in vec3 vp; out vec4 o;
uniform sampler2D tex; uniform bool textured;
void main() {
  vec3 N = normalize(vn);
  if (dot(N, vp) > 0.0) N = -N;
  vec3 key = normalize(vec3(-0.45, 0.7, 0.55)), back = normalize(vec3(0.6, 0.2, -0.4));
  float l = 0.5 + 0.62 * max(dot(N, key), 0.0) + 0.22 * max(dot(N, back), 0.0) + 0.08 * N.y;
  vec3 colour = textured ? texture(tex, vt).rgb : vc;
  o = vec4(colour * l, 1.0);
}`;
const TYPES = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const JSON_CHUNK = 0x4e4f534a,
  BIN_CHUNK = 0x004e4942;

/**
 * The mesh of a GLB (an ArrayBuffer): `{ positions, normals, colours, uvs, image, indices, min, max }`, each an array
 * over the bytes (nothing copied); `image`: the bytes and the type of the picture of its texture, or null. Thrown
 * when it is not a GLB of one mesh of triangles with its positions and indices.
 */
export function readGlb(bytes) {
  const view = new DataView(bytes);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('Ce fichier n’est pas un GLB.');
  // (0.6.555) A file cut short or whose parts go beyond its bytes: said in a few words, never the browser's own
  // (« Invalid typed array length: 9 », relecture du 1/12).
  try {
    return meshOf(bytes, view);
  } catch (error) {
    if (error?.message === NO_OBJECT) throw error;
    throw new Error(DAMAGED);
  }
}
/** (0.6.555) What the window says of a GLB it cannot read. */
export const DAMAGED = 'Ce fichier est abîmé.';
const NO_OBJECT = 'Ce GLB n’a pas d’objet à montrer.';
function meshOf(bytes, view) {
  let at = 12,
    gltf = null,
    binary = -1;
  while (at + 8 <= bytes.byteLength) {
    const length = view.getUint32(at, true),
      kind = view.getUint32(at + 4, true);
    if (kind === JSON_CHUNK) gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, at + 8, length)));
    if (kind === BIN_CHUNK) binary = at + 8;
    at += 8 + length;
  }
  const primitive = gltf?.meshes?.[0]?.primitives?.[0];
  if (!primitive || binary < 0 || primitive.indices === undefined || primitive.attributes?.POSITION === undefined)
    throw new Error(NO_OBJECT);
  const read = index => {
    const accessor = gltf.accessors[index],
      part = gltf.bufferViews[accessor.bufferView],
      Type = TYPES[accessor.componentType],
      start = binary + (part.byteOffset || 0) + (accessor.byteOffset || 0);
    return { accessor, data: new Type(bytes, start, accessor.count * WIDTHS[accessor.type]) };
  };
  const { attributes } = primitive,
    positions = read(attributes.POSITION),
    indices = read(primitive.indices);
  // (0.6.576) The picture of the texture of its material, when it has one.
  const source = gltf.textures?.[gltf.materials?.[primitive.material]?.pbrMetallicRoughness?.baseColorTexture?.index]
      ?.source,
    picture = gltf.images?.[source],
    place = picture ? gltf.bufferViews[picture.bufferView] : null,
    uvs = attributes.TEXCOORD_0 !== undefined && place ? read(attributes.TEXCOORD_0) : null;
  return {
    positions: positions.data,
    normals: attributes.NORMAL !== undefined ? read(attributes.NORMAL).data : null,
    colours: attributes.COLOR_0 !== undefined ? read(attributes.COLOR_0).data : null,
    uvs: uvs
      ? { data: uvs.data, type: uvs.accessor.componentType, normalized: Boolean(uvs.accessor.normalized) }
      : null,
    image: uvs
      ? { bytes: new Uint8Array(bytes, binary + (place.byteOffset || 0), place.byteLength), type: picture.mimeType }
      : null,
    indices: indices.data,
    min: positions.accessor.min ?? [-1, -1, -1],
    max: positions.accessor.max ?? [1, 1, 1],
  };
}

const multiply = (a, b) => {
  const out = new Float32Array(16);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + j] * b[i * 4 + k];
      out[i * 4 + j] = sum;
    }
  return out;
};
const perspective = (fov, aspect, near, far) => {
  const f = 1 / Math.tan(fov / 2),
    out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
};
const turnY = t => {
  const c = Math.cos(t),
    s = Math.sin(t);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
};
const turnX = t => {
  const c = Math.cos(t),
    s = Math.sin(t);
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
};
const move = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
/** Where the view starts (degrees): from three quarters, a little above, as the picture of the take. */
export const START = { yaw: 35, pitch: 18 };
/** How a drag and the wheel change the view (pure: tests/objects-3d-window.mjs). */
export function turned(view, dx, dy) {
  return { ...view, yaw: view.yaw + dx * 0.01, pitch: Math.max(-1.45, Math.min(1.45, view.pitch + dy * 0.01)) };
}
export function wheeled(view, deltaY) {
  return { ...view, distance: Math.max(0.45, Math.min(2.5, view.distance * Math.exp(deltaY * 0.001))) };
}

/**
 * Shows the object of `url` (its GLB) in `host`, in a canvas of its size. Resolves `{ canvas, view(), turn(dx, dy),
 * close() }`; refused when the browser has no WebGL 2 or the file is no object (the window then shows its picture).
 * `signal`: given up when it aborts (the window closed or another take shown meanwhile).
 */
export async function mountViewer(host, url, { signal, fetcher = globalThis.fetch } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'object-viewer';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Objet 3D : glisser pour le tourner, molette pour la distance');
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('Ce navigateur ne sait pas montrer un objet 3D.');
  // (0.6.555) Its context let go when it shows nothing (the file refused, unreadable, a shader refused, given up):
  // takes gone through with ‹ › kept one each, and the browser loses some beyond sixteen (relecture du 1/12).
  try {
    return await drawn(canvas, gl, host, url, { signal, fetcher });
  } catch (error) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw error;
  }
}
async function drawn(canvas, gl, host, url, { signal, fetcher }) {
  const response = await fetcher(url, { signal });
  if (!response.ok) throw new Error('Objet indisponible.');
  const mesh = readGlb(await response.arrayBuffer());
  signal?.throwIfAborted?.();
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'WebGL');
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  const buffers = [];
  const attribute = (name, data, size, type, normalized) => {
    const buffer = gl.createBuffer(),
      place = gl.getAttribLocation(program, name);
    buffers.push(buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, size, type, normalized, 0, 0);
  };
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  attribute('p', mesh.positions, 3, gl.FLOAT, false);
  if (mesh.normals) attribute('n', mesh.normals, 3, gl.FLOAT, false);
  else gl.vertexAttrib3f(gl.getAttribLocation(program, 'n'), 0, 1, 0);
  if (mesh.colours) attribute('c', mesh.colours, 4, gl.UNSIGNED_BYTE, true);
  else gl.vertexAttrib4f(gl.getAttribLocation(program, 'c'), 0.8, 0.8, 0.8, 1);
  // (0.6.576) Its texture: the picture read by the browser. (0.6.578) Without its smaller versions (see above).
  let picture = null;
  if (mesh.uvs && mesh.image) {
    const bitmap = await createImageBitmap(new Blob([mesh.image.bytes], { type: mesh.image.type || 'image/jpeg' }));
    signal?.throwIfAborted?.();
    attribute('t', mesh.uvs.data, 2, mesh.uvs.type, mesh.uvs.normalized);
    picture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bitmap);
    bitmap.close?.();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  } else gl.vertexAttrib2f(gl.getAttribLocation(program, 't'), 0, 0);
  gl.uniform1i(gl.getUniformLocation(program, 'tex'), 0);
  gl.uniform1i(gl.getUniformLocation(program, 'textured'), picture ? 1 : 0);
  const elements = gl.createBuffer();
  buffers.push(elements);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  const wide = mesh.indices instanceof Uint32Array,
    kind = wide ? gl.UNSIGNED_INT : mesh.indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE,
    count = mesh.indices.length,
    centre = [0, 1, 2].map(k => (mesh.min[k] + mesh.max[k]) / 2),
    radius = Math.hypot(...[0, 1, 2].map(k => mesh.max[k] - mesh.min[k])) / 2 || 1,
    mvp = gl.getUniformLocation(program, 'mvp'),
    mv = gl.getUniformLocation(program, 'mv'),
    nm = gl.getUniformLocation(program, 'nm'),
    first = { yaw: (START.yaw * Math.PI) / 180, pitch: (START.pitch * Math.PI) / 180, distance: 1 };
  let view = { ...first },
    closed = false;
  function draw() {
    if (closed) return;
    const ratio = globalThis.devicePixelRatio || 1,
      width = Math.max(1, Math.round(host.clientWidth * ratio)),
      height = Math.max(1, Math.round(host.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const fov = (28 * Math.PI) / 180,
      aspect = width / height,
      // Far enough for the object to fit in the smaller side.
      distance = (radius / Math.sin(fov / 2)) * (aspect < 1 ? 1 / aspect : 1) * 0.92 * view.distance,
      model = multiply(turnX(view.pitch), multiply(turnY(-view.yaw), move(-centre[0], -centre[1], -centre[2]))),
      seen = multiply(move(0, 0, -distance), model);
    gl.uniformMatrix4fv(mvp, false, multiply(perspective(fov, aspect, distance / 20, distance * 4), seen));
    gl.uniformMatrix4fv(mv, false, seen);
    const turning = [0, 1, 2, 4, 5, 6, 8, 9, 10].map(k => seen[k]);
    gl.uniformMatrix3fv(nm, false, new Float32Array(turning));
    gl.drawElements(gl.TRIANGLES, count, kind, 0);
  }
  const turn = (dx, dy) => {
    view = turned(view, dx, dy);
    draw();
  };
  let held = null;
  canvas.addEventListener('pointerdown', event => {
    held = [event.clientX, event.clientY];
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!held) return;
    turn(event.clientX - held[0], event.clientY - held[1]);
    held = [event.clientX, event.clientY];
  });
  for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => (held = null));
  canvas.addEventListener(
    'wheel',
    event => {
      event.preventDefault();
      view = wheeled(view, event.deltaY);
      draw();
    },
    { passive: false },
  );
  canvas.addEventListener('dblclick', () => {
    view = { ...first };
    draw();
  });
  // Turned by the keys too: ← → ↑ ↓ (its focus is its own, the arrows of the window move between takes).
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    turn(...step);
  });
  host.append(canvas);
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
  watch?.observe(host);
  draw();
  // (0.6.600) « Tourner tout seul », under the screen of the Studio: a slow turn round it, until it is pressed again
  // (or the object is let go). The pointer, the wheel and the keys still turn it meanwhile.
  let spinning = 0;
  const spinOn = () => {
    if (!spinning || closed) return;
    view = { ...view, yaw: view.yaw + 0.006 };
    draw();
    spinning = globalThis.requestAnimationFrame?.(spinOn) ?? 0;
  };
  return {
    canvas,
    view: () => ({ ...view }),
    turn,
    /** (0.6.600) « Recentrer la vue »: as it was first shown, as a double click on it does. */
    home() {
      view = { ...first };
      draw();
    },
    /** (0.6.600) Turning by itself (true) or still (false); whether it turns, without an argument. */
    spin(on = null) {
      if (on === null) return Boolean(spinning);
      if (on && !spinning && !closed) spinning = globalThis.requestAnimationFrame?.(spinOn) ?? 0;
      else if (!on && spinning) {
        globalThis.cancelAnimationFrame?.(spinning);
        spinning = 0;
      }
      return Boolean(spinning);
    },
    close() {
      if (closed) return;
      closed = true;
      if (spinning) globalThis.cancelAnimationFrame?.(spinning);
      spinning = 0;
      watch?.disconnect();
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      if (picture) gl.deleteTexture(picture);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    },
  };
}
