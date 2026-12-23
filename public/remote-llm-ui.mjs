/**
 * The remote chat models in Paramètres › Moodix AI (parametres-maquette.md, « Vos LLM »). The
 * settings choose the provider and associate its account, nothing more (the model and the effort
 * are chosen in the bar of the chat, model-choice.mjs):
 * - ChatGPT: « Continuer avec ChatGPT », the plan of the user, without a key;
 * - Claude: the key of the Claude Console (Anthropic lets no application sign in with a Claude.ai
 *   account), Anthropic's library installed the first time;
 * - OpenRouter: « Se connecter », a key of the user's account made without copying it.
 * Under « Autre service (adresse) », discreet, any server « compatible OpenAI » (OpenAI by key,
 * Mistral, Groq, Ollama, LM Studio…): its address, its key, its model, whether it sees images.
 * Choosing a line chooses it for the chat; what leaves the computer is said under the list.
 *
 * (0.6.656) Paramètres › Moodix AI, refait : « Vos LLM » ne montre un service que connecté (`lines`, un compte apporte
 * des modèles), sous le badge CLOUD, avec ce qui le relie et son état, jamais l'adresse e-mail du compte. Les fiches
 * de connexion (`rows`) servent à la page d'un compte de l'onglet Cloud (0.6.730). (0.6.791) Un compte de chat se
 * connecte aussi dans Moodix AI, par sa fiche (`fiches` : les mêmes pièces, sans le rond), dans la sous-page « Un
 * compte » de Ajouter un LLM et celle de « Réglages » d'un LLM CLOUD : plus aucun geste de Moodix AI ne change
 * d'onglet. Un serveur à une adresse porte LOCAL ou CLOUD selon son adresse.
 */
import { demander as poser } from './composants/question.mjs';
import { wholeWhenCut } from './help-tips.mjs';
import { addressBadge } from './llm-lines.mjs';

const POLL_MS = 1500;
/** Said before the page of OpenRouter opens: what the key is, where it stays, what it may spend. */
export const OPENROUTER_NOTICE =
  'Moodix va ouvrir OpenRouter dans votre navigateur. Si vous acceptez, OpenRouter crée une clé d’API de votre compte pour Moodix : ' +
  'cette clé sera gardée sur cet ordinateur (dans le coffre de votre système). Elle dépense vos crédits OpenRouter si vous choisissez un modèle payant ; ' +
  'les modèles gratuits n’en demandent pas. Vous pourrez la supprimer à tout moment dans votre compte OpenRouter (Keys).';
/** The providers of the list, in their order. */
export const PROVIDER_LINES = Object.freeze([
  { id: 'chatgpt', name: 'ChatGPT', tag: 'Abonnement' },
  { id: 'claude', name: 'Claude', tag: 'Clé' },
  { id: 'openrouter', name: 'OpenRouter', tag: 'Compte' },
]);
const near = host => /^(localhost|127\.|\[::1\]|::1)/i.test(host);
const host = url => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

