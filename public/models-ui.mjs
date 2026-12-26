/**
 * (0.6.680-0.6.683) Paramètres › Modèles, refaits d'après la maquette du 05/12 (planches « Modèles », « Krea 2 »,
 * « LTX », « Localiser mes modèles », « Ajouter un modèle », devenue « Modèles cloud » en 0.6.784):
 * - the table of the usages (models-table.mjs): PAR DÉFAUT and AUSSI, a chip a model; a chip dropped on the cell
 *   PAR DÉFAUT of a row makes it the default there (« Prendre par défaut » on its page does the same, at the click and
 *   at the keys); a model that cannot be dropped there has the cell greyed, and why;
 * - the page of a model: « Proposé à Axolithe » first (its switch, « Quand il le choisit », « Pour quoi »), then its
 *   settings on one line (« Modifier » opens those of before, native-workflow-ui.mjs), its files (its version,
 *   « Localiser », its licence); a model to download shows its download there, in three steps when Hugging Face
 *   asks for an account;
 * - « Modèles cloud »: the models of the accounts that create, one click to add one; nothing else is added there;
 * - (0.6.785) the model of the voice of a character (ZONOS3 Mini): its row, its chip, a page of its own.
 * Everything a line of before did keeps a place (its download, its licence to accept, its account, « Proposé à
 * Axolithe », its versions and « Utiliser », « Rétablir les réglages d'Axolithe », « Réafficher les modèles
 * retirés »): the actions themselves are those of native-workflow-ui.mjs, given here (`kit`).
 */
import {
  accountNames,
  ACCOUNT_NAMES,
  dropRefusal,
  filesOf,
  licenseOf,
  lineHolding,
  nameOf,
  purposesOf,
  rowsOf,
  stateOf,
  usageName,
  usageWhole,
} from './models-table.mjs';
import { closePopup, openPopup } from './glass-menu.mjs';
import { partsOf } from './model-sections.mjs';
import { progressShare, progressText, sizeText } from './models-page.mjs';
import { restrictedOf } from './model-licenses.mjs';

/** The page of Hugging Face where a token is made (step 1, without the connection in one click). */
const TOKENS = 'https://huggingface.co/settings/tokens';

/** Every element under `root`, in the order of the page (its children, then theirs). */
const descendants = root => [...(root?.children ?? [])].flatMap(child => [child, ...descendants(child)]);

/** Les quatre genres de la page « Création », et ceux de chaque usage (un « Agrandir » sert aux images et aux vidéos). */
const KINDS = [
  ['image', 'Image', 'image'],
  ['video', 'Vidéo', 'video'],
  ['sound', 'Son', 'wave'],
  ['object', '3D', 'cube'],
];
const KINDS_OF = Object.freeze({
  image: 'image',
  image_edit: 'image',
  upscale: 'image video',
  video: 'video',
  animate: 'video',
  extend: 'video',
  replace: 'video',
  camera: 'video',
  interpolate: 'video',
  music: 'sound',
  sound: 'sound',
  voice: 'sound',
  object: 'object',
});

/**
 * (22/12) Les lignes d'un usage, une par genre. Celui de deux genres (« Upscale ») n'y montre que les modèles de ce
 * genre : sous « Vidéo », SeedVR2, qui n'agrandit que des images, passait pour celui des vidéos. Le premier qui sait le
 * faire tient lieu de défaut quand celui de l'usage est de l'autre genre.
 */
function linesOf(row) {
  const kinds = (KINDS_OF[row.id] ?? 'image').split(' ');
  if (kinds.length < 2) return [{ row, kind: kinds[0] }];
  return kinds.map(kind => {
    const ofKind = chip => chip && (!chip.media || chip.media === kind),
      also = row.chips.also.filter(ofKind),
      first = ofKind(row.chips.default) ? row.chips.default : null;
    return {
      kind,
      row: {
        ...row,
        off: row.off || (first || also.length ? '' : 'Aucun modèle ne le fait ici.'),
        chips: { default: first ?? also[0] ?? null, also: first ? also : also.slice(1) },
      },
      // (Le défaut est à l'usage, pas au genre : il se choisit là où il est.)
      fixed: !first,
    };
  });
}

