/**
 * The actions on a take, the same everywhere, the same icons and the same help (chat, Studio,
 * Pellicule; claude_design/maquettes/reference-maquettes.md):
 * - image: Ouvrir · Upscale · Animer · Afficher dans le Studio;
 * - video: Ouvrir · Prolonger · Changer d’angle (0.6.240) · Interpoler · Upscale · Afficher dans le
 *   Studio;
 * - sound: Ouvrir · Afficher dans le Studio.
 * Icons only (claude_design/icones-actions: their drawing and the words under the pointer, which are
 * their name for screen readers too). One that no active workflow can do is greyed, with the reason
 * under its words. « Ouvrir » shows the original and its settings (« Détails » before 0.6.6).
 * (0.6.198) The reason says « modèle » and « agrandir », as the rest of the application (« Aucun
 * workflow d’upscale image actif » before).
 */
/**
 * (0.6.528) An object in 3D (objects.mjs): Ouvrir, and « Afficher dans le Studio » greyed with its reason; never
 * Agrandir nor Animer, as a sound has neither. (0.6.555) « Afficher dans le Studio » lit: its page shows it.
 */
export const ACTIONS = [
  {
    id: 'details',
    label: 'Ouvrir',
    tip: 'Ouvrir : l’original, ses paramètres, Télécharger',
    icon: 'act-open',
    media: ['image', 'video', 'audio', 'object'],
  },
  {
    id: 'extend',
    verb: 'extend_video',
    label: 'Prolonger',
    // (0.6.612) The phrases of the window of a take (planche Vidéo), the same everywhere.
    tip: 'Prolonger : créer la suite de cette vidéo',
    icon: 'act-extend',
    media: ['video'],
    missing: () => 'Aucun modèle ne sait prolonger une vidéo.',
  },
  {
    id: 'refilm',
    verb: 'refilm_video',
    label: 'Changer d’angle',
    tip: 'Changer d’angle : la même scène, vue d’un autre angle',
    icon: 'camera',
    media: ['video'],
    missing: () => 'Aucun modèle ne sait changer l’angle d’une vidéo.',
  },
  {
    // (22/12/2026) Repartir de cette image : sur la scène du Studio seulement (`rail`), avec un modèle qui retouche.
    id: 'edit',
    label: 'Modifier',
    tip: 'Modifier : repartir de cette image',
    icon: 'edit',
    media: ['image'],
    rail: true,
  },
  {
    // (0.6.600, his choice 13 of 04/12) An image seen from elsewhere: under the screen of the Studio only (`rail`), the
    // page Image with Qwen Image Edit, the image to modify and the camera open. Greyed with why when no model turns the
    // view here (`refuse` of the Studio).
    id: 'reangle',
    label: 'Changer d’angle',
    tip: 'Changer d’angle : la même image, vue d’un autre angle',
    icon: 'camera',
    media: ['image'],
    rail: true,
  },
  {
    id: 'interpolate',
    verb: 'interpolate',
    label: 'Interpoler',
    tip: 'Interpoler : un mouvement plus fluide, avec deux fois plus d’images',
    icon: 'act-interpolate',
    media: ['video'],
    missing: () => 'Aucun modèle d’interpolation actif.',
  },
  {
    id: 'upscale',
    verb: 'upscale',
    // (0.6.612) « Agrandir et affiner » is « Upscale » everywhere (his word of 05/12).
    label: 'Upscale',
    // (0.6.868, maquette « lecteur V7 ») « Upscale » in the column of the player too (« Agrandir » before).
    tip: 'Upscale : agrandir et affiner les détails',
    icon: 'act-upscale',
    media: ['image', 'video'],
    missing: media => `Aucun modèle ne sait agrandir ${media === 'video' ? 'une vidéo' : 'une image'}.`,
  },
  {
    id: 'animate',
    verb: 'animate',
    label: 'Animer',
    tip: 'Animer : une vidéo qui part de cette prise',
    icon: 'act-animate',
    media: ['image'],
    missing: () => 'Aucun modèle vidéo ne part d’une image.',
  },
  {
    // (0.6.555, capture 1f) An object in 3D made of this image: in the column of the Studio only (`rail`), the page
    // Objet 3D opened with it in its case.
    id: 'object',
    verb: 'create_object',
    label: 'En objet 3D',
    name: 'Objet 3D',
    tip: 'En objet 3D : un objet à tourner, fait de cette image',
    icon: 'cube',
    media: ['image'],
    rail: true,
    missing: () => 'Aucun modèle ne fait d’objet 3D ici.',
  },
  {
    // (0.6.843, « Pas assez mis en valeur ») An image in the Distribution of its project, from its card of the Chat
    // (`card`: never under the screen of the Studio, where its tile and its menu have them).
    id: 'person',
    label: 'En faire un personnage',
    tip: 'En faire un personnage : son nom, écrit dans le texte d’une prise à créer, y joint cette image',
    icon: 'person',
    media: ['image'],
    card: true,
  },
  {
    id: 'place',
    label: 'En faire un lieu',
    tip: 'En faire un lieu : son nom, écrit dans le texte d’une prise à créer, y joint cette image',
    icon: 'place',
    media: ['image'],
    card: true,
  },
  {
    id: 'studio',
    label: 'Afficher dans le Studio',
    tip: 'Afficher dans le Studio : votre prompt et vos réglages ne changent pas',
    icon: 'act-studio',
    media: ['image', 'video', 'audio', 'object'],
    // (0.6.528) An object in 3D: there, greyed with its reason (« griser, pas cacher »), until its screen shows one.
    // (0.6.555) Its page in the Studio shows it now: lit.
  },
];
/** (0.6.198) The words of each action under the pointer, by its id: the Studio says them too (its « Ouvrir », « Animer »). */
export const ACTION_TIPS = Object.fromEntries(ACTIONS.map(action => [action.id, action.tip]));
const CACHE_MS = 5000;
/** The words of an action under the pointer; greyed, why under them. */
const tipOf = (action, reason = '') => (reason ? `${action.tip}\n${reason}` : action.tip);
/**
 * (0.6.506) Its model there, waiting only for the engine of a new installation (`engine` of GET /api/tools/actions):
 * the button is lit, its page of the Studio offers « Télécharger » for the engine. Said as that page says it.
 */
