import { demander as poser } from './composants/question.mjs';
import { PROVIDER_LINES } from './remote-llm-ui.mjs';
import { linesThatHold, listPage } from './llm-lines.mjs';

/**
 * (0.6.685) Paramètres › Cloud, les comptes (parametres-prompt-claude-code.md, étapes 7 et 8 ; maquette « Cloud · vos
 * comptes », « Cloud · aucun compte », « Un compte : OpenRouter », « On active les créations cloud »).
 *
 * Tous les comptes au même endroit : ceux de Moodix AI (ChatGPT, Claude, OpenRouter, un service par clé), ceux qui
 * créent (OpenRouter, Runware : lib/cloud/providers) et Hugging Face. Chaque ligne dit à quoi le compte sert
 * (MOODIX AI, CRÉATIONS, TÉLÉCHARGEMENTS) et son état ; un clic ouvre sa page : ce à quoi il sert, l'interrupteur des
 * créations (l'accord la première fois), ses dépenses et son plafond, « Vos données », sa clé, Déconnecter.
 *
 * Les connexions de Moodix AI ne sont pas refaites ici : leurs fiches (remote-llm-ui.mjs, `rows`) sont prises telles
 * quelles, leurs boutons rangés dans la page du compte ; seul le texte d'état est le nôtre (jamais d'adresse e-mail).
 * Le serveur fait foi (claude_design/cloud/CONTRAT.md, partie 3) : l'accord, le plafond, le registre des dépenses.
 */
export const BADGE = Object.freeze({ chat: 'MOODIX AI', create: 'CRÉATIONS', download: 'TÉLÉCHARGEMENTS' });
/** Où l'on voit soi-même ses dépenses chez un service (« Voir chez OpenRouter »). */
const ACTIVITY = { openrouter: 'https://openrouter.ai/activity' };
const HF_TOKENS = 'https://huggingface.co/settings/tokens';
/** (21/12) Où l'on crée une clé d'Exa, gratuite. */
const EXA_KEYS = 'https://dashboard.exa.ai/api-keys';
/** (0.6.746) Quand une création perdue de vue est partie : « 5 déc., 14:02 ». */
const WHEN = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };

/** « 0,00 $ », « 6,60 $ », « 0,005 $ » : comme le registre du serveur (moodix-create/distant/registre.rs). */
export const money = value =>
  `${(Number.isFinite(value) && value > 0 ? value : 0).toFixed(value > 0 && value < 0.01 ? 3 : 2).replace('.', ',')} $`;
/** « d’OpenRouter », « de Runware ». */
const ofName = name => (/^[aeiouyh]/i.test(name) ? `d’${name}` : `de ${name}`);
/** Un plafond : « 25 $ », ou « Aucun ». */
export const capLabel = cap => (cap === null || cap === undefined ? 'Aucun' : `${cap} $`);

const near = address => {
  try {
    return /^(localhost|127\.|\[::1\]|::1)/i.test(new URL(address).host);
  } catch {
    return false;
  }
};

/** Ce qui reste du plafond d'un compte qui crée, à la suite de son état (« · il reste 13,40 $ sur 20 $ »). */
const restOf = creator =>
  creator?.creations && creator.cap !== null && creator.cap !== undefined
    ? ` · il reste ${money(creator.remaining)} sur ${capLabel(creator.cap)}`
    : '';
/**
 * Les comptes, d'après ce que le serveur dit : `cloud` (GET /api/cloud), `remote` (GET /api/remote), `hf` (un jeton
 * Hugging Face est gardé). Rend `{ mine, offers }` : les comptes connectés (VOS COMPTES), et ceux qu'on peut ajouter
 * (CE QU'UN COMPTE APPORTE). Un compte : `{ id, name, kind, badges: [{ text, on }], state, offer, connected, paid,
 * cloud, fiche, service }`. `kind` : 'provider' (une fiche de Moodix AI), 'service' (un service par adresse),
 * 'create' (un compte qui ne fait que créer), 'download' (Hugging Face), 'search' (Exa : `exa`, une clé d'Exa est
 * gardée ; facultative, la recherche web de Moodix AI marche sans).
 */
export function accountsOf({ cloud = null, remote = null, hf = false, exa = false } = {}) {
  const creators = new Map((cloud?.accounts ?? []).map(account => [account.id, account])),
    connections = remote?.connections ?? [],
    ofPreset = id => connections.find(item => item.preset === id),
    list = [];
  const creating = account =>
    account ? [{ text: BADGE.create, on: Boolean(account.creations) }] : [];
  for (const line of PROVIDER_LINES) {
    const kept = ofPreset(line.id),
      creator = creators.get(line.id) ?? null;
    let connected, state, offer;
    if (line.id === 'chatgpt') {
      const account = remote?.chatgpt ?? {};
      connected = Boolean(account.connected);
      state = account.pending
        ? 'Abonnement · connexion en cours'
        : connected
          ? `Abonnement · connecté${account.plan === false ? ' · sans Plus ni Pro' : ''}`
          : account.expired
            ? 'Abonnement · session expirée'
            : 'Abonnement · aucun';
      offer = 'Moodix AI, avec votre abonnement Plus ou Pro';
    } else if (line.id === 'claude') {
      connected = Boolean(kept?.hasKey);
      state = connected ? 'Clé · enregistrée' : 'Clé · aucune';
      offer = 'Moodix AI, avec une clé de la Claude Console';
    } else {
      connected = Boolean(kept?.hasKey || creator?.connected);
      const rest = restOf(creator);
      state = remote?.openrouter?.pending
        ? 'Compte · connexion en cours'
        : connected
          ? `Compte · connecté${rest}`
          : 'Compte · aucun';
      offer = 'Moodix AI et créations, payant à l’usage';
    }
    list.push({
      id: line.id,
      name: line.name,
      kind: 'provider',
      fiche: line.id,
      badges: [{ text: BADGE.chat, on: true }, ...creating(creator)],
      state,
      offer,
      connected,
      paid: Boolean(creator),
      cloud: creator,
      service: null,
    });
  }
  // Un service à une adresse (Mistral, OpenAI, Groq…) : un compte s'il est hors de cet ordinateur.
  for (const item of connections) {
    if (PROVIDER_LINES.some(line => line.id === item.preset) || near(item.baseUrl)) continue;
    list.push({
      id: `service:${item.id}`,
      name: item.name,
      kind: 'service',
      fiche: null,
      badges: [{ text: BADGE.chat, on: true }],
      state: item.hasKey ? 'Clé · enregistrée' : 'Sans clé',
      offer: '',
      connected: true,
      paid: false,
      cloud: null,
      service: item,
    });
  }
  // (21/12) Exa : la recherche web de Moodix AI, sans la limite gratuite partagée. Facultatif, gratuit.
  list.push({
    id: 'exa',
    name: 'Exa',
    kind: 'search',
    fiche: null,
    badges: [{ text: BADGE.chat, on: true }],
    state: exa ? 'Clé · enregistrée' : 'Clé · aucune',
    offer: 'La recherche web, gratuit et facultatif',
    connected: Boolean(exa),
    paid: false,
    cloud: null,
    service: null,
  });
  // Les comptes qui ne font que créer (Runware), dans l'ordre du serveur.
  for (const account of creators.values()) {
    if (PROVIDER_LINES.some(line => line.id === account.id)) continue;
    list.push({
      id: account.id,
      name: account.name,
      kind: 'create',
      fiche: null,
      badges: creating(account),
      // (0.6.770, relecture de l'interface) Ce qui reste du plafond, comme OpenRouter sur la ligne d'à côté.
      state: account.connected ? 'Clé · enregistrée' + restOf(account) : 'Clé · aucune',
      offer: 'Créations, payant à l’usage',
      connected: Boolean(account.connected),
      paid: true,
      cloud: account,
      service: null,
    });
  }
  list.push({
    id: 'huggingface',
    name: 'Hugging Face',
    kind: 'download',
    fiche: null,
    badges: [{ text: BADGE.download, on: true }],
    state: hf ? 'Jeton · enregistré' : 'Jeton · aucun',
    offer: 'Téléchargements, gratuit',
    connected: Boolean(hf),
    paid: false,
    cloud: null,
    service: null,
  });
  return { mine: list.filter(account => account.connected), offers: list.filter(account => !account.connected) };
}