export function setupRemoteModels({
  $,
  api,
  node,
  icon,
  demander = poser,
  onStatus = () => {},
  onChange = () => {},
  // (0.6.656) The icon Réglages of a line of « Vos LLM »: the account of a service (`onAccount(id)`), the editor of a
  // server at an address (`onAddress()`, the editor already open on it).
  onAccount = () => {},
  onAddress = () => {},
  // (0.6.790) A server at an address added (« Ajouter »): `onAdded(connection)`, its line to show in « Vos LLM ».
  onAdded = () => {},
}) {
  let view = { connections: [], active: null, presets: {}, chatgpt: {}, openrouter: {}, claude: {} },
    editing = null,
    baseline = '',
    off = false,
    polling = null,
    // The provider the user chose before its account was associated: chosen once it is.
    waiting = null,
    // The field of the key of Claude, open under its line; made once, so that a list drawn again
    // (a sign-in followed, another line chosen) keeps what is being typed in it, and its focus.
    keyOpen = false,
    keyInput = null,
    focusKey = false;
  const links = { chatgpt: '', openrouter: '' },
    errors = {};
  const fields = {
    preset: $('api-preset'),
    url: $('api-url'),
    key: $('api-key'),
    model: $('api-model'),
    vision: $('api-vision'),
  };
  const say = (text, error = false) => {
    $('api-status').textContent = text;
    $('api-status').classList.toggle('is-error', error);
  };
  const presetOf = id => view.presets[id] ?? { name: 'Autre', baseUrl: '', key: false };
  const ofProvider = id => view.connections.find(item => item.preset === id);
  /** Whether the account of a provider is associated with this computer. */
  function associated(id) {
    if (id === 'chatgpt') return Boolean(view.chatgpt?.connected);
    return Boolean(ofProvider(id)?.hasKey);
  }
  const others = () => view.connections.filter(item => !PROVIDER_LINES.some(line => line.id === item.preset));

  /** What the editor of « Autre service » holds, as the server takes it. */
  function draft() {
    if (!editing) return null;
    const preset = fields.preset.value;
    return {
      ...(editing.id ? { id: editing.id } : {}),
      preset,
      // Its name: the one of its service, or its address for another.
      name: preset === 'custom' ? host(fields.url.value) || presetOf(preset).name : presetOf(preset).name,
      baseUrl: fields.url.value,
      model: fields.model.value,
      vision: fields.vision.checked,
      ...(fields.key.value ? { key: fields.key.value } : {}),
    };
  }
  /** A key of Claude typed and not kept yet. */
  const typedKey = () => (keyOpen && keyInput?.value.trim()) || '';
  /** Something written here and not saved: the editor of « Autre service » changed, or a key of Claude typed. */
  const dirty = () => (Boolean(editing) && JSON.stringify(draft()) !== baseline) || Boolean(typedKey());
  /**
   * What the field of the key says: the kept one, only for the address it was given for. Another
   * address, and it is not sent there: a key of that server is asked for.
   */
  function keyHint() {
    const item = editing?.id ? view.connections.find(connection => connection.id === editing.id) : null,
      same = Boolean(item?.hasKey) && host(item.baseUrl) === host(fields.url.value);
    fields.key.placeholder = same
      ? 'Clé enregistrée · collez-en une autre pour la remplacer'
      : item?.hasKey
        ? 'Nouvelle adresse : collez sa clé (la clé enregistrée ne lui sera pas envoyée)'
        : presetOf(fields.preset.value).key
          ? 'Collez votre clé'
          : 'Aucune clé (serveur local)';
    $('api-remove-key').hidden = !same;
  }
  function privacy() {
    keyHint();
    const where = host(fields.url.value);
    const leaves =
      `vos messages, les images jointes${fields.vision.checked ? ', une copie réduite de vos créations' : ''} et les références montrées au modèle ` +
      `partent chez ${where}. La clé reste sur cet ordinateur.`;
    $('api-privacy').textContent = !where
      ? ''
      : near(where)
        ? 'Ce serveur tourne sur cet ordinateur : rien ne quitte l’ordinateur.'
        : editing?.id
          ? `Choisi pour le chat, ${leaves}`
          : `Ajouté, il est choisi pour le chat : ${leaves}`;
  }
  /**
   * (0.6.790) The models the server lists, in a menu of glass at the place of « Voir les modèles » (a list of the
   * system dressed by the page, glass-menu.mjs): one chosen is written in the field. Before, they went to a list of
   * the browser under the field, and a sentence sent the user there (« proposés dans le champ Modèle »).
   */
  let modelPick = null;
  function fillModels(items) {
    modelPick?.nextElementSibling?.matches?.('button.glass-select') && modelPick.nextElementSibling.remove();
    modelPick?.parentElement?.querySelector?.('.glass-menu')?.remove();
    modelPick?.remove();
    modelPick = null;
    $('api-list').hidden = false;
    if (!items.length) return;
    const pick = node('select', 'api-model-pick'),
      face = `${items.length} modèle${items.length > 1 ? 's' : ''}`;
    pick.id = 'api-model-pick';
    pick.setAttribute('aria-label', 'Modèles du serveur');
    // Its first line names the list (never chosen); the button says how many it holds, whichever is chosen.
    for (const id of ['', ...items.map(item => item.id)]) {
      const option = node('option', '', id || face);
      option.value = id;
      option.disabled = !id;
      (option.dataset ??= {}).face = face;
      pick.append(option);
    }
    pick.value = items.some(item => item.id === fields.model.value) ? fields.model.value : '';
    pick.addEventListener?.('change', () => {
      if (!pick.value) return;
      fields.model.value = pick.value;
      modelChanged();
    });
    $('api-list').hidden = true;
    $('api-list').after?.(pick);
    modelPick = pick;
  }
  /** The menu of the models listed, opened at once: « Voir les modèles » shows them. */
  function showModels() {
    const face = modelPick?.nextElementSibling;
    if (face?.matches?.('button.glass-select')) face.click();
  }
  /** The editor of « Autre service » opened on `item`, or on a new one. */
  function open(item) {
    const preset = item?.preset ?? 'ollama',
      service = presetOf(preset);
    editing = { id: item?.id };
    fields.preset.value = preset;
    // The service the next change starts from (the button of glass over the list gives it no focus).
    former = preset;
    fields.url.value = item?.baseUrl ?? service.baseUrl;
    fields.key.value = '';
    fields.model.value = item?.model ?? '';
    fields.vision.checked = item?.vision ?? false;
    $('api-editor').open = true;
    // (0.6.790) A new server is added by « Ajouter » (the form is one thing); one already there has no button to
    // save it: each of its fields is saved as it changes.
    $('api-save').textContent = 'Ajouter';
    $('api-save').hidden = $('api-cancel').hidden = Boolean(item);
    fillModels([]);
    say('');
    privacy();
    baseline = JSON.stringify(draft());
    onChange();
  }
  function close() {
    editing = null;
    baseline = '';
    $('api-editor').open = false;
    say('');
    onChange();
  }
  /**
   * (0.6.824) Another editor asked, or this one closed, while something is written here: nothing is asked (it asked
   * « Abandonner les modifications de ce service ? »). A server of the list is saved as it is written, as when its
   * page is left; a new one not added is given up; a key of Claude typed stays in its field, with its own button.
   */
  function settle() {
    if (editing?.id) void saveField();
  }
  function cancel() {
    settle();
    close();
    return true;
  }
  /** One action at a time; what stops it is said where it was asked (`where`: a provider, else the editor). */
  async function act(task, { working = '', where = null } = {}) {
    if (off) return false;
    setBusy(true);
    const asked = editing;
    if (where) delete errors[where];
    else if (working) say(working);
    try {
      return await task();
    } catch (error) {
      if (where) errors[where] = error.message;
      // (La page quittée pendant l'attente : son refus n'est pas celui du serveur ouvert maintenant.)
      else if (editing === asked) say(error.message, true);
      return false;
    } finally {
      setBusy(false);
      onChange();
    }
  }
  const take = (result, status = true) => {
    view = result;
    if (status && result.status) onStatus(result.status);
  };

  // « Autre service »: listing, testing, saving (which chooses it).
  const listModels = async () => {
    const listed = await act(
      async () => {
        const asked = editing,
          { models } = await (await api('remote/models', draft())).json();
        // Un service lent : sa liste arrivée après sa page n'entre pas dans celle d'un autre serveur.
        if (editing !== asked) return false;
        fillModels(models);
        say(models.length ? '' : 'Ce service ne liste pas ses modèles : écrivez le nom exact.');
        return models.length > 0;
      },
      { working: 'Lecture des modèles…' },
    );
    // Its menu opens once the page has dressed it (glass-menu.mjs follows what is added to the page).
    if (listed) setTimeout(showModels, 0);
    return listed;
  };
  const test = () =>
    act(
      async () => {
        const asked = editing,
          { said } = await (await api('remote/test', draft())).json();
        if (editing !== asked) return false;
        say(`Connexion réussie${said ? ` : le modèle répond « ${said} »` : ''}.`);
        return true;
      },
      { working: 'Essai de la connexion…' },
    );
  /**
   * What is written here, saved (« Enregistrer » of the settings, or the one of the editor): a key
   * of Claude typed (checked, kept, Claude chosen), then the editor of « Autre service » (saved and
   * chosen). False when one of them fails: the settings stay open with what stopped it.
   */
  async function save() {
    const key = typedKey();
    if (key && !(await useProvider('claude', { key }))) return false;
    if (!editing) return true;
    // (0.6.790) One already there: saved as it is written (its fields save themselves as they change), never chosen
    // for that.
    if (editing.id) return saveField();
    let added = null;
    const done = await act(
      async () => {
        const saved = await (await api('remote/save', draft())).json();
        added = saved.saved;
        // Saved: asked again (its choice refused below), it is the same one, never a second line.
        editing = { id: added.id };
        take(saved, false);
        try {
          take(await (await api('remote/select', { id: added.id })).json());
        } catch (error) {
          // Added, and not chosen for the chat: said on its line of « Vos LLM », where it is shown.
          errors['service:' + added.id] = error.message;
        }
        // Said before its page closes: the page shows its line in « Vos LLM » in the place of where it came from.
        onAdded(added);
        close();
        return true;
      },
      { working: 'Ajout…' },
    );
    return done;
  }
  /**
   * (0.6.790) A field of a server already in the list, changed: saved at once (the settings have no « Enregistrer »
   * to wait for), what stops it said under the fields; the key typed goes to the server and leaves its field.
   */
  let saving = Promise.resolve(true);
  function saveField() {
    if (!editing?.id) return Promise.resolve(true);
    // What is written, read now: the page may be left while it is sent (« ‹ », the field left by that click).
    const id = editing.id,
      sent = draft(),
      before = baseline;
    if (JSON.stringify(sent) === before) return saving;
    baseline = JSON.stringify(sent);
    // One after the other, in the order they were written; the fields stay free meanwhile (the focus stays where
    // it is: a field greyed while it is saved lost it).
    saving = saving.then(async () => {
      try {
        take(await (await api('remote/save', sent)).json());
        if (editing?.id === id) {
          if (sent.key && fields.key.value === sent.key) fields.key.value = '';
          baseline = JSON.stringify(draft());
          privacy();
          say('Enregistré.');
        }
        onChange();
        return true;
      } catch (error) {
        if (editing?.id === id) {
          baseline = before;
          say(error.message, true);
        }
        return false;
      }
    });
    return saving;
  }
  /** The model written or chosen in the menu: saved for a server already there. */
  function modelChanged() {
    if (editing?.id) void saveField();
  }
  async function removeKey() {
    if (!editing?.id) return;
    await act(async () => {
      take(await (await api('remote/save', { ...draft(), key: '' })).json(), false);
      fields.key.placeholder = 'Aucune clé';
      $('api-remove-key').hidden = true;
      baseline = JSON.stringify(draft());
      say('Clé retirée de cet ordinateur.');
      return true;
    });
  }
  /**
   * A line of « Autre service » chosen for the chat, or none (null: the local model). (0.6.790) What refuses it is
   * said on the line chosen (`where`: its name in `refused`), where the click was: before, in the editor of a
   * server, a page that is not shown.
   */
  const select = (id, where = id ? 'service:' + id : 'local') => {
    only(where);
    return act(async () => (take(await (await api('remote/select', { id })).json()), true), { where });
  };
  /** A line clicked: what the other lines said of their own refusal goes (one refusal shown, the last). */
  function only(key) {
    for (const name of Object.keys(errors)) if (name !== key) delete errors[name];
  }
  async function remove(id) {
    const item = view.connections.find(connection => connection.id === id);
    if (!item || !(await demander(`Retirer « ${item.name} » de la liste ?`, { mots: 'Sa clé est effacée de cet ordinateur.', oui: 'Retirer' }))) return;
    await act(async () => {
      take(await (await api('remote/remove', { id })).json());
      if (editing?.id === id) close();
      return true;
    });
  }

  // The providers: their account associated, then chosen.
  const useProvider = async (id, extra = {}) => {
    const done = await act(
      async () => {
        take(await (await api('remote/provider', { provider: id, ...extra })).json());
        waiting = null;
        if (id === 'claude') {
          keyOpen = false;
          if (keyInput) keyInput.value = '';
        }
        return true;
      },
      { where: id },
    );
    // (0.6.790) Refused: the account as the server says it now (a session that expired while it was asked), so that
    // its line says it, with what refused it.
    if (!done)
      try {
        view = await (await api('remote')).json();
        onChange();
      } catch {
        // The line keeps what it said, and the refusal.
      }
    return done;
  };
  async function signInChatGPT() {
    await act(
      async () => {
        const { url } = await (await api('remote/chatgpt/start', {})).json();
        links.chatgpt = url;
        view.chatgpt = { ...view.chatgpt, pending: true, error: '' };
        waiting = 'chatgpt';
        return true;
      },
      { where: 'chatgpt' },
    );
    void poll();
  }
  async function signInOpenRouter() {
    if (off || !(await demander('Continuer ?', { mots: OPENROUTER_NOTICE })) || off) return;
    await act(
      async () => {
        const { url } = await (await api('remote/openrouter/start', {})).json();
        links.openrouter = url;
        view.openrouter = { pending: true, error: '', created: null };
        waiting = 'openrouter';
        return true;
      },
      { where: 'openrouter' },
    );
    void poll();
  }
  const cancelSignIn = id =>
    act(
      async () => {
        take(await (await api(`remote/${id}/cancel`, {})).json(), false);
        if (waiting === id) waiting = null;
        return true;
      },
      { where: id },
    );
  async function forget(id) {
    const question = {
      chatgpt: ['Se déconnecter de ChatGPT ?', 'Moodix ne pourra plus utiliser votre abonnement jusqu’à la prochaine connexion.', 'Se déconnecter'],
      claude: ['Retirer la clé de Claude de cet ordinateur ?', 'Elle reste valable dans votre Claude Console tant que vous ne l’y supprimez pas.', 'Retirer'],
      openrouter: [
        'Se déconnecter d’OpenRouter ?',
        'La clé est effacée de cet ordinateur ; elle reste valable dans votre compte OpenRouter tant que vous ne l’y supprimez pas (Keys).',
        'Se déconnecter',
      ],
    }[id];
    if (!(await demander(question[0], { mots: question[1], oui: question[2] }))) return;
    await act(
      async () => {
        const result = await (await api('remote/forget', { provider: id })).json();
        take(result);
        if (id === 'chatgpt' && result.revoked === false)
          errors.chatgpt =
            'Déconnecté ici ; OpenAI n’a pas confirmé la fin de la session (vous pouvez retirer Moodix dans les réglages de ChatGPT).';
        return true;
      },
      { where: id },
    );
  }
  const installClaude = () =>
    act(
      async () => {
        take(await (await api('remote/claude/install', {})).json(), false);
        waiting = 'claude';
        void poll();
        return true;
      },
      { where: 'claude' },
    );
  /** A line of a provider chosen: chosen at once when its account is associated, else its association begins. */
  function choose(id) {
    if (associated(id)) return void useProvider(id);
    if (id === 'chatgpt') return void signInChatGPT();
    if (id === 'openrouter') return void signInOpenRouter();
    if (view.claude?.library === 'ready') {
      keyOpen = focusKey = true;
      onChange();
      return;
    }
    if (view.claude?.library !== 'installing') void installClaude();
  }
  async function poll() {
    clearTimeout(polling);
    polling = null;
    try {
      const before = JSON.stringify(view);
      view = await (await api('remote')).json();
      // Associated meanwhile: the provider the user chose is chosen now.
      if (waiting === 'chatgpt' && !view.chatgpt?.pending) {
        if (view.chatgpt?.connected) await useProvider('chatgpt');
        else waiting = null;
      } else if (waiting === 'openrouter' && !view.openrouter?.pending) {
        if (associated('openrouter')) await useProvider('openrouter');
        else waiting = null;
      } else if (waiting === 'claude' && view.claude?.library !== 'installing') {
        waiting = null;
        if (view.claude?.library === 'ready') keyOpen = focusKey = true;
      }
      // Drawn again only when something changed: a list drawn while the user acts on it loses the
      // focus of the button in hand.
      if (JSON.stringify(view) !== before) onChange();
    } catch {
      // Asked again below.
    }
    if (view.chatgpt?.pending || view.openrouter?.pending || view.claude?.library === 'installing')
      polling = setTimeout(poll, POLL_MS);
  }

  /** What the line of a provider says under its name. */
  function said(id) {
    const chosen = ofProvider(id);
    if (id === 'chatgpt') {
      const account = view.chatgpt ?? {};
      if (account.pending) return 'Terminez la connexion dans la page de ChatGPT ouverte dans votre navigateur.';
      // (0.6.656) The e-mail address of the account is never shown.
      if (account.connected)
        return 'Abonnement · connecté' + (account.plan ? '' : ' · usage de l’abonnement non autorisé');
      // (0.6.790) Its session ended by itself: said, where it is connected again.
      if (account.expired) return 'Session expirée : reconnectez-vous';
      return 'Votre abonnement Plus ou Pro, sans clé d’API';
    }
    if (id === 'claude') {
      const library = view.claude?.library;
      if (library === 'installing') return 'Installation de la bibliothèque officielle d’Anthropic…';
      if (library === 'missing' || library === 'outdated')
        return 'La bibliothèque officielle d’Anthropic s’installe au premier choix (environ 17 Mo)';
      if (chosen?.hasKey) return 'Clé de la Claude Console enregistrée sur cet ordinateur';
      return 'Votre clé d’API de la Claude Console (pas de connexion par abonnement Claude)';
    }
    if (view.openrouter?.pending)
      return 'Terminez la connexion dans la page d’OpenRouter ouverte dans votre navigateur.';
    if (chosen?.hasKey) return 'Connecté · clé de votre compte gardée sur cet ordinateur';
    return 'Votre compte OpenRouter, sans copier de clé : modèles gratuits ou avec vos crédits';
  }
  function button(text, onclick, className = 'bouton doux') {
    const element = node('button', className, text);
    element.type = 'button';
    element.disabled = off;
    element.onclick = onclick;
    return element;
  }
  /** What can be done on the line of a provider: associate, sign out, cancel a sign-in. */
  function actions(id) {
    const box = node('div', 'provider-actions');
    if (id === 'chatgpt') {
      const account = view.chatgpt ?? {};
      if (account.pending) {
        if (links.chatgpt) {
          const link = node('a', 'bouton creux', 'Ouvrir la page');
          link.href = links.chatgpt;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          box.append(link);
        }
        box.append(button('Annuler', () => void cancelSignIn('chatgpt')));
      } else if (account.connected) box.append(button('Se déconnecter', () => void forget('chatgpt')));
      else box.append(button('Continuer avec ChatGPT', () => void signInChatGPT(), 'bouton creux'));
    } else if (id === 'claude') {
      const library = view.claude?.library;
      if (library === 'installing') box.append(node('span', 'provider-working', 'Installation…'));
      else if (library !== 'ready') box.append(button('Installer', () => void installClaude(), 'bouton creux'));
      else if (ofProvider('claude')?.hasKey) {
        box.append(button('Changer la clé', () => ((keyOpen = focusKey = true), onChange())));
        box.append(button('Se déconnecter', () => void forget('claude')));
      } else if (!keyOpen) box.append(button('Associer une clé', () => ((keyOpen = focusKey = true), onChange()), 'bouton creux'));
    } else if (view.openrouter?.pending) {
      if (links.openrouter) {
        const link = node('a', 'bouton creux', 'Ouvrir la page');
        link.href = links.openrouter;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        box.append(link);
      }
      box.append(button('Annuler', () => void cancelSignIn('openrouter')));
    } else if (ofProvider('openrouter')?.hasKey) box.append(button('Se déconnecter', () => void forget('openrouter')));
    else box.append(button('Se connecter', () => void signInOpenRouter(), 'bouton creux'));
    return box;
  }
  /** The field of the key of Claude, under its line. */
  function keyField() {
    // The field itself is kept from one drawing to the next: what is typed, and its focus, stay.
    if (!keyInput) {
      keyInput = node('input');
      keyInput.type = 'password';
      keyInput.autocomplete = 'off';
      keyInput.spellcheck = false;
      keyInput.placeholder = 'sk-ant-…, depuis console.anthropic.com';
      keyInput.setAttribute('aria-label', 'Clé d’API de la Claude Console');
      keyInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (keyInput.value.trim()) void useProvider('claude', { key: keyInput.value.trim() });
        }
      });
    }
    const box = node('div', 'provider-key'),
      keep = button(
        'Enregistrer',
        () => keyInput.value.trim() && void useProvider('claude', { key: keyInput.value.trim() }),
        'bouton clair',
      ),
      leave = button('Annuler', () => {
        keyOpen = false;
        keyInput.value = '';
        delete errors.claude;
        onChange();
      });
    keyInput.disabled = off;
    box.append(keyInput, keep, leave);
    // Its focus given once, when it opens (not at every drawing).
    if (focusKey) {
      focusKey = false;
      queueMicrotask(() => keyInput.focus?.());
    }
    return box;
  }
  /** The line of a provider: chosen or not, what it says, what can be done there. */
  function providerRow(line, busy) {
    const chosen = ofProvider(line.id),
      lit = Boolean(chosen) && chosen.id === view.active,
      row = node('div', 'llm-row is-provider' + (lit ? ' is-chosen' : '')),
      pick = node('button', 'llm-pick'),
      head = node('span', 'llm-head');
    // (0.6.730) Its name, for Paramètres › Cloud, which takes this card for the page of its account.
    (row.dataset ??= {}).account = line.id;
    pick.type = 'button';
    pick.setAttribute('role', 'radio');
    pick.setAttribute('aria-checked', String(lit));
    head.append(node('span', 'llm-name', line.name), node('span', 'llm-tag is-api', line.tag));
    pick.append(node('span', 'llm-radio'), head, node('span', 'llm-path', said(line.id)));
    pick.disabled = busy || off;
    pick.onclick = () => choose(line.id);
    row.append(pick, actions(line.id), ...under(line.id));
    return row;
  }
  /** Under the line of a provider: the field of the key of Claude while it is asked, and what stopped the account. */
  function under(id) {
    const parts = [];
    if (id === 'claude' && keyOpen && view.claude?.library === 'ready') parts.push(keyField());
    const told = errors[id] || ((id === 'chatgpt' || id === 'openrouter') && view[id]?.error) || '';
    // (0.6.791) A session of ChatGPT that expired is said by the line itself (`said`), its button beside it: not a
    // second time under it, with the name of another tab.
    if (told && !(id === 'chatgpt' && view.chatgpt?.expired && /a expiré : reconnectez-vous/.test(told))) {
      const stopped = node('p', 'config-error provider-error', told);
      stopped.setAttribute?.('role', 'alert');
      parts.push(stopped);
    }
    return parts;
  }
  /**
   * (0.6.791) The fiche of an account in a page of Moodix AI (« Un compte » of Ajouter un LLM, « Réglages » of a LLM
   * CLOUD): its name, what it says, its buttons, the field of its key, what stopped it. The pieces of the card
   * Paramètres › Cloud takes (`said`, `actions`, `under`), without the round: one account, one code, so that an account
   * connected or left on one side is so on the other.
   */
  function fiche(line) {
    const row = node('div', 'llm-fiche'),
      text = node('div', 'llm-fiche-text');
    (row.dataset ??= {}).account = line.id;
    text.append(node('span', 'llm-fiche-name', line.name), node('span', 'llm-fiche-said', said(line.id)));
    row.append(text, actions(line.id), ...under(line.id));
    return row;
  }
  /** (0.6.791) The fiche of the account `id`; without one, those of the accounts still to connect, in their order. */
  const fiches = id => PROVIDER_LINES.filter(line => (id ? line.id === id : !associated(line.id))).map(fiche);
  /** A line of « Autre service »: its address and its model in mono. */
  function otherRow(item, busy) {
    const lit = item.id === view.active,
      row = node('div', 'llm-row is-api' + (lit ? ' is-chosen' : '')),
      pick = node('button', 'llm-pick'),
      head = node('span', 'llm-head'),
      edit = node('button', 'llm-edit'),
      removing = node('button', 'llm-remove');
    (row.dataset ??= {}).account = 'service:' + item.id;
    pick.type = edit.type = removing.type = 'button';
    pick.setAttribute('role', 'radio');
    pick.setAttribute('aria-checked', String(lit));
    head.append(node('span', 'llm-name', item.name), node('span', 'llm-tag is-api', 'API'));
    if (item.vision) head.append(node('span', 'llm-tag', 'Vision'));
    pick.append(node('span', 'llm-radio'), head, node('span', 'llm-path', `${host(item.baseUrl)} · ${item.model}`));
    pick.disabled = edit.disabled = removing.disabled = busy || off;
    pick.onclick = () => void select(item.id);
    edit.append(icon('edit'));
    edit.title = 'Modifier';
    edit.setAttribute('aria-label', 'Modifier ' + item.name);
    edit.onclick = () => {
      settle();
      open(item);
    };
    removing.append(icon('trash'));
    removing.title = 'Retirer de la liste';
    removing.setAttribute('aria-label', 'Retirer ' + item.name + ' de la liste');
    removing.onclick = () => void remove(item.id);
    row.append(pick, edit, removing);
    return row;
  }
  /**
   * (0.6.656) What a line of « Vos LLM » says of a service connected, in mono under its name: how it is linked and its
   * state, never the e-mail address of the account.
   */
  function lineOf(id) {
    if (id === 'chatgpt' && lapsed(id)) return 'Abonnement · session expirée';
    if (id === 'chatgpt')
      return 'Abonnement · connecté' + (view.chatgpt?.plan ? '' : ' · usage de l’abonnement non autorisé');
    if (id === 'claude')
      return view.claude?.library === 'ready' ? 'Clé · enregistrée' : 'Clé · bibliothèque à installer';
    return 'Compte · connecté';
  }
  /** An icon Réglages at the end of a line (its name said, its tip the same). */
  function settingsButton(name, onclick, busy) {
    const button = node('button', 'llm-edit llm-settings');
    button.type = 'button';
    button.append(icon('sliders'));
    button.title = 'Réglages de ' + name;
    button.setAttribute('aria-label', 'Réglages de ' + name);
    button.disabled = busy || off;
    button.onclick = onclick;
    return button;
  }
  /**
   * A line of « Vos LLM »: the round to choose it, its name, its badge, its mono line, its icon Réglages.
   * (0.6.790) `refused`: what stopped its choice, said in the place of its mono line (whole in its bubble), where
   * the click was; `greyed`: why it cannot be chosen (a session expired), the line greyed, never hidden.
   */
  function line({ name, badge, said: text, lit, busy, pick, settings, className = '', key = '', refused, greyed }) {
    const state = (lit ? ' is-chosen' : '') + (refused ? ' is-refused' : '') + (greyed ? ' is-off' : ''),
      row = node('div', 'llm-row is-line' + state + className),
      choose = node('button', 'llm-pick'),
      head = node('span', 'llm-head'),
      path = node('span', 'llm-path', refused || text);
    if (key) (row.dataset ??= {}).line = key;
    choose.type = 'button';
    choose.setAttribute('role', 'radio');
    choose.setAttribute('aria-checked', String(lit));
    head.append(node('span', 'llm-name', name), node('span', 'llm-badge', badge));
    if (refused) {
      path.setAttribute('role', 'alert');
      path.title = refused;
    }
    choose.append(node('span', 'llm-radio'), head, path);
    if (!greyed) wholeWhenCut(choose, head.children?.[0]);
    choose.disabled = busy || off;
    if (greyed) {
      // Greyed and still reached: its reason is read in its bubble, and at the keyboard.
      choose.setAttribute('aria-disabled', 'true');
      choose.title = greyed;
      path.title = greyed;
    } else
      choose.onclick = () => {
        only(key);
        pick();
      };
    row.append(choose, settings);
    return row;
  }
  /** (0.6.790) The session of the account ended by itself (ChatGPT): its line stays, greyed with its reason. */
  const lapsed = id => id === 'chatgpt' && !view.chatgpt?.connected && Boolean(view.chatgpt?.expired);
  /**
   * (0.6.656) The lines of « Vos LLM » after the local ones: the services connected (CLOUD), then the servers at an
   * address (LOCAL or CLOUD by their address). A service not connected is not listed: it is offered in « Ajouter un
   * LLM › Un compte ».
   */
  function lines(busy) {
    const shown = PROVIDER_LINES.filter(provider => associated(provider.id) || lapsed(provider.id));
    const linked = shown.map(provider => {
      const chosen = ofProvider(provider.id),
        gone = lapsed(provider.id);
      return line({
        name: provider.name,
        badge: 'CLOUD',
        said: lineOf(provider.id),
        lit: Boolean(chosen) && chosen.id === view.active,
        busy,
        pick: () => choose(provider.id),
        settings: settingsButton(provider.name, () => onAccount(provider.id), busy),
        className: ' is-provider',
        key: provider.id,
        // What refused its choice; a session expired says it in its own words, greyed.
        refused: gone ? '' : errors[provider.id] || '',
        // (0.6.791) Connected again where its icon Réglages leads: its fiche, in Moodix AI.
        greyed: gone ? 'La connexion à ChatGPT a expiré : reconnectez-vous dans ses Réglages.' : '',
      });
    });
    const servers = others().map(item =>
      line({
        name: item.name,
        badge: addressBadge(item.baseUrl),
        said: `${host(item.baseUrl)} · ${item.model}`,
        lit: item.id === view.active,
        busy,
        key: 'service:' + item.id,
        refused: errors['service:' + item.id] || '',
        pick: () => void select(item.id),
        settings: settingsButton(
          item.name,
          () => {
            if (editing?.id !== item.id) {
              settle();
              open(item);
            }
            onAddress(item);
          },
          busy,
        ),
        className: ' is-api',
      }),
    );
    return [...linked, ...servers];
  }
  /**
   * The cards of the services, then the servers at an address (the block of Moodix AI before 0.6.656): Paramètres ›
   * Cloud takes each one by its name (`data-account`: chatgpt, claude, openrouter, service:<id>), never by its rank.
   */
  /**
   * `only` : the card of one account alone (« claude », « service:<id> »). The field of the key of Claude is one, kept
   * from one drawing to the next: with the other cards drawn for nothing, it left with them.
   */
  function rows(busy, only = '') {
    const rest = others();
    if (only) {
      const line = PROVIDER_LINES.find(item => item.id === only),
        other = rest.find(item => 'service:' + item.id === only);
      return line ? [providerRow(line, busy)] : other ? [otherRow(other, busy)] : [];
    }
    return [
      ...PROVIDER_LINES.map(line => providerRow(line, busy)),
      ...(rest.length ? [node('p', 'llm-group', 'Autres services'), ...rest.map(item => otherRow(item, busy))] : []),
    ];
  }

  // (0.6.790) What had the focus in the editor when it was greyed for an action (a field or a button greyed loses
  // it to the page): given back once the action is over.
  let held = null;
  function setBusy(value) {
    off = value;
    const controls = [
      ...Object.values(fields),
      $('api-test'),
      $('api-save'),
      $('api-cancel'),
      $('api-list'),
      $('api-remove-key'),
    ];
    const active = globalThis.document?.activeElement;
    if (value) held = controls.includes(active) ? active : null;
    for (const control of controls) control.disabled = value;
    if (!value && held) {
      const lost = !active || active === globalThis.document?.body;
      if (lost && editing && !held.hidden && held.isConnected !== false) held.focus?.();
      held = null;
    }
  }
  /** The services of « Autre service », as the server knows them (the three providers apart). */
  function renderPresets() {
    fields.preset.replaceChildren(
      ...Object.entries(view.presets)
        .filter(([id]) => !PROVIDER_LINES.some(line => line.id === id))
        .map(([id, service]) => {
          const option = node('option', '', service.name);
          option.value = id;
          return option;
        }),
    );
  }
  async function load() {
    view = await (await api('remote')).json();
    renderPresets();
    if ((view.chatgpt?.pending || view.openrouter?.pending || view.claude?.library === 'installing') && !polling)
      void poll();
    onChange();
    return view;
  }

  // A service chosen: its address, unless the user wrote their own.
  let former = fields.preset.value;
  fields.preset.addEventListener('change', () => {
    const before = presetOf(former),
      next = presetOf(fields.preset.value);
    if (!fields.url.value || fields.url.value === before.baseUrl) fields.url.value = next.baseUrl;
    former = fields.preset.value;
    fillModels([]);
    privacy();
    void saveField();
  });
  fields.preset.addEventListener('focus', () => (former = fields.preset.value));
  fields.url.addEventListener('input', () => {
    // Another address: the models listed were those of the one before.
    if (modelPick) fillModels([]);
    privacy();
  });
  // (0.6.790) A server already in the list: each field saved as it changes (left, Entrée, its switch turned).
  for (const field of [fields.url, fields.key, fields.model, fields.vision])
    field.addEventListener('change', () => void saveField());
  fields.vision.addEventListener('change', privacy);
  $('add-api').onclick = () => {
    settle();
    open(null);
    former = fields.preset.value;
    onAddress(null);
    fields.url.focus?.();
  };
  // (0.6.790) « Annuler » of a new server: given up as it is said, nothing asked again.
  $('api-cancel').onclick = () => close();
  $('api-save').onclick = () => void save();
  $('api-test').onclick = () => void test();
  $('api-list').onclick = () => void listModels();
  $('api-remove-key').onclick = () => void removeKey();

  /** (0.6.730) The editor of a server at an address opened on it (« Modifier » of its account, Paramètres › Cloud). */
  function openService(id) {
    const item = view.connections.find(connection => connection.id === id);
    if (!item) return false;
    if (editing?.id !== id) {
      settle();
      open(item);
    }
    onAddress(item);
    return true;
  }

  return {
    load,
    rows,
    lines,
    fiches,
    openService,
    /** (0.6.730) The connections as last read (Paramètres › Cloud draws its accounts from them, never stale). */
    view: () => view,
    /** Whether `id` (chatgpt, claude, openrouter) is connected: its line is in « Vos LLM ». */
    connected: id => associated(id),
    /** (0.6.790) The accounts that bring a LLM, in their order: `{ id, name, connected }`. */
    accounts: () => PROVIDER_LINES.map(({ id, name }) => ({ id, name, connected: associated(id) })),
    /** The editor of a server at an address is open (its sub-page shows it). */
    editing: () => Boolean(editing),
    remove: id => remove(id),
    close: () => cancel(),
    /**
     * (0.6.790) The page of the editor left (« ‹ », Échap, another tab): a new server not added is given up, one
     * already there is saved as it is written; nothing waits, nothing is asked.
     */
    leave() {
      if (!editing) return;
      if (editing.id) void saveField();
      close();
    },
    /** (0.6.790) What refused the choice of a line (`chatgpt`, `service:<id>`, `local:<id>`), else ''. */
    refused: key => errors[key] || '',
    dirty,
    save,
    select,
    /** Locked while the page works elsewhere (a save, a generation). */
    lock(value) {
      $('add-api').disabled = value;
    },
  };
}
