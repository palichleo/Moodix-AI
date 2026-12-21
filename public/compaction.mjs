/**
 * Le bloc « Compact » d'un allègement du contexte (21/12, maquette de Léo « Compaction terminée ») : sur le gabarit du
 * bloc d'une commande (commandes.mjs), dans le corps de la réponse, là où l'allègement a eu lieu.
 * - Son en-tête, sur une ligne : le signe de la compaction, « Compact » (un reflet tant qu'il travaille), et à droite
 *   la taille de la demande avant et après (« 118 k → 31 k ») et une petite flèche. Fini, il est replié sur cette
 *   ligne ; un clic le déplie, un autre le replie.
 * - Déplié : une jauge sur toute la largeur, qui est la fenêtre du modèle. Ce qui est gardé est plein et blanc ; ce
 *   qui a été retiré, entre la taille d'après et celle d'avant, est hachuré (il pulse seulement pendant un résumé).
 *   Dessous, en petit : 0, la taille d'après sous la fin du blanc, celle d'avant sous la fin des hachures, la fenêtre
 *   à droite. Puis ce qui est gardé, une ligne chacun ; ce qui est retiré à la fin, gris, barré, puce vide ; et le
 *   résumé du modèle, à lire en entier.
 *
 * Rien n'est inventé (réserve de Léo du 21/12) : sans taille d'après (un résumé qui s'écrit), l'en-tête ne dit que
 * celle d'avant et la jauge n'a pas de hachures ; sans fenêtre connue, pas de chiffre à droite, et la jauge s'arrête à
 * la taille d'avant. Tout vient de l'étape gardée avec la conversation : le bloc revient identique rouverte.
 */

/** « 118 k » : des jetons en milliers. */
export const milliers = jetons => `${Math.ceil((Number(jetons) || 0) / 1000)} k`;

/** Ce que dit l'en-tête : « 118 k → 31 k », ou la taille d'avant seule tant que celle d'après n'est pas connue. */
export const tailles = compact =>
  Number.isFinite(compact?.apres) ? `${milliers(compact.avant)} → ${milliers(compact.apres)}` : milliers(compact?.avant);

/**
 * Les proportions de la jauge, en pour cent de sa largeur : `garde` (plein), `retire` (hachuré), et l'échelle (la
 * fenêtre, sinon la taille d'avant). Pendant un résumé, la taille d'après n'est pas connue : le plein est ce qui est
 * gardé à coup sûr (`sur`), le hachuré ce qui peut encore partir.
 */
export function proportions(compact) {
  const avant = Math.max(0, Number(compact?.avant) || 0),
    apres = Number.isFinite(compact?.apres) ? Math.min(Math.max(0, compact.apres), avant) : null,
    sur = Number.isFinite(compact?.sur) ? Math.min(Math.max(0, compact.sur), avant) : null,
    fenetre = Number.isFinite(compact?.fenetre) && compact.fenetre > 0 ? compact.fenetre : null,
    echelle = Math.max(fenetre ?? 0, avant, 1),
    part = valeur => Math.round((10000 * valeur) / echelle) / 100;
  const gardee = apres ?? sur;
  return gardee === null
    ? { garde: 0, retire: 0, avant: part(avant), fenetre }
    : { garde: part(gardee), retire: part(avant - gardee), avant: part(avant), fenetre };
}

/** Le bloc « Compact ». `dire(compact, {enCours})` le met à jour ; fini, il reste replié jusqu'à un clic. */
export function blocDeCompaction({ node, icon = () => node('span') }) {
  const element = node('div', 'command-block compact-block'),
    entete = node('button', 'command-block-head compact-block-head'),
    signe = node('span', 'command-block-icon compact-block-icon'),
    verbe = node('span', 'command-block-verb', 'Compact'),
    chiffres = node('span', 'command-block-time compact-block-sizes'),
    fleche = node('span', 'compact-block-chevron'),
    corps = node('div', 'compact-block-body'),
    jauge = node('div', 'compact-gauge'),
    plein = node('span', 'compact-gauge-kept'),
    hachures = node('span', 'compact-gauge-removed'),
    reperes = node('div', 'compact-gauge-marks'),
    liste = node('ul', 'compact-block-list'),
    resume = node('div', 'compact-block-summary');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Compact');
  entete.type = 'button';
  signe.append(icon('compact'));
  fleche.append(icon('chevron'));
  entete.append(signe, verbe, chiffres, fleche);
  jauge.setAttribute('role', 'img');
  jauge.append(plein, hachures);
  corps.append(jauge, reperes, liste, resume);
  element.append(entete, corps);
  let ouvert = false,
    enCours = false;
  const plier = () => {
    corps.hidden = !ouvert;
    entete.setAttribute('aria-expanded', String(ouvert));
    entete.setAttribute('data-tip', ouvert ? 'Replier' : 'Voir ce qui a été gardé et retiré');
  };
  entete.onclick = () => {
    ouvert = !ouvert;
    plier();
  };
  plier();
  return {
    element,
    /** Le bloc déplié (pour les essais). */
    ouvert: () => ouvert,
    dire(compact, { enCours: travaille = false } = {}) {
      if (!compact) return;
      // Pendant un résumé, il est déplié et son mot brille ; fini, il se replie une fois (puis suit vos clics).
      if (travaille && !enCours) ouvert = true;
      if (!travaille && enCours) ouvert = false;
      enCours = travaille;
      if (travaille) element.setAttribute('data-current', '');
      else element.removeAttribute('data-current');
      chiffres.textContent = tailles(compact);
      const part = proportions(compact);
      plein.style.width = `${part.garde}%`;
      hachures.style.width = `${part.retire}%`;
      jauge.setAttribute(
        'aria-label',
        Number.isFinite(compact.apres)
          ? `Contexte : ${milliers(compact.avant)} avant, ${milliers(compact.apres)} après${part.fenetre ? ` sur ${milliers(part.fenetre)}` : ''}.`
          : `Contexte : ${milliers(compact.avant)} avant.`,
      );
      const repere = (texte, place, classe = '') => {
        const marque = node('span', `compact-gauge-mark ${classe}`.trim(), texte);
        marque.style.left = `${place}%`;
        return marque;
      };
      reperes.replaceChildren(
        repere('0', 0, 'is-start'),
        ...(Number.isFinite(compact.apres) ? [repere(milliers(compact.apres), part.garde, 'is-after')] : []),
        // La taille d'avant au bout de la jauge (fenêtre inconnue) se cale sur son bord droit.
        repere(milliers(compact.avant), part.avant, part.avant >= 100 ? 'is-before is-end' : 'is-before'),
        ...(part.fenetre ? [repere(milliers(part.fenetre), 100, 'is-end')] : []),
      );
      const lignes = (textes, classe) =>
        (Array.isArray(textes) ? textes : []).filter(t => typeof t === 'string' && t).map(t => node('li', classe, t));
      liste.replaceChildren(...lignes(compact.gardes, 'is-kept'), ...lignes(compact.retires, 'is-removed'));
      if (typeof compact.resume === 'string' && compact.resume.trim()) {
        resume.hidden = false;
        // Ses rubriques (« ## Goal ») en titres, le reste en paragraphes.
        resume.replaceChildren(
          ...compact.resume
            .split('\n')
            .filter(ligne => ligne.trim())
            .map(ligne =>
              ligne.startsWith('## ') ? node('p', 'compact-summary-title', ligne.slice(3)) : node('p', '', ligne),
            ),
        );
      } else {
        resume.hidden = true;
        resume.replaceChildren();
      }
      plier();
    },
  };
}
