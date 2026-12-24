/**
 * Parler pendant que des agents travaillent (public/chat/bande.mjs, public/chat/sous-agents.mjs) : leurs lignes au-dessus de la
 * saisie, celle qui demande un accord, et la réponse à part une fois le dernier fini. La page est la vraie ; ce que le serveur dirait
 * de leurs tours est imité sur le fil. Les devis et les montants sont inventés.
 */
import { finie, passage, pensee } from './fil.mjs';

const TITRE = 'Les devis de la toiture',
  NOMS = ['Devis Martin', 'Devis Toiture 44', 'Devis Lebrun'],
  bilan = (ms, lus, ecrits) => ({ ms, lus, ecrits }),
  conversationDe = rang => `aaaaaaaa-0000-4000-8000-00000000000${rang}`,
  rapport = (rang, etat, corps) => `<task id="${conversationDe(rang)}" state="${etat}">\n${corps}\n</task>`;
const agent = (nom, rang) => ({
  appel: { id: `agent-${rang}`, type: 'function', function: { name: 'task', arguments: JSON.stringify({ description: nom, prompt: `Lis ce devis : ${nom}.`, subagent_type: 'explore' }) } },
  resultat: { role: 'tool', tool_call_id: `agent-${rang}`, content: rapport(rang, 'running', 'The user wrote to you while this agent works.') },
  etape: { ms: 200 },
});
const DEBUT = [
  { role: 'user', content: 'Compare mes trois devis de toiture et fais-moi un tableau.' },
  ...passage('', NOMS.map(agent), { avant: [pensee('Trois devis à lire : un agent chacun.', 4)] }),
  { role: 'assistant', content: 'Trois agents lisent vos devis, un chacun. Je vous fais le tableau dès qu’ils ont fini.', etapes: [], bilan: bilan(9_000, 910, 63) },
  { role: 'user', content: 'En attendant, c’est quoi la différence entre HT et TTC ?' },
  { role: 'assistant', content: 'Le prix **HT** est celui de l’artisan, sans la taxe. Le prix **TTC** est ce que vous payez vraiment, taxe comprise.\n\nPour comparer vos devis, je prendrai donc le TTC.', etapes: [], bilan: bilan(3_000, 64, 58) },
];
const FIN = [
  ...DEBUT,
  { role: 'user', internal: true, suite: true, content: NOMS.map((_, rang) => rapport(rang, 'completed', '<task_result>\nLu.\n</task_result>')).join('\n') },
  { role: 'assistant', content: 'Les trois devis sont lus :\n\n| | Martin | Toiture 44 | Lebrun |\n|---|---|---|---|\n| Prix TTC | 8 940 € | 7 615 € | 9 280 € |\n| Surface | 92 m² | 92 m² | 92 m² |\n| Isolation comprise | Oui | **Non** | Oui |\n| Garantie | 10 ans | 10 ans | 10 ans |\n\nToiture 44 est le moins cher, mais sans l’isolation. À travail égal, c’est Martin.', etapes: [], bilan: bilan(11_000, 1_840, 210) },
];

/** Ce que chacun fait. */
const LIT = nom => ({ etape: { genre: 'lit', ms: 0, resume: nom } }),
  FONT = [LIT('devis-martin.pdf'), { etape: { genre: 'cherche', ms: 0, resume: 'isolation' } }, LIT('devis-lebrun.pdf')],
  DEMANDE = { etat: 'attente', etape: { genre: 'attend', accord: true, ms: 0, resume: 'node surfaces.mjs' }, attente: { kind: 'accord', id: 'accord-1', outil: 'shell', genre: 'commande', qui: NOMS[1], detail: 'node surfaces.mjs', raison: 'commande', lieu: 'dedans', toujours: null, unique: false } };

const nommer = a => a.js(`for (const place of document.querySelectorAll('.composer *')) if (!place.children.length && place.textContent.trim() === 'Aucun LLM') place.textContent = 'Qwen 4 35B'`),
  auBout = a => a.js(`(() => { const zone = document.getElementById('chat-area'); zone.scrollTop = zone.scrollHeight; })()`);
/** La conversation ouverte, et chaque agent en fond comme le serveur le dit. */
async function enFond(a, font) {
  await finie(a, DEBUT, TITRE);
  const principale = await a.js(`fetch('/api/bootstrap?brief=1').then(r => r.json()).then(({ token }) => fetch('/api/history', { headers: { Authorization: 'Bearer ' + token } })).then(r => r.json()).then(lu => lu.conversations[0].id)`);
  for (const [rang, plus] of font.entries()) {
    const tour = { id: `tour-${rang}`, conversationId: conversationDe(rang), etat: 'effet', ms: 72_000, attente: null, etapes: [], ...plus, fond: { principale, appel: `agent-${rang}`, reponse: 'r', nom: NOMS[rang], genre: 'explore' } };
    await a.dire(tour.id, tour.conversationId, { quoi: 'etat', etat: tour.etat, tour });
  }
  await a.attendre(`document.querySelectorAll('#programmes > .programme').length === ${font.length}`, 5_000);
  await nommer(a);
  await a.pause(400);
  await auBout(a);
  await a.pause(300);
}

const scenes = {
  'agents-parler': a => enFond(a, FONT),
  'agents-accord': a => enFond(a, [FONT[0], DEMANDE, FONT[2]]),

  'agents-fini': async a => {
    await finie(a, FIN, TITRE);
    await nommer(a);
    await a.pause(400);
    await auBout(a);
    await a.pause(300);
  },
};

for (const scene of Object.values(scenes)) scene.seule = true;
export default scenes;
