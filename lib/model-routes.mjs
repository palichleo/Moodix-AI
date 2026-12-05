import { problem } from './engine.mjs';
import { implicitDefault } from './model-choices.mjs';

/**
 * (0.6.671, cloud-moteur) Les routes de la table des modèles et des comptes cloud (claude_design/cloud/CONTRAT.md),
 * réunies ici pour que server.mjs n'en garde qu'un renvoi. Rend null pour une adresse qui n'est pas la sienne.
 */
export function modelRoutes({ director, choices, cloud = null }) {
  return async function handle(method, path, query, body) {
    if (!path.startsWith('/api/capabilities') && !path.startsWith('/api/cloud')) return null;
    if (method === 'GET' && path === '/api/capabilities') return director.table();
    if (method === 'POST' && path === '/api/capabilities/default') {
      // { usage, model } ; model null : rendu à Moodix (ce qu'il prenait avant).
      let id = body?.model ?? null;
      if (id !== null) {
        const { entries } = await director.state();
        const entry = entries.find(item => item.id === id);
        if (!entry) throw problem('Modèle inconnu.', 404);
        if (!entry.usages.includes(body?.usage)) throw problem(`${entry.name} ne fait pas cela.`);
        // (Relecture, M3) Un modèle CLOUD sans prix publié avant n'est jamais proposé : il ne peut pas être le défaut.
        if (entry.where === 'cloud' && !entry.ready) throw problem(`${entry.name} : ${entry.reason}.`);
        // (0.6.781) Le modèle que Moodix prendrait de lui-même, remis par défaut (glissé, « Prendre par défaut », au
        // clavier) : son choix est retiré, l'usage revient à « Choix de Moodix ». Il restait « choisi par vous ».
        if (id === implicitDefault(body.usage, entries)) id = null;
      }
      await choices.setDefault(body?.usage, id);
      return director.table();
    }
    if (method === 'POST' && path === '/api/capabilities/words') {
      // { model, text } ; text null : « Rétablir » le texte d'origine.
      await choices.setWords(body?.model, body?.text ?? null);
      const { entries } = await director.state();
      const entry = entries.find(item => item.id === body.model);
      return {
        model: body.model,
        words: entry?.description ?? '',
        original: entry?.original ?? '',
        changed: typeof body.text === 'string' && body.text.trim() !== '',
      };
    }
    if (method === 'POST' && path === '/api/cloud/models') {
      // { model, added?, offered? } : un modèle CLOUD ajouté à la liste (ou retiré), proposé à Moodix AI ou non.
      if (typeof body?.added === 'boolean') await choices.setAdded(body.model, body.added);
      if (typeof body?.offered === 'boolean') await choices.setOffered(body.model, body.offered);
      // (0.6.770, relecture de l'interface) Un modèle ajouté est lu en entier avant la réponse : la table rendue a
      // déjà son prix (Runware ne le donne qu'avec son schéma). Avant, elle le disait « prix inconnu » et grisé
      // jusqu'à la réouverture des Paramètres.
      if (body?.added === true) await director.state({ wait: true }).catch(() => {});
      return director.table();
    }
    if (cloud) {
      const answer = await cloud.route(method, path, query, body);
      if (answer !== null && answer !== undefined) return answer;
    }
    throw problem('Adresse inconnue.', 404);
  };
}
