/**
 * Étape 8 : la caméra. La ligne du Studio et son plateau, pour une vidéo, une image et une prise à refaire.
 * L'image est celle de la maquette ; son relief, ici, est un sol et un sujet dessinés à la main (aucun modèle chargé).
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const MAQUETTE =
    process.env.AXOLITHE_MAQUETTE ||
    'F:/Programmation/local-UI/claude_design/maquette-toute-l-interface/maquette-toute-l-interface/page/index.html',
  VOIT = '.plateau-toile';

/** Le Studio en `mode`, avec le modèle `famille` donné comme prêt, et l'image de la maquette posée dans la case `case_`. */
async function studio(a, { mode = 'Vidéo', famille = 'ltx25', case_ = 'start_image-0', prise = false } = {}) {
  const image = (await readFile(join(dirname(MAQUETTE), 'images', 'p-aurore.webp'))).toString('base64');
  // Les modèles comme s'ils étaient là : la page les a déjà lus, elle les relit.
  const lu = await a.js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
    return (await fetch('/api/studio', { headers: { Authorization: 'Bearer ' + token } })).json(); })()`);
  for (const liste of Object.values(lu.tools ?? {})) for (const modele of liste) delete modele.unavailable, delete modele.missing;
  await a.remplacer('/api/studio', { ...lu, enabled: true });
  if (prise) {
    const faite = { id: 'essai-prise', conversationId: 'essai', mediaType: 'video', prompt: 'Le faisceau tourne lentement.', createdAt: '2026-12-22T10:00:00.000Z',
        workflowName: 'LTX 2.5', provider: 'native', parameters: { pipeline: 'ltx25', width: 1344, height: 768, frames: 145, fps: 24, seed: 7 },
        outputs: [{ take: 5, width: 1344, height: 768, originalUrl: '/essai.mp4', thumbUrl: 'data:image/webp;base64,' + image }] },
      reponse = { runs: [faite], nextTake: 6 };
    await a.remplacer('gallery/', reponse);
  }
  await a.js(`void setTimeout(() => location.reload(), 0)`);
  await a.pause(1200);
  await a.attendre(`document.body?.dataset.view && document.documentElement.dataset.fond`, 15000);
  await a.js(`(() => {
    const vrai = globalThis.fetch, L = 768, H = 448, json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
    // Un sol à hauteur d'homme, un fond à 14 m, un sujet debout à 4 m.
    const relief = () => { const d = new Float32Array(L * H); for (let y = 0; y < H; y++) for (let x = 0; x < L; x++) {
      const bas = (y - H * 0.62) / H; let p = bas > 0 ? Math.min(14, 0.72 / bas) : 14;
      if (Math.abs(x - L * 0.17) < 24 + Math.max(0, y - H * 0.58) * 1.1 && y > H * 0.28 && y < H * 0.8) p = Math.min(p, 4);
      d[y * L + x] = p; } return d; };
    globalThis.fetch = async (quoi, options) => {
      const ou = new URL(quoi.url ?? quoi, location.href).pathname;
      if (ou === '/api/studio/maquette') return json({ lora: '', depth: '' });
      if (ou === '/api/studio/scene') return json({ key: 'essai', width: L, height: H, info: { width: L, height: H, fov: 39.341, distance: 4, subject: [0, 0, -4], far: 48 } });
      if (ou === '/api/studio/scene/essai') return new Response(relief().buffer);
      return vrai(quoi, options);
    };
  })()`);
  await a.js(`document.getElementById('studio-open').click()`);
  await a.attendre(`document.querySelector('#studio-kinds .kind-tab[aria-label="${mode}"]')`);
  await a.js(`document.querySelector('#studio-kinds .kind-tab[aria-label="${mode}"]').click()`);
  await a.pause(500);
  const mis = await a.js(`(async () => {
    const choix = document.querySelector('#studio-view .studio-model-pick'),
      sorte = [...(choix?.options ?? [])].find(o => ${JSON.stringify(famille)} === o.textContent.trim());
    if (!sorte) return 'modèles : ' + [...(choix?.options ?? [])].map(o => o.textContent.trim()).join(', ');
    choix.value = sorte.value; choix.onchange();
    await new Promise(r => setTimeout(r, 300));
    ${case_ ? `const la = document.querySelector('#studio-view .studio-slot[data-slot="${case_}"]');
    if (!la) return 'cases : ' + [...document.querySelectorAll('#studio-view .studio-slot')].map(e => e.dataset.slot).join(', ');
    const donne = new DataTransfer(), octets = Uint8Array.from(atob(${JSON.stringify(image)}), c => c.charCodeAt(0));
    donne.items.add(new File([octets], 'phare.webp', { type: 'image/webp' }));
    la.dispatchEvent(new DragEvent('drop', { dataTransfer: donne, bubbles: true, cancelable: true }));` : ''}
    return ''; })()`);
  if (mis) throw new Error(mis);
  if (case_) await a.attendre(`document.querySelector('#studio-view .studio-slot[data-slot="${case_}"].is-filled')`, 8000);
  await a.pause(300);
}
/** Le plateau ouvert par sa ligne, ses images lues. */
async function ouvrir(a) {
  await a.clic('#studio-view .camera-block-open');
  await a.attendre(`document.querySelector('${VOIT}')`);
  await a.pause(900);
}
const facon = (a, nom) => a.clic(`.plateau [data-id="${nom}"]`);
/** Les flèches du clavier : `combien` pas dans ce sens. */
const pousser = async (a, touche, combien) => {
  await a.js(`document.querySelector('${VOIT}').focus()`);
  for (let i = 0; i < combien; i++) await a.touche(touche);
};
const verifier = async (a, code, quoi) => {
  if (!(await a.js(code))) throw new Error(quoi + ' ; à l’écran : ' + (await a.js(`document.querySelector('.plateau-nom')?.textContent + ' / ' + document.querySelector('.camera-block-name')?.textContent`)));
};

const video = async a => (await studio(a, { famille: 'LTX 2.5' }), ouvrir(a));

export default {
  'l-camera': async a => {
    await video(a);
    await facon(a, 'tour');
    await pousser(a, 'ArrowRight', 6);
    // (Sans 3D, « Autour » est éteint et dit pourquoi : la caméra reste sur ses rails, et la ligne le dit.)
    const mouvement = (await a.js(`document.querySelector('.plateau [data-id="tour"]').getAttribute('aria-disabled')`)) === 'true' ? 'Travelling latéral droit' : 'Orbite droite';
    await verifier(a, `document.querySelector('.camera-block-name').textContent.startsWith('${mouvement}') && document.querySelector('.plateau-nom').textContent.startsWith('${mouvement}')`, 'la ligne ne dit pas le mouvement réglé');
  },
  'l-angle': async a => {
    await studio(a, { mode: 'Image', famille: 'Qwen-Image-Edit', case_: 'source-0' });
    await ouvrir(a);
    await pousser(a, 'ArrowRight', 1);
  },
  'camera-1-plan-fixe-les-fleches': async a => {
    await video(a);
    await a.survol(VOIT);
  },
  'camera-2-sur-rails-on-tire': async a => {
    await video(a);
    await pousser(a, 'ArrowRight', 6);
  },
  'camera-3-sur-pied': async a => {
    await video(a);
    await facon(a, 'pied');
    await pousser(a, 'ArrowLeft', 4);
  },
  'camera-4-autour': async a => {
    await video(a);
    await facon(a, 'tour');
    await pousser(a, 'ArrowRight', 6);
  },
  'camera-5-un-modele-sans-relief': async a => {
    await studio(a, { famille: 'Wan 2.2' });
    await ouvrir(a);
  },
  'camera-6-changer-l-angle-d-une-prise': async a => {
    await studio(a, { famille: 'LTX 2.5', case_: '', prise: true });
    await a.attendre(`document.querySelector('.montage-take')`);
    await a.js(`document.querySelector('.montage-take').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1250, clientY: 200 }))`);
    await a.pause(300);
    await a.js(`[...document.querySelectorAll('.studio-take-menu button, .studio-take-menu [role="menuitem"]')].find(e => e.textContent.startsWith('Changer d’angle')).click()`);
    await a.attendre(`document.querySelector('${VOIT}')`);
    await a.pause(700);
  },
};
