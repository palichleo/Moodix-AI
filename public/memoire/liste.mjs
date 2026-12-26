/**
 * La page « Moodix AI / Mémoire » : « Partout », puis chaque projet ; sous chaque souvenir, sa conversation et sa date ;
 * « … » le corrige, le déplace ou l'oublie ; en bas, « Tout oublier ». Un souvenir oublié ici reste barré, avec
 * « Remettre », tant que la page est ouverte.
 */
import { bouton, boutonIcone } from '../composants/bouton.mjs';
import { ouvrirMenu } from '../composants/menu.mjs';
import { icone, noeud } from '../composants/noeud.mjs';
import { ouvertIci } from '../composants/panneau.mjs';
import { surPlace } from '../fenetre/surplace.mjs';
import { nomDuProjet, quandDit } from './mots.mjs';

/** Au-delà de cinq, un groupe en montre quatre, puis « Voir les autres ». */
const MONTRES = 4;
const autresDits = nombre => (nombre > 1 ? `Voir les ${nombre} autres` : 'Voir l’autre');
const questionDite = nombre => (nombre > 1 ? `Oublier les ${nombre} souvenirs ?` : 'Oublier le souvenir ?');

/**
 * Les souvenirs rangés : « Partout » d'abord, puis les projets dans l'ordre de leur souvenir le plus récent. Un souvenir
 * d'une seule conversation est rangé dans le projet de celle-ci ; sans projet connu, dans « Default project ».
 */
export function groupesDe(souvenirs, projets) {
  const partout = [],
    parProjet = new Map();
  for (const souvenir of [...souvenirs].sort((a, b) => String(b.le).localeCompare(String(a.le)))) {
    if (souvenir.ou === 'partout') partout.push(souvenir);
    else {
      const id = souvenir.projet ?? 'inbox';
      if (!parProjet.has(id)) parProjet.set(id, []);
      parProjet.get(id).push(souvenir);
    }
  }
  return [
    ...(partout.length ? [{ cle: 'partout', nom: 'Partout', souvenirs: partout }] : []),
    ...[...parProjet].map(([id, siens]) => ({ cle: id, nom: nomDuProjet(projets, id), projet: true, souvenirs: siens })),
  ];
}

/**
 * `racine()` : où la liste se dessine ; `gestes` : serveur.mjs ; `projets()` ; `ouvrirConversation(id)` ; `change(lue)` :
 * la liste a changé ici, le bloc des Paramètres le dit aussi.
 */
