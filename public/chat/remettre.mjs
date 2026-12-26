/**
 * Remettre les fichiers comme avant une réponse d'Axolithe, et les rétablir : l'icône sous chaque réponse qui en a changé, la
 * question à la place de la saisie, et ce qui se fait. Régénérer ou modifier emporterait cette icône : la question est posée avant, et
 * des fichiers alors remis, une ligne du fil le dit. Le serveur garde ce que l'agent change (`/api/changements`) ; une réponse s'y
 * retrouve par ses appels d'outil, que sa trace connaît.
 */
import { commencePar } from '../ancien-nom.mjs';
import { boutonIcone } from '../composants/bouton.mjs';
import { eteindre, icone, noeud } from '../composants/noeud.mjs';
import { AGENT_TOOLS, estUnAvis } from '../transcript.mjs';
import { blocDeRemise, blocDuDepart, ecartDit, iconeDite, motsDe, remisDits, rienNeRevient } from './demandes/remise.mjs';

/** Le temps où l'icône dit que c'est fait, comme « Copié ». */
const FAIT_MS = 1600;
/** Sa question, dans la file de ce qui vous attend. */
const CLE = 'remise';
/** Le début de la note que le serveur ajoute à la conversation, pour le modèle (axolithe-boucle, `changements/note.rs`). */
const NOTE = 'Note from Axolithe, not written by the user:';
export const estUneNote = message => message?.role === 'user' && message.internal === true && typeof message.content === 'string' && commencePar(message.content, NOTE);
/** Ce qu'Axolithe a noté pour le modèle, sans le montrer : une remise, ou un avis. */
const dAxolithe = message => estUneNote(message) || estUnAvis(message);
/** Le dernier message de la conversation gardée (`archive`), quand il attend dans la saisie : il n'est pas dans le fil (`messages`), que ces notes peuvent finir. Sinon null. */
export function pasParti(archive, messages) {
  const dernier = archive?.incomplete ? archive.messages?.at(-1) : null;
  return dernier?.role === 'user' && !dernier.internal && messages.findLast(message => !dAxolithe(message))?.role !== 'user' ? dernier : null;
}