export const lacksEngine = name => `Les fichiers de ${name} sont là : il manque le moteur de génération.`;

/**
 * `actions(record, index)` builds the row of one take. `onAction(record, index, id)` receives
 * upscale, interpolate, extend and animate; Ouvrir calls `onDetails(record, index)`, Afficher dans
 * le Studio `onShow(record, index)` (absent: not offered, as in the Studio itself). Without
 * `onDetails`, no « Ouvrir » (the Studio: a click on the take on its screen opens it).
 * (0.6.466) `held()`: why what makes a take of this one waits now ('' when nothing holds it): greyed, with that reason.
 */
export function outputActions({
  api,
  node,
  onDetails,
  onAction,
  onShow = null,
  icon: drawIcon = null,
  rail = false,
  greyable = null,
  onGreyed = null,
  held = () => '',
  // (0.6.600) Why an action without a verb of the server cannot be pressed now ('' when it can): its reason in its
  // bubble.
  refuse = () => '',
}) {
  let available = null,
    loaded = 0,
    // (0.6.261) What the server said last: a row drawn again (the Studio draws itself again at each change) starts
    // from it, not greyed until its answer comes back (a click in between was lost, a focus given back fell on grey).
    known = null;
  function load() {
    if (!available || Date.now() - loaded > CACHE_MS) {
      loaded = Date.now();
      available = Promise.resolve()
        .then(() => api('tools/actions'))
        .then(response => response.json())
        .catch(() => ({}))
        .then(verbs => (known = verbs));
    }
    return available;
  }
  function icon(name) {
    // The Studio draws its icons itself (`icon`), as everything it shows.
    if (drawIcon) return drawIcon(name);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }
  /** Pourquoi une action ne se fait pas maintenant sur ce média, pour qui la montre ailleurs (le menu d'une prise). */
  actions.why = (id, media) => {
    const action = ACTIONS.find(item => item.id === id);
    void load();
    return held() || (known && !(known[action.verb] || []).includes(media) && !known.engine?.[action.verb]?.[media] ? action.missing(media) : '');
  };
  return actions;
  function actions(record, index) {
    const media = ['video', 'audio', 'object'].includes(record.mediaType) ? record.mediaType : 'image',
      row = node('div', 'output-actions');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Actions sur cette prise');
    const buttons = [];
    for (const action of ACTIONS.filter(item => item.media.includes(media))) {
      if ((action.id === 'studio' && !onShow) || (action.id === 'details' && !onDetails)) continue;
      if ((action.rail && !rail) || (action.card && rail)) continue;
      const button = node('button', 'output-action output-action-' + action.id);
      // (0.6.261) In the column of the Studio, a greyed one still answers (`greyable`: its `disabled` said by
      // aria-disabled), as « Générer »: the keys reach it, its reason is shown at its focus and said (`onGreyed`) at
      // its click. Disabled, Tab passed it by and a screen reader heard its name alone.
      if (rail && greyable) greyable(button);
      button.type = 'button';
      button.setAttribute('aria-label', action.tip);
      // (0.6.255) In the column of the Studio (`rail`), its name under its icon when the column unfolded.
      // (0.6.820, Léo le 05/12 : « on n'a aucune indication sur ce qu'ils font ») Under the screen since 0.6.600, the
      // column shows icons alone: each has its bubble there too, as everywhere; greyed, why under its words.
      button.title = tipOf(action);
      button.append(icon(action.icon), node('span', '', rail ? (action.name ?? action.label) : action.label));
      const refused = action.refused?.[media] || (action.verb ? '' : refuse(action.id, record));
      if (refused) {
        button.disabled = true;
        button.title = tipOf(action, refused);
      }
      button.onclick = () => {
        if (button.disabled) return void onGreyed?.(button);
        if (action.id === 'details') onDetails(record, index);
        else if (action.id === 'studio') onShow(record, index);
        else onAction(record, index, action.id);
      };
      if (action.verb) {
        // Disabled until the server says an active workflow can do it (what it said last, when it did).
        // (0.6.506) Or that its model waits only for the engine (`engine`): lit, its page brings the engine.
        const waits = held(),
          engine = known?.engine?.[action.verb]?.[media];
        button.disabled = Boolean(waits) || !((known?.[action.verb] || []).includes(media) || engine);
        if (waits) button.title = tipOf(action, waits);
        else if (known && button.disabled) button.title = tipOf(action, action.missing(media));
        else if (engine) button.title = tipOf(action, lacksEngine(engine));
        buttons.push([button, action]);
      }
      row.append(button);
    }
    function refresh() {
      return load().then(verbs => {
        for (const [button, action] of buttons) {
          const waits = held(),
            engine = verbs.engine?.[action.verb]?.[media],
            ready = !waits && ((verbs[action.verb] || []).includes(media) || Boolean(engine));
          button.disabled = !ready;
          // (Ready again: its bubble says its words alone, the reason of before gone.)
          button.title = tipOf(action, ready ? (engine ? lacksEngine(engine) : '') : waits || action.missing(media));
        }
      });
    }
    // Workflows can become ready after the row was drawn (relaunch, model added):
    // the row checks again when the pointer reaches it. A disabled button gets no
    // pointer events, so the listener sits on the row.
    if (buttons.length) row.addEventListener?.('pointerenter', refresh);
    refresh();
    return row;
  }
}
