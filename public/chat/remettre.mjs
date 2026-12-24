/**
 * Remettre les fichiers comme avant une réponse de Moodix, et les rétablir : l'icône sous chaque réponse qui en a changé, la
 * question à la place de la saisie, et ce qui se fait. Le serveur garde ce que l'agent change (`/api/changements`) ; une réponse s'y
 * retrouve par ses appels d'outil, que sa trace connaît.
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { eteindre, icone, noeud } from '../composants/noeud.mjs';
import { AGENT_TOOLS } from '../transcript.mjs';
import { blocDeRemise, ecartDit, iconeDite, motsDe, rienNeRevient } from './demandes/remise.mjs';

/** Le temps où l'icône dit que c'est fait, comme « Copié ». */
const FAIT_MS = 1600;
/** Sa question, dans la file de ce qui vous attend. */
const CLE = 'remise';
/** Le début de la note que le serveur ajoute à la conversation, pour le modèle (moodix-boucle, `changements/note.rs`). */
const NOTE = 'Note from Moodix, not written by the user:';
export const estUneNote = message => message?.role === 'user' && message.internal === true && typeof message.content === 'string' && message.content.startsWith(NOTE);

/** Le dernier appel d'un outil d'agent de ces messages ; '' : aucun, il n'y a rien à demander. */
const dernierAppel = messages => messages.flatMap(message => message?.tool_calls ?? []).findLast(appel => AGENT_TOOLS.includes(appel?.function?.name))?.id ?? '';

/**
 * `fil` : l'élément des messages ; `conversation()` et `messages()` : ceux à l'écran ; `demandes` : la file de ce qui vous attend
 * (demandes.mjs) ; `noter(talkId, {revision, ajoutes})` : la note du serveur, à garder avec les messages ; `pret()` : ce que la
 * page a encore à enregistrer d'abord ; `bulles` : la bulle d'aide ; `annoncer(mots)` : lu à voix haute.
 */