/**
 * Les dépenses du mois, une ligne par compte payant connecté : `{ id, name, month, share, rest }`. `share` : la part
 * du plafond dépensée (null sans plafond). Le total est `cloud.month.label`, le montant à droite de « Cloud ».
 */
export function spendingOf(cloud) {
  return (cloud?.accounts ?? [])
    .filter(account => account.connected)
    .map(account => {
      const spent = account.spent?.month ?? 0,
        capped = account.cap !== null && account.cap !== undefined;
      return {
        id: account.id,
        name: account.name,
        month: account.spentLabel?.month ?? money(spent),
        share: capped ? Math.round(Math.min(1, account.cap > 0 ? spent / account.cap : 1) * 1000) / 1000 : null,
        rest: capped ? `il reste ${money(account.remaining)} sur ${capLabel(account.cap)}` : 'sans plafond',
      };
    });
}

/** Le montant de l'onglet : la dépense du mois, « 0,00 $ » tant que rien n'est dépensé, même sans compte. */
export const amountOf = cloud => cloud?.month?.label ?? money(cloud?.month?.usd ?? 0);

/**
 * L'accord de la première activation, complet : 18 ans affirmés, les points compris, un plafond choisi (« Aucun » est
 * un choix ; rien de choisi n'en est pas un). Sans lui, « Activer les créations cloud » reste grisé, et le serveur
 * refuse aussi (POST /api/cloud/creations, 400).
 */
export function accordMissing(draft, caps = [10, 25, 50, null]) {
  const missing = [];
  if (draft?.adult !== true) missing.push('vos 18 ans');
  if (draft?.understood !== true) missing.push('votre accord sur ces points');
  if (!draft?.capChosen || !caps.includes(draft.cap)) missing.push('un plafond');
  return missing;
}
/** Le corps envoyé au serveur pour l'accord : seulement quand il est complet. */
export function accordBody(draft, caps) {
  if (accordMissing(draft, caps).length) return null;
  return { adult: true, understood: true, cap: draft.cap };
}

/**
 * Les points de la carte d'accord, d'après les lignes du serveur (`cloud.accord`) dites pour ce compte : son nom, où
 * partent le prompt et les images. Le 4e (18 ans) et le 5e (le plafond) deviennent la case et le choix du plafond.
 */
export function accordPoints(lines, account) {
  const name = account?.name || 'ce compte',
    // « États-Unis, Allemagne, Roumanie (sans choix) » : une seule paire de parenthèses.
    region = String(account?.region ?? '').replace(/\s*\(([^)]*)\)/g, ', $1'),
    where = region ? `${name} (${region})` : name;
  return (lines ?? []).slice(0, 3).map((line, index) => ({
    text: line.replace('par ce compte', `par votre compte ${name}`).replace('chez ce service', `chez ${where}`),
    warm: index === 1,
  }));
}

/**
 * La page Cloud dans les Paramètres. `pages` : les trois boîtes `home`, `account`, `add` (une sous-page chacune) ;
 * `show(name)` : la sous-page montrée ('' : la liste) ; `onAmount(label, summary)` : le montant à droite de « Cloud »,
 * et ce que le serveur dit des comptes (GET /api/cloud ; null s'il ne répond pas) ;
 * `onGo(tab)` : vers un autre onglet ; `remoteUI` : les fiches de Moodix AI (remote-llm-ui.mjs) ; `api(route, body)`.
 */
