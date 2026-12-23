/**
 * Une création du Studio ou d'une bobine, laissée à la file du serveur (file.mjs) puis suivie jusqu'à sa fin. La page peut
 * se fermer : le serveur fait la file et écrit chaque création dans sa conversation.
 */
const PAS = 600;
const FINIS = new Set(['done', 'error', 'cancelled']);

/**
 * `run(proposition, suivi)` met une proposition au bout de la file, ou, sans elle, suit `suivi.element` qui y est déjà.
 * `suivi` : { element, signal, conversationId, project, bobine, bobinePlace, onQueued(id), onStart, onProgress(mot, fraction,
 * apercu, temps), onForme(cadre) : { media, largeur, hauteur } de ce qui se crée, dit une fois }. Rend { record }, { failed, error }, { cancelled }, ou { made: true } quand la prise est faite sans que
 * son travail se lise encore (la suivante est déjà partie). `inconnue()` : la création en cours que personne ne suit ici.
 */
export function parLaFile({ api, file, pause = ms => new Promise(suite => setTimeout(suite, ms)) }) {
  const suivies = new Set();
  let ajouts = 0;
  /** Le prochain changement de la file, un arrêt demandé, ou `ms`. */
  const attendre = (signal, ms = 0) =>
    new Promise(suite => {
      const fini = () => {
        oublier();
        signal?.removeEventListener?.('abort', fini);
        suite();
      };
      const oublier = file.ecouter(fini);
      signal?.addEventListener?.('abort', fini, { once: true });
      if (ms) void pause(ms).then(fini);
    });
  async function laisser(proposition, { conversationId, project, bobine, bobinePlace }) {
    ajouts++;
    try {
      const { element } = await file.ajouter({
        requestId: proposition.requestId,
        approvalToken: proposition.approvalToken,
        trace: bobine ? 'bobine' : 'studio',
        conversationId,
        project,
        ...(bobinePlace ? { bobine: bobinePlace } : {}),
      });
      suivies.add(element.id);
      return element;
    } finally {
      ajouts--;
    }
  }
  async function run(proposition, suivi = {}) {
    const { signal, onQueued, onStart, onProgress = () => {}, onForme } = suivi,
      { id, callId } = proposition ? await laisser(proposition, suivi) : suivi.element;
    suivies.add(id);
    onQueued?.(id);
    let job = null,
      parti = false,
      forme = null,
      coupee = false,
      refus = 0;
    /** Son travail, s'il se lit encore : le serveur ne garde que le dernier. */
    const lire = async element => {
      const vu = await api('tools/job').then(reponse => reponse.json()).catch(() => null);
      if (vu && (vu.id === (element?.jobId ?? job?.id) || (callId && vu.callId === callId))) job = vu;
    };
    try {
      for (;;) {
        const ici = file.elements().find(un => un.id === id);
        if (ici?.etat === 'echec') return { record: null, failed: true, error: ici.erreur || 'La création a échoué.' };
        if (ici?.etat === 'encours') {
          if (!parti) onStart?.();
          parti = true;
          await lire(ici);
          // Finie : la file le dit sur le fil ; lue ici aussi, au cas où il se serait tu.
          if (FINIS.has(job?.state)) await file.lire();
          if (!forme && job?.proposal?.cadre) onForme?.((forme = job.proposal.cadre));
          if (job)
            onProgress(
              job.phase === 'chargement' ? 'Chargement' : job.progress || '',
              job.phase === 'chargement' ? null : (job.fraction ?? null),
              job.previewUrl ?? null,
              job.elapsed ?? null,
            );
        }
        // Arrêtée : retirée si elle attend, coupée si elle se crée (la suivante part). Partie à l'instant, la file ne la
        // retire plus : l'arrêt se redemande, quelques secondes au plus.
        if (signal?.aborted && !coupee && ici) {
          const arret = ici.etat === 'attend' ? file.retirer(id) : api('tools/cancel', { jobId: ici.jobId ?? job?.id });
          coupee = await arret.then(
            () => true,
            () => ++refus >= 10,
          );
          if (refus) await attendre(null, PAS);
          continue;
        }
        if (!ici) {
          if (parti && !FINIS.has(job?.state)) await lire(null);
          if (signal?.aborted && !job?.record) return { record: null, cancelled: true };
          if (job?.state === 'cancelled') return { record: null, cancelled: true };
          if (job?.state === 'error') return { record: null, failed: true, error: job.error || 'La création a échoué.' };
          if (job?.record) return { record: job.record };
          return parti ? { record: null, made: true } : { record: null, cancelled: true };
        }
        await attendre(signal?.aborted ? null : signal, ici.etat === 'encours' ? PAS : 0);
      }
    } finally {
      suivies.delete(id);
    }
  }
  return {
    run,
    inconnue: () => {
      const element = file.enCours();
      return ajouts || !element || element.origine === 'chat' || suivies.has(element.id) ? null : element;
    },
  };
}
