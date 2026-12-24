/**
 * Une maquette que le modèle fait vérifier (l'outil `preview`) : le serveur n'a pas de navigateur, alors la page l'ouvre dans
 * un cadre invisible, lui demande ce qui ne va pas et son image, et les rend (`routes/apercus.rs`). L'utilisateur n'en voit
 * rien. Plusieurs pages ouvertes : une seule la prend, de préférence celle qui est à l'écran.
 */
import { noeud } from '../../composants/noeud.mjs';
import { ouvrirUneMaquette } from './cadre.mjs';

/** Moins que le délai du serveur (15 s), pour qu'il ait la raison. */
const DELAI = 12_000,
  DEFAUTS_MAX = 60,
  TEXTE_MAX = 300,
  IMAGE_MAX = 16 * 1024 * 1024,
  PNG = 'data:image/png;base64,';

const mot = (valeur, max = TEXTE_MAX) => (typeof valeur === 'string' ? valeur.slice(0, max) : '');
const nombre = valeur => (Number.isSafeInteger(valeur) && valeur > 0 ? valeur : 0);

/**
 * Ce qu'une maquette dit d'elle-même, réduit aux champs attendus et à leurs formes : son script peut l'avoir fabriqué. Sans
 * relevé, elle n'a pas pu être vérifiée.
 */
export function dessinLu(message) {
  if (!Array.isArray(message?.releve?.defauts)) return { etat: 'impossible' };
  const image = mot(message.image, IMAGE_MAX + 1);
  return {
    etat: 'vue',
    releve: {
      hauteur: nombre(message.releve.hauteur),
      defauts: message.releve.defauts.slice(0, DEFAUTS_MAX).map(defaut => ({
        genre: mot(defaut?.genre, 20),
        ligne: nombre(defaut?.ligne),
        px: nombre(defaut?.px),
        fois: nombre(defaut?.fois),
        quoi: mot(defaut?.quoi),
        texte: mot(defaut?.texte),
        valeur: mot(defaut?.valeur),
      })),
    },
    image: image.startsWith(PNG) && image.length <= IMAGE_MAX ? image : '',
    erreur: mot(message.erreur),
  };
}

/** Un endroit de la page où rien ne se voit ni ne se touche, mais où le navigateur dessine quand même. */
function coulisse(largeur, hauteur) {
  const hote = noeud('div', {
    'aria-hidden': 'true',
    inert: true,
    style: `position:fixed;left:0;top:0;width:${largeur}px;height:${hauteur}px;opacity:0;pointer-events:none;z-index:-1;contain:strict`,
  });
  document.body.append(hote);
  return hote;
}

const dormir = ms => new Promise(ok => setTimeout(ok, ms));
/** Ouvre une version dans la coulisse et rend ce qu'elle a vu ; `rouvrir` : même si elle s'était arrêtée. */
export async function regarder({ nom, adresse, largeur, hauteur, demande, rouvrir = false, ouvrir = ouvrirUneMaquette, attendre = dormir }) {
  const hote = coulisse(largeur, hauteur);
  let cadre;
  const vu = await new Promise(ok => {
    cadre = ouvrir({
      hote, adresse, largeur, hauteur, nom, rouvrir,
      surPret: () => cadre.envoyer({ quoi: 'dessine', demande }),
      surMessage: message => message.quoi === 'dessin' && message.demande === demande && ok(dessinLu(message)),
      surArret: raison => ok({ etat: { boucle: 'arretee', partie: 'partie' }[raison] ?? 'impossible' }),
    });
    if (!cadre) return ok({ etat: 'arretee' });
    void attendre(DELAI).then(() => ok({ etat: 'impossible' }));
  });
  cadre?.fermer();
  hote.remove();
  return vu;
}

/** `versions` (versions.mjs) : relues quand le serveur dit qu'elles ont changé, et l'image d'une version arrivée page cachée. */
export function verifierLesMaquettes({ fil, api, versions, ouvrir, attendre = dormir }) {
  /** Celles que la page, cachée, n'a pas pu dessiner : leur image se fait au retour. */
  const enRetard = [];
  function revenue() {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', revenue);
    void (async () => {
      for (const { conversationId, numero, largeur, hauteur } of enRetard.splice(0))
        await versions.illustrer(conversationId, numero, { largeur, hauteur }).catch(() => {});
    })();
  }
  async function dire(demande, vu) {
    if (vu.etat === 'cachee' && versions) {
      enRetard.push(demande);
      document.addEventListener('visibilitychange', revenue);
    }
    await api(`apercus/dessins/${demande.id}`, vu);
  }
  async function verifier(demande) {
    const { id, conversationId, numero, largeur, hauteur, adresse } = demande;
    if (typeof adresse !== 'string' || !adresse.startsWith('/apercu/')) return;
    // Une page cachée laisse passer celle qui se voit ; seule, elle le dit : le navigateur n'y dessine rien.
    if (document.hidden) await attendre(400);
    const { prise } = await (await api(`apercus/dessins/${id}/prendre`, {})).json();
    if (!prise) return;
    if (document.hidden) return dire(demande, { etat: 'cachee' });
    const vu = await regarder({ nom: `${conversationId}/${numero}`, adresse, largeur, hauteur, demande: id, rouvrir: true, ouvrir, attendre });
    // Cachée pendant qu'elle la vérifiait.
    await dire(demande, vu.etat === 'impossible' && document.hidden ? { etat: 'cachee' } : vu);
  }
  if (versions) {
    fil.ecouter('maquettes', ({ conversationId }) => versions.changees(conversationId));
    // Le fil a perdu des événements : l'une d'elles a pu changer.
    fil.ecouter('trou', () => versions.changees());
  }
  return fil.ecouter('apercu', demande => void verifier(demande).catch(erreur => console.warn('maquette non vérifiée', erreur)));
}