export function setupModelsUI(kit) {
  const { node, icon } = kit;
  let capabilities = null,
    licenses = {},
    // The model whose page is open (its id), and whether its versions are shown in its place.
    opened = '',
    versions = false,
    // Le genre montré par la page : Image, Vidéo, Son ou 3D.
    kind = 'image',
    // (0.6.683) The accounts that create, and the catalogue of each (null: it could not be read).
    accounts = [],
    catalogs = {},
    // (0.6.785) The voice of a character (GET /api/voice): its model has its row; null while the server is mute.
    voice = null,
    voiceFollowed = false,
    // A request of the page under way (a default, a text, a switch): one at a time.
    sending = false;

  const button = (text, action, className = 'mx-btn bouton creux') => {
    const value = node('button', className, text);
    value.type = 'button';
    value.onclick = action;
    return value;
  };
  /** A link that opens in the browser (a licence, a page of Hugging Face). */
  const outLink = (text, href, className = 'mx-btn bouton creux') => {
    const link = node('a', className);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.append(icon('open'), node('span', '', text));
    return link;
  };
  const withIcon = (control, name, text) => {
    control.replaceChildren(icon(name), node('span', '', text));
    return control;
  };
  const context = () => {
    const { lines, workflows, downloads } = kit.get();
    return { lines, workflows, downloads };
  };
  const entryOf = id => capabilities?.models?.find(entry => entry.id === id) ?? null;
  const recordOf = id => kit.get().workflows?.find(record => record.id === id) ?? null;
  const familyOf = name => kit.get().families?.find(item => item.family === name) ?? null;
  const usageOf = id => capabilities?.usages?.find(usage => usage.id === id) ?? null;

  /**
   * (0.6.774, relecture de l'interface, E) A catalogue of an account still read by the server (an account connected,
   * a key gone or changed): the table is asked again a moment later, and drawn again, until it is read (a minute at
   * most). It stayed without the models CLOUD of that read until the settings were opened again.
   */
  let rereading = null,
    rereads = 0;
  function followReading() {
    clearTimeout(rereading);
    rereading = null;
    if (!capabilities?.cloud?.reading) {
      rereads = 0;
      return;
    }
    if (++rereads > 40) return;
    rereading = setTimeout(() => {
      rereading = null;
      kit.refresh?.();
    }, 1500);
  }
  /** Asks the server for the table and the licences; null when it cannot be read (an older server). */
  async function load(signal) {
    const [table, known] = await Promise.all([
      kit
        .api('capabilities', undefined, { signal })
        .then(answer => answer.json())
        .catch(() => null),
      kit
        .api('model-licenses', undefined, { signal })
        .then(answer => answer.json())
        .catch(() => ({})),
    ]);
    if (table?.usages) capabilities = table;
    followReading();
    licenses = known && typeof known === 'object' ? known : {};
    // (0.6.785) The model of the voice of a character, its files and its download (axolithe-engines/voix.rs).
    voice = await kit
      .api('voice', undefined, { signal })
      .then(answer => answer.json())
      .then(answer => (answer?.model?.id ? answer : null))
      .catch(() => null);
    followVoice();
    // (0.6.683) An account that creates: its catalogue, read live (« Modèles cloud »). None: nothing is asked.
    accounts = [];
    catalogs = {};
    if (!capabilities?.cloud?.on) return;
    const cloud = await kit
      .api('cloud', undefined, { signal })
      .then(answer => answer.json())
      .catch(() => null);
    accounts = (cloud?.accounts ?? []).filter(account => account.creations && account.connected);
    await Promise.all(
      accounts.map(account =>
        kit
          .api('cloud/catalog?account=' + encodeURIComponent(account.id), undefined, { signal })
          .then(answer => answer.json())
          .then(answer => (catalogs[account.id] = answer.models ?? []))
          .catch(() => (catalogs[account.id] = null)),
      ),
    );
  }

  /** Sends a choice of the page, then draws the table and the page open again with what the server says. */
  async function send(route, body) {
    if (sending) return false;
    sending = true;
    try {
      const answer = await (await kit.api(route, body)).json();
      if (answer?.usages) capabilities = answer;
      return answer;
    } catch (failure) {
      kit.status(failure.message, true);
      return false;
    } finally {
      sending = false;
    }
  }
  /** A model made the default of a usage (dropped on its cell, or « Prendre par défaut »); null: Axolithe's again. */
  async function takeDefault(usage, model) {
    kit.status('');
    if (!(await send('capabilities/default', { usage, model }))) return;
    renderTable();
    if (opened) renderModel();
  }

  // ------------------------------------------------------------------------------------------- the table
  /** A chip: its name, and what it is (default, to download, greyed and why) under the pointer. */
  function chipControl(chip, row) {
    const control = button('', () => openModel(chip.id, control), 'mx-chip');
    control.dataset.model = chip.id;
    control.dataset.usage = row.id;
    control.dataset.state = chip.state;
    // (0.6.786) Its whole name, for « + n » that gathers it (its bubble opens with what it is, not with its name).
    control.dataset.name = chip.name;
    if (chip.isDefault) control.dataset.default = chip.explicit ? 'chosen' : 'axolithe';
    if (chip.held) control.dataset.held = 'true';
    if (chip.where === 'cloud') {
      control.dataset.where = 'cloud';
      const words = node('span', 'mx-chip-words');
      words.append(node('span', '', chip.short), node('span', 'mx-chip-price', chip.price));
      control.append(icon('cloud'), words);
    } else {
      if (['download', 'downloading'].includes(chip.state)) control.append(icon('download'));
      control.append(node('span', '', chip.short));
      // (0.6.784, retour du 05/12) Not on this computer yet: its size written on its chip, in gigabytes.
      if (chip.state === 'download' && chip.bytes > 0)
        control.append(node('span', 'mx-chip-size', sizeText(chip.bytes)));
    }
    control.title = chip.title;
    control.setAttribute('aria-label', `${chip.name} : ${chip.title === chip.name ? 'ouvrir sa page' : chip.title}`);
    return control;
  }
  /**
   * Le chevron d'une ligne « Qui fait quoi » : la liste des modèles qui savent le faire. En choisir un le prend par
   * défaut ; « Choix d'Axolithe » rend la main quand c'est vous qui l'aviez choisi.
   */
  function chooser(row, chips) {
    const open = button('', () => toggle(), 'mx-choose'),
      list = node('div', 'mx-choices');
    open.append(icon('chevron'));
    open.setAttribute('aria-haspopup', 'menu');
    open.setAttribute('aria-expanded', 'false');
    open.setAttribute('aria-label', `Changer le modèle par défaut : ${row.label}`);
    open.title = 'Changer le modèle par défaut';
    list.hidden = true;
    list.setAttribute('role', 'menu');
    const line = (mot, note, chosen, refusal, action) => {
      const item = button('', () => {
        if (refusal) return void kit.status(refusal, true);
        toggle(false);
        action();
      }, 'mx-choice');
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', String(chosen));
      item.append(node('span', '', mot), ...(note ? [node('span', 'mx-choice-note', note)] : []));
      if (refusal) {
        item.setAttribute('aria-disabled', 'true');
        item.title = refusal;
      }
      return item;
    };
    for (const chip of chips) {
      const note = chip.where === 'cloud' ? chip.price : chip.state === 'download' && chip.bytes > 0 ? sizeText(chip.bytes) : '',
        refusal = chip.isDefault ? '' : dropRefusal(capabilities, chip.id, row.id, context());
      list.append(line(chip.name, note, chip.isDefault, refusal, () => takeDefault(row.id, chip.id)));
    }
    if (usageOf(row.id)?.default?.explicit)
      list.append(line('Choix d’Axolithe', '', false, '', () => takeDefault(row.id, null)));
    function toggle(wanted = list.hidden) {
      open.setAttribute('aria-expanded', String(wanted));
      if (!wanted) return void closePopup(list);
      openPopup(list, open, { align: 'end' });
      (list.children.find?.(item => item.getAttribute('aria-checked') === 'true') ?? list.children[0])?.focus?.();
    }
    list.onkeydown = event => {
      const items = [...list.children],
        here = items.indexOf(event.target);
      const to = { ArrowDown: here + 1, ArrowUp: here - 1, Home: 0, End: items.length - 1 }[event.key];
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        toggle(false);
        return void open.focus();
      }
      if (to === undefined) return;
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus?.();
    };
    list.addEventListener?.('focusout', event => {
      if (!list.contains(event.relatedTarget) && event.relatedTarget !== open) toggle(false);
    });
    return { open, list };
  }
  function renderTable() {
    const list = kit.el.table();
    if (!list) return;
    // (Before the table is read too: « Modèles cloud » opens nothing while no account is known.)
    cloudEntry();
    if (!capabilities) {
      list.replaceChildren(node('p', 'native-empty', 'La liste des modèles se lit…'));
      return;
    }
    const rows = rowsOf(capabilities, context()),
      card = node('div', 'mx-card mx-table'),
      help = node('span', 'mx-help', '?'),
      cloud = rows.some(row => [row.chips.default, ...row.chips.also].some(chip => chip?.where === 'cloud'));
    help.tabIndex = 0;
    help.setAttribute('role', 'img');
    help.title =
      'Le modèle qu’Axolithe prend quand vous ne précisez rien, dans le Studio comme dans le Chat. Pour en changer : ' +
      'le chevron à côté de son nom, ou sa page.';
    help.setAttribute('aria-label', 'Aide : ' + help.title);
    card.setAttribute('role', 'table');
    card.setAttribute('aria-label', 'Ce qu’Axolithe sait faire, et ses modèles');
    // « Vos modèles » : un modèle par ligne, avec tout ce qu'il sait faire.
    const models = new Map(),
      held = (chip, row, one) => {
        const model = models.get(chip.id) ?? { chip, usages: [], does: [], kinds: new Set() };
        if (!model.usages.includes(row.id)) {
          model.usages.push(row.id);
          model.does.push(row.label);
        }
        model.kinds.add(one);
        models.set(chip.id, model);
      };
    for (const { row, kind: kinds, fixed } of rows.flatMap(linesOf)) {
      const line = node('div', 'mx-row'),
        name = node('span', 'mx-usage'),
        first = node('span', 'mx-default mx-chips');
      first.dataset.usage = row.id;
      line.dataset.usage = row.id;
      line.dataset.kinds = kinds;
      line.setAttribute('role', 'row');
      name.append(icon(row.icon), node('span', '', row.label));
      name.setAttribute('role', 'rowheader');
      first.setAttribute('role', 'cell');
      if (row.hand) name.title = 'Dans le Studio seulement : Axolithe ne le fait pas.';
      if (row.only) {
        line.dataset.off = 'true';
        name.title = row.only;
      }
      let choose = null;
      if (row.off) {
        line.dataset.off = 'true';
        name.title = row.off;
        first.append(node('span', 'mx-none', '—'));
      } else if (row.chips.default) first.append(chipControl(row.chips.default, row));
      const chips = [row.chips.default, ...row.chips.also].filter(Boolean);
      for (const chip of chips) held(chip, row, kinds);
      // (Sans défaut, ou avec plus d'un modèle : la liste pour choisir.)
      if (!row.off && !fixed && (row.chips.also.length || !row.chips.default) && chips.length) choose = chooser(row, chips);
      if (choose) {
        first.append(choose.open);
        line.dataset.choice = 'true';
      }
      line.append(name, first);
      if (choose) line.append(choose.list);
      card.append(line);
      // (0.6.785) The voice of a character, after what makes the sounds.
      if (row.id === 'sound' && voice) card.append(voiceRow());
    }
    if (voice && !rows.some(row => row.id === 'sound')) card.append(voiceRow());

    const list_ = node('div', 'mx-card mx-models');
    if (voice) {
      const { model } = voice,
        state = voiceState(),
        id = VOICE + model.id;
      models.set(id, {
        chip: { id, name: model.name, where: 'local', state, bytes: model.left, title: state === 'unavailable' ? voice.reason : model.name },
        usages: ['voice'],
        does: [VOICE_USAGE],
        kinds: new Set([KINDS_OF.voice]),
      });
    }
    for (const { chip, usages, does, kinds } of models.values()) {
      const control = button('', () => openModel(chip.id, control), 'mx-chip mx-model'),
        words = does.map((label, at) => (at ? label.charAt(0).toLocaleLowerCase('fr') + label.slice(1) : label)).join(', '),
        state =
          chip.where === 'cloud'
            ? chip.price
            : chip.state === 'download' && chip.bytes > 0
              ? 'À télécharger · ' + sizeText(chip.bytes)
              : chip.state === 'downloading'
                ? 'Téléchargement en cours'
                : '';
      control.dataset.model = chip.id;
      control.dataset.usage = usages[0];
      control.dataset.usages = usages.join(' ');
      control.dataset.kinds = [...kinds].join(' ');
      control.dataset.state = chip.state;
      control.dataset.name = chip.name;
      if (chip.held) control.dataset.held = 'true';
      if (chip.where === 'cloud') control.dataset.where = 'cloud';
      control.title = chip.title;
      control.setAttribute('aria-label', `${chip.name} : ouvrir sa page`);
      control.append(
        ...(chip.where === 'cloud' ? [icon('cloud')] : []),
        node('span', 'mx-model-name', chip.name),
        node('span', 'mx-does', words),
        node('span', 'mx-state', state),
        icon('chevron'),
      );
      list_.append(control);
    }
    const none = node('p', 'mx-none-kind', 'Aucun modèle de ce genre sur cet ordinateur.');

    const tabs = node('div', 'mx-kinds choix');
    tabs.setAttribute('role', 'radiogroup');
    tabs.setAttribute('aria-label', 'Genre de création');
    const apply = () => {
      for (const tab of tabs.children) {
        const on = tab.dataset.kind === kind;
        tab.setAttribute('aria-checked', String(on));
        tab.tabIndex = on ? 0 : -1;
      }
      for (const item of [...card.children, ...list_.children])
        item.hidden = !(item.dataset.kinds ?? '').split(' ').includes(kind);
      none.hidden = [...list_.children].some(item => !item.hidden);
    };
    for (const [id, label, glyph] of KINDS) {
      const tab = button('', () => {
        kind = id;
        apply();
      }, 'mx-kind');
      tab.dataset.kind = id;
      tab.setAttribute('role', 'radio');
      tab.append(icon(glyph), node('span', '', label));
      tabs.append(tab);
    }
    tabs.onkeydown = event => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!by) return;
      event.preventDefault();
      const at = KINDS.findIndex(one => one[0] === kind);
      kind = KINDS[(at + by + KINDS.length) % KINDS.length][0];
      apply();
      [...tabs.children].find(tab => tab.dataset.kind === kind)?.focus?.();
    };

    const who = node('section', 'mx-group mx-who'),
      yours = node('section', 'mx-group mx-yours'),
      head = node('h3', 'mx-group-title', 'Qui fait quoi');
    head.append(help);
    who.append(head, card);
    yours.append(node('h3', 'mx-group-title', 'Vos modèles'), list_, none);
    const foot = node('div', 'mx-legend');
    // (Decision of 05/12: a word of the cloud only when an account brings its models.)
    if (cloud) {
      const far = node('span', 'mx-key');
      far.append(
        icon('cloud'),
        node('span', '', 'Cloud · payant, avec votre compte et votre accord à chaque création'),
      );
      foot.append(far);
    }
    const hidden = kit.get().hiddenWorkflows ?? 0;
    if (hidden > 0) {
      const restore = button(
        `Réafficher les modèles retirés (${hidden})`,
        () => kit.unhide(),
        'mx-btn bouton doux native-unhide',
      );
      restore.dataset.nativeControl = 'true';
      foot.append(restore);
    }
    list.replaceChildren(tabs, who, yours, foot);
    apply();
    kit.setBusy();
  }

  // ------------------------------------------------------------------------------------- the page of a model
  /** Opens the page of a model, from its chip (the focus comes back to that chip with « ‹ Création »). */
  function openModel(id, from = null, page = '') {
    opened = id;
    versions = false;
    // (0.6.784) `page`: the sub-page it is opened from (« Modèles cloud »), where its « ‹ » comes back to.
    back.from = from?.dataset ? { model: from.dataset.model, usage: from.dataset.usage, list: String(from.className).includes('mx-model'), page } : null;
    kit.status('');
    renderModel();
    kit.show('modele');
    kit.el.modelBack()?.focus?.();
  }
  const back = {
    from: null,
    go() {
      if (versions) {
        versions = false;
        renderModel();
        return void kit.el.modelBack()?.focus?.();
      }
      opened = '';
      const from = back.from,
        holder = from?.page === 'ajouter' ? kit.el.add() : kit.el.table();
      kit.show(from?.page ?? '');
      const chips = from ? descendants(holder).filter(item => item.dataset?.model === from.model) : [],
        chip =
          chips.find(item => item.dataset.usage === from?.usage && String(item.className).includes('mx-model') === from?.list) ??
          chips[0];
      chip?.focus?.();
    },
  };
  /** A group of the page: its title in small capitals, then its card. */
  function group(title, ...lines) {
    const block = node('section', 'mx-group'),
      card = node('div', 'mx-card');
    block.append(node('h3', 'mx-group-title', title));
    card.append(...lines.filter(Boolean));
    block.append(card);
    return block;
  }
  /** A line of a card: its name, what follows it in grey (mono when it is figures), and its actions. */
  function line(name, sub, actions = [], { mono = false, title = '' } = {}) {
    const row = node('div', 'mx-line'),
      about = node('div', 'mx-about');
    about.append(node('div', 'mx-name', name));
    if (sub) {
      const small = node('div', 'mx-sub' + (mono ? ' is-mono' : ''), sub);
      if (title) small.title = title;
      about.append(small);
      row.sub = small;
    }
    const side = node('div', 'mx-actions');
    side.append(...actions.filter(Boolean));
    row.append(about, side);
    return row;
  }

  /** Whether a model is offered to Axolithe: one of this computer, as its settings say it. */
  const offeredNow = (entry, record) => (record ? kit.offered(record) : entry.offered !== false);
  /** « Proposé à Axolithe », its switch (the one of the line of before, kept for each workflow of the model). */
  function offerSwitch(entry, record, held) {
    const label = node('label', 'mx-switch'),
      box = node('input');
    box.type = 'checkbox';
    box.id = 'model-offered';
    box.checked = !held && offeredNow(entry, record);
    box.setAttribute('role', 'switch');
    box.setAttribute('aria-label', `Proposer ${nameOf(entry, kit.get().lines)} à Axolithe`);
    box.dataset.nativeControl = 'true';
    label.title = held || (box.checked ? 'Proposé à Axolithe' : 'Pas proposé à Axolithe : il reste dans le Studio');
    if (held) {
      box.disabled = true;
      box.dataset.unavailable = 'true';
      label.dataset.held = 'true';
    }
    box.onchange = async () => {
      const enabled = box.checked;
      const done =
        entry.where === 'cloud'
          ? Boolean(await send('cloud/models', { model: entry.id, offered: enabled }))
          : await kit.setOffered(enabled);
      if (done && entry.where === 'cloud') {
        renderTable();
        renderModel();
      }
      if (!done) box.checked = !enabled;
    };
    label.append(box, node('span', 'mx-switch-track'));
    return label;
  }
  /** Why « Proposé à Axolithe » cannot be changed for this model, or ''. */
  function offerHeld(entry, state) {
    const usages = (entry.usages ?? []).map(usageOf).filter(Boolean);
    if (usages.length && usages.every(usage => usage.hand))
      return entry.media === 'object'
        ? 'Axolithe ne fait pas d’objet 3D : il se fait dans le Studio.'
        : 'Axolithe ne le fait pas : il se fait dans le Studio.';
    if (state.state === 'unavailable') return state.note || 'Indisponible sur cet ordinateur.';
    if (['download', 'downloading'].includes(state.state)) return 'À télécharger d’abord.';
    return '';
  }
  /** « Quand il le choisit »: the text Axolithe reads, kept as it is typed; « Rétablir » its words of origin. */
  function whenBlock(entry) {
    const block = node('div', 'mx-when'),
      area = node('textarea', 'mx-zone'),
      headline = node('div', 'mx-label'),
      reset = button('Rétablir', () => save(null), 'mx-btn bouton doux mx-reset-words'),
      said = node('span', 'mx-saved');
    let timer = null,
      kept = entry.description ?? '';
    area.id = 'model-when';
    area.value = kept;
    area.rows = 5;
    area.maxLength = 2000;
    area.setAttribute('aria-label', 'Quand Axolithe le choisit');
    area.placeholder = entry.original || '';
    reset.title = 'Reprendre le texte d’origine : ' + (entry.original || '');
    reset.hidden = !entry.words;
    said.setAttribute('role', 'status');
    async function save(text) {
      clearTimeout(timer);
      if (text !== null && text.trim() === kept.trim()) return;
      // (Un autre réglage gardé pendant ce temps redessine la page : avec ce qui vient d'y être écrit.)
      const before = entry.description;
      if (text !== null) entry.description = kept = text;
      const answer = await kit.words(entry.id, text);
      if (!answer) return void (entry.description = kept = before ?? '');
      kept = answer.words ?? '';
      entry.description = kept;
      entry.words = answer.changed ? kept : null;
      if (text === null) area.value = kept;
      reset.hidden = !answer.changed;
      said.textContent = answer.changed ? 'Enregistré' : 'Texte d’origine';
    }
    area.oninput = () => {
      said.textContent = '';
      clearTimeout(timer);
      timer = setTimeout(() => void save(area.value), 900);
    };
    area.onblur = () => save(area.value);
    headline.append(node('span', '', 'Quand il le choisit'), said, reset);
    block.append(headline, area);
    return block;
  }
  /** Les lignes de « Il sert à », une par usage. */
  function purposeRows(entry, className) {
    const rows = [],
      rows_icons = new Map((capabilities ? rowsOf(capabilities, context()) : []).map(row => [row.id, row.icon]));
    for (const purpose of purposesOf(capabilities, entry, context())) {
      const row = node('div', className),
        about = node('div', 'mx-about'),
        name = node('div', 'mx-name', purpose.label);
      row.dataset.usage = purpose.id;
      if (purpose.said) name.title = purpose.said;
      name.prepend?.(icon(rows_icons.get(purpose.id) ?? 'image'));
      about.append(name);
      if (purpose.isDefault) {
        const said = node('span', 'mx-sr', purpose.explicit ? 'Choisi par vous' : 'Choix d’Axolithe'),
          badge = node('span', 'mx-used', 'Utilisé');
        badge.title = said.textContent;
        row.append(about, said, badge);
        if (purpose.explicit) {
          const give = button('Rendre à Axolithe', () => takeDefault(purpose.id, null), 'mx-btn bouton doux');
          give.title = 'Axolithe reprend son propre choix pour cet usage.';
          row.append(give);
        }
      } else {
        const today = node('span', 'mx-today', purpose.today || 'aucun');
        today.title = 'Aujourd’hui : ' + (purpose.today || 'aucun');
        const take = button('L’utiliser', () => takeDefault(purpose.id, entry.id), 'mx-btn bouton doux');
        take.dataset.usage = purpose.id;
        take.setAttribute('aria-label', 'Prendre par défaut : ' + purpose.label);
        if (purpose.refusal) {
          take.disabled = true;
          take.dataset.unavailable = 'true';
          take.title = purpose.refusal;
        }
        row.append(about, today, take);
      }
      rows.push(row);
    }
    return rows;
  }
  /** The great block: « Proposé à Axolithe », then « Quand il le choisit » and « Pour quoi » side by side. */
  function aiBlock(entry, record, state) {
    const block = node('div', 'mx-card mx-ai'),
      head = node('div', 'mx-ai-head'),
      words = node('div', 'mx-about'),
      body = node('div', 'mx-ai-body'),
      held = offerHeld(entry, state);
    const title = node('label', 'mx-ai-title', 'Proposé à Axolithe');
    title.htmlFor = 'model-offered';
    words.append(title);
    if (held) {
      const why = node('div', 'mx-sub', held);
      words.append(why);
    }
    head.append(words, record || entry.where === 'cloud' ? offerSwitch(entry, record, held) : node('span'));
    body.append(whenBlock(entry));
    block.append(head, body);
    block.dataset.off = String(Boolean(held) || !offeredNow(entry, record));
    const section = node('section', 'mx-group mx-offer');
    section.append(node('h3', 'mx-group-title', 'Axolithe'), block);
    return section;
  }

  /** « Ses réglages de départ » : réglés dans la page, enregistrés à chaque changement ; « Rétablir » ceux d'Axolithe. */
  function settingsGroup(entry, record) {
    const name = nameOf(entry, kit.get().lines),
      section = node('section', 'mx-group mx-starting'),
      title = node('h3', 'mx-group-title', 'Ses réglages de départ');
    if (record?.customized) {
      const reset = kit.resetControl(record, name);
      reset.className = 'mx-btn bouton doux model-reset';
      title.append(reset);
    }
    section.append(title, kit.settings(record, name));
    return section;
  }
  /** The version used: its name in mono, UTILISÉE, and « Changer » when there are others. */
  function versionLine(entry, record, parts) {
    const used = parts.find(part => part.serves) ?? parts[0],
      data = used ? [used.label !== nameOf(entry, kit.get().lines) ? used.label : '', ...(used.data ?? [])] : [],
      others = parts.filter(part => part !== used),
      shown = data.filter(Boolean).join(' · ') || lineHolding(entry.id, kit.get().lines)?.workflows?.[0]?.version || '',
      actions = [];
    if (used && ['ready', 'waiting', 'problem', 'off'].includes(used.state))
      actions.push(node('span', 'mx-badge is-accent', 'Utilisée'));
    if (others.length) {
      const change = button('Changer', () => {
        versions = true;
        renderModel();
        kit.el.modelBack()?.focus?.();
      });
      change.id = 'model-versions-open';
      change.title = `${others.length + 1} versions de ce modèle`;
      actions.push(change);
    }
    return line('Version', shown || '—', actions, { mono: true });
  }
  function filesGroup(entry, record, state, parts) {
    const { downloads } = kit.get(),
      offer = downloads?.offers?.[record?.id] ?? null,
      files = filesOf(record, familyOf(record?.pipeline), offer),
      locate = withIcon(button('', () => kit.locate(record, nameOf(entry, kit.get().lines))), 'target', 'Localiser'),
      license = licenseOf(licenses[entry.id]),
      lines = [];
    locate.id = 'model-files-locate';
    locate.dataset.nativeControl = 'true';
    locate.title = 'Ses fichiers : où ils sont, en désigner un autre';
    if (!['download', 'downloading'].includes(state.state) || parts.length > 1)
      lines.push(versionLine(entry, record, parts));
    if (files.total && !['download', 'downloading'].includes(state.state))
      lines.push(
        line(files.label, files.names.join(' · '), [locate], {
          mono: true,
          title: state.note && state.state !== 'ready' ? state.note : '',
        }),
      );
    if (license) {
      const read = license.url ? outLink('Lire', license.url) : null;
      if (read) read.title = 'Lire le texte de la licence (s’ouvre dans le navigateur)';
      const row = line('Licence', license.name, [read], { title: license.limits || license.all.join(', ') });
      row.className += ' mx-license';
      if (license.limits) row.sub.dataset.limits = 'true';
      lines.push(row);
    }
    return lines.length ? group('Ses fichiers', ...lines) : null;
  }

  /**
   * « Son compte et son prix » (planches « Seedance 2.0 Mini », « SeedanceDemain »): the account a model of an account
   * goes through and its price there, published (the price of each creation is shown again before it, and nothing
   * leaves without the user's agreement). Two accounts: a choice between them (POST /api/cloud/via), the one taken
   * first. « Retirer de vos modèles » takes it out of the list (it stays in the catalogue).
   */
  function accountGroup(entry) {
    const routes = entry.routes ?? [],
      lines = routes.map((route, index) => {
        const name = ACCOUNT_NAMES[route.account] ?? route.account,
          price = node('span', 'mx-price', route.label || 'Prix connu seulement après la création'),
          row = line(name, index === 0 && routes.length > 1 ? 'Par ce compte' : 'Votre compte', [price]);
        row.dataset.account = route.account;
        if (routes.length > 1) {
          const pick = node('input');
          pick.type = 'radio';
          pick.name = 'model-via';
          pick.className = 'mx-radio';
          pick.checked = index === 0;
          pick.setAttribute('aria-label', 'Passer par ' + name);
          pick.onchange = async () => {
            if (!pick.checked) return;
            kit.status('');
            try {
              await (await kit.api('cloud/via', { model: entry.id, account: route.account })).json();
              await kit.refresh();
            } catch (failure) {
              kit.status(failure.message, true);
            }
          };
          row.prepend(pick);
          row.dataset.choice = 'true';
        }
        return row;
      });
    const block = node('section', 'mx-group'),
      card = node('div', 'mx-card'),
      title = node('h3', 'mx-group-title mx-group-head', 'Son compte et son prix'),
      take = button('Retirer de vos modèles', async () => {
        if (!(await send('cloud/models', { model: entry.id, added: false }))) return;
        back.go();
        renderTable();
        renderAdd();
      }, 'mx-btn bouton doux mx-group-action');
    take.title = 'Il reste au catalogue de son compte : « Modèles en ligne » le remet.';
    card.append(...lines);
    title.append(take);
    block.append(title, card);
    title.title = 'Le prix exact s’affiche avant chaque création, et rien ne part sans votre accord.';
    return block;
  }
  /** « À savoir »: its limits (refusals, a video that cannot be stopped), one line each, in small. */
  function knowGroup(entry) {
    const list = node('ul', 'mx-know');
    const said = Object.values(entry.said ?? {})[0];
    const limits = [...new Set(entry.limits ?? [])];
    // (Three at most in sight; the others under the pointer of the last line: the page does not scroll.)
    for (const limit of limits.slice(0, 3)) list.append(node('li', '', limit));
    if (limits.length > 3) {
      const more = node('li', 'mx-know-more', `Et ${limits.length - 3} de plus`);
      more.title = limits.slice(3).join(' ');
      more.tabIndex = 0;
      list.append(more);
    }
    if (!limits.length && said?.refuses?.length)
      list.append(node('li', '', 'Ne prend pas ' + said.refuses.join(', ') + '.'));
    if (!list.children.length) return null;
    const card = node('div', 'mx-card mx-know-card');
    card.append(list);
    const block = node('section', 'mx-group'),
      title = node('h3', 'mx-group-title', 'À savoir');
    block.append(title, card);
    if (entry.maker) title.title = 'Son fabricant : ' + entry.maker;
    return block;
  }
  /** The step of a download, numbered: its name, what it means, and its action or « Fait ». */
  function step(number, name, sub, action, stateOfStep) {
    const row = node('div', 'mx-step'),
      about = node('div', 'mx-about');
    row.dataset.state = stateOfStep;
    about.append(node('div', 'mx-name', name), node('div', 'mx-sub', sub));
    // (Under 760 px of height its sentence goes: said under the pointer.)
    about.title = sub;
    const count = node('span', 'mx-number', String(number));
    row.append(count, about);
    if (stateOfStep === 'done') {
      const done = node('span', 'mx-done');
      done.append(node('i'), node('span', '', 'Fait'));
      row.append(done);
    } else if (action) row.append(action);
    return row;
  }
  /**
   * Step 1 without the connection in one click: the token of a Hugging Face account. (0.6.730) It is typed in one place
   * only, the page of Hugging Face in Paramètres › Cloud (« Coller un jeton » leads there, its field ready); its state
   * is the same everywhere (GET /api/downloads, `hasToken`).
   */
  function tokenStep(hasToken, name = 'Ce modèle') {
    const holder = node('div', 'mx-token'),
      paste = button(
        'Coller un jeton',
        () => kit.goToken(`${name} se télécharge avec votre jeton Hugging Face.`),
        'mx-btn bouton clair',
      );
    paste.id = 'model-hf-token';
    paste.title = 'Dans l’onglet Cloud, à Hugging Face : le seul endroit où il se colle.';
    paste.dataset.nativeControl = 'true';
    const make = outLink('Créer un jeton', TOKENS, 'mx-btn bouton doux');
    make.title = 'Sur huggingface.co, avec votre compte (gratuit) : un jeton de lecture suffit.';
    holder.append(make, paste);
    return step(
      1,
      'Votre compte Hugging Face',
      hasToken
        ? 'Son jeton est sur cet ordinateur, pour tous les modèles.'
        : 'Créez un jeton de lecture sur votre compte (gratuit), puis collez-le. Une seule fois.',
      hasToken ? null : holder,
      hasToken ? 'done' : '',
    );
  }
  /**
   * What a model lacks, at the head of its page (planche « LTX »): its size and who asks for an account, then the
   * three steps (the account, the conditions of its maker, the download), or « Télécharger » alone; its licences
   * with conditions to accept first; the advance of its download and « Arrêter ».
   */
  function downloadBlock(entry, record, state, offer) {
    const name = nameOf(entry, kit.get().lines),
      { downloads } = kit.get(),
      block = node('section', 'mx-ai mx-get'),
      head = node('div', 'mx-ai-head'),
      mark = node('span', 'mx-ai-mark'),
      words = node('div', 'mx-about'),
      gated = offer?.gated === true,
      hasToken = downloads?.hasToken === true || (gated && !offer?.needsToken);
    mark.append(icon('download'));
    words.append(node('div', 'mx-ai-title', `${name} n’est pas encore sur cet ordinateur`));
    const sub = node('div', 'mx-sub');
    sub.append(node('span', 'is-mono', sizeText(state.bytes || offer?.left || offer?.bytes || 0)));
    sub.append(
      node(
        'span',
        '',
        gated
          ? ' · Son fabricant demande un compte Hugging Face (gratuit) pour le télécharger.'
          : ' · Axolithe le télécharge dans votre dossier des modèles.',
      ),
    );
    words.append(sub);
    const locate = withIcon(button('', () => kit.locate(record, name)), 'target', 'Localiser');
    locate.id = 'model-files-locate';
    locate.dataset.nativeControl = 'true';
    locate.title = 'Vous avez déjà ses fichiers ? Désignez-les.';
    head.append(mark, words, locate);
    block.append(head);
    const steps = node('div', 'mx-steps');
    let get;
    if (state.state === 'downloading') {
      get = node('div', 'mx-progress');
      const bar = node('span', 'mx-bar'),
        fill = node('span');
      fill.style.width = progressShare(downloads.job) + '%';
      bar.append(fill);
      get.append(node('span', 'mx-progress-text is-mono', progressText(downloads.job, kit.speed())), bar);
      get.append(kit.stopControl());
    } else {
      // (Its click asks for the licences with conditions first, decision of 19/11, then « Accepter et télécharger ».)
      get = kit.downloadControl({ name }, record, offer, state.bytes);
      get.className = 'mx-btn bouton clair model-download';
      // (0.6.784, retour du 05/12) No token kept: its click leads to Paramètres › Cloud, Hugging Face lit
      // (downloadControl); it was greyed until the token was pasted.
      if (gated && !hasToken) get.title = 'Demande votre jeton Hugging Face : il se colle dans l’onglet Cloud.';
    }
    if (gated) {
      const open = offer?.page ? outLink('Ouvrir sa page', offer.page) : null;
      steps.append(
        tokenStep(hasToken, name),
        step(
          2,
          `Accepter les conditions de ${name}`,
          'Sur sa page Hugging Face, avec ce compte. Sans elles, Hugging Face refuse le téléchargement.',
          open,
          hasToken ? '' : 'waiting',
        ),
        step(
          3,
          'Télécharger',
          'Dans votre dossier des modèles. Le téléchargement reprend où il en était si vous l’arrêtez.',
          get,
          // (0.6.784) Never greyed: without a token, its click is what leads to Hugging Face in Paramètres › Cloud.
          '',
        ),
      );
    } else {
      const only = node('div', 'mx-step is-only'),
        about = node('div', 'mx-about');
      about.append(node('div', 'mx-sub', 'Le téléchargement reprend où il en était si vous l’arrêtez.'));
      only.append(about, get);
      steps.append(only);
    }
    block.append(steps);
    if (kit.licenseAsked() === record.id && state.state === 'download' && restrictedOf(offer?.files).length)
      block.append(confirmBlock(record, offer));
    return block;
  }

  /** The licences with conditions of a download, to read: « Refuser » downloads nothing (native-workflow-ui.mjs). */
  function confirmBlock(record, offer) {
    const confirm = kit.licenseConfirm(record, offer);
    confirm.className += ' mx-confirm';
    for (const control of descendants(confirm).filter(item => item.tagName === 'BUTTON'))
      control.className = 'mx-btn bouton ' + (/Accepter/.test(control.textContent) ? 'clair' : 'doux');
    return confirm;
  }
  /** Its versions, in the place of its page (« Changer »): each with « Utiliser », « Télécharger » or why not. */
  function versionsView(entry, record, parts) {
    const card = node('div', 'mx-card'),
      lines = [];
    for (const part of parts) {
      const actions = [];
      if (part.state === 'downloading') actions.push(kit.stopControl());
      else if (part.download) {
        const { id, offer, bytes } = part.download,
          get = kit.downloadControl({ name: part.name }, { id }, offer, bytes);
        get.className = 'mx-btn bouton creux model-download';
        actions.push(get);
      } else if (part.serves) actions.push(node('span', 'mx-badge is-accent', 'Utilisée'));
      else if (part.kind === 'other') {
        const use = kit.useControl(part);
        use.className = 'mx-btn bouton creux model-use';
        // (0.6.782) « Utiliser » alone: the switch « Proposé à Axolithe » is the model's, in its page.
        actions.push(use);
      } else if (part.kind === 'convert') actions.push(...convertControls(part, parts));
      else if (part.kind === 'refused') actions.push(node('span', 'mx-badge', 'Non lu'));
      const row = line(part.label, part.note || (part.data ?? []).join(' · '), actions, {
        mono: !part.note,
        title: part.held || part.version?.file || part.item?.file || '',
      });
      row.dataset.kind = part.kind;
      if (part.held && !part.serves && part.kind !== 'other') row.dataset.held = 'true';
      lines.push(row);
      const why = part.kind === 'convert' && !part.version.converted ? officialWhy(part, parts) : null;
      if (why) lines.push(node('div', 'mx-convert-why', why));
      // Its licences with conditions, under its row at the click.
      const download = part.download;
      if (download && kit.licenseAsked() === download.id && restrictedOf(download.offer?.files).length)
        lines.push(confirmBlock({ id: download.id }, download.offer));
    }
    card.append(...lines);
    const block = node('section', 'mx-group');
    block.append(node('h3', 'mx-group-title', 'Versions'), card);
    return block;
  }

  function renderModel() {
    const page = kit.el.page();
    if (!page || !opened) return;
    if (opened.startsWith(VOICE)) return void renderVoice();
    const entry = entryOf(opened),
      title = kit.el.modelTitle(),
      badge = kit.el.modelBadge(),
      does = kit.el.modelDoes(),
      body = kit.el.modelBody(),
      // Lu avant de rien redessiner : déplacer un bloc lui fait perdre la main.
      typing = globalThis.document?.activeElement,
      kept =
        typing?.id === 'model-when'
          ? { value: typing.value, start: typing.selectionStart, end: typing.selectionEnd }
          : null,
      held = typing?.closest?.('.mx-regs') ? typing : null;
    if (!entry) {
      // Gone since (a model removed, an account cut): back to the table.
      opened = '';
      kit.show('');
      return;
    }
    const record = recordOf(entry.id),
      { lines, downloads } = kit.get(),
      name = nameOf(entry, lines),
      state = stateOf(entry, context()),
      line = lineHolding(entry.id, lines),
      own = line
        ? { name: line.name, lines: [{ ...line, workflows: line.workflows.filter(item => item.id === entry.id) }] }
        : null,
      parts = own ? partsOf(own, kit.get().workflows, downloads) : [];
    title.textContent = versions ? `Versions de ${name}` : name;
    // (Maquette : « Création / LTX 2.5 » seul ; le badge reste pour ce qui est payant.)
    badge.textContent = entry.where === 'cloud' ? 'CLOUD' : 'LOCAL';
    badge.title =
      entry.where === 'cloud' ? 'Payant, par votre compte ' + accountNames(entry) : 'Gratuit, sur votre carte';
    badge.hidden = versions || entry.where !== 'cloud';
    does.textContent = (entry.usages ?? [])
      .map(id => usageName(usageOf(id)))
      .filter(Boolean)
      .join(' · ');
    does.hidden = true;
    const origin = versions ? name : back.from?.page === 'ajouter' ? 'Modèles en ligne' : 'Création';
    kit.el.modelBack().replaceChildren(icon('chevron'), node('span', '', origin));
    kit.el.modelBack().setAttribute('aria-label', 'Revenir à ' + origin);
    page.dataset.model = entry.id;
    page.dataset.state = state.state;
    const shown = [];
    if (versions) shown.push(versionsView(entry, record, parts));
    else {
      const offer = downloads?.offers?.[entry.id] ?? null;
      const rows = purposeRows(entry, 'mx-line mx-purpose-line'),
        purposes = rows.length ? group('Il sert à', ...rows) : null,
        lacking = ['download', 'downloading'].includes(state.state) && record,
        // (Avant le bloc d'Axolithe, dont l'interrupteur est l'un d'eux.)
        settings = record && settingsGroup(entry, record);
      if (purposes) purposes.children[1].className += ' mx-purpose-grid';
      if (lacking) shown.push(downloadBlock(entry, record, state, offer), purposes);
      else shown.push(purposes, aiBlock(entry, record, state));
      if (settings) shown.push(settings);
      if (record) shown.push(filesGroup(entry, record, state, parts));
      if (entry.where === 'cloud') shown.push(accountGroup(entry), knowGroup(entry));
    }
    // (Drawn again while « Quand il le choisit » is being written, a download ending: what is typed stays, and so does
    // the cursor. Un réglage qu'on règle au clavier garde la main de même.)
    body.replaceChildren(...shown.filter(Boolean));
    if (held) (held.isConnected ? held : document.getElementById(held.id))?.focus?.({ preventScroll: true });
    const area = kept ? descendants(body).find(item => item.id === 'model-when') : null;
    if (area) {
      area.value = kept.value;
      area.focus?.();
      area.setSelectionRange?.(kept.start, kept.end);
    }
    kit.setBusy();
  }
  /** The advance of the download of the page open, without drawing it again. */
  function progress() {
    const page = kit.el.page(),
      // (The page of the voice follows its own download.)
      own = opened.startsWith(VOICE),
      job = own ? voice?.job : kit.get().downloads?.job;
    const fill = page?.querySelector?.('.mx-bar > span'),
      text = page?.querySelector?.('.mx-progress-text');
    if (fill) fill.style.width = progressShare(job) + '%';
    if (text) text.textContent = progressText(job, own ? 0 : kit.speed());
  }

  // ------------------------------------------------------------------------------------- un GGUF à convertir
  // Un GGUF ne sert pas tel quel : « Convertir », puis une confirmation qui dit la place écrite et que l'original
  // reste, l'avancée avec « Arrêter », et la version convertie prend sa place dans la liste (« Utiliser »).
  let conversion = null,
    asking = '',
    convertFollowed = false;
  const sameFile = (job, part) => job?.workflowId === part.entry.id && job?.path === part.version.path;
  function convertControls(part, parts) {
    const { version } = part,
      job = sameFile(conversion, part) ? conversion : null;
    if (!conversion) followConversion();
    if (job?.state === 'running') {
      const done = job.total ? Math.min(100, Math.floor((job.written / job.total) * 100)) : 0;
      return [
        node('span', 'mx-badge mx-converting', `Conversion · ${done} %`),
        button('Arrêter', () => convertSend('generation/conversion/cancel', {}), 'mx-btn bouton doux'),
      ];
    }
    if (version.converted) {
      const done = node('span', 'mx-badge', 'Déjà convertie');
      done.title = 'Sa version convertie est dans la liste : choisissez-la avec « Utiliser ».';
      return [done];
    }
    if (asking === version.path) {
      const size = version.convertBytes > 0 ? sizeText(version.convertBytes) : 'un nouveau fichier';
      return [
        node('span', 'mx-convert-ask', `Écrit ${size} à côté de l’original, qui reste.`),
        button('Convertir', () => {
          asking = '';
          return convertSend('generation/conversion', { workflowId: part.entry.id, path: version.path });
        }, 'mx-btn bouton creux model-convert-go'),
        button('Annuler', () => {
          asking = '';
          renderModel();
        }, 'mx-btn bouton doux'),
      ];
    }
    const other = conversion?.state === 'running',
      better = officialOf(part, parts),
      start = button(better ? 'Convertir quand même' : 'Convertir', () => {
        if (other) return void kit.status('Une conversion est déjà en cours.', true);
        asking = version.path;
        renderModel();
      }, better ? 'mx-btn bouton doux model-convert' : 'mx-btn bouton creux model-convert');
    if (other) {
      start.setAttribute('aria-disabled', 'true');
      start.title = 'Une conversion est déjà en cours.';
    }
    return better ? [...officialControls(better), start] : [start];
  }
  // Un GGUF de Q5 ou moins d'un modèle qu'Axolithe livre en INT8 (`version.official`, dit par le serveur) : l'officiel
  // passe d'abord, à télécharger ou, déjà là, à utiliser ; la conversion reste en second.
  function officialOf(part, parts) {
    const file = String(part.version.official ?? '').toLowerCase();
    if (!file) return null;
    const official = parts.find(
      other =>
        other.entry.id === part.entry.id &&
        String(other.version?.file ?? other.item?.file ?? '').toLowerCase() === file,
    );
    if (!official) return null;
    if (official.version) return official.version.how === 'direct' ? official : null;
    return official.download || official.state === 'downloading' ? official : null;
  }
  function officialControls(official) {
    if (official.kind === 'used') return [];
    if (official.version) {
      const use = kit.useControl(official);
      use.className = 'mx-btn bouton clair model-use-official';
      use.replaceChildren(node('span', '', 'Utiliser l’INT8 officiel'));
      return [use];
    }
    if (!official.download) return [];
    const { id, offer, bytes } = official.download,
      get = kit.downloadControl({ name: official.name }, { id }, offer, bytes);
    get.className = 'mx-btn bouton clair model-download-official';
    get.replaceChildren(icon('download'), node('span', '', 'Télécharger l’INT8 officiel · ' + sizeText(bytes)));
    return [get];
  }
  /** Pourquoi l'officiel passe d'abord, en une phrase, sous la ligne du GGUF. */
  function officialWhy(part, parts) {
    const official = officialOf(part, parts);
    if (!official) return null;
    if (official.kind === 'used') return 'Vous utilisez déjà son INT8 officiel : même taille, meilleure image.';
    if (official.version) return 'Son INT8 officiel est déjà sur votre ordinateur : même taille, meilleure image.';
    return 'L’INT8 officiel donne la même taille à l’arrivée et une meilleure image.';
  }
  async function convertSend(route, body) {
    kit.status('');
    try {
      const answer = await (await kit.api(route, body)).json();
      if (answer?.state) conversion = answer;
      renderModel();
      followConversion();
    } catch (failure) {
      kit.status(failure.message, true);
      renderModel();
    }
  }
  /** Suit la conversion en cours, chaque seconde ; à sa fin, la liste des versions se relit. */
  function followConversion() {
    if (convertFollowed) return;
    convertFollowed = true;
    const step = async () => {
      let next = null;
      try {
        next = await (await kit.api('generation/conversion')).json();
      } catch {
        // Le pas suivant réessaie.
      }
      if (next?.state) {
        const ended = conversion?.state === 'running' && next.state !== 'running';
        const changed = JSON.stringify(next) !== JSON.stringify(conversion);
        conversion = next;
        if (ended) {
          if (next.state === 'error') kit.status(next.error, true);
          if (next.state === 'done') await kit.refresh?.();
        }
        if (changed && opened) renderModel();
      }
      if (conversion?.state === 'running') globalThis.setTimeout(step, 1000);
      else convertFollowed = false;
    };
    void step();
  }

  // ---------------------------------------------------------------------------------- the voice of a character
  /**
   * (0.6.785, retour du 05/12) The model that gives a character its voice (ZONOS3 Mini, axolithe-engines/voix.rs) was nowhere in
   * « Modèles »: it was downloaded from the sheet of a character alone. Its row in the table (« Voix d'un
   * personnage »), its chip (in dashes, its size on it, while it is to download), and its page: what it is for, its
   * download and « Arrêter », its files and the folder they are in (« Localiser »), its licence. It is no model of a
   * creation: no « Proposé à Axolithe », no default to choose, no settings.
   */
  const VOICE = 'voice:',
    VOICE_USAGE = 'Voix d’un personnage',
    VOICE_SAID = 'Donne sa voix à un personnage de la Distribution, d’après un enregistrement, et dit ses répliques.';
  const voiceState = () =>
    voice.job?.state === 'running'
      ? 'downloading'
      : voice.model.left > 0
        ? 'download'
        : voice.installed
          ? 'ready'
          : 'unavailable';
  function voiceRow() {
    const { model } = voice,
      state = voiceState(),
      row = node('div', 'mx-row'),
      name = node('span', 'mx-usage'),
      first = node('span', 'mx-default mx-chips'),
      chip = button('', () => openModel(VOICE + model.id, chip), 'mx-chip');
    row.dataset.usage = 'voice';
    row.setAttribute('role', 'row');
    name.append(icon('mic'), node('span', '', VOICE_USAGE));
    name.setAttribute('role', 'rowheader');
    name.title = VOICE_SAID;
    first.setAttribute('role', 'cell');
    row.dataset.kinds = KINDS_OF.voice;
    chip.dataset.model = VOICE + model.id;
    chip.dataset.usage = 'voice';
    chip.dataset.state = state;
    chip.dataset.default = 'axolithe';
    if (['download', 'downloading'].includes(state)) chip.append(icon('download'));
    chip.append(node('span', '', model.name));
    if (state === 'download') chip.append(node('span', 'mx-chip-size', sizeText(model.left)));
    chip.title =
      state === 'download'
        ? 'À télécharger · ' + sizeText(model.left)
        : state === 'downloading'
          ? 'Téléchargement en cours'
          : state === 'unavailable'
            ? voice.reason
            : model.name;
    chip.setAttribute('aria-label', `${model.name} : ${chip.title === model.name ? 'ouvrir sa page' : chip.title}`);
    if (state === 'unavailable') chip.dataset.held = 'true';
    first.append(chip);
    row.append(name, first);
    return row;
  }
  /** Sends a choice of the voice (its download, « Arrêter », its folder): its state comes back, drawn at once. */
  async function voiceSend(route, body = {}) {
    kit.status('');
    try {
      const answer = await (await kit.api(route, body)).json();
      if (answer?.model) voice = answer;
      renderTable();
      renderModel();
      followVoice();
      return true;
    } catch (failure) {
      kit.status(failure.message, true);
      return false;
    }
  }
  /** Follows its download while it runs (GET /api/voice each second); at its end, the table and its page say so. */
  function followVoice() {
    if (voiceFollowed || voice?.job?.state !== 'running') return;
    voiceFollowed = true;
    const step = async () => {
      let next = null;
      try {
        next = await (await kit.api('voice')).json();
      } catch {
        // The next step tries again.
      }
      if (next?.model) {
        const ended = next.job?.state !== 'running';
        voice = next;
        if (ended) {
          voiceFollowed = false;
          if (next.job?.state === 'error') kit.status('Téléchargement arrêté : ' + next.job.error, true);
          renderTable();
          return void renderModel();
        }
        if (opened.startsWith(VOICE)) progress();
      }
      setTimeout(step, 1000);
    };
    setTimeout(step, 1000);
  }
  /** Its download, at the head of its page while it lacks a file: its size, « Télécharger », or its advance. */
  function voiceGet(state) {
    const { model, job } = voice,
      block = node('section', 'mx-ai mx-get'),
      head = node('div', 'mx-ai-head'),
      mark = node('span', 'mx-ai-mark'),
      words = node('div', 'mx-about'),
      sub = node('div', 'mx-sub'),
      only = node('div', 'mx-step is-only'),
      about = node('div', 'mx-about');
    mark.append(icon('download'));
    sub.append(
      node('span', 'is-mono', sizeText(model.left)),
      node('span', '', ' · Axolithe le télécharge dans le dossier de la voix.'),
    );
    words.append(node('div', 'mx-ai-title', `${model.name} n’est pas encore sur cet ordinateur`), sub);
    head.append(mark, words);
    let get;
    if (state === 'downloading') {
      get = node('div', 'mx-progress');
      const bar = node('span', 'mx-bar'),
        fill = node('span'),
        stop = button('Arrêter', () => voiceSend('voice/cancel'), 'bouton creux model-stop');
      fill.style.width = progressShare(job) + '%';
      bar.append(fill);
      stop.title = 'Arrêter le téléchargement ; il reprendra où il en était.';
      stop.dataset.nativeControl = 'true';
      get.append(node('span', 'mx-progress-text is-mono', progressText(job)), bar, stop);
    } else {
      get = button('', () => voiceSend('voice/download'), 'mx-btn bouton clair model-download');
      withIcon(get, 'download', 'Télécharger · ' + sizeText(model.left));
      get.id = 'voice-download';
      get.dataset.nativeControl = 'true';
    }
    about.append(node('div', 'mx-sub', 'Le téléchargement reprend où il en était si vous l’arrêtez.'));
    only.append(about, get);
    const steps = node('div', 'mx-steps');
    steps.append(only);
    block.append(head, steps);
    return block;
  }
  /** The page of the model of the voice, in the place of the page of a model of a creation. */
  function renderVoice() {
    const model = voice?.model;
    if (!model || opened !== VOICE + model.id) {
      opened = '';
      kit.show('');
      return;
    }
    const state = voiceState(),
      page = kit.el.page(),
      badge = kit.el.modelBadge(),
      does = kit.el.modelDoes();
    kit.el.modelTitle().textContent = model.name;
    badge.textContent = 'LOCAL';
    badge.title = 'Gratuit, sur cet ordinateur';
    badge.hidden = false;
    does.textContent = VOICE_USAGE;
    does.hidden = false;
    kit.el.modelBack().replaceChildren(icon('chevron'), node('span', '', 'Création'));
    kit.el.modelBack().setAttribute('aria-label', 'Revenir à Création');
    page.dataset.model = VOICE + model.id;
    page.dataset.state = state;
    const shown = [];
    if (['download', 'downloading'].includes(state)) shown.push(voiceGet(state));
    // What it is for, and whether it is ready: greyed with why when it cannot speak (llama.cpp missing).
    const said = { ready: 'Prêt', download: 'À télécharger', downloading: 'Téléchargement' }[state] ?? 'Indisponible',
      mark = node('span', 'mx-badge' + (state === 'ready' ? ' is-accent' : ''), said),
      role = line(VOICE_USAGE, VOICE_SAID, [mark]);
    role.dataset.voice = 'role';
    if (state === 'unavailable') {
      role.dataset.off = 'true';
      mark.title = voice.reason;
      role.sub.textContent = voice.reason;
    }
    shown.push(group('Ce qu’il fait', role));
    // Its files, each present or not, and the folder they are in: « Localiser » names another folder.
    const files = model.files ?? [],
      locate = withIcon(button('', () => voiceLocate()), 'target', 'Localiser'),
      lines = [];
    locate.id = 'voice-folder-locate';
    locate.dataset.nativeControl = 'true';
    locate.title =
      state === 'ready' || state === 'unavailable'
        ? 'Ses fichiers sont dans un autre dossier ? Désignez-le.'
        : 'Vous avez déjà ses fichiers ? Désignez leur dossier.';
    if (files.length) {
      const missing = files.filter(file => !file.present).map(file => file.file),
        row = line(
          files.length > 1 ? `${files.length} fichiers` : '1 fichier',
          files.map(file => file.file).join(' · '),
          [],
          { mono: true, title: missing.length ? 'Manque : ' + missing.join(', ') : '' },
        );
      row.dataset.voice = 'files';
      lines.push(row);
    }
    const folder = line('Dossier', voice.folder || '—', [locate], { mono: true, title: voice.folder || '' });
    folder.dataset.voice = 'folder';
    lines.push(folder);
    if (model.license?.name) {
      const read = model.license.url ? outLink('Lire', model.license.url) : null;
      if (read) read.title = 'Lire le texte de la licence (s’ouvre dans le navigateur)';
      const row = line('Licence', model.license.name, [read]);
      row.className += ' mx-license';
      lines.push(row);
    }
    shown.push(group('Fichiers', ...lines));
    kit.el.modelBody().replaceChildren(...shown);
    kit.setBusy();
  }
  /** « Localiser » of the voice: the folder its files are in, chosen in the window of the system, kept at once. */
  async function voiceLocate() {
    const folder = await kit.pickFolder(voice?.folder ?? '');
    if (!folder) return;
    await voiceSend('voice/settings', { folder });
    descendants(kit.el.modelBody()).find(item => item.id === 'voice-folder-locate')?.focus?.();
  }

  // -------------------------------------------------------------------------------------------- Modèles cloud
  /**
   * (0.6.784, retour du 05/12 : « Ajouter un modèle » ressemblait à un formulaire) The button at the head of the tab
   * leads to the models of the accounts that create, and is named for it: « Modèles cloud ». Nothing else is added
   * there: a model to download is a chip of the table (in dashes, its size on it), a file of this computer is found
   * in the folders (« Localiser mes modèles »), a LoRA is in the settings of its model, and the token of Hugging Face
   * is asked for by the download that needs it. No account that creates: greyed, with why, and its click leads to
   * Paramètres › Cloud (nothing is asked of a service meanwhile: `load`).
   */
  function cloudEntry() {
    const open = kit.el.cloudOpen?.();
    if (!open) return;
    const on = accounts.length > 0;
    open.dataset.off = String(!on);
    open.title = on
      ? 'Les modèles de vos comptes : un clic en ajoute un à votre liste.'
      : 'Aucun compte qui crée n’est connecté : ajoutez-en un dans l’onglet Cloud.';
    if (on) {
      open.dataset.settingsOpen = 'ajouter';
      open.onclick = null;
    } else {
      // (No sub-page to open then: the frame of the settings opens what `data-settings-open` names.)
      delete open.dataset.settingsOpen;
      open.onclick = () => kit.goAccounts(NO_ACCOUNT);
    }
  }
  const NO_ACCOUNT = 'Les modèles en ligne demandent un compte qui crée : OpenRouter ou Runware.';
  function renderAdd() {
    const holder = kit.el.add();
    if (!holder) return;
    cloudEntry();
    if (accounts.length) holder.replaceChildren(...accounts.map(cloudGroup));
    else {
      // (Shown when its account was cut while the page was open: the same reason, the same way out.)
      const none = line('Aucun compte qui crée', 'Un compte OpenRouter ou Runware apporte ses modèles ici.', [
        withIcon(button('', () => kit.goAccounts(NO_ACCOUNT)), 'cloud', 'Ouvrir Cloud'),
      ]);
      none.dataset.off = 'true';
      holder.replaceChildren(group('Vos comptes', none));
    }
    kit.setBusy();
  }

  /**
   * The catalogue of an account that creates (« CLOUD · PAR VOTRE COMPTE … »): a chip a model, with its price; « + »
   * adds it to the list in one click (it enters the table and, offered, Axolithe), one already there opens its page.
   * What each makes is under the pointer. (0.6.784) Its chips on as many rows as they take: the page is theirs, and
   * the card of an account scrolls by itself when its catalogue is long.
   */
  function cloudGroup(account) {
    const block = node('section', 'mx-group'),
      card = node('div', 'mx-card'),
      models = catalogs[account.id],
      chips = node('div', 'mx-chips mx-cloud-chips'),
      inList = new Set((capabilities?.models ?? []).filter(entry => entry.where === 'cloud').map(entry => entry.id));
    block.append(node('h3', 'mx-group-title', 'Cloud · par votre compte ' + account.name));
    if (!models)
      card.append(line('Catalogue illisible', 'Son service ne répond pas : il est relu à la prochaine ouverture.'));
    else {
      for (const model of models) {
        const added = inList.has(model.id),
          does = (model.usages ?? []).map(id => usageWhole(usageOf(id))).filter(Boolean).join(' · '),
          chip = button('', () => (added ? openModel(model.id, chip, 'ajouter') : addCloud(model.id)), 'mx-chip');
        chip.dataset.where = 'cloud';
        chip.dataset.model = model.id;
        if (added) chip.dataset.default = 'axolithe';
        const words = node('span', 'mx-chip-words');
        words.append(
          node('span', '', model.name),
          // (0.6.774) Runware : son prix est lu quand il est ajouté, il n'est pas inconnu.
          node(
            'span',
            'mx-chip-price',
            model.priceFrom != null ? model.priceLabel : model.unread ? 'prix lu à l’ajout' : 'prix inconnu',
          ),
        );
        chip.append(icon(added ? 'check' : 'plus'), words);
        chip.title = [does, model.priceLabel, added ? 'Dans vos modèles : ouvrir sa page' : 'Ajouter à vos modèles']
          .filter(Boolean)
          .join(' · ');
        chip.setAttribute('aria-label', (added ? 'Ouvrir ' : 'Ajouter ') + model.name + ' · ' + chip.title);
        chips.append(chip);
      }
      // (0.6.784) A catalogue with nothing Axolithe knows how to use: said, where an empty card stood.
      if (models.length) card.append(chips);
      else card.append(line('Aucun modèle', 'Ce compte ne propose rien qu’Axolithe sache utiliser.'));
    }
    block.append(card);
    return block;
  }
  async function addCloud(model) {
    kit.status('');
    if (!(await send('cloud/models', { model, added: true }))) return;
    renderTable();
    renderAdd();
    // (0.6.774, relecture de l'interface, K) The focus on its chip again, drawn anew (« Ouvrir » now): it was lost.
    const again = [...(kit.el.add()?.querySelectorAll?.('.mx-chip[data-where="cloud"]') ?? [])].find(
      chip => chip.dataset.model === model,
    );
    again?.focus?.();
  }

  return {
    load,
    renderTable,
    renderModel,
    renderAdd,
    progress,
    back: () => back.go(),
    /** The model whose page is open, or ''. */
    opened: () => opened,
    /** Forgets what was asked of a page (the settings closed). */
    reset() {
      opened = '';
      versions = false;
    },
    tableData: () => capabilities,
  };
}
