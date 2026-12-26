/**
 * Le puits d'une ligne ouverte : les blocs de contenu.mjs, dessinés. Redit, il ne refait que ce qui a changé : une pensée
 * qui s'écrit, une commande qui tourne gardent leur place et ce que vous y sélectionnez.
 */
import { noeud } from '../../composants/noeud.mjs';
import { jauge } from './jauge.mjs';
import { conversationsRetrouvees } from './retrouve.mjs';
import { rappel, souvenir } from './souvenir.mjs';
import { enLigne } from './web.mjs';

const auBas = element => element.scrollHeight - element.scrollTop - element.clientHeight < 4;

/** `parent` montre `suite`, une ligne par enfant ; celles qui n'ont pas changé restent, et le bas suit s'il se voyait. */
function accorder(parent, suite, { classe = () => '', texte }) {
  const enBas = auBas(parent);
  suite.forEach((dit, rang) => {
    const mots = texte(dit),
      deja = parent.children[rang];
    if (!deja) parent.append(noeud(parent.dataset.ligne, { classe: classe(dit) || null, texte: mots }));
    else {
      if (deja.textContent !== mots) deja.textContent = mots;
      if (deja.className !== classe(dit)) deja.className = classe(dit);
    }
  });
  while (parent.children.length > suite.length) parent.lastElementChild.remove();
  if (enBas) parent.scrollTop = parent.scrollHeight;
}

/** Un morceau du texte d'une page : du code tel quel, sinon une ligne dont le code est en police fixe. */
function paragraphe(bloc) {
  if (bloc.code) return noeud('pre', { texte: bloc.texte });
  return noeud('p', { classe: bloc.titre ? 'titre' : null }, ...enLigne(bloc.texte).map(({ texte, code }) => (code ? noeud('code', { texte }) : texte)));
}
const page = ({ titre, adresse, blocs }) => [noeud('p', { classe: 'titre', title: adresse, texte: titre }), ...blocs.map(paragraphe)];

/** Le signe d'un site : son initiale, puis son icône quand Axolithe l'a. */
function signeDuSite(site, icone) {
  const place = noeud('span', { classe: 'site-signe', 'aria-hidden': 'true', texte: site.slice(0, 1).toUpperCase() });
  Promise.resolve(icone(site))
    .then(adresse => adresse && place.replaceChildren(noeud('img', { src: adresse, alt: '' })))
    .catch(() => {});
  return place;
}

const DESSINS = {
  prose: {
    faire: () => noeud('div', { classe: 'prose defile', data: { ligne: 'p' } }),
    dire: (element, { paragraphes }) => accorder(element, paragraphes, { texte: dit => dit }),
  },
  journal: {
    faire: () => noeud('div', { classe: 'journal defile', data: { ligne: 'div' } }),
    dire: (element, { lignes }) => accorder(element, lignes, { classe: dit => dit[0], texte: dit => dit[1] }),
  },
  page: { faire: bloc => noeud('div', { classe: 'prose defile' }, ...page(bloc)) },
  sites: {
    faire({ sites }, { iconeDuSite }) {
      const texte = noeud('div', { classe: 'prose defile' }),
        rangee = noeud('div', { classe: 'sites', role: 'group', 'aria-label': 'Sites trouvés par Exa' });
      const choisir = rang => {
        for (const [autre, bouton] of [...rangee.children].entries()) bouton.setAttribute('aria-pressed', String(autre === rang));
        texte.replaceChildren(...page(sites[rang]));
        texte.scrollTop = 0;
      };
      rangee.append(
        ...sites.map(({ site, titre }, rang) =>
          noeud('button', { type: 'button', title: titre, onclick: () => choisir(rang) }, signeDuSite(site, iconeDuSite), site),
        ),
      );
      choisir(0);
      return noeud('div', {}, rangee, texte);
    },
  },
  jauge: { faire: jauge },
  rappel,
  souvenir,
  conversations: conversationsRetrouvees,
  image: {
    faire({ image, legende }) {
      return noeud('div', { classe: 'image-lue' }, noeud('img', { src: image.view || image.image_url?.url, alt: legende, decoding: 'async' }));
    },
  },
  // La limite gratuite d'Exa : où mettre sa clé.
  cle: {
    faire: (bloc, { ouvrirExa }) =>
      noeud(
        'div',
        { classe: 'prose' },
        noeud('p', {}, 'Exa n’accepte plus de recherche gratuite pour le moment. Une clé Exa lève cette limite : ', noeud('button', { type: 'button', classe: 'lien', onclick: ouvrirExa, texte: 'Paramètres, Cloud' }), '.'),
      ),
  },
};

/** `outils` : `iconeDuSite(site)` (une promesse) et `ouvrirExa()`. */
export function puits(outils) {
  const element = noeud('div', { classe: 'puits' });
  let dits = [];
  return {
    element,
    dire(blocs) {
      const suite = blocs.filter(bloc => DESSINS[bloc.sorte]);
      suite.forEach((bloc, rang) => {
        const dessin = DESSINS[bloc.sorte],
          cle = JSON.stringify(bloc),
          deja = dits[rang];
        if (deja?.cle === cle) return;
        const garde = deja?.sorte === bloc.sorte && dessin.dire,
          sien = garde ? deja.element : dessin.faire(bloc, outils);
        dessin.dire?.(sien, bloc);
        if (!garde) deja ? deja.element.replaceWith(sien) : element.append(sien);
        dits[rang] = { sorte: bloc.sorte, cle, element: sien };
      });
      for (const { element: retire } of dits.splice(suite.length)) retire.remove();
    },
    /** Tout en bas : ce qui s'écrit se suit par sa fin. */
    auBout() {
      for (const { element: sien } of dits) sien.scrollTop = sien.scrollHeight;
    },
  };
}