export function remisesDuChat({ api, fil, conversation, messages, demandes, noter, pret = async () => {}, bulles = null, annoncer = () => {}, notice = () => {} }) {
  /** Ce que le serveur dit de chaque conversation : ses réponses. */
  const lues = new Map(),
    /** Les réponses dont le disque dit que plus rien ne peut être remis, bien que tout ne l'ait pas été. */
    epuisees = new Set(),
    traces = new WeakMap(),
    boutons = new WeakMap(),
    /** Les conversations dont une remise partie d'ici se fait. */
    enRoute = new Set();
  let ici = '',
    lue = '', // la conversation et son dernier appel, déjà demandés
    libre = false,
    question = null, // {talkId, reponse, sens, prevu, bloc, bouton}
    prevision = null, // celle qui se demande
    faite = null; // {reponse, mots} : l'icône le dit un instant

  const lire = async route => (await api(route)).json(),
    route = (talkId, reponse = '', geste = '') => ['changements', talkId, reponse, geste].filter(Boolean).map(encodeURIComponent).join('/'),
    prevoir = async (talkId, reponse, sens) => ({ sens, ...(await lire(`${route(talkId, reponse)}?sens=${sens}`)) });

  /** Une partie est remise, le reste ne peut pas l'être : c'est « Rétablir » qui sert. Seul le disque le sait. */
  async function verifier(talkId, reponses) {
    await Promise.all(
      reponses
        .filter(reponse => reponse.aRemettre && reponse.aRetablir)
        .map(async ({ id }) => {
          const rien = await prevoir(talkId, id, 'remettre').then(rienNeRevient, () => false);
          epuisees[rien ? 'add' : 'delete'](id);
        }),
    );
  }
  async function relire(talkId) {
    if (enRoute.has(talkId)) return;
    if (question?.talkId === talkId) retirer();
    try {
      const { reponses } = await lire(route(talkId));
      if (!Array.isArray(reponses)) return;
      await verifier(talkId, reponses);
      lues.set(talkId, reponses);
    } catch {
      // (Rien de lu : les icônes restent comme elles sont ; la conversation rouverte redemande.)
      return;
    }
    if (talkId === ici) dessiner();
  }

  /** Chaque réponse à l'écran que le serveur connaît, sous son dernier morceau (un message a pu s'y glisser). */
  function reponsesIci() {
    const articles = [...fil.children].filter(article => article.matches?.('.message.assistant')),
      parAppel = new Map(articles.flatMap((article, rang) => [...(traces.get(article)?.appels() ?? [])].map(appel => [appel, rang])));
    return new Map(
      (lues.get(ici) ?? []).flatMap(reponse => {
        const rangs = (reponse.appels ?? []).map(appel => parAppel.get(appel)).filter(Number.isInteger);
        return rangs.length ? [[articles[Math.max(...rangs)], reponse]] : [];
      }),
    );
  }
  const boutonDe = reponse => [...reponsesIci()].map(([article, sienne]) => sienne.id === reponse && boutons.get(article)).find(Boolean);

  /** Les icônes, chacune la dernière de sa rangée : les autres ne bougent pas quand elle arrive. */
  function dessiner() {
    const reponses = libre ? reponsesIci() : new Map();
    if (question && ![...reponses.values()].some(({ id }) => id === question.reponse)) retirer();
    for (const article of fil.children) {
      const reponse = reponses.get(article),
        dite = reponse && iconeDite(reponse, epuisees.has(reponse.id));
      if (!dite) {
        const rangee = boutons.get(article)?.parentElement;
        boutons.get(article)?.remove();
        if (rangee && !rangee.children.length) rangee.remove();
        continue;
      }
      let bouton = boutons.get(article);
      if (!bouton) boutons.set(article, (bouton = boutonIcone({ icone: dite.icone, nom: dite.nom, taille: 'petite', action: () => void demander(article) })));
      habiller(bouton, dite, faite?.reponse === reponse.id ? faite.mots : '');
      if (question?.reponse === reponse.id) presser(bouton);
      let rangee = [...article.children].find(enfant => enfant.matches?.('.message-actions'));
      if (!rangee) article.append((rangee = noeud('div', { classe: 'message-actions' })));
      if (bouton.parentElement !== rangee) rangee.append(bouton);
    }
  }
  function habiller(bouton, dite, fait) {
    const cle = JSON.stringify([dite, fait]);
    if (bouton.dataset.dite === cle) return;
    bouton.dataset.dite = cle;
    bouton.replaceChildren(icone(fait ? 'coche' : dite.icone, 'petite'));
    bouton.setAttribute('aria-label', dite.nom);
    bouton.dataset.nom = dite.nom;
    eteindre(bouton, fait ? '' : dite.empeche);
    if (fait) {
      bouton.dataset.fait = '1';
      bouton.dataset.tip = fait;
    } else delete bouton.dataset.fait;
    bulles?.refresh(bouton);
  }

  /** L'icône pressée reste allumée tant que sa question attend. */
  function presser(bouton) {
    question.bouton?.removeAttribute('aria-pressed');
    question.bouton = bouton;
    bouton.setAttribute('aria-pressed', 'true');
  }
  /** L'icône pressée : ce qui se ferait est demandé au serveur, puis la question prend la place de la saisie. */
  async function demander(article) {
    const reponse = reponsesIci().get(article),
      dite = reponse && iconeDite(reponse, epuisees.has(reponse.id));
    if (!dite || prevision || faite) return;
    if (question?.reponse === reponse.id) return question.bloc.element.focus({ preventScroll: true });
    const talkId = ici,
      celle = (prevision = {});
    try {
      const prevu = await prevoir(talkId, reponse.id, dite.sens);
      // (La page a continué pendant ce temps.)
      if (prevision !== celle || !libre || talkId !== ici) return;
      // Plus rien à dire d'elle : changée d'ailleurs.
      if (rienNeRevient(prevu) && !prevu.laisses?.length) return void relire(talkId);
      poser({ talkId, reponse: reponse.id, sens: dite.sens, prevu }, reponse.fichiers, article);
    } catch (erreur) {
      notice(erreur.message);
    } finally {
      if (prevision === celle) prevision = null;
    }
  }
  function poser(celle, fichiers, article) {
    question?.bouton.removeAttribute('aria-pressed');
    question = celle;
    celle.bloc = blocDeRemise(celle.prevu, fichiers, { remettre: () => void faire(celle), laisser: () => fermer(celle) });
    presser(boutons.get(article));
    demandes.poser(CLE, { talkId: celle.talkId, demande: { kind: 'remise' }, bloc: celle.bloc, devant: true });
  }
  function retirer() {
    if (!question) return;
    question.bouton.removeAttribute('aria-pressed');
    question = null;
    demandes.retirer(CLE);
  }
  /** Répondue. */
  const fermer = celle => question === celle && retirer();
  async function faire(celle) {
    const { talkId, reponse, sens, prevu, bloc } = celle;
    if (enRoute.has(talkId)) return;
    bloc.occuper(true);
    enRoute.add(talkId);
    try {
      await pret();
      const fait = await (await api(route(talkId, reponse, sens), {})).json(),
        sienne = fait.reponses?.find(autre => autre.id === reponse);
      lues.set(talkId, fait.reponses ?? []);
      // Remis tout ce qui pouvait l'être : ce qui reste ne le peut pas.
      if (sens === 'remettre' && sienne?.aRemettre && sienne.aRemettre <= fait.laisses.length) epuisees.add(reponse);
      else epuisees.delete(reponse);
      if (fait.message) await noter(talkId, { revision: fait.revision, ajoutes: [fait.message] });
      if (fait.revenus) dire(reponse, motsDe(sens).fait);
      fermer(celle);
      if (talkId === ici) dessiner();
      const ecart = ecartDit(prevu, fait);
      if (ecart) notice(ecart);
    } catch (erreur) {
      bloc.occuper(false);
      notice(erreur.message);
    } finally {
      enRoute.delete(talkId);
    }
  }
  /** « Fichiers remis », un instant, sur l'icône de la réponse. */
  function dire(reponse, mots) {
    const celle = (faite = { reponse, mots });
    annoncer(`${mots}.`);
    // (Une fois le fil en place : un défilement ferme la bulle.)
    setTimeout(() => faite === celle && boutonDe(reponse) && bulles?.show(boutonDe(reponse)), 80);
    setTimeout(() => {
      if (faite !== celle) return;
      const bouton = boutonDe(reponse);
      faite = null;
      // (Encore ouverte, et la souris ailleurs : la bulle part avec ce qu'elle disait.)
      if (bouton?.hasAttribute('aria-describedby') && !bouton.matches(':hover')) bulles?.hide();
      dessiner();
    }, FAIT_MS);
  }

  /** La conversation à l'écran a changé : sa question part, et ce qu'elle a changé se relira à son retour. */
  function regarder() {
    const talkId = conversation() ?? '';
    if (talkId === ici) return;
    ici = talkId;
    lue = '';
    prevision = null;
    retirer();
  }

  return {
    /** La trace de cette réponse : elle connaît ses appels. */
    suit: (article, trace) => void traces.set(article, trace),
    regarder,
    /** Les gestes sous les réponses viennent d'être posés. `libre` : aucune réponse ne s'écrit, rien ne se crée ici. */
    suivre({ libre: oui }) {
      regarder();
      libre = oui;
      if (!libre) {
        lue = '';
        prevision = null;
      }
      dessiner();
      const appel = libre && ici ? dernierAppel(messages()) : '';
      if (!appel || lue === appel) return;
      lue = appel;
      void relire(ici);
    },
    /** Une réponse s'y fait, conduite d'une autre fenêtre : ce que la question annonçait n'est plus sûr. */
    repond: talkId => void (question?.talkId === talkId && retirer()),
    /** Une remise s'est faite dans `talkId`, d'ici ou d'une autre fenêtre. */
    relire,
  };
}
