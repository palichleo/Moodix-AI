/** Étape 7, le Studio : les prises et la bobine de la maquette, puis chaque situation. */
import { randomUUID } from 'node:crypto';
import { poser } from './prises.mjs';
import { dictee } from './chat.mjs';
import { enCours as tourEnCours } from './fil.mjs';

const PROMPT = {
  Vidéo: 'Plan fixe sur le phare, de nuit. Le faisceau tourne lentement, l’aurore ondule, la mer reste calme. Bruit du ressac au loin. Grain fin de pellicule, aucune coupe.',
  Image: 'Le phare tout petit sous une immense aurore. Longue pose, ciel vert et violet, horizon très bas, grain fin de pellicule.',
  Son: 'Un ressac régulier, avec un peu de vent dans les haubans.',
};

/** Le Studio en `mode`, tous les modèles présents, les douze prises et la bobine « Le gardien du phare ». */
export async function studio(a, { mode = 'Vidéo', famille = '', prompt = PROMPT[mode], file = null } = {}) {
  const { conversation, ids } = await poser(a),
    source = numero => ({ conversationId: conversation, runId: ids[numero], output: 0 }),
    catalogue = await a.poster('/api/essai/studio', {}),
    film = {
      schemaVersion: 1, id: randomUUID(), name: 'Le gardien du phare', format: '16:9', width: 1344, height: 768, fps: 24,
      plans: [
        { id: randomUUID(), source: source(2), kind: 'image', to: 8 },
        { id: randomUUID(), source: source(5), kind: 'video', from: 0, to: 1.4 },
        { id: randomUUID(), kind: 'video', from: 0, to: 5, todo: { prompt: 'La lampe s’allume derrière la vitre' }, photos: { start: source(8) } },
        { id: randomUUID(), kind: 'video', from: 0, to: 5, todo: { prompt: 'La main du gardien sur la rampe' } },
        { id: randomUUID(), source: source(11), kind: 'image', to: 4 },
      ],
      sounds: [
        { id: randomUUID(), source: source(6), track: 'effects', at: 0, from: 0, to: 8, volume: 1 },
        { id: randomUUID(), source: source(6), track: 'music', at: 5, from: 0, to: 8, volume: 0.6 },
      ],
    };
  await a.poster('/api/montages/save', { project: 'inbox', montage: film });
  const lu = await a.js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
    return (await fetch('/api/studio', { headers: { Authorization: 'Bearer ' + token } })).json(); })()`);
  await a.remplacer('/api/studio', { ...lu, ...catalogue, enabled: true });
  await file?.({ conversation, ids, film });
  await a.js(`void setTimeout(() => location.reload(), 0)`);
  await a.pause(1500);
  await a.attendre(`document.body?.dataset.view && document.documentElement.dataset.fond`, 15000);
  await a.js(`document.getElementById('studio-open').click()`);
  await a.attendre(`document.querySelector('#studio-kinds .kind-tab[aria-label="${mode}"]')`);
  await a.js(`document.querySelector('#studio-kinds .kind-tab[aria-label="${mode}"]').click()`);
  await a.pause(900);
  if (prompt)
    await a.js(`(() => { const e = document.getElementById('studio-prompt'); if (!e) return; e.value = ${JSON.stringify(prompt)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.oninput?.({ target: e }); })()`);
  await a.pause(700);
}

/** La bobine repliée, comme dans la maquette pour une image, un son, un objet. */
const replier = async a => {
  await a.js(`document.querySelector('.bord-haut').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await a.pause(700);
};
/** La prise `numero` sur la scène, comme si on l'y glissait. */
const montrer = async (a, numero) => {
  await a.js(`(async () => {
    const tuile = [...document.querySelectorAll('.montage-take')].find(e => e.querySelector('.library-pick')?.getAttribute('aria-label').startsWith('Prise ${numero},')),
      scene = document.querySelector('#studio-view .studio-stage'), donnees = new DataTransfer(), geste = (e, type) => e.dispatchEvent(new DragEvent(type, { dataTransfer: donnees, bubbles: true, cancelable: true }));
    if (!tuile) throw new Error('pas de prise ${numero}');
    geste(tuile, 'dragstart'); geste(scene, 'dragover'); geste(scene, 'drop'); geste(tuile, 'dragend');
  })()`);
  await a.pause(900);
};

