/**
 * La réponse à une proposition : créée, refusée ; le personnage à vérifier ; une question posée.
 */
import { BUSY_HERE } from '../mots.mjs';

export function repondre(studio) {
  const {
    etat, $, api, node, icon, blocked, elsewhere, reveal, answer, dictation, wait, whyNot, setMode, greyedWhy, edits,
    current, request, drafts, roleOfSlot, releaseInputs, render, giveBackSeed, accept, letGo, holdAt, kept, rendreAvant,
    button,
  } = studio;
  /**
   * (0.6.558, relecture B3) « vas-y », or « oui » to a proposal without a question: its « Générer », once the proposal
   * is set (its values read, Moodix AI done setting it), and only as « Générer » would go, never past what greys it.
   * Said too early, it was taken for a refusal (app.js declined the proposal); during the setting of its scene, it went
   * without the prompt written from it. Resolves { went } once pressed, { why } when « Générer » stays greyed or the
   * proposal is not set in 30 s, { gone } when no proposal is there (any more). Asked twice, one answer.
   */
  let going = null;
  function goWhenSet() {
    if (!etat.proposal) return Promise.resolve({ gone: true });
    if (going?.proposal === etat.proposal) return going.promise;
    const current = etat.proposal,
      unset = () => !current.values || Boolean(etat.ai) || etat.aiWorking;
    const promise = (async () => {
      for (let tries = 0; tries < 600 && etat.proposal === current && unset(); tries++) await wait(50);
      if (etat.proposal !== current) return { gone: true };
      if (unset()) return { why: 'La proposition se prépare encore : réessayez dans un instant.' };
      if (etat.working || etat.checking) return { why: whyNot() || BUSY_HERE };
      if (etat.mode !== current.mode) setMode(current.mode);
      const why = greyedWhy();
      if (why) return { why: why.text };
      void approve();
      return { went: true };
    })();
    going = { proposal: current, promise };
    void promise.finally(() => {
      if (going?.promise === promise) going = null;
    });
    return promise;
  }
  /**
   * « Créer » dans le Chat, sur une proposition montrée ici : ce que l'utilisateur y a changé compte. Rend '' (rien n'est
   * changé : le Chat répond lui-même), 'partie' (la réponse vient d'ici, par propose), 'prix' (payante, ce n'est plus le prix
   * que disait le Chat : rien n'est parti) ou 'studio' (payante, et changée en une autre : son prix est ici). Lève pourquoi
   * elle ne peut pas partir.
   */
  async function accepter(request) {
    const celle = etat.proposal;
    if (celle?.request !== request) return '';
    const attend = () => etat.proposal === celle && (!celle.pose || Boolean(etat.ai) || etat.aiWorking);
    for (let tour = 0; tour < 600 && attend(); tour++) await wait(50);
    if (etat.proposal !== celle) return 'partie';
    if (attend()) return '';
    if (etat.working || etat.checking) throw Error(whyNot() || BUSY_HERE);
    if (etat.mode !== celle.mode) setMode(celle.mode);
    // (Sans texte, edits le dit : la proposition reste.)
    const changes = edits(),
      autre = Boolean(celle.asSet) && asShown(celle) !== celle.asSet;
    if (!autre && !Object.keys(changes).length) return '';
    const why = greyedWhy();
    if (why) throw Error(why.text);
    if (autre && (request.cloud || current()?.cloud)) return 'studio';
    if ((await approve({ prix: request.cloud?.priceLabel })) === 'prix') return 'prix';
    if (etat.proposal === celle) throw Error(etat.failure);
    return 'partie';
  }
  /**
   * What « Créer » would make of what is on the screen, beyond what the proposal itself can be given (edits): its model,
   * its images, its camera, its tries, the settings its workflow fixes. A proposal only fills the Studio (Léo, 16/12):
   * the user changes anything, adds an image, another model, a reply. null when it cannot be read.
   */
  function asShown({ values, request: asked }) {
    let wanted;
    try {
      wanted = request();
    } catch {
      return null;
    }
    const items = new Map((asked.plan?.editable?.parameters ?? []).map(item => [item.key, item])),
      takes = key => items.has(key) && !items.get(key).locked,
      told = { ...wanted.args, ...wanted.edits };
    for (const key of ['prompt', 'intention', 'workflow', 'loras', ...Object.keys(values.settings).filter(takes)]) delete told[key];
    if (takes('width') && takes('height')) for (const key of ['width', 'height', 'size', 'stage']) delete told[key];
    if (takes('frames')) delete told.duration;
    if (takes('seed')) delete told.seed;
    // Its own images by what they are, wherever they were dragged (edits says their role, when the server offers it);
    // those of the user by their source and their case.
    const pieces = [];
    for (const [role, list] of Object.entries(drafts[etat.mode].inputs)) {
      delete told[role];
      for (const item of list ?? [])
        if (item) {
          const moved = item.ref !== undefined && item.role !== role,
            offeredThere = (values.roleChoices[item.ref] ?? []).some(choice => roleOfSlot(wanted.model, choice.role) === role);
          pieces.push(item.ref === undefined ? [role, item.source] : moved && !offeredThere ? [role, item.ref] : item.ref);
        }
    }
    for (const role of Object.keys(wanted.model?.roles ?? {})) delete told[role];
    // Its settings as they are set, those the proposal takes apart: one read with an image only comes and goes with it.
    const set = drafts[etat.mode].settings[wanted.model?.id] ?? {},
      own = [];
    for (const { key } of wanted.model?.settings ?? []) {
      delete told[key];
      if (!takes(key)) own.push([key, String(set[key] ?? '')]);
    }
    if (etat.extending) told.source = etat.extending.id;
    return JSON.stringify([pieces.map(piece => JSON.stringify(piece)).sort(), own, wanted.model?.id, etat.tries, Boolean(wanted.maquette), Object.entries(told).sort(([a], [b]) => (a < b ? -1 : 1))]);
  }
  /**
   * « Créer » on a proposal changed beyond what it takes: let go, then what is on the screen is made as any creation of
   * the Studio. It is written in the conversation as it is made: Moodix AI reads that, never what it had proposed.
   */
  async function makeAsShown(current) {
    etat.proposal = null;
    etat.failure = '';
    releaseInputs(current);
    current.resolve('deny');
    render();
    // (Its turn ends first, a moment after.)
    for (let waited = 0; waited < 200 && (blocked() || elsewhere()); waited++) await wait(50);
    await studio.generate();
    giveBackSeed(current);
  }
  // (`prix` : celui que le Chat disait ; un autre, et rien ne part.)
  /**
   * « Générer » on a proposal: the user's changes are sent, then the generation is theirs to watch. `alone`
   * (0.6.538): started by itself as the settings allow, answered « auto » for the server to decide.
   */
  async function approve({ alone = false, prix = '' } = {}) {
    if (!etat.proposal || etat.working) return;
    const current = etat.proposal,
      { request } = current;
    if (!alone && current.asSet && asShown(current) !== current.asSet) {
      // An image joined to the message is only the proposal's: it has no name the Studio can send by itself.
      const joined = Object.values(drafts[current.mode].inputs)
        .flat()
        .some(item => item && !item.source);
      if (!joined) return makeAsShown(current);
      etat.failure = 'L’image jointe à votre message ne sert qu’à cette proposition : glissez-la dans la case pour la changer ici.';
      return render();
    }
    let changes;
    try {
      changes = edits();
    } catch (error) {
      etat.failure = error.message;
      return render();
    }
    etat.failure = '';
    etat.working = { label: 'Préparation…', fraction: null, external: true };
    render();
    if (Object.keys(changes).length)
      try {
        // Each answer is the proposal anew, under another identifier and another token.
        const revise = async changed => {
          const revised = await (
            await api('tools/revise', {
              requestId: request.requestId,
              approvalToken: request.approvalToken,
              edits: changed,
            })
          ).json();
          Object.assign(request, revised);
          return revised;
        };
        const made = (await revise(changes)).plan?.parameters ?? {};
        // Another version has its own scale for the server: asked with a size, it keeps the format
        // of that size and gives the size of its profile. When that is not the size chosen here, it
        // is asked again, alone (as « Générer » by hand asks it): what is made is what is shown.
        if (
          changes.stage &&
          Number.isInteger(made.width) &&
          Number.isInteger(made.height) &&
          (made.width !== changes.width || made.height !== changes.height)
        )
          await revise({ width: changes.width, height: changes.height });
      } catch (error) {
        etat.working = null;
        etat.failure = error.message;
        return render();
      }
    if (etat.proposal !== current) return;
    if (prix && request.cloud?.priceLabel !== prix) {
      etat.working = null;
      render();
      return 'prix';
    }
    etat.proposal = null;
    if (etat.extending) etat.extending = null;
    giveBackSeed(current);
    accept(current);
    current.resolve(alone ? 'auto' : 'once');
  }
  /**
   * The image of a character Moodix AI made to put in a video, shown to the user before the
   * video is made: « OK » keeps it (the replacement runs at once), « Autre image » has another
   * made from the prompt of the screen (changed or not), « Annuler » stops everything. Resolves
   * { decision: 'ok' | 'again' | 'cancel', prompt }; rejects when the turn is stopped.
   */
  function checkCharacter(record, signal) {
    return new Promise((resolve, reject) => {
      const abort = () => {
        etat.checking = null;
        render();
        letGo();
        reject(signal.reason || new DOMException('Annulé', 'AbortError'));
      };
      // Checked in the conversation shown (0.6.81): left meanwhile, the question waits there.
      holdAt();
      etat.checking = {
        record,
        resolve: decision => {
          signal?.removeEventListener('abort', abort);
          const prompt = drafts.image.prompt.trim();
          etat.checking = null;
          render();
          letGo();
          // Read by screen readers: the question answered.
          $('live-status') &&
            ($('live-status').textContent =
              decision === 'cancel'
                ? 'Remplacement annulé.'
                : decision === 'again'
                  ? 'Autre image du personnage…'
                  : 'Personnage gardé : le remplacement se prépare.');
          resolve({ decision, prompt });
        },
      };
      signal?.addEventListener('abort', abort, { once: true });
      etat.failure = '';
      if (etat.mode !== 'image') setMode('image');
      kept.image = etat.runs.find(item => item.id === record.id) ?? record;
      void reveal();
      render();
      $('live-status') &&
        ($('live-status').textContent = 'Image du personnage à vérifier : OK, autre image ou annuler.');
    });
  }
  /** The proposal is declined: from its « Annuler », or by a new message in the chat. */
  function decline() {
    if (etat.checking) {
      etat.checking.resolve('cancel');
      return true;
    }
    if (!etat.proposal || etat.working) return false;
    const current = etat.proposal;
    etat.proposal = null;
    etat.extending = null;
    etat.failure = '';
    // (0.6.539) Declined: nothing of it is lit any more.
    etat.lit = null;
    rendreAvant(current);
    current.resolve('deny');
    render();
    letGo();
    return true;
  }
  /**
   * (0.6.552, the mock-up of 1/12, c1 and c2) The question of Moodix AI over « Générer »: its sentence, and a field for
   * its answer, typed or said (its own microphone), sent with Entrée or the arrow as a message of the conversation
   * (`answer`, app.js). That message declines the proposal; Moodix AI proposes again with it. What is typed stays
   * from one drawing to the next (`answer` of the proposal).
   */
  function askBox(current) {
    const box = node('div', 'studio-ask'),
      mark = node('span', 'studio-ask-mark'),
      field = node('div', 'studio-ask-field'),
      words = node('input', 'studio-ask-words');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Question de Moodix AI');
    mark.setAttribute('aria-hidden', 'true');
    mark.append(icon('lit'));
    words.id = 'studio-ask-words';
    words.type = 'text';
    words.autocomplete = 'off';
    words.placeholder = 'Répondre…';
    words.setAttribute('aria-label', 'Votre réponse à Moodix AI');
    words.value = current.answer ?? '';
    const said = () => !dictation?.busy?.('ask') && Boolean(words.value.trim()),
      send = button('studio-ask-send', '', () => sendAnswer(), 'arrow'),
      paint = () => {
        send.disabled = !said();
        send.title = send.disabled ? 'Écrivez ou dites votre réponse' : 'Envoyer la réponse';
      };
    send.setAttribute('aria-label', 'Envoyer la réponse');
    // (0.6.558, relecture B2) Emptied once the message has left only (`answer` true): held, its words stay here.
    async function sendAnswer() {
      if (!said() || etat.proposal !== current || current.sending) return;
      const text = words.value.trim();
      current.sending = true;
      let left = false;
      try {
        left = Boolean(await answer(text));
      } finally {
        current.sending = false;
      }
      // (What was typed meanwhile stays.)
      if (left && (current.answer ?? text).trim() === text) current.answer = '';
      if (left && words.value.trim() === text) words.value = '';
      paint();
    }
    words.oninput = () => {
      current.answer = words.value;
      paint();
    };
    words.onkeydown = event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      sendAnswer();
    };
    const mic = dictation?.mic('ask') ?? null;
    field.append(words, ...(mic ? [mic] : []), send);
    paint();
    box.append(mark, node('p', 'studio-ask-text', current.question), field);
    return box;
  }
  return { goWhenSet, accepter, asShown, approve, checkCharacter, decline, askBox };
}