export function listeDeLaMemoire({ racine, gestes, projets, notice, ouvrirConversation, change }) {
  const oubliees = new Map(),
    ouverts = new Set();
  let lue = null,
    question = false,
    corrige = null,
    // Le menu « … » ouvert, et ce qui a changé dessous en attendant qu'il se ferme.
    leMenu = null,
    aRedessiner = false;

  const enService = () => (lue?.souvenirs ?? []).filter(un => !oubliees.has(un.id));
  /** Ce que le geste a rendu prend la place de ce qui était. */
  function prendre(souvenir) {
    const reste = lue.souvenirs.filter(un => un.id !== souvenir.id);
    if (souvenir.oublie) oubliees.set(souvenir.id, souvenir);
    else oubliees.delete(souvenir.id);
    lue = { ...lue, souvenirs: souvenir.oublie ? reste : [...reste, souvenir].sort((a, b) => String(b.le).localeCompare(String(a.le))) };
    change(lue);
  }
  async function agir(geste, id, role) {
    try {
      prendre(await geste());
      dessiner(role ? { id, role } : null);
    } catch (erreur) {
      notice(erreur.message);
    }
  }

  function champ(souvenir) {
    const bloc = surPlace({
      nom: 'Corriger ce souvenir',
      valeur: souvenir.texte,
      max: 240,
      garde: texte => agir(() => gestes.corriger(souvenir.id, texte), souvenir.id),
      fini: clavier => {
        corrige = null;
        dessiner(clavier ? { id: souvenir.id, role: 'gestes' } : null);
      },
    });
    bloc.classList.add('souvenir-champ');
    return bloc;
  }
  /** « Seulement dans Page d’accueil · à l’instant » : un clic sur le nom ouvre la conversation, tant qu'elle est là. */
  function dou(souvenir) {
    const titre = souvenir.conversation && souvenir.titre,
      lien = titre
        ? noeud('button', { type: 'button', classe: 'souvenir-de', texte: titre, data: { role: 'titre', tip: 'Ouvrir la conversation' }, onclick: () => ouvrirConversation(souvenir.conversation) })
        : null,
      quand = quandDit(souvenir.le);
    return noeud('span', { classe: 'history-trash-why' }, lien && souvenir.ou === 'conversation' ? 'Seulement dans ' : null, lien, lien && quand ? ' · ' : null, quand || null);
  }
  function menu(ancre, souvenir) {
    const deplacer = (ou, projet) => () => void agir(() => gestes.deplacer(souvenir.id, ou, projet), souvenir.id, 'gestes'),
      ici = ou => souvenir.ou === ou;
    leMenu = ouvrirMenu(
      ancre,
      [
        { mot: 'Corriger', icone: 'ecrit', action: () => ((corrige = souvenir.id), dessiner()) },
        null,
        { intitule: 'Où il sert' },
        { mot: 'Partout', choisi: ici('partout'), action: deplacer('partout') },
        ...(projets() ?? [])
          .filter(projet => projet.id !== 'inbox')
          .map(projet => ({ mot: projet.name, choisi: ici('projet') && souvenir.projet === projet.id, action: deplacer('projet', projet.id) })),
        ...(souvenir.conversation
          ? [{ mot: souvenir.titre ? `Seulement dans « ${souvenir.titre} »` : 'Seulement dans sa conversation', choisi: ici('conversation'), action: deplacer('conversation') }]
          : []),
        null,
        { mot: 'Oublier', icone: 'corb', action: () => void agir(() => gestes.oublier(souvenir.id), souvenir.id, 'remettre') },
      ],
      // Posé dans la page, que la liste redessinée ne retire pas.
      { nom: 'Corriger, déplacer ou oublier', dans: racine().parentElement, ferme: () => aRedessiner && dessiner() },
    );
  }
  function ligne(souvenir) {
    const oubliee = oubliees.has(souvenir.id),
      quoi = noeud(
        'span',
        { classe: 'history-trash-what' },
        corrige === souvenir.id ? champ(souvenir) : noeud('span', { classe: 'history-trash-title', texte: souvenir.texte }),
        dou(souvenir),
      );
    let geste;
    if (oubliee) {
      geste = bouton({ mot: 'Remettre', sorte: 'doux', action: () => void agir(() => gestes.remettre(souvenir.id), souvenir.id, 'gestes') });
      geste.dataset.role = 'remettre';
    } else {
      geste = boutonIcone({ icone: 'points', nom: 'Corriger, déplacer ou oublier', action: () => menu(geste, souvenir) });
      geste.dataset.role = 'gestes';
    }
    return noeud('li', { classe: oubliee ? 'history-trash-item oubliee' : 'history-trash-item', data: { souvenir: souvenir.id } }, quoi, geste);
  }
  function groupe({ cle, nom, projet, souvenirs }) {
    const tout = ouverts.has(cle) || souvenirs.length <= MONTRES + 1,
      vus = tout ? souvenirs : souvenirs.slice(0, MONTRES),
      autres =
        !tout &&
        noeud(
          'li',
          { classe: 'history-trash-item souvenirs-autres' },
          bouton({
            mot: autresDits(souvenirs.length - MONTRES),
            sorte: 'doux',
            action: () => {
              ouverts.add(cle);
              dessiner({ id: souvenirs[MONTRES].id, role: oubliees.has(souvenirs[MONTRES].id) ? 'remettre' : 'gestes' });
            },
          }),
        );
    return noeud(
      'section',
      { classe: 'settings-block', 'aria-label': nom },
      noeud('h3', {}, projet && icone('dossier', 'petite'), nom),
      noeud('div', { classe: 'settings-card' }, noeud('ul', { classe: 'history-trash-list', 'aria-label': nom }, ...vus.map(ligne), autres)),
    );
  }
  /** En bas : « Tout oublier », et sa question à la place. */
  function tout() {
    const demander = oui => {
      question = oui;
      dessiner({ role: oui ? 'garder' : 'tout' });
    };
    let dedans;
    if (question) {
      const garder = bouton({ mot: 'Garder', sorte: 'doux', action: () => demander(false) }),
        oublier = bouton({
          mot: 'Oublier',
          action: async () => {
            try {
              await gestes.toutOublier();
              oubliees.clear();
              question = false;
              lue = { ...lue, souvenirs: [] };
              change(lue);
              dessiner();
            } catch (erreur) {
              notice(erreur.message);
            }
          },
        });
      garder.dataset.role = 'garder';
      dedans = [noeud('span', { classe: 'settings-row-name', texte: questionDite(enService().length) }), noeud('span', { classe: 'settings-row-actions' }, garder, oublier)];
    } else {
      const tous = bouton({ mot: 'Tout oublier', sorte: 'doux', action: () => demander(true) });
      tous.dataset.role = 'tout';
      dedans = [tous];
    }
    const rang = noeud('div', { classe: question ? 'settings-row' : 'settings-row reg-effacer' }, ...dedans);
    rang.onkeydown = evenement => {
      if (!question || evenement.key !== 'Escape') return;
      evenement.preventDefault();
      evenement.stopPropagation();
      demander(false);
    };
    return noeud('section', { classe: 'settings-block' }, noeud('div', { classe: 'settings-card' }, rang));
  }
  /** Redessinée ; le clavier reste sur la ligne `vers` (`{id, role}`), sinon là où il était. */
  function dessiner(vers = null) {
    const ici = racine();
    if (!lue) return;
    // Rien ne bouge sous un menu ouvert : il se trouverait devant un autre souvenir que le sien.
    aRedessiner = Boolean(leMenu && ouvertIci(leMenu));
    if (aRedessiner) return;
    const tenu = ici.contains(document.activeElement) ? document.activeElement : null;
    // Un nom qui s'écrit n'est pas redessiné sous les doigts.
    if (corrige && tenu?.closest('.souvenir-champ')) return;
    const cible = vers ?? (tenu && { id: tenu.closest('[data-souvenir]')?.dataset.souvenir, role: tenu.dataset.role }),
      montres = [...enService(), ...oubliees.values()],
      parties = [];
    if (!lue.allumee && lue.possible) parties.push(noeud('p', { classe: 'settings-note souvenirs-note', texte: 'Éteinte : rien n’est retenu, rien n’est montré au modèle.' }));
    if (montres.length) parties.push(...groupesDe(montres, projets()).map(groupe));
    else parties.push(noeud('section', { classe: 'settings-block' }, noeud('div', { classe: 'settings-card' }, noeud('p', { classe: 'history-trash-empty', texte: 'Aucun souvenir.' }))));
    if (enService().length) parties.push(tout());
    else question = false;
    ici.replaceChildren(...parties);
    if (corrige) ici.querySelector('.souvenir-champ')?.commencer?.();
    else if (cible?.role) {
      const dans = cible.id ? ici.querySelector(`[data-souvenir="${CSS.escape(cible.id)}"]`) : ici;
      dans?.querySelector(`[data-role="${cible.role}"]`)?.focus();
    }
  }

  return {
    /** La page s'ouvre : rien de ce qui s'y était oublié ou déplié ne reste. */
    ouvrir() {
      oubliees.clear();
      ouverts.clear();
      question = false;
      corrige = null;
      leMenu = null;
    },
    dire(neuve) {
      for (const { id } of neuve.souvenirs ?? []) oubliees.delete(id);
      lue = neuve;
      dessiner();
    },
  };
}
