/**
 * Un modèle ou un moteur qui manque : ses tailles, ses mots, et la carte qui le télécharge, au fil (le bloc des
 * demandes, chat/demandes/). Les mêmes mots servent au Studio, à la Bobine et aux Paramètres.
 */
import { blocDeDemande } from './chat/demandes/bloc.mjs';
import { noeud } from './composants/noeud.mjs';
import { licenseBlock, restrictedOf } from './model-licenses.mjs';

const KINDS = { video: 'Vidéo', audio: 'Son', image: 'Image' };
// (0.6.555) TRELLIS, downloaded from its page of the Studio.
KINDS.object = 'Objet 3D';
// What the server says of a download whose file Windows holds a moment (axolithe-models/telechargements.rs).
const WAITING = /en attente que Windows libère/;

/** « 28,6 Go », « 578 Mo ». */
export function sizeText(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 3) return (value / 1024 ** 3).toFixed(1).replace('.', ',') + ' Go';
  return Math.max(1, Math.round(value / 1024 ** 2)).toLocaleString('fr-FR') + ' Mo';
}

/**
 * (0.6.225) What a download that is converted afterwards asks of the disk (the offer says `convert`, and `room`:
 * what is left to fetch plus the converted files written beside their sources before those leave): one
 * sentence, '' for a download that is not converted.
 */
export function roomText(offer) {
  if (!offer?.convert || !(offer.room > 0)) return '';
  return `Il faut ${sizeText(offer.room)} de place libre : après le téléchargement, les fichiers sont convertis pour le moteur d’Axolithe, puis les originaux sont effacés.`;
}

/** (0.6.479) An offer of the engine alone: the files of its model are all here, on a new installation. */
export const engineOnly = offer =>
  Array.isArray(offer?.files) && !offer.files.length && Number(offer?.engine?.bytes) > 0;
/**
 * (0.6.479) The engine of a new installation, which the same click prepares after the files (`offer.engine`, about
 * what it downloads): one sentence, '' when it is there already. `size`: how the page beside it writes a size.
 */
export function engineText(offer, size = sizeText) {
  const bytes = Number(offer?.engine?.bytes) || 0;
  if (!(bytes > 0)) return '';
  // Its files all here (Qwen-Image-Edit downloaded on a new installation, 27/11): the engine alone.
  if (engineOnly(offer))
    return (
      `Les fichiers sont là : il manque le moteur de génération d’Axolithe, environ ${size(bytes)}, ` +
      'installé une seule fois pour tous les modèles.'
    );
  return (
    `Le moteur de génération d’Axolithe se télécharge avec : environ ${size(bytes)}, ` +
    'une seule fois pour tous les modèles.'
  );
}
/** (0.6.479) What a click on « Télécharger » fetches in all: `bytes` of files, and the engine of a new installation. */
export const withEngine = (bytes, offer) => (Number(bytes) || 0) + (Number(offer?.engine?.bytes) || 0);
/**
 * (0.6.503) What a download offered lacks, as the head of its card says it: the engine of a new installation alone,
 * several files (« des fichiers », decision of 27/11), or one. The card of a proposal says it in its own head.
 */
export const lackingText = missing =>
  engineOnly(missing)
    ? 'Il manque le moteur de génération'
    : missing?.files?.length > 1
      ? 'Il manque des fichiers'
      : 'Il manque un fichier';
/** (0.6.479) What a download says while the engine is prepared after its files, '' before and after. */
export function engineWait(job) {
  if (job?.engine !== 'preparing') return '';
  return /^Démarrage/.test(job.current || '')
    ? 'Démarrage du moteur de génération…'
    : 'Préparation du moteur de génération : quelques minutes, une seule fois.';
}

/** Sous le haut de la conversation : son masque (14 px), et un peu d'air. */
const MARGE = 22;

/**
 * (0.6.493) Une carte plus haute que la conversation (les six fichiers et les deux licences de LTX 2.5 en 1280 × 720) :
 * sa tête reste à l'écran. La page tient la conversation à sa fin quand elle grandit (son ResizeObserver, posé avant,
 * répond donc avant) ; ici, dans la même image, avant le dessin, la conversation remonte jusqu'à la tête de la carte.
 */