const appelsDe = messages => messages.flatMap(message => message?.tool_calls ?? []);
/** Ce que le serveur sait de ces messages se redemande quand ceci change : leur dernier appel d'un outil d'agent, ou une note ; '' : rien. */
const repereDe = messages => appelsDe(messages).findLast(appel => AGENT_TOOLS.includes(appel?.function?.name))?.id ?? (messages.some(estUneNote) ? NOTE : '');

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
    /** Les conversations dont une remise partie d'ici se fait, et la révision où la dernière a été notée. */
    enRoute = new Set(),
    notees = new Map();
  let ici = '',
    lue = '', // le repère de la conversation, déjà demandée
    lecture = null, // la demande qui se fait
    libre = false,
    // {talkId, reponse, sens, prevu, bloc} ; avant un départ, son `geste`, et `finir(oui)` : la réponse peut partir
    question = null,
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
  async function relire(talkId, revision = null) {
    // (Celle d'ici, que le fil redit : déjà lue, et la question suivante est peut-être posée.)
    if (enRoute.has(talkId) || (revision !== null && notees.get(talkId) === revision)) return;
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
      let rangee = [...article.children].find(enfant => enfant.matches?.('.message-actions'));
      if (!rangee) article.append((rangee = noeud('div', { classe: 'message-actions' })));
      if (bouton.parentElement !== rangee) rangee.append(bouton);
    }
    allumer();
    direLesRemises();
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

  const messagesDuFil = () => [...fil.children].filter(enfant => enfant.matches?.('.message'));
  /** L'icône pressée reste allumée tant que sa question attend ; avant un départ, ce qui partirait pâlit, sous votre dernier message. */
  function allumer() {
    const articles = messagesDuFil(),
      { geste, reponse } = question ?? {},
      vous = geste ? articles.findLastIndex(article => article.matches('.user')) : Infinity,
      bouton = geste ? fil.querySelector(`.message-actions [data-geste="${geste}"]`) : question && boutonDe(reponse);
    for (const [rang, article] of articles.entries()) article.toggleAttribute('data-partirait', rang > vous);
    for (const autre of fil.querySelectorAll('.message-actions [aria-pressed]')) if (autre !== bouton) autre.removeAttribute('aria-pressed');
    bouton?.setAttribute('aria-pressed', 'true');
  }
  /**
   * Une réponse partie, ses fichiers remis : plus d'icône pour le dire, une ligne le dit. Elle est à la note que le modèle en lit, la
   * dernière entre les réponses qui l'entouraient : sous le message d'où l'on est reparti ; pas encore renvoyé, au bout du fil.
   */
  function direLesRemises() {
    const tous = messages(),
      places = new Map(),
      lignes = [...fil.children].filter(enfant => enfant.matches?.('.remis'));
    if (tous.some(estUneNote)) {
      const rangDe = new Map(tous.flatMap((message, rang) => (message?.tool_calls ?? []).map(({ id }) => [id, rang]))),
        reponses = lues.get(ici) ?? [],
        rangs = reponses.map(({ appels }) => appels.map(appel => rangDe.get(appel)).filter(Number.isInteger));
      for (const [rang, { aRetablir, fichiers }] of reponses.entries()) {
        if (rangs[rang].length) continue;
        // Partie après elles, ce qu'elle a changé gardé : ces fichiers-là ne sont plus comme avant.
        for (const siens of places.values()) for (const fichier of fichiers) if (fichier.etat !== 'remis' && siens.has(fichier.chemin)) siens.set(fichier.chemin, fichier);
        if (!aRetablir) continue;
        const apres = Math.max(-1, ...rangs.slice(0, rang).flat()),
          avant = Math.min(tous.length, ...rangs.slice(rang + 1).flat()),
          note = tous.findLastIndex((message, la) => la > apres && la < avant && estUneNote(message));
        if (note < 0) continue;
        const place = tous.slice(0, note).filter(message => message.role === 'user' && !message.internal).length;
        places.set(place, new Map([...(places.get(place) ?? []), ...fichiers.map(fichier => [fichier.chemin, fichier])]));
      }
    }
    const articles = messagesDuFil(),
      vous = articles.filter(article => article.matches('.user'));
    for (const [place, fichiers] of places) {
      if (![...fichiers.values()].some(({ etat }) => etat === 'remis')) continue;
      const ligne = lignes.shift() ?? noeud('p', { classe: 'note-du-fil remis' }, icone('annule'), noeud('span')),
        dessus = vous[place] ?? articles.at(-1);
      ligne.lastElementChild.textContent = remisDits([...fichiers.values()]);
      if (!dessus) fil.prepend(ligne);
      else if (dessus.nextElementSibling !== ligne) dessus.after(ligne);
    }
    for (const ligne of lignes) ligne.remove();
  }

  /** Ce qui se ferait, demandé au serveur ; null : il n'a pas pu le dire, c'est dit, ou la page a continué pendant ce temps. */
  async function prevoirIci(reponse, sens) {
    const celle = (prevision = {});
    try {
      const prevu = await prevoir(ici, reponse, sens);
      return prevision === celle ? prevu : null;
    } catch (erreur) {
      notice(erreur.message);
      return null;
    } finally {
      if (prevision === celle) prevision = null;
    }
  }
  /** L'icône pressée : ce qui se ferait est demandé au serveur, puis la question prend la place de la saisie. */
  async function demander(article) {
    const reponse = reponsesIci().get(article),
      dite = reponse && iconeDite(reponse, epuisees.has(reponse.id));
    if (!dite || prevision || faite) return;
    if (question?.reponse === reponse.id && !question.geste) return question.bloc.element.focus({ preventScroll: true });
    const prevu = await prevoirIci(reponse.id, dite.sens);
    if (!prevu) return;
    // Plus rien à dire d'elle : changée d'ailleurs.
    if (rienNeRevient(prevu) && !prevu.laisses?.length) return void relire(ici);
    const celle = { talkId: ici, reponse: reponse.id, sens: dite.sens, prevu };
    celle.bloc = blocDeRemise(prevu, reponse.fichiers, { remettre: () => void faire(celle), laisser: () => fermer(celle) });
    poser(celle);
  }

  /** Les réponses qui partiraient tout entières avec les messages depuis `depuis`, la dernière d'abord, et dont des fichiers sont changés. */
  function partantes(depuis) {
    const tous = messages(),
      [restent, partent] = [tous.slice(0, depuis), tous.slice(depuis)].map(eux => new Set(appelsDe(eux).map(({ id }) => id)));
    return (lues.get(ici) ?? []).filter(({ aRemettre, appels }) => aRemettre && appels.some(appel => partent.has(appel)) && !appels.some(appel => restent.has(appel))).reverse();
  }
  /**
   * Les messages depuis `depuis` vont partir, par le geste `geste` (`refaire` ou `ecrit`), et avec eux ce qui remettrait leurs fichiers.
   * Vrai : ils le peuvent, rien n'est perdu ou vous avez répondu ; ce que vous annulez l'est déjà.
   */
  async function avantDePartir({ depuis, geste }) {
    if (question?.geste === geste) return void question.bloc.element.focus({ preventScroll: true });
    await lecture;
    for (const reponse of partantes(depuis)) if (prevision || !(await departDe(reponse, geste))) return false;
    return true;
  }
  async function departDe({ id, fichiers }, geste) {
    const prevu = await prevoirIci(id, 'remettre');
    if (!prevu || rienNeRevient(prevu)) return Boolean(prevu);
    return new Promise(finir => {
      const celle = { talkId: ici, reponse: id, sens: 'remettre', prevu, geste, finir };
      celle.bloc = blocDuDepart(geste, prevu, fichiers, { annuler: () => void faire(celle), garder: () => fermer(celle, true), renoncer: () => fermer(celle) });
      poser(celle);
    });
  }

  /** Une question à la fois : elle prend la place de celle qui attendait. */
  function poser(celle) {
    const avant = question;
    question = celle;
    allumer();
    demandes.poser(CLE, { talkId: celle.talkId, demande: { kind: 'remise' }, bloc: celle.bloc, devant: true });
    avant?.finir?.(false);
  }
  /** `oui` : la réponse peut partir. */
  function retirer(oui = false) {
    if (!question) return;
    const { finir } = question;
    question = null;
    allumer();
    demandes.retirer(CLE);
    finir?.(oui);
  }
  /** Répondue. */
  const fermer = (celle, oui) => question === celle && retirer(oui);
  async function faire(celle) {
    const { talkId, reponse, sens, prevu, bloc, geste } = celle;
    if (enRoute.has(talkId)) return;
    bloc.occuper(true);
    enRoute.add(talkId);
    try {
      await pret();
      const fait = await (await api(route(talkId, reponse, sens), {})).json(),
        sienne = fait.reponses?.find(autre => autre.id === reponse);
      lues.set(talkId, fait.reponses ?? []);
      notees.set(talkId, fait.revision);
      // Remis tout ce qui pouvait l'être : ce qui reste ne le peut pas.
      if (sens === 'remettre' && sienne?.aRemettre && sienne.aRemettre <= fait.laisses.length) epuisees.add(reponse);
      else epuisees.delete(reponse);
      if (fait.message) await noter(talkId, { revision: fait.revision, ajoutes: [fait.message] });
      const ecart = ecartDit(prevu, fait);
      // Rien n'est revenu : la réponse ne part pas.
      if (geste && !fait.revenus) throw new Error(ecart || 'Vos fichiers n’ont pas pu revenir comme avant.');
      if (fait.revenus && !geste) dire(reponse, motsDe(sens).fait);
      fermer(celle, true);
      if (talkId === ici) dessiner();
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
      // (Une réponse s'écrit : ce qu'on sait des autres suffit.)
      const repere = ici && (libre || !lues.has(ici)) ? repereDe(messages()) : '';
      if (!repere || lue === repere) return;
      lue = repere;
      lecture = relire(ici);
    },
    avantDePartir,
    /** Les messages depuis `depuis` ne partent pas d'eux-mêmes : des fichiers ne pourraient plus être remis. */
    retient: depuis => partantes(depuis).length > 0,
    /** Une réponse s'y fait, conduite d'une autre fenêtre : ce que la question annonçait n'est plus sûr. */
    repond: talkId => void (question?.talkId === talkId && retirer()),
    /** Une remise s'est faite dans `talkId`, d'ici ou d'une autre fenêtre. */
    relire,
  };
}