export function setupCloudSettings({
  pages,
  api,
  node,
  icon,
  remoteUI = null,
  show = () => {},
  onAmount = () => {},
  onGo = () => {},
  // (0.6.730) The token of Hugging Face saved or taken off here, its one field: said to the rest of the page.
  onToken = () => {},
  demander = poser,
  visible = () => true,
}) {
  let cloud = null,
    remote = null,
    hf = false,
    // (21/12) Une clé d'Exa est gardée.
    exa = false,
    current = '',
    page = '',
    working = false,
    error = '',
    accord = null,
    said = new Map(),
    // A page of « Vos comptes » turned by hand: kept; else the page of the account last opened.
    homeTurned = false,
    // (0.6.784) Brought here from another tab for an account: `{ id, why }`, its line lit in the list (`light`).
    lit = null,
    keyDraft = { open: false },
    // (0.6.730) Whether the account shown was connected when its page opened (left from its page: back to the list).
    openedConnected = null,
    // (0.6.731) « Vos comptes » in pages, as « Vos LLM »: how many hold in the room, the page shown.
    homePer = Infinity,
    homeAt = 0;
  // (0.6.746) What « Retrouver » found, line by line of the register: `{ state, said }`, said on its line.
  const found = new Map();
  const field = { key: null, token: null };

  // ------------------------------------------------------------------ lecture
  async function json(route, body) {
    const answer = await api(route, body);
    return answer.json();
  }
  /** Tout relu : les comptes, les connexions de Moodix AI, le jeton Hugging Face, la clé d'Exa. */
  async function load() {
    const [given, connections, downloads, search] = await Promise.all([
      json('cloud'),
      json('remote').catch(() => remote),
      json('downloads').catch(() => null),
      json('web/exa').catch(() => null),
    ]);
    cloud = given;
    remote = connections ?? remote;
    if (downloads) hf = Boolean(downloads.hasToken);
    if (search) exa = Boolean(search.hasKey);
    onAmount(amountOf(cloud), cloud);
    render();
    return cloud;
  }
  /** Le montant seul (l'onglet, à l'ouverture des Paramètres). */
  async function amount() {
    try {
      cloud = await json('cloud');
      onAmount(amountOf(cloud), cloud);
    } catch {
      onAmount(money(0), null);
    }
    return amountOf(cloud);
  }
  /** Une action à la fois ; ce qui l'arrête est dit en haut de la page. */
  async function act(task) {
    if (working) return false;
    working = true;
    error = '';
    const held = heldKey();
    render();
    try {
      await task();
      return true;
    } catch (failure) {
      error = failure?.message || String(failure);
      return false;
    } finally {
      working = false;
      render();
      if (held) focusAgain(held);
    }
  }
  /**
   * (0.6.774, relecture de l'interface, K) The focus kept through an action: its control is drawn greyed while the
   * server answers, and lost the focus there (« Enregistrer » a key, the switch of the creations, « Activer les
   * créations cloud »). The same control again, else the next thing to do on the page: the switch, a field, a button.
   */
  function heldKey() {
    const active = pages.home?.ownerDocument?.activeElement;
    return active && Object.values(pages).some(box => box?.contains?.(active)) ? keyOf(active) : '';
  }
  function focusAgain(held) {
    const box = page === 'account' ? pages.account : page === 'add' ? pages.add : pages.home,
      active = box?.ownerDocument?.activeElement;
    if (!box || (active && box.contains?.(active))) return;
    const all = [...(box.querySelectorAll?.('button, input, a[href]') ?? [])],
      same = all.find(item => keyOf(item) === held && !item.disabled),
      next =
        box.querySelector?.('.cloud-accord input:not(:disabled)') ||
        box.querySelector?.('[role="switch"]:not(:disabled)') ||
        box.querySelector?.('input:not(:disabled):not([type="hidden"])') ||
        box.querySelector?.('button:not(:disabled):not([data-settings-back])');
    (same || next)?.focus?.();
  }
  const take = answer => {
    if (answer?.accounts && cloud) cloud = { ...cloud, accounts: answer.accounts };
  };
  /** Une route du contrat ; ses comptes remplacent les nôtres, puis tout est relu (le montant, l'état). */
  const post = (route, body) =>
    act(async () => {
      take(await json(route, body));
      await load();
    });

  // ------------------------------------------------------------------ morceaux
  function button(text, onclick, className = 'bouton creux', { label = '', title = '', disabled = false } = {}) {
    const element = node('button', className, text);
    element.type = 'button';
    element.onclick = onclick;
    element.disabled = disabled || working;
    if (label) element.setAttribute('aria-label', label);
    if (title) element.title = title;
    return element;
  }
  function iconButton(name, label, onclick) {
    const element = button('', onclick, 'cloud-icon-button', { label, title: label });
    element.append(icon(name));
    return element;
  }
  /**
   * Grisé avec sa raison dans sa bulle : `aria-disabled`, pas `disabled` (un bouton `disabled` ne reçoit ni le
   * pointeur, qui montre la bulle, ni le focus) ; son clic ne fait rien.
   */
  function greyed(element, reason) {
    element.setAttribute('aria-disabled', 'true');
    element.title = reason;
    const run = element.onclick;
    element.onclick = event => (element.getAttribute('aria-disabled') === 'true' ? undefined : run?.(event));
    return element;
  }
  /** Un interrupteur : un vrai bouton, `role="switch"`. Grisé, sa raison est dans sa bulle. */
  function toggle(on, label, onclick, { reason = '' } = {}) {
    const element = button('', onclick, 'interrupteur', { label });
    element.setAttribute('role', 'switch');
    element.setAttribute('aria-checked', String(Boolean(on)));
    return reason ? greyed(element, reason) : element;
  }
  /** Un groupe (le dessin des Paramètres) : son titre en petites capitales, son « ? », puis sa carte. */
  function section(title, help = '') {
    const block = node('section', 'settings-block cloud-block');
    block.append(node('h3', '', title));
    if (help) {
      const tip = node('span', 'help-tip', '?');
      tip.tabIndex = 0;
      tip.setAttribute('role', 'img');
      tip.setAttribute('aria-label', 'Aide : ' + help);
      tip.dataset.help = help;
      tip.title = help;
      block.append(tip);
    }
    return block;
  }
  /**
   * Sa carte. (0.6.731) La recherche trouve les endroits de Cloud par des lignes fixes de la page (index.html,
   * `data-settings-cloud`), qu'elles soient dessinées ou non : ses cartes ne sont plus des réglages à elles.
   */
  function card(words, ...rows) {
    const box = node('div', 'settings-card cloud-card'),
      item = node('div', '');
    item.dataset.settingsKeywords = words;
    item.append(...rows);
    box.append(item);
    return box;
  }
  /** Une page : chaque carte rangée dans le groupe qui la précède. */
  function fill(box, parts) {
    const out = [];
    for (const part of parts.filter(Boolean)) {
      const last = out.at(-1);
      const open = last?.classList?.contains('cloud-block') && !last.dataset.filled;
      if (open && part.classList?.contains('settings-card')) {
        last.dataset.filled = '1';
        last.append(part);
      } else out.push(part);
    }
    box.replaceChildren(...out);
  }
  function row(name, sub, ...end) {
    const line = node('div', 'settings-row cloud-row'),
      label = node('div', 'settings-row-name');
    label.append(Array.isArray(name) ? wrapName(name) : node('span', 'cloud-row-title', name));
    if (sub) label.append(sub instanceof Object && sub.nodeType ? sub : node('small', '', sub));
    line.append(label, ...end.filter(Boolean));
    return line;
  }
  function wrapName(parts) {
    const top = node('span', 'cloud-row-title');
    top.append(...parts);
    return top;
  }
  function head(title, { back = false, end = [] } = {}) {
    const top = node('header', 'settings-page-head cloud-head');
    if (back) {
      const leave = button('Cloud', () => go(''), 'settings-back', { label: 'Revenir à Cloud' });
      leave.dataset.settingsBack = '';
      leave.prepend(icon('chevron'));
      top.append(leave);
    }
    top.append(node('h2', 'settings-panel-title', title));
    const actions = node('div', 'settings-head-actions');
    actions.append(...end.filter(Boolean));
    top.append(actions);
    return top;
  }
  function problem() {
    if (!error) return null;
    const box = node('p', 'config-error cloud-error', error);
    box.setAttribute('role', 'alert');
    return box;
  }

  /**
   * La fiche de Moodix AI d'un fournisseur, prise telle quelle (remote-llm-ui.mjs) : ses boutons, son champ. Trouvée
   * par son nom (`data-account` : chatgpt, claude, openrouter), jamais par son rang (0.6.730).
   */
  const ficheNamed = name => (remoteUI?.rows?.(working, name) ?? []).find(row => row?.dataset?.account === name) ?? null;
  const fiche = id => ficheNamed(id);
  /** La fiche d'un service à une adresse : sa ligne des « Autres services » de Moodix AI (`service:<id>`). */
  const serviceFiche = service => ficheNamed('service:' + service.id);
  /** Ce qu'une fiche fait faire, hors de son rond : ses boutons, le champ de la clé, ce qui l'a arrêtée. */
  const ficheActions = row => (row ? [...row.children].filter(child => !child.classList?.contains('llm-pick')) : []);
  const chosen = account => {
    if (account.kind === 'service') return remote?.active === account.service.id;
    const kept = (remote?.connections ?? []).find(item => item.preset === account.fiche);
    return Boolean(kept) && kept.id === remote?.active;
  };

  // ------------------------------------------------------------------ la liste
  function offerRow(account) {
    const actions = [];
    if (account.fiche) {
      // « Continuer avec ChatGPT », « Se connecter », « Associer une clé » : ceux de la fiche, tels quels.
      actions.push(...ficheActions(fiche(account.fiche)));
    } else
      actions.push(
        (() => {
          const paste = button(
            account.kind === 'download' ? 'Coller un jeton' : 'Coller une clé',
            () => openAccount(account.id, true),
            'bouton creux',
          );
          paste.dataset.opens = account.id;
          return paste;
        })(),
      );
    const line = row(account.name, account.offer);
    line.classList.add('is-offer');
    const end = node('div', 'cloud-row-actions');
    end.append(...actions);
    line.append(end);
    return line;
  }
  function offersCard() {
    const { offers } = accountsOf({ cloud, remote, hf, exa });
    const rows = offers.map(offerRow);
    // Un service à une adresse (Mistral, OpenAI, Groq…) : son éditeur est dans Moodix AI.
    const address = button('Ajouter', () => {
      onGo('ai');
      queueMicrotask(() => pages.add?.ownerDocument?.getElementById('add-api')?.click());
    });
    // (0.6.790) Son éditeur quitté ramène ici, le focus sur ce bouton (parametres/comptes.mjs, addressLeft).
    address.dataset.opens = 'address';
    rows.push(row('Mistral, OpenAI, Groq…', 'Moodix AI, avec une clé, à l’adresse du service', address));
    return card(
      'cloud compte comptes ajouter connecter openrouter chatgpt claude mistral runware hugging face exa recherche web jeton clé ' +
        'abonnement',
      ...rows,
    );
  }
  /**
   * (0.6.746, relecture 2, D-1 et D-2) Ce que l'utilisateur doit avoir vu, en haut de la liste, avec ou sans
   * compte : le registre des dépenses mis de côté (les créations CLOUD l'attendent, le refus 409 renvoie ici), une
   * création perdue de vue quand Moodix s'est arrêté. Une ligne chacune, sa phrase entière dans sa bulle ; « J'ai vu »,
   * et « Retrouver » pour une création (une lecture chez son service, jamais un nouvel envoi).
   */
  function seenParts() {
    const rows = [];
    if (cloud?.setAside) {
      const seen = button('J’ai vu', () => void post('cloud/spending/seen', {}), 'bouton creux', {
        title: 'Les créations en ligne reprennent ; le registre mis de côté reste dans data/',
      });
      const line = row('Registre des dépenses mis de côté', 'Illisible · les créations en ligne attendent', seen);
      line.title = cloud.setAside.said;
      line.dataset.seen = 'set-aside';
      rows.push(line);
    }
    const lost = cloud?.lost ?? [];
    for (const item of lost) {
      const result = found.get(item.id),
        when = new Date(item.at).toLocaleString('fr-FR', WHEN),
        sub = result?.said ?? [item.model, item.accountName, item.price, when].filter(Boolean).join(' · '),
        end = node('div', 'cloud-row-actions');
      end.append(
        button('Retrouver', () => void find(item), 'bouton creux', {
          title: `Demander à ${item.accountName} où elle en est : rien n’est envoyé ni payé de nouveau`,
        }),
        button('J’ai vu', () => void post('cloud/lost/seen', { id: item.id }), 'bouton creux', {
          title: 'Retirer cette ligne ; le registre garde ce qu’elle a compté',
        }),
      );
      const line = row(item.said, sub, end);
      line.title = `${item.said} ${sub}`;
      line.dataset.seen = item.id;
      rows.push(line);
    }
    // Retrouvée (ou ratée chez le service) : ce qui en est dit, sa ligne partie du registre à voir.
    for (const [id, result] of found)
      if (!lost.some(item => item.id === id) && ['done', 'failed'].includes(result.state)) {
        const line = row(result.said, '');
        line.title = [result.said, result.over].filter(Boolean).join(' ');
        line.dataset.seen = id;
        rows.push(line);
      }
    if (!rows.length) return [];
    return [section('À voir'), card('registre dépenses mis de côté vu création perdue retrouver arrêt', ...rows)];
  }
  /** « Retrouver » : ce que le service en dit, sur sa ligne. */
  const find = item =>
    act(async () => {
      const answer = await json('cloud/lost/find', { id: item.id });
      found.set(item.id, answer.found ?? { state: 'error', said: '' });
      const { found: _, ...summary } = answer;
      cloud = summary;
      onAmount(amountOf(cloud), cloud);
    });
  function renderHome() {
    const { mine, offers } = accountsOf({ cloud, remote, hf, exa }),
      box = pages.home;
    const parts = [
      head('Cloud', {
        end: [
          mine.length && offers.length
            ? (() => {
                const add = button('Ajouter un compte', () => go('add'), 'bouton creux settings-head-button');
                // The frame of the settings opens it too, and gives its « ‹ Cloud » the focus (settings-pages.mjs).
                add.dataset.settingsOpen = 'add';
                add.dataset.opens = 'add';
                add.prepend(icon('plus'));
                return add;
              })()
            : null,
        ],
      }),
      problem(),
      litNote(),
      litOffer(mine, offers),
      ...seenParts(),
    ];
    if (!mine.length) {
      const empty = node('div', 'settings-card cloud-empty'),
        text = node('div', 'cloud-empty-text');
      text.append(
        node('strong', '', 'Aucun compte connecté'),
        node(
          'small',
          '',
          'Les modèles locaux n’en demandent aucun. Un compte ajoute des modèles en ligne, ou débloque un téléchargement.',
        ),
      );
      empty.append(cloudMark(), text, node('span', 'cloud-empty-month', `${amountOf(cloud)} ce mois-ci`));
      parts.push(empty, section('Ce qu’un compte apporte'), offersCard());
    } else {
      // (0.6.731) More accounts than the room holds: in pages (« 1 / 2 », two arrows), as « Vos LLM »; never scrolled.
      const at = mine.findIndex(account => account.id === current),
        wanted = at >= 0 && !homeTurned ? Math.floor(at / homePer) : homeAt,
        { page: shown, pages: count, from, to } = listPage(mine.length, homePer, wanted);
      homeAt = shown;
      const rows = mine.slice(from, to).map(account => {
        const open = iconButton('sliders', `Réglages de ${account.name}`, () => openAccount(account.id));
        open.dataset.settingsOpen = 'account';
        open.dataset.opens = account.id;
        const label = labelOf(account),
          line = row(account.name, label ? `${account.state} · ${label}` : account.state, open);
        line.dataset.account = account.id;
        if (account.kind === 'provider') void readSaid(account);
        return line;
      });
      if (count > 1) rows.push(pager(shown, count));
      parts.push(
        section(
          'Vos comptes',
          'Tout ce qui sort de cet ordinateur passe par un de ces comptes. Sans compte, rien ne sort.',
        ),
        card(
          'cloud compte comptes vos comptes réglages état connecté openrouter chatgpt claude runware hugging face exa',
          ...rows,
        ),
      );
      const spending = spendingOf(cloud);
      if (spending.length) {
        const top = section(
          `Dépenses de ${new Date().toLocaleDateString('fr-FR', { month: 'long' })}`,
          'Ce que Moodix a dépensé en créations avec chaque compte. Ce que dit le service lui-même est dans la ' +
            'page du compte.',
        );
        top.append(node('span', 'cloud-mono cloud-total', amountOf(cloud)));
        parts.push(
          top,
          card(
            'dépenses du mois argent dollars plafond reste total',
            ...spending.map(line => {
              const item = node('div', 'cloud-spend'),
                bar = node('span', 'cloud-bar'),
                fill = node('span', '');
              fill.style.width = `${Math.round((line.share ?? 0) * 100)}%`;
              bar.append(fill);
              if (line.share === null) bar.classList.add('is-free');
              item.append(
                node('span', 'cloud-spend-name', line.name),
                bar,
                node('small', 'cloud-spend-rest', line.rest),
                node('span', 'cloud-mono', line.month),
              );
              return item;
            }),
          ),
        );
      }
      if ((cloud?.accounts ?? []).some(account => account.connected)) {
        const always = node('span', 'cloud-lock');
        always.append(icon('lock'), node('span', '', 'Toujours'));
        parts.push(
          section('Ce qui ne change jamais'),
          card(
            'accord prix création cloud toujours confirmer',
            row('Avant chaque création en ligne : son prix, puis votre accord', '', always),
          ),
        );
      }
    }
    fill(box, parts);
    lightUp(box);
  }
  /**
   * (0.6.784, retour du 05/12) Brought here from another tab for an account (the token of Hugging Face a download
   * asks for, an account that creates for « Modèles cloud »): the list of the tab, never a sub-page one did not go
   * through, why said above it, and the line that leads to the account lit, the focus on its action. Not in the list
   * (other accounts are connected, and it is under « Ajouter un compte »): that button is the one lit.
   */
  function litNote() {
    if (!lit?.why) return null;
    const note = node('p', 'field-help cloud-lit-note', lit.why);
    note.setAttribute('role', 'status');
    return note;
  }
  /**
   * The account asked for is not connected, and others are (it would be under « Ajouter un compte »): its line is
   * brought to the list, under what says why, with its action (« Coller un jeton »).
   */
  function litOffer(mine, offers) {
    if (!lit || !mine.length || mine.some(account => account.id === lit.id)) return null;
    const offer = offers.find(account => account.id === lit.id);
    return offer ? card('hugging face jeton compte téléchargement', offerRow(offer)) : null;
  }
  function lightUp(box) {
    if (!lit) return;
    const buttons = [...(box.querySelectorAll?.('button') ?? [])],
      opener =
        buttons.find(item => item.dataset.opens === lit.id) ?? buttons.find(item => item.dataset.opens === 'add'),
      target = opener?.closest?.('.cloud-row') ?? opener;
    if (!target) return;
    target.dataset.lit = 'true';
    setTimeout(() => opener.isConnected !== false && opener.focus?.());
  }
  function renderAdd() {
    const title = head('Ajouter un compte', { back: true });
    fill(pages.add, [title, problem(), section('Ce qu’un compte apporte'), offersCard()]);
  }

  // ------------------------------------------------------------------ la page d'un compte
  function cloudMark() {
    const mark = node('span', 'cloud-mark');
    mark.append(icon('cloud'));
    return mark;
  }
  function spendingCard(account) {
    const creator = account.cloud,
      capped = creator.cap !== null && creator.cap !== undefined,
      top = node('div', 'cloud-gauge-top'),
      left = node('div', 'cloud-gauge-left');
    if (capped) {
      left.append(
        node('span', 'cloud-gauge-rest', 'Il reste '),
        node('span', 'cloud-mono cloud-gauge-amount', money(creator.remaining)),
        node('small', '', `sur un plafond de ${capLabel(creator.cap)} ce mois-ci`),
      );
    } else left.append(node('span', 'cloud-gauge-rest', 'Sans plafond'));
    const caps = node('div', 'settings-segments cloud-caps');
    caps.setAttribute('role', 'radiogroup');
    caps.setAttribute('aria-label', 'Plafond du mois');
    caps.title = 'Tenu par Moodix pour les créations de ce compte : au-delà, aucune n’est envoyée.';
    for (const cap of cloud?.caps ?? [10, 25, 50, null]) {
      const choose = () => void post('cloud/cap', { account: creator.id, cap }),
        pick = button(capLabel(cap), choose, 'settings-segment');
      pick.setAttribute('role', 'radio');
      pick.setAttribute('aria-checked', String(creator.cap === cap || (!capped && cap === null)));
      caps.append(pick);
    }
    top.append(left, node('span', 'cloud-fill'), caps);
    if (ACTIVITY[creator.id]) {
      const link = node('a', 'secondary cloud-link', `Voir chez ${creator.name}`);
      link.href = ACTIVITY[creator.id];
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      top.append(link);
    }
    const bar = node('div', 'cloud-bar cloud-gauge-bar'),
      fill = node('span', '');
    const share = capped ? Math.min(1, (creator.spent?.month ?? 0) / (creator.cap || 1)) : 0;
    fill.style.width = `${Math.round(share * 100)}%`;
    bar.append(fill);
    if (!capped) bar.classList.add('is-free');
    const stats = node('div', 'cloud-stats');
    for (const [label, key] of [
      ['Aujourd’hui', 'today'],
      ['Cette semaine', 'week'],
      ['Ce mois-ci', 'month'],
    ]) {
      const stat = node('div', '');
      stat.append(node('small', '', label), node('span', 'cloud-mono', creator.spentLabel?.[key] ?? money(0)));
      stats.append(stat);
    }
    const parts = [top, bar, stats];
    // Ce que le service dit lui-même (OpenRouter : GET /key, le chat compris), à part.
    const reads = said.get(creator.id);
    if (reads !== undefined && reads !== null) {
      const line = node('p', 'cloud-said');
      if (reads.error) line.textContent = reads.error;
      else if (reads.loading) line.textContent = `Lecture chez ${creator.name}…`;
      else
        line.append(
          node('span', '', `Selon ${creator.name}, chat compris`),
          node(
            'span',
            'cloud-mono',
            [
              `aujourd’hui ${money(reads.today)}`,
              `semaine ${money(reads.week)}`,
              `mois ${money(reads.month)}`,
              ...(Number.isFinite(reads.limitRemaining) ? [`reste ${money(reads.limitRemaining)}`] : []),
            ].join(' · '),
          ),
        );
      parts.push(line);
    }
    const box = card('dépenses plafond aujourd’hui semaine mois argent dollars reste limite', ...parts);
    box.classList.add('cloud-gauge');
    return box;
  }
  /** Quel compte : l'étiquette que le service donne à sa clé, lue avec ses dépenses (lot 286). */
  const labelOf = account => (account.connected && said.get(account.id)?.label) || '';
  /** Ce que le service dit de ses dépenses et de la clé, lu une fois par ouverture de l'onglet (rien de payant). */
  async function readSaid(account) {
    if (!account?.cloud?.connected || said.has(account.id)) return;
    said.set(account.id, { loading: true });
    try {
      const { reads } = await json('cloud/spent', { account: account.id });
      said.set(account.id, reads ?? null);
    } catch (failure) {
      said.set(account.id, { error: failure?.message || String(failure) });
    }
    if (!page || (page === 'account' && current === account.id)) render();
  }
  function creationsRow(account) {
    const creator = account.cloud,
      help = [creator.reads, creator.tried ? '' : 'Jamais essayé avec une vraie clé.'].filter(Boolean).join(' ');
    const sub = creator.creations
      ? 'Les modèles en ligne de ce compte · leur prix, puis votre accord, avant chaque création'
      : 'Éteint : aucun modèle en ligne de ce compte dans Moodix';
    const line = row(
      'Créer des images, des vidéos et des sons',
      sub,
      toggle(
        creator.creations,
        'Créer des images, des vidéos et des sons',
        () => {
          if (creator.creations) return void post('cloud/creations', { account: creator.id, on: false });
          if (!creator.accord) {
            accord = { account: creator.id, adult: false, understood: false, cap: undefined, capChosen: false };
            // (0.6.774, K) The switch gives its place to the agreement: the focus goes to its first box.
            const held = heldKey();
            render();
            return held ? focusAgain(held) : undefined;
          }
          void post('cloud/creations', { account: creator.id, on: true });
        },
        { reason: creator.connected ? '' : `Connectez d’abord ${creator.name}.` },
      ),
    );
    if (help) line.title = help;
    return line;
  }
  function accordCard(account) {
    const creator = account.cloud,
      box = node('div', 'settings-card cloud-accord'),
      top = node('div', 'cloud-accord-head'),
      text = node('div', 'cloud-empty-text');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Accord pour les créations en ligne');
    text.append(
      node('strong', '', 'Créer aussi avec des modèles en ligne'),
      node(
        'small',
        '',
        `Avec votre compte ${creator.name}, Moodix crée aussi avec des modèles ` +
          'qui ne tournent pas sur cet ordinateur. ' +
          'Vos modèles locaux restent là, gratuits.',
      ),
    );
    top.append(cloudMark(), text);
    const points = node('ul', 'cloud-points');
    for (const point of accordPoints(cloud?.accord, creator)) {
      const item = node('li', point.warm ? 'is-warm' : '');
      item.append(icon(point.warm ? 'warn' : 'check'), node('span', '', point.text));
      points.append(item);
    }
    const checks = node('div', 'cloud-checks');
    for (const [key, label] of [
      ['adult', 'J’ai 18 ans ou plus'],
      ['understood', 'J’ai lu ces points'],
    ]) {
      const wrap = node('label', 'cloud-check'),
        box2 = node('input');
      box2.type = 'checkbox';
      box2.checked = accord[key] === true;
      box2.disabled = working;
      box2.onchange = () => {
        accord[key] = box2.checked;
        render();
      };
      wrap.append(box2, node('span', '', label));
      checks.append(wrap);
    }
    const caps = node('div', 'settings-segments cloud-caps');
    caps.setAttribute('role', 'radiogroup');
    caps.setAttribute('aria-label', 'Plafond de dépenses du mois');
    for (const cap of cloud?.caps ?? [10, 25, 50, null]) {
      const pick = button(
        capLabel(cap),
        () => {
          accord.cap = cap;
          accord.capChosen = true;
          render();
        },
        'settings-segment',
      );
      pick.setAttribute('role', 'radio');
      pick.setAttribute('aria-checked', String(Boolean(accord.capChosen) && accord.cap === cap));
      caps.append(pick);
    }
    const capRow = row(
      'Plafond de dépenses du mois',
      'Tenu par Moodix pour les créations de ce compte : au-delà, rien n’est envoyé.',
      caps,
    );
    const missing = accordMissing(accord, cloud?.caps),
      foot = node('div', 'cloud-accord-foot'),
      leave = button('Annuler', () => {
        accord = null;
        render();
      }, 'bouton creux settings-head-button'),
      agree = button('Activer les créations en ligne', () => {
        const body = accordBody(accord, cloud?.caps);
        if (!body) return;
        void post('cloud/creations', { account: creator.id, on: true, accord: body }).then(done => {
          if (done) accord = null;
          render();
        });
      }, 'bouton clair');
    if (missing.length) greyed(agree, `Il manque ${missing.join(', ')}.`);
    foot.append(checks, node('span', 'cloud-fill'), leave, agree);
    box.append(top, points, capRow, foot);
    return box;
  }
  function keyRow(account) {
    // La clé d'un compte qui ne fait que créer (Runware), le jeton de Hugging Face, la clé d'Exa : un champ, Enregistrer.
    const download = account.kind === 'download',
      search = account.kind === 'search',
      noun = download ? 'jeton' : 'clé',
      title = download ? 'Jeton Hugging Face' : `Clé d’API ${account.name}`;
    if (account.connected && !keyDraft.open)
      return row(
        download ? 'Jeton · enregistré' : 'Clé · enregistrée',
        '',
        button(download ? 'Changer le jeton' : 'Changer la clé', () => {
          keyDraft = { open: true, focus: true };
          render();
        }),
      );
    const input = (field[download ? 'token' : 'key'] ??= node('input'));
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = download ? 'hf_…' : 'Collez votre clé';
    input.setAttribute('aria-label', title);
    input.disabled = working;
    const keep = () => {
      const value = input.value.trim();
      if (!value) return;
      const done = download
        ? saveToken(value)
        : search
          ? post('web/exa/cle', { key: value })
          : post('cloud/key', { account: account.id, key: value });
      void Promise.resolve(done).then(ok => {
        if (ok) {
          input.value = '';
          keyDraft = { open: false };
          // (0.6.774, K) The field and its « Enregistrer » leave: the focus on what follows (the switch).
          const held = heldKey();
          render();
          if (held) focusAgain(held);
        }
      });
    };
    input.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        keep();
      }
    };
    const box = node('div', 'cloud-key');
    box.append(input, button('Enregistrer', keep, 'bouton clair'));
    const leave = () => {
      keyDraft = { open: false };
      input.value = '';
      render();
    };
    if (account.connected) box.append(button('Annuler', leave, 'bouton creux settings-head-button'));
    if (download) {
      const link = node('a', 'bouton doux', 'Créer un jeton');
      link.href = HF_TOKENS;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = 'Hugging Face › Settings › Access Tokens, en lecture';
      box.append(link);
    }
    if (search) {
      const link = node('a', 'bouton doux', 'Créer une clé');
      link.href = EXA_KEYS;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = 'Exa › API keys : gratuit, sans moyen de paiement';
      box.append(link);
    }
    if (keyDraft.focus) {
      keyDraft.focus = false;
      queueMicrotask(() => input.focus?.());
    }
    return row(download ? 'Coller un jeton' : `Coller une ${noun}`, '', box);
  }
  const saveToken = token =>
    act(async () => {
      const answer = await json('downloads/token', { token });
      hf = Boolean(answer?.hasToken);
      onToken(hf);
      await load();
    });
  async function disconnect(account) {
    if (account.kind === 'download') {
      if (!(await demander('Retirer le jeton Hugging Face de cet ordinateur ?', { mots: 'Il reste valable sur huggingface.co.', oui: 'Retirer' }))) return;
      return void saveToken('').then(done => done && go(''));
    }
    if (account.kind === 'search') {
      const mots = 'La recherche web continue sans clé, avec la limite gratuite d’Exa.';
      if (!(await demander('Retirer la clé Exa de cet ordinateur ?', { mots, oui: 'Retirer' }))) return;
      return void post('web/exa/cle', { key: '' }).then(done => done && go(''));
    }
    const mots = `Ses créations s’éteignent ; la clé reste valable chez ${account.name}.`;
    if (!(await demander(`Retirer la clé ${account.name} de cet ordinateur ?`, { mots, oui: 'Retirer' }))) return;
    void post('cloud/key', { account: account.id, key: '' }).then(done => done && go(''));
  }
  function renderAccount() {
    const account = [...Object.values(accountsOf({ cloud, remote, hf, exa })).flat()].find(item => item.id === current);
    if (!account) return void go('');
    // Un compte connecté, déconnecté depuis sa page (ses boutons, ceux de sa fiche) : retour à la liste, comme Runware.
    openedConnected ??= account.connected;
    if (openedConnected && !account.connected && account.kind !== 'create') return void go('');
    const parts = [],
      end = [];
    let ficheRow = null;
    if (account.kind === 'provider') {
      ficheRow = fiche(account.fiche);
      // « Se déconnecter », « Changer la clé », « Retirer » : les boutons de la fiche, en haut à droite.
      const box = ficheRow?.querySelector?.('.provider-actions');
      if (box) end.push(box);
    } else if (account.kind === 'service') {
      ficheRow = serviceFiche(account.service);
      const edit = ficheRow?.querySelector?.('.llm-edit'),
        remove = ficheRow?.querySelector?.('.llm-remove');
      // (0.6.730) Son éditeur, dans sa sous-page de Moodix AI (avant : l'onglet seul, l'éditeur ouvert hors de vue).
      if (edit)
        end.push(
          button('Modifier', () => {
            onGo('ai');
            if (!remoteUI?.openService?.(account.service.id)) edit.click();
          }, 'bouton creux settings-head-button'),
        );
      if (remove) end.push(button('Retirer', () => remove.click(), 'bouton creux settings-head-button'));
    } else if (account.connected) end.push(button('Se déconnecter', () => disconnect(account), 'bouton creux settings-head-button'));
    parts.push(head(account.name, { back: true, end }), problem());
    const label = labelOf(account);
    if (label) parts.push(node('p', 'field-help', `Connecté · ${label}`));
    if (accord && accord.account === account.cloud?.id) {
      parts.push(accordCard(account));
      return void fill(pages.account, parts);
    }
    // CE COMPTE SERT À
    const serves = [];
    if (account.kind === 'provider' || account.kind === 'service') {
      const lit = chosen(account),
        state = node(
          'span',
          'cloud-state' + (lit ? ' is-on' : ''),
          lit ? 'Choisi pour le chat' : 'Pas choisi en ce moment',
        );
      const pick = ficheRow?.querySelector?.('.llm-pick');
      let choose = lit ? null : button('Choisir', () => pick?.click(), 'bouton creux');
      if (choose && (!account.connected || !pick)) choose = greyed(choose, 'Connectez d’abord ce compte.');
      const end = node('div', 'cloud-row-actions');
      end.append(...[state, choose].filter(Boolean));
      const line = row('Moodix AI', 'Dans la liste de vos LLM', end);
      serves.push(line);
      // Le champ de la clé de Claude, ce qui a arrêté la fiche : sous sa ligne.
      for (const extra of ficheActions(ficheRow))
        if (!extra.classList?.contains('provider-actions')) serves.push(extra);
    }
    if (account.cloud) serves.push(creationsRow(account));
    if (account.kind === 'download')
      serves.push(row('Télécharger les modèles qui demandent un compte', 'LTX 2.5, et les modèles à accès restreint'));
    if (account.kind === 'search') serves.push(row('Moodix AI', 'La recherche web, sans la limite partagée'));
    parts.push(
      section('Ce compte sert à'),
      card('compte sert moodix ai chat créer images vidéos sons créations interrupteur activer', ...serves),
    );
    if (account.kind === 'create' || account.kind === 'download' || account.kind === 'search')
      parts.push(
        section(account.kind === 'download' ? 'Le jeton' : 'La clé'),
        card('clé jeton coller enregistrer token', keyRow(account)),
      );
    if (account.cloud?.connected) {
      parts.push(
        section(
          'Dépenses',
          'Le registre de Moodix : ce que ses créations ont coûté. ' +
            'Le solde de tout votre compte se voit chez le service.',
        ),
        spendingCard(account),
      );
      void readSaid(account);
    }
    const privacy = account.cloud?.privacy ?? [];
    if (account.cloud?.connected && privacy.length) {
      const data = account.cloud.data ?? {},
        rows = [];
      if (privacy.includes('training'))
        rows.push(
          row(
            'Refuser que les fabricants apprennent de vos images',
            '',
            toggle(data.training !== 'allow', 'Refuser que les fabricants apprennent de vos images', () =>
              void post('cloud/data', { account: account.id, training: data.training === 'allow' ? 'deny' : 'allow' }),
            ),
          ),
        );
      if (privacy.includes('visible'))
        rows.push(
          row(
            `Apparaître dans les classements publics ${ofName(account.name)}`,
            '',
            toggle(data.visible === true, `Apparaître dans les classements publics ${ofName(account.name)}`, () =>
              void post('cloud/data', { account: account.id, visible: data.visible !== true }),
            ),
          ),
        );
      parts.push(section('Vos données'), card('données apprentissage entraînement classements vie privée', ...rows));
    }
    fill(pages.account, parts);
  }

  /** The line of the pages of « Vos comptes » (the one of « Vos LLM »): « 1 / 2 », Page précédente, Page suivante. */
  function pager(shown, count) {
    const line = node('div', 'llm-pages cloud-pages'),
      turn = (step, label) => {
        const go = button('', () => {
          homeAt = shown + step;
          homeTurned = true;
          render();
        }, 'llm-page-turn' + (step > 0 ? ' is-next' : ''), { label, title: label });
        go.append(icon('chevron'));
        go.disabled = working || shown + step < 0 || shown + step >= count;
        return go;
      };
    const said = node('span', 'llm-page-count', `${shown + 1} / ${count}`);
    said.setAttribute('aria-live', 'polite');
    line.append(turn(-1, 'Page précédente'), said, turn(1, 'Page suivante'));
    return line;
  }
  /**
   * (0.6.731) As many accounts as the room of the page holds, measured once drawn (as « Vos LLM », app.js fitLLMList);
   * drawn again only when that number changes. Nothing to measure out of sight, nor in a page without layout (tests).
   */
  function fitHome(again = false) {
    const body = pages.home?.closest?.('.settings-body'),
      rows = [...(pages.home?.querySelectorAll?.('.cloud-row[data-account]') ?? [])];
    if (!body || !rows.length || !pages.home.getClientRects?.().length) return;
    if (typeof getComputedStyle !== 'function') return;
    const style = getComputedStyle(body),
      inner = body.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      foot = pages.home.querySelector('.cloud-pages'),
      footHeight = foot ? foot.offsetHeight : 0,
      line = rows[0].offsetHeight,
      room = rows.reduce((sum, item) => sum + item.offsetHeight, 0) + footHeight + inner - pages.home.offsetHeight,
      total = accountsOf({ cloud, remote, hf, exa }).mine.length,
      per = linesThatHold(total, room, line, footHeight || 36);
    if (per !== homePer && !(per >= total && homePer >= total)) {
      homePer = per >= total ? Infinity : per;
      renderHome();
      // Measured once more with the line of the pages in place (its height, the room it leaves).
      if (!again) fitHome(true);
    }
    if (again) return;
    // (0.6.732) What the measure misses (a margin, a line that wraps once narrower): one account less while it scrolls.
    for (let left = 12; left > 0 && body.scrollHeight > body.clientHeight + 1; left--) {
      const shown = pages.home.querySelectorAll('.cloud-row[data-account]').length;
      if (shown <= 1) break;
      homePer = shown - 1;
      renderHome();
    }
  }

  // ------------------------------------------------------------------ navigation
  /** Ce qui reconnaît un contrôle d'un dessin à l'autre : son nom (le focus du clavier y reste). */
  const keyOf = element => {
    const name = element.getAttribute?.('aria-label') || element.closest?.('label')?.textContent;
    return `${element.tagName}|${name || element.textContent}`;
  };
  function render() {
    if (!pages.home || !visible()) return;
    const active = pages.home.ownerDocument?.activeElement,
      held = active && Object.values(pages).some(box => box?.contains?.(active)) ? keyOf(active) : '';
    if (page === 'account') renderAccount();
    else if (page === 'add') renderAdd();
    else {
      renderHome();
      fitHome();
    }
    if (!held) return;
    const box = page === 'account' ? pages.account : page === 'add' ? pages.add : pages.home;
    [...(box.querySelectorAll?.('button, input, a[href]') ?? [])].find(item => keyOf(item) === held)?.focus?.();
  }
  function go(name) {
    if (name !== 'account') accord = null;
    // (What brought here is answered once a sub-page is opened.)
    if (name) lit = null;
    // (0.6.746) What « Retrouver » said stays while the list is shown.
    if (name) found.clear();
    const from = page;
    page = name;
    error = '';
    keyDraft = { open: false };
    show(name);
    render();
    // Revenu à la liste : le focus sur ce qui avait ouvert la sous-page (après celui que le cadre pose).
    if (!name && from)
      setTimeout(() => {
        const opener = from === 'add' ? 'add' : current;
        [...(pages.home.querySelectorAll?.('button') ?? [])].find(item => item.dataset.opens === opener)?.focus?.();
      });
  }
  function openAccount(id, key = false) {
    current = id;
    lit = null;
    openedConnected = null;
    found.clear();
    accord = null;
    page = 'account';
    error = '';
    show('account');
    keyDraft = { open: key, focus: key };
    render();
  }

  /**
   * (0.6.730) A connection of Moodix AI changed (a key kept, an account left, another LLM chosen, from here or from
   * Moodix AI): its accounts drawn again from what it holds now, then the accounts of the server read again (an
   * account that also creates follows its key), while the tab is shown.
   */
  function changed() {
    if (!visible()) return;
    remote = remoteUI?.view?.() ?? remote;
    // Une autre clé, peut-être : ce que le service en dit est relu.
    said.clear();
    render();
    void load().catch(() => {});
  }

  return {
    /** The tab shown: all read again. (0.6.784) What had brought here once (`light`) is not said a second time. */
    load() {
      lit = null;
      said.clear();
      return load();
    },
    amount,
    render,
    changed,
    go,
    /**
     * (0.6.731) A place found by the search of the settings: 'home', 'add', 'spending' (the first account that
     * spends), 'creations' (the first that creates), 'token' (Hugging Face), 'data' (the first with « Vos données »).
     * None connected for it: the list, or « Ajouter un compte ». The focus on « ‹ Cloud » or in the list.
     */
    async reveal(kind) {
      if (!cloud) await load().catch(() => null);
      const { mine } = accountsOf({ cloud, remote, hf, exa }),
        first = test => mine.find(account => account.cloud && test(account.cloud));
      const account =
        kind === 'token'
          ? { id: 'huggingface' }
          : kind === 'spending'
            ? first(() => true)
            : kind === 'creations'
              ? first(() => true)
              : kind === 'data'
                ? first(given => (given.privacy ?? []).length)
                : null;
      if (account) {
        openAccount(account.id, kind === 'token' && !hf);
        if (!(kind === 'token' && !hf)) pages.account?.querySelector?.('[data-settings-back]')?.focus?.();
      } else go(kind === 'add' || (kind !== 'home' && !mine.length) ? 'add' : '');
      return page;
    },
    /** (0.6.784) The list, the line of the account `id` (or what leads to it) lit, `why` said above it. */
    async light(id, why = '') {
      if (!cloud) await load().catch(() => null);
      lit = { id, why };
      go('');
    },
    /** (0.6.731) The window resized: « Vos comptes » holds as many accounts as its room. */
    fit: () => visible() && page === '' && fitHome(),
    /** La page d'un compte, ouverte d'un autre onglet (le jeton de Hugging Face, depuis Modèles ; l'éditeur d'un
     *  serveur quitté, depuis Moodix AI) ; les comptes lus d'abord s'il le faut. */
    async open(id, key = false) {
      if (!cloud) await load().catch(() => null);
      openAccount(id, key);
      // (0.6.730) Venu d'un autre onglet : le focus sur « ‹ Cloud », comme une sous-page ouverte ici.
      if (!key) pages.account?.querySelector?.('[data-settings-back]')?.focus?.();
    },
    /** La sous-page montrée : '' (la liste), 'account', 'add'. */
    page: () => page,
    /** (0.6.790) Le compte dont la page est montrée ('' hors de la page d'un compte) : l'éditeur d'un serveur à une
     *  adresse, ouvert d'ici (« Modifier »), y ramène (parametres/comptes.mjs, addressLeft). */
    current: () => (page === 'account' ? current : ''),
    /** L'accord en cours (pour les essais). */
    accord: () => accord,
    /** Le frame a montré une sous-page lui-même (« ‹ Cloud ») : on suit. */
    shown(name) {
      if (name === page) return;
      if (name !== 'account') accord = null;
      page = name;
      render();
    },
  };
}