/** Une création en cours, `attendent` derrière elle : la file et le travail tels que le serveur les dit. */
const enCours = (a, attendent = []) => async ({ conversation }) => {
  const un = (rang, etat, media, workflowName, prompt) => ({ id: 'file-' + rang, etat, media, workflowName, prompt, conversationId: conversation, projet: 'inbox', origine: 'studio', creeLe: '2026-12-22T10:00:00.000Z', ...(etat === 'encours' ? { jobId: 'travail' } : {}) });
  await a.remplacer('/api/tools/job', { id: 'travail', state: 'running', progress: 'Génération', fraction: 0.46, elapsed: { ms: 41000, running: true } });
  await a.remplacer('/api/file', { pause: false, max: 20, elements: [un(1, 'encours', 'video', 'LTX 2.5', PROMPT.Vidéo), ...attendent.map(([media, modele, prompt], rang) => un(rang + 2, 'attend', media, modele, prompt))] });
};
const scenes = {
  'l-cours': async a => {
    await studio(a, { file: enCours(a) });
  },
  // Un film à la file : son premier plan se crée à son format, un autre que celui du panneau ; rien d'autre à demander.
  'film-en-cours': async a => {
    await studio(a, { mode: 'Image', file: async ({ conversation, film }) => {
      const todos = film.plans.filter(plan => plan.todo);
      await a.remplacer('/api/tools/job', { id: 'travail', state: 'running', progress: 'Génération', fraction: 0.46, elapsed: { ms: 41000, running: true }, proposal: { cadre: { media: 'video', largeur: 1344, hauteur: 768 } } });
      await a.remplacer('/api/file', { pause: false, max: 20, elements: todos.map((plan, rang) => ({ id: 'file-' + rang, etat: rang ? 'attend' : 'encours', media: 'video', workflowName: 'LTX 2.5', prompt: plan.todo.prompt, conversationId: conversation, projet: 'inbox', origine: 'bobine', creeLe: '2026-12-22T10:00:00.000Z', bobine: { projet: 'inbox', id: film.id, plan: plan.id }, ...(rang ? {} : { jobId: 'travail' }) })) });
    } });
    await a.pause(1500);
  },
  'file-deux-en-attente': async a => {
    await studio(a, {
      file: enCours(a, [
        ['image', 'Krea 2', 'Le phare tout petit sous une immense aurore'],
        ['audio', 'Bruitages', 'Un ressac régulier, avec un peu de vent dans les haubans'],
      ]),
    });
  },
  'l-format': async a => {
    await studio(a);
    await montrer(a, 5);
    await a.clic('#studio-view .format-bouton');
    await a.pause(400);
  },
  'format-on-tire-le-coin-en-hauteur': async a => {
    await studio(a);
    await montrer(a, 5);
    await a.clic('#studio-view .format-bouton');
    await a.tirer('.format-coin', '.format-mots .bouton-icone');
    await a.pause(400);
  },
  'l-video': async a => {
    await studio(a);
    await montrer(a, 5);
  },
  'l-image': async a => {
    await studio(a, { mode: 'Image' });
    await replier(a);
    await montrer(a, 12);
  },
  'l-lora': async a => {
    await studio(a, { mode: 'Image' });
    await a.clic('#studio-view .studio-settings-pick');
    await a.pause(400);
  },
  'menu-des-modeles-du-studio': async a => {
    await studio(a);
    await a.clic('#studio-view .modele-bouton');
  },
  'l-plan': async a => {
    await studio(a);
    await a.clic('#bobine-view .montage-piece.is-todo');
    await a.pause(900);
  },
  // Moodix propose une vidéo depuis le Chat, ouverte dans le Studio : tout y est réglé, « Refuser » et « Créer » en couleur.
  'l-propose': async a => {
    await studio(a, { prompt: '' });
    await a.clic('#chat-open');
    await a.pause(600);
    const modele = await a.js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json();
        const { tools } = await (await fetch('/api/studio', { headers: { Authorization: 'Bearer ' + token } })).json();
        const { id, name } = tools.create_video.find(un => un.name === 'LTX 2.5'); return { id, name }; })()`),
      dit = 'Un plan fixe de six secondes : le faisceau tourne, la mer reste calme.',
      { vue, dire } = await tourEnCours(a, [{ role: 'user', content: 'Anime le phare : le faisceau tourne.' }], { ms: 5000, texte: dit, etapes: [{ genre: 'pense', ms: 4000, resume: '' }] }, { titre: 'Le phare, de nuit' }),
      demande = {
        requestId: 'demande-1', approvalToken: 'jeton-1', tool: 'create_video', mediaType: 'video', autoAllow: false,
        workflowId: modele.id, workflowName: modele.name, call: { id: 'appel-1', type: 'function', function: { name: 'create_video', arguments: JSON.stringify({ prompt: PROMPT.Vidéo }) } },
        plan: { prompt: PROMPT.Vidéo, parameters: { prompt: PROMPT.Vidéo, width: 1344, height: 768, frames: 121, fps: 24, seed: 7 }, editable: { prompt: true, parameters: [{ key: 'frames', type: 'integer', value: 121 }, { key: 'width', type: 'integer', value: 1344 }, { key: 'height', type: 'integer', value: 768 }], references: [] }, references: [] },
        cadre: { media: 'video', largeur: 1344, hauteur: 768, secondes: 5.04 }, choix: [{ cle: 'modele', mot: modele.name, liste: [] }],
      };
    await dire({ quoi: 'proposition', demande });
    await dire({ quoi: 'etat', etat: 'attente', tour: { ...vue, etat: 'attente', attente: demande, etape: { genre: 'attend', pour: 'cree', resume: modele.name, reponse: true, ms: 1000 } } });
    await a.pause(1100);
    await a.js(`[...document.querySelectorAll('.demande button')].find(un => un.textContent.trim() === 'Ouvrir dans le Studio').click()`);
    await a.pause(1800);
  },
  'l-serre': async a => {
    await studio(a);
    await montrer(a, 5);
    await a.js(`document.querySelector('.bord-gauche').focus()`);
    for (let n = 0; n < 10; n++) await a.touche('ArrowRight');
    await a.js(`document.querySelector('.bord-haut').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await a.pause(500);
  },
  'duree-1-on-glisse': async a => {
    await studio(a);
    await montrer(a, 5);
    await a.js(`(() => { const e = document.querySelector('.colonne .duree'), b = e.getBoundingClientRect(), g = (t, x) => e.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: b.y + 5 }));
      e.setPointerCapture = () => {}; g('pointerdown', b.x + 10); g('pointermove', b.x + 90); })()`);
    await a.pause(400);
  },
  'menu-de-la-bobine': async a => {
    await studio(a);
    await montrer(a, 5);
    await a.clic('#bobine-view .bobine-titre');
  },
  'menu-d-une-prise-clic-droit': async a => {
    await studio(a);
    await montrer(a, 5);
    await a.clicDroit('#bobine-view .montage-take:nth-child(3) .library-pick');
  },
  'l-son': async a => {
    await studio(a, { mode: 'Son' });
    await replier(a);
    await montrer(a, 6);
  },
  'dictee-dans-le-studio': async a => {
    await dictee(a);
    await studio(a);
    await a.clic('#studio-view .dictation-mic');
    await a.attendre(`document.querySelector('.dictee.dans-studio .voix')`, 8_000);
    await a.pause(1500);
  },
  'l-objet': async a => {
    await studio(a, { mode: 'Objet 3D', prompt: '' });
    await replier(a);
    await montrer(a, 9);
  },
};
// La maquette n'ouvre pas ces gestes par une adresse : l'image ne montre que l'application.
for (const nom of ['format-on-tire-le-coin-en-hauteur', 'menu-des-modeles-du-studio', 'duree-1-on-glisse', 'menu-de-la-bobine', 'menu-d-une-prise-clic-droit', 'dictee-dans-le-studio']) Object.assign(scenes[nom], { seule: true });
export default scenes;
