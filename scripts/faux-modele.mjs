/**
 * Un faux modèle pour le contrôle d'interface (check-ui.mjs) : un service « compatible OpenAI » sur cet ordinateur. Le vrai serveur
 * mène ses vrais tours ; lui seul répond autre chose qu'un modèle.
 *
 *   const modele = await fauxModele(({ messages, dernier, agent }) => ({ dit: 'Bonjour.' }));
 *   modele.base        l'adresse à donner à `POST /api/remote/save`
 *   modele.demandes    ce que le serveur lui a envoyé, dans l'ordre
 *   await modele.fermer()
 *
 * `repondre` rend `{ dit }`, `{ appels: [{ nom, args }] }`, ou une promesse de l'un d'eux : la réponse attend, comme un modèle qui
 * réfléchit. `dernier` : le texte du dernier message ; `agent` : la consigne d'un sous-agent, null pour la conversation.
 */
import { createServer } from 'node:http';

const DEBUT = 'You are a subagent spawned by another session.\n',
  texteDe = message => (typeof message?.content === 'string' ? message.content : (message?.content ?? []).map(part => part.text ?? '').join(''));

export async function fauxModele(repondre) {
  const demandes = [];
  let rang = 0;
  const service = createServer(async (demande, reponse) => {
    // (Axolithe lâche une demande qu'il arrête : écrire à personne n'est pas une erreur.)
    reponse.on('error', () => {});
    let corps = '';
    for await (const morceau of demande) corps += morceau;
    if (demande.method === 'GET') return reponse.setHeader('Content-Type', 'application/json').end(JSON.stringify({ data: [{ id: 'essai' }] }));
    const { messages = [], stream = false } = JSON.parse(corps || '{}'),
      premier = texteDe(messages.find(({ role }) => role === 'user')),
      vue = { messages, dernier: texteDe(messages.at(-1)), agent: premier.startsWith(DEBUT) ? premier.slice(DEBUT.length) : null };
    demandes.push(vue);
    const { dit = '', appels = [] } = await repondre(vue),
      tool_calls = appels.map(({ nom, args }, index) => ({ index, id: `call_${++rang}`, type: 'function', function: { name: nom, arguments: JSON.stringify(args) } })),
      message = tool_calls.length ? { content: dit, tool_calls } : { content: dit },
      finish_reason = tool_calls.length ? 'tool_calls' : 'stop';
    if (!stream) return reponse.setHeader('Content-Type', 'application/json').end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason }] }));
    reponse.setHeader('Content-Type', 'text/event-stream');
    reponse.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: message, finish_reason }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(pret => service.listen(0, '127.0.0.1', pret));
  return {
    base: `http://127.0.0.1:${service.address().port}/v1`,
    demandes,
    fermer: () => (service.closeAllConnections(), new Promise(fini => service.close(fini))),
  };
}