function gardeSaTete(carte) {
  const Veille = globalThis.ResizeObserver;
  if (typeof Veille !== 'function') return;
  const veille = new Veille(() => {
    veille.disconnect();
    const zone = carte.closest?.('.chat-area');
    if (!zone || !carte.isConnected) return;
    const sous = zone.getBoundingClientRect().top + MARGE - carte.getBoundingClientRect().top;
    if (sous > 0) zone.scrollBy?.({ top: -sous, behavior: 'instant' });
  });
  veille.observe(carte);
}

/**
 * Une demande dont le workflow n'a pas un fichier : le bloc des demandes, au fil. Ce qui manque et sa taille, puis
 * « Télécharger » ; pendant qu'il se fait, son pourcentage et « Arrêter » (ce qui est pris est gardé, il repart de là) ;
 * le fichier là, `onReady()` : vrai quand la page a renvoyé la demande, sinon « Reprendre la demande » (`onResume`), car
 * un message renvoyé des heures plus tard arriverait hors de propos. Les licences à conditions se lisent et se
 * confirment d'abord. Sans jeton pour un modèle à accès réservé, « Ouvrir mon compte » (`onAccount`) mène à
 * Paramètres › Cloud › Hugging Face.
 */
export function missingFileCard({ host, request, api, onReady = () => false, onResume = () => {}, onAccount = null, poll = 1000, wait = null }) {
  const missing = request.missing,
    // (0.6.479) Ses fichiers tous là, le moteur d'une installation neuve seul à prendre.
    alone = engineOnly(missing),
    card = noeud('div', { classe: 'manque-carte' }),
    pause = wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
    // Les licences à conditions de ces fichiers : lues et acceptées avant le téléchargement.
    restricted = restrictedOf(missing.files);
  // (0.6.479) « des fichiers » quand il y en a plusieurs, comme la phrase du chat le dit (app.js).
  const plural = missing.files?.length > 1,
    lacking = lackingText(missing),
    titre = [lacking, KINDS[request.mediaType] ?? KINDS.image, request.workflowName].filter(Boolean).join(' · ');
  let state = 'idle',
    left = missing.left || missing.bytes,
    received = 0,
    // (0.6.479) Avec le moteur d'une installation neuve, que le serveur compte aussi dans le travail.
    total = withEngine(missing.bytes, missing),
    error = '',
    // Dit pendant que Windows tient le fichier juste pris, ou que le moteur se prépare.
    waiting = '',
    following = false,
    starting = false,
    gone = false,
    // (0.6.479) Sa source demande un compte dont le jeton n'est pas sur cet ordinateur.
    tokenNeeded = missing.needsToken === true,
    // Ce qui est dessiné : le bloc n'est refait que s'il change, sinon seule l'avancée s'écrit.
    dessine = '',
    avance = null;
  const account =
    `${request.workflowName || 'Ce modèle'} demande un compte Hugging Face : acceptez la licence` +
    `${missing.page ? ' sur ' + missing.page : ''} avec ce compte, ` +
    'créez un jeton de lecture sur huggingface.co/settings/tokens, ' +
    'puis enregistrez votre jeton dans Paramètres › Cloud › Hugging Face.';

  const phrase = () =>
    // (0.6.479) Où se fait le jeton, dit avec le reste, et le moteur que le bouton compte.
    tokenNeeded
      ? [account, engineText(missing)].filter(Boolean).join(' ')
      : alone
        ? engineText(missing)
        : [
            (plural ? 'Ils vont' : 'Il va') +
              ' dans votre dossier des modèles, depuis Hugging Face. ' +
              'Le téléchargement reprend où il en était si vous l’arrêtez.',
            roomText(missing),
            engineText(missing),
          ]
            .filter(Boolean)
            .join(' ');

  function boutons() {
    const taille = sizeText(withEngine(left, missing)),
      annuler = { mot: 'Annuler', sorte: 'doux', action: () => cancel() };
    if (state === 'running') return [{ mot: 'Arrêter', sorte: 'creux', action: () => void stop() }];
    if (state === 'ready') return [{ mot: 'Reprendre la demande', sorte: 'oui', action: () => onResume() }];
    if (state === 'done') return [];
    if (state === 'confirm')
      return [
        { mot: 'J’ai lu, télécharger · ' + taille, sorte: 'oui', action: () => void confirm() },
        { mot: 'Retour', sorte: 'doux', action: () => back() },
      ];
    const aller = { mot: 'Télécharger · ' + taille, sorte: 'oui', action: () => void start() };
    if (!tokenNeeded) return [aller, annuler];
    // (0.6.479) Grisé faute de jeton, la raison dans sa bulle : « Ouvrir mon compte » est ce qui débloque.
    const compte = onAccount && { mot: 'Ouvrir mon compte', sorte: 'oui', action: () => onAccount(account) };
    return [compte, { ...aller, sorte: 'creux', eteint: account }, annuler].filter(Boolean);
  }

  function corps() {
    const files = alone ? [{ file: 'Moteur de génération d’Axolithe', size: missing.engine.bytes }] : missing.files,
      licences = licenseBlock({ node: (balise, classe, texte) => noeud(balise, { classe, texte }), files: missing.files, confirm: state === 'confirm' }),
      parts = [
        noeud(
          'ul',
          { classe: 'manque-fichiers' },
          ...files.map(file =>
            noeud(
              'li',
              { classe: 'manque-fichier' },
              noeud('span', { classe: 'manque-nom mono coupe', texte: file.file }),
              noeud('span', { classe: 'manque-taille mono', texte: file.size ? sizeText(file.size) : '' }),
            ),
          ),
        ),
        noeud('p', { classe: 'demande-phrase manque-note', texte: phrase() }),
        licences,
        error && noeud('p', { classe: 'manque-erreur', role: 'alert', texte: error }),
      ];
    avance = null;
    if (state === 'running') {
      const pourcentage = noeud('span', { classe: 'pourcentage', role: 'progressbar', 'aria-label': 'Avancée du téléchargement', 'aria-valuemin': '0', 'aria-valuemax': '100' }),
        compte = noeud('span', { classe: 'manque-compte mono' }),
        attend = noeud('p', { classe: 'demande-phrase manque-attente', role: 'status' });
      avance = { pourcentage, compte, attend };
      parts.push(noeud('div', { classe: 'manque-avancee' }, pourcentage, compte), attend);
    } else if (state === 'confirm') {
      const several = restricted.length > 1;
      parts.push(noeud('p', { classe: 'manque-question', texte: `Vous avez lu ${several ? 'ces licences' : 'cette licence'} et vous en acceptez les conditions ?` }));
    } else if (state === 'done') {
      const there = alone ? 'Le moteur est prêt' : plural ? 'Les fichiers sont là' : 'Le fichier est là';
      parts.push(noeud('p', { classe: 'manque-fait', texte: `${there}. Je reprends votre demande…` }));
    } else if (state === 'ready') parts.push(noeud('p', { classe: 'manque-fait', texte: `${request.workflowName} est prêt` }));
    return noeud('div', { classe: 'manque-corps' }, ...parts.filter(Boolean));
  }

  function render() {
    if (gone) return;
    const cle = JSON.stringify([state, tokenNeeded, error, left]);
    if (cle !== dessine) {
      const tenait = card.contains(document.activeElement),
        nouveau = dessine !== '';
      dessine = cle;
      const bloc = blocDeDemande({
        nom: lacking,
        titre,
        corps: corps(),
        boutons: boutons(),
        etat: state === 'running' ? 'en-cours' : state === 'done' || state === 'ready' ? 'fait' : 'a-vous',
      });
      // (Elle n'arrive qu'une fois.)
      if (nouveau) bloc.element.classList.add('posee');
      card.replaceChildren(bloc.element);
      // Le clavier reste dans la carte quand elle change d'état.
      if (tenait) bloc.element.focus({ preventScroll: true });
    }
    if (!avance) return;
    const part = Math.round(total ? Math.min(100, (received / total) * 100) : 0);
    avance.pourcentage.textContent = `${part}\u00a0%`;
    avance.pourcentage.setAttribute('aria-valuenow', String(part));
    avance.compte.textContent = `${sizeText(received)} / ${sizeText(total)}`;
    avance.attend.textContent = waiting;
    avance.attend.hidden = !waiting;
  }
  /** « Télécharger »: at once under free licences; one with conditions is shown alone and confirmed first. */
  async function start() {
    // (0.6.479) Not without its token: the server refuses it (its button is greyed meanwhile).
    if (tokenNeeded) return;
    if (!restricted.length) return download(false);
    error = '';
    state = 'confirm';
    render();
  }
  /** « J’ai lu, télécharger »: the download, with the word that the licences were read. */
  const confirm = () => download(true);
  function back() {
    state = 'idle';
    render();
  }
  async function download(accepted) {
    // (0.6.288) One start at a time: a second click before the answer is refused by the server (« déjà en
    // cours »), and its refusal put the card back to « Télécharger », an error over a download that goes on.
    if (starting) return;
    starting = true;
    error = '';
    try {
      const job = await (
        await api('downloads/start', { id: missing.workflowId, ...(accepted ? { accepted: true } : {}) })
      ).json();
      ({ received = 0, total = total } = job);
      state = 'running';
    } catch (failure) {
      state = 'idle';
      error = failure.message;
    } finally {
      starting = false;
    }
    render();
    if (state === 'running') await follow();
  }
  /** The download as it goes (GET /api/downloads), until the file is there, stopped or failed. */
  async function follow() {
    if (following) return;
    following = true;
    try {
      while (!gone && card.isConnected !== false) {
        const { job } = await (await api('downloads')).json();
        if (job.workflowId !== missing.workflowId && job.state === 'running') {
          state = 'idle';
          error = `Un autre téléchargement est en cours (${job.name}) : attendez sa fin.`;
          return;
        }
        if (job.state === 'done' && job.workflowId === missing.workflowId) {
          // Sent again by the page, or left to the user (the conversation moved meanwhile).
          state = onReady() ? 'done' : 'ready';
          render();
          return;
        }
        if (job.state === 'cancelled' || job.state === 'error' || job.state === 'idle') {
          state = 'idle';
          // (0.6.479) The job counts the engine of a new installation too: what is left of the files alone, none
          // once it stopped while the engine was prepared (its files are all there then).
          const engine = job.engine && job.engine !== 'ready' ? Number(missing.engine?.bytes) || 0 : 0;
          left =
            job.engine === 'preparing' ? 0 : Math.max(0, (job.total || total) - (job.received || 0) - engine) || left;
          if (job.state === 'error') error = job.error;
          return;
        }
        received = job.received;
        total = job.total || total;
        waiting = WAITING.test(job.current ?? '') ? job.current : engineWait(job);
        render();
        await pause(poll);
      }
    } catch (failure) {
      state = 'idle';
      error = failure.message;
    } finally {
      following = false;
      render();
    }
  }
  async function stop() {
    try {
      await api('downloads/cancel', {});
    } catch (failure) {
      error = failure.message;
    }
  }
  /** « Annuler » : la carte s'en va, une ligne le dit à sa place. */
  function cancel() {
    gone = true;
    card.remove();
    host.append(noeud('p', { classe: 'message-step', texte: 'Proposition annulée.' }));
  }
  /**
   * (0.6.479) A token saved in Paramètres › Cloud › Hugging Face (cloud-settings.mjs): « Télécharger » comes
   * back.
   */
  function tokenSaved(event) {
    if (gone || card.isConnected === false)
      return globalThis.document?.removeEventListener?.('axolithe:token', tokenSaved);
    if (!tokenNeeded || !event?.detail?.hasToken) return;
    tokenNeeded = false;
    render();
  }
  if (tokenNeeded) globalThis.document?.addEventListener?.('axolithe:token', tokenSaved);
  render();
  host.append(card);
  gardeSaTete(card);
  // A download of this file already under way (stopped and started again from the settings).
  void api('downloads')
    .then(response => response.json())
    .then(({ job, hasToken } = {}) => {
      // (0.6.479) Its token saved since the card was made (a conversation opened again later).
      if (hasToken && tokenNeeded) tokenSaved({ detail: { hasToken } });
      if (job?.state === 'running' && job.workflowId === missing.workflowId) {
        state = 'running';
        ({ received = 0, total = total } = job);
        waiting = WAITING.test(job.current ?? '') ? job.current : engineWait(job);
        render();
        return follow();
      }
    })
    .catch(() => {});
  return { card, start, confirm, back, stop, cancel };
}
