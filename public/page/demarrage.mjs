/**
 * Le démarrage : les pièces de l'accueil dites à mesure qu'elles sont prêtes, le Studio et les LLM lus d'avance, et ce que le
 * serveur dit des conversations.
 */
// (0.6.601) The pieces of the home, in their order (piecesReady); and the first screens read (firstScreens), which
// « Studio » clicked before them waits for, to open whole (clickStudio). (0.6.911) « capsule », the word of the scene of
// the window (desktop/dist/scene.js), is the right part of the bar now: Axolithe and the settings.
const PIECES = ['barre', 'capsule', 'fil', 'saisie', 'recentes'];

export function demarrage(axolithe) {
  const {
    $, state, refreshHistory, nameHere, ecriteAuServeur, refreshStatus, suivreLaReponseQuiVientSeule, answering, readAgain,
    llmsAhead,
  } = axolithe;
  let screensRead;
  const screensDone = new Promise(resolve => {
    screensRead = resolve;
  });
  /** Ce que le serveur dit des projets, des conversations et des réponses, d'où qu'elles viennent. */
  function ecouterLesConversations() {
    state.fil.ecouter('projets', ({ projects }) => axolithe.projectUI.recevoir(projects));
    state.fil.ecouter('memoire', evenement => axolithe.memoireUI.recevoir(evenement));
    state.fil.ecouter('conversation', ({ id, revision, title, echec, ajoutes, remplace, retire, toutes, projet, aRelire }) => {
      // Tout l'historique mis à la corbeille d'une autre fenêtre : les onglets qui ne sont pas à l'écran partent avec lui.
      if (toutes) {
        const parties = (state.historyItems ?? []).map(item => item.id).filter(une => une !== state.conversationId);
        return void refreshHistory()
          .then(() => parties.forEach(une => state.historyItems.some(item => item.id === une) || axolithe.tabsUI.retiree(une)))
          .catch(() => {});
      }
      axolithe.tabsUI.echec(id, echec);
      if (title) nameHere(id, title);
      if (projet) axolithe.projectUI.devenue({ id, title, projectId: projet });
      // (Ce qu'une réponse y écrit se lit à sa fin : d'ici là, cette page garde la révision qu'elle a lue.)
      // Une conversation qu’elle citait s’est effacée.
      if (aRelire && state.revisions?.get(id) !== revision) void readAgain(id, { dit: false });
      if (ajoutes?.length || remplace || retire) void ecriteAuServeur(id, { revision, ajoutes: ajoutes ?? [], remplace, retire });
      // Written by the server, not by this page: the list learns of it (a reload comes back to it, rememberTab). (22/12) Partie
      // avec la seule création qu'elle avait : elle quitte la liste, et son onglet si elle n'est pas à l'écran.
      const partie = state.saveHistory && !Number.isInteger(revision);
      if (partie && state.conversationId !== id) axolithe.tabsUI.retiree(id);
      if (partie === (state.historyItems ?? []).some(item => item.id === id)) void refreshHistory().catch(() => {});
    });
    /** L'état lu pendant une réponse dit le modèle occupé, et un modèle en ligne ne redit pas de lui-même qu'il est libre, un instant après elle : « Envoyer » restait grisé. */
    async function modeleLibere() {
      for (let essai = 0; essai < 10 && state.status?.busy; essai++) {
        if (essai) await new Promise(suite => setTimeout(suite, 200));
        await refreshStatus();
      }
    }
    // Une réponse finie que cette page ne suivait pas (une autre fenêtre, ou finie avant qu'elle ne la suive).
    const seules = new Set();
    state.fil.ecouter('tour', ({ quoi, etat, id: tourId, tour, conversationId: id }) => {
      if (quoi === 'etat') state.remises?.repond(id);
      if (quoi === 'etat' && tour?.suite && !seules.has(tourId)) {
        seules.add(tourId);
        void suivreLaReponseQuiVientSeule(id);
        return;
      }
      if (quoi !== 'etat' || !['fini', 'interrompu', 'echec'].includes(etat)) return;
      void modeleLibere();
      if (answering(id)) return;
      if (state.saveHistory && state.conversationId === id) void readAgain(id, { dit: false });
    });
  }
  /** Ce qui a été écrit pendant le démarrage est encore dans la saisie, et le message envoyé part. */
  function partirDeCeQuiEstEcrit() {
    const saisie = $('prompt'),
      ecrit = state.ecritAuDepart ?? '';
    if (ecrit.trim() && !saisie.value.includes(ecrit)) {
      saisie.value = [saisie.value, ecrit].filter(texte => texte.trim()).join('\n');
      saisie.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (state.envoiAttendu) $('chat-form').requestSubmit();
  }
  /** « Vos LLM » lus une fois la page dessinée et au repos. */
  function lireLesLLMEnAvance() {
    void screensDone.then(atRest).then(llmsAhead).catch(() => {});
  }
  /** Le prochain instant où la page n'a rien à faire, deux secondes au plus. */
  function atRest() {
    return new Promise(done => (globalThis.requestIdleCallback ? requestIdleCallback(done, { timeout: 2000 }) : setTimeout(done, 200)));
  }
  /**
   * (0.6.565, his word of 1/12: « inclure absolument toutes les choses qui sont à charger dans le chargement 
   * d'Axolithe ») What the first screens show, read before the page says it is ready: its fonts (a text drawn before its
   * font changed shape as it came), the tools and the takes of the Studio, and the Studio drawn once out of sight, so
   * that its pictures are there. Measured on a first opening of the Studio just after the launch: its pictures came
   * 160 to 200 ms after the click, and it was drawn again twice (at 350 and 760 ms). The window of Axolithe (desktop/)
   * keeps its screen of launch until then; in a browser nothing waits for it. Never more than six seconds.
   */
  function screensReady() {
    document.documentElement.dataset.ready = 'true';
    // (0.6.601) Whatever came of the start (a failure too): every piece of the home is shown, and the Studio clicked
    // meanwhile opens.
    piecesReady(...PIECES);
    performance.mark?.('axolithe:pret');
    state.screensRead = true;
    screensRead();
    // Started: a file of the program that fails at a later loading is a first failure again (boot-guard.js).
    try {
      sessionStorage.removeItem('axolithe-boot-retry');
    } catch {
      // (No storage.)
    }
  }
  /**
   * (0.6.601) The pieces of the home, as they are ready, on <html> (`data-pret`) with a mark of the moment
   * (`axolithe:barre`…). In the window of Axolithe, the scene of its start (desktop/dist/scene.js, `data-scene`) shows each
   * as it comes, in 0.5 s and 8 px from below (chat/accueil.css), and takes the page as usable once the first four are there;
   * in a browser nothing waits for them. Each is said once, in this order whatever the order of the calls.
   */
  function piecesReady(...names) {
    const root = document.documentElement,
      ready = new Set((root.dataset.pret || '').split(' ').filter(Boolean));
    for (const name of names) {
      if (!PIECES.includes(name) || ready.has(name)) continue;
      ready.add(name);
      performance.mark?.('axolithe:' + name);
    }
    const said = PIECES.filter(name => ready.has(name)).join(' ');
    if (root.dataset.pret !== said) root.dataset.pret = said;
  }
  /**
   * (0.6.601) Once the Éclipse of the scene of the window no longer moves (desktop/dist/scene.js: `data-scene` gone, or
   * « fin »), three seconds at most; at once in a browser.
   */
  function sceneStill() {
    const root = document.documentElement,
      still = () => !root.dataset.scene || root.dataset.scene === 'fin';
    if (still()) return Promise.resolve();
    return new Promise(done => {
      const look = new MutationObserver(() => {
        if (!still()) return;
        look.disconnect();
        done();
      });
      look.observe(root, { attributes: true, attributeFilter: ['data-scene'] });
      setTimeout(() => {
        look.disconnect();
        done();
      }, 3000);
    });
  }
  /** (0.6.601) The recent conversations, once their pictures are there (1.2 s at most): they come last. */
  async function recentReady() {
    const pictures = [...$('resume-list').querySelectorAll('img')].map(picture => picture.decode?.().catch(() => {}));
    await Promise.race([Promise.all(pictures), new Promise(done => setTimeout(done, 1200))]);
    piecesReady('recentes');
  }
  async function firstScreens() {
    const within = ms => new Promise(done => setTimeout(done, ms)),
      // A picture of the Studio is not read while the Studio is out of sight: read here by its address, it is there
      // (kept by the browser) when the Studio shows it.
      picture = address =>
        new Promise(done => {
          const image = new Image();
          image.onload = image.onerror = done;
          image.src = address;
        });
    try {
      await Promise.race([
        (async () => {
          const fonts = [...(document.fonts ?? [])].map(face => face.load().catch(() => {}));
          const read = axolithe.studioUI.prefetch();
          // (0.6.601) In the window of Axolithe, the Studio drawn out of sight once the Éclipse of its start is in place:
          // its flight is not held by the page at work (sceneStill).
          await sceneStill();
          await read;
          // Out of sight (the Chat is on screen): its pictures are asked for now, not at the first click on « Studio ».
          if (document.body.dataset.view !== 'studio') axolithe.studioUI.render();
          const addresses = [...$('studio-view').querySelectorAll('img')].map(image => image.currentSrc || image.src);
          await Promise.all([...fonts, ...[...new Set(addresses.filter(Boolean))].map(picture)]);
        })(),
        within(6000),
      ]);
    } catch {
      // Said when the Studio opens, which reads them again.
    } finally {
      screensReady();
    }
  }
  return {
    screensDone, ecouterLesConversations, partirDeCeQuiEstEcrit, lireLesLLMEnAvance, screensReady, piecesReady, recentReady,
    firstScreens,
  };
}
