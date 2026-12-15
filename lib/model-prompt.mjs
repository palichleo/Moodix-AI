import { clipWords } from './film-tool.mjs';
import { TASKS } from './tasks.mjs';
import { capableTask, roleSchema } from './tool-catalog.mjs';
import { ROLE_ENGLISH, USAGES } from './model-table.mjs';

/**
 * (0.6.672, cloud-moteur, étape 3) Moodix AI adaptatif : ce que le modèle de chat lit de ses outils suit la table des
 * modèles (lib/model-table.mjs) et les choix de l'utilisateur (lib/model-choices.mjs). Changer le modèle par défaut
 * d'un usage change ce qu'il reçoit : le nom du modèle, ce qu'il prend et ce qu'il ne prend pas ; un modèle CLOUD
 * proposé à Moodix AI s'ajoute à la liste de son verbe, avec son prix et l'accord qu'il demande.
 *
 * Celui qui ne touche à rien (aucun choix, aucun compte qui crée) reçoit les outils au caractère près
 * (tests/model-prompt.mjs compare avant et après) : les modèles locaux tiennent mal les longues consignes
 * (moodix-chat-consignes-fragiles), et ce qui marche ne change pas.
 */

const USAGE_ENGLISH = {
  image: 'a new image from a description',
  image_edit: 'changing an image',
  video: 'a video from a description',
  animate: 'animating an image',
  extend: 'continuing a video',
  replace: 'replacing a character',
  music: 'music',
  sound: 'sound effects',
  upscale: 'upscaling',
  interpolate: 'smoothing a video',
};

const usd = value => (Number.isFinite(value) ? `${value < 0.1 ? value.toFixed(3) : value.toFixed(2)} $` : '');

/** Ce qu'un modèle prend et ne prend pas pour un verbe, en anglais, pour le modèle de chat. */
export function canSay(entry, verb) {
  const use = entry.uses?.[verb];
  if (!use) return '';
  const takes = [],
    refuses = [];
  for (const [role, spec] of Object.entries(TASKS[verb]?.roles ?? {})) {
    if (spec.hand) continue;
    const count = use.roles?.[role] ?? 0,
      words = ROLE_ENGLISH[role] ?? role;
    if (count) takes.push(spec.many && count > 1 ? `${words} (up to ${count})` : words);
    else refuses.push(words);
  }
  const video = TASKS[verb]?.roles.source?.media.includes('video');
  if (entry.where === 'cloud' && use.fromComputer?.video === false && video) refuses.push('a video from this computer');
  if (entry.realPeople === false) refuses.push('photos of real people');
  const apart = (use.apart ?? []).filter(group => group.some(role => use.roles?.[role]));
  const parts = [
    takes.length ? `takes ${takes.join(', ')}` : 'takes the prompt only',
    ...(refuses.length ? [`does not take ${refuses.join(', ')}`] : []),
    ...(apart.length > 1
      ? ['never ' + apart.map(group => group.map(role => ROLE_ENGLISH[role]).join(' or ')).join(' with ')]
      : []),
    ...(use.durations ? [`${use.durations.min} to ${use.durations.max} seconds`] : []),
  ];
  return parts.join('; ');
}

/**
 * (Relecture, H2) Le nom par lequel un modèle CLOUD se passe dans `workflow` : son nom, ou « Nom (CLOUD) » quand un
 * modèle local porte le même (le local garde le sien).
 */
export const cloudCallName = (entry, entries) =>
  entries.some(other => other.where === 'local' && other.name === entry.name) ? `${entry.name} (CLOUD)` : entry.name;

/** Comment un modèle CLOUD est dit : son nom, CLOUD, son prix, l'accord. */
const cloudLabel = entry =>
  `${entry.name} (CLOUD, paid${Number.isFinite(entry.priceFrom) ? `, from ${usd(entry.priceFrom)}` : ''}: the user ` +
  'agrees to its price before anything runs)';

/**
 * (0.6.943) La longueur d'un clip dite au modèle de chat (`clips`, lib/film-tool.mjs) quand l'utilisateur a choisi le
 * modèle par défaut d'une vidéo (`entry`) : la sienne d'abord, les autres à sa suite. Inchangée s'il ne la dit pas.
 */
function clipsWith(clips, entry) {
  const all = [{ name: clips.name, longest: clips.longest }, ...clips.others],
    own = all.find(item => item.name === entry.name),
    longest = own?.longest ?? entry.uses.create_video?.durations?.max;
  return longest ? { name: entry.name, longest, others: all.filter(item => item !== own) } : clips;
}

/** Le nom par lequel un modèle se passe dans `workflow` : celui de la ligne de la liste. */
function namesOf(description) {
  const at = description.indexOf('\nWorkflows:\n');
  if (at < 0) return [];
  const end = description.indexOf('\nSources:', at),
    lines = description.slice(at + 12, end < 0 ? undefined : end).split('\n');
  return lines.filter(line => line.startsWith('- '));
}

/**
 * Les outils tels que Moodix AI les reçoit, d'après la table : `tools` (ToolCatalog.definitions) est changé en
 * place et rendu (avec sa propriété `clips`). `entries` : la table, mots de l'utilisateur appliqués ;
 * `defaults` : { usage: { id, explicit } } ; `available`, `capable` : comme pour les définitions.
 */
export function adaptTools(tools, { entries, defaults, words = {}, available, capable = false }) {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const cloud = entries.filter(entry => entry.where === 'cloud' && entry.offered && entry.ready);
  for (const [verb, task] of Object.entries(TASKS)) {
    if (task.hand) continue;
    const clouds = cloud.filter(entry => entry.uses[verb]),
      usages = USAGES.filter(usage => usage.verb === verb),
      // (0.6.730) A default not offered to Moodix AI is not said: the chat never uses it (ModelDirector.steer).
      chosen = usages.filter(usage => defaults[usage.id]?.explicit && byId.get(defaults[usage.id].id)?.offered),
      index = tools.findIndex(tool => tool.function?.name === verb);
    let tool = index >= 0 ? tools[index] : null;
    // Rien de CLOUD, aucun défaut choisi, aucun mot réécrit pour ses modèles : l'outil reste tel quel.
    const rewritten = tool
      ? namesOf(tool.function.description).some(line =>
          entries.some(entry => entry.where === 'local' && words[entry.id] && line.includes(`${entry.name}. `)),
        )
      : false;
    if (!clouds.length && !chosen.length && !rewritten) continue;
    if (!tool) {
      if (!clouds.length) continue;
      tool = buildTool(verb, clouds, { available, capable });
      if (!tool) continue;
      tools.push(tool);
    }
    const fn = tool.function;
    // « Quand il le choisit », réécrit : à la place du texte d'origine, sur la ligne du modèle.
    for (const entry of entries)
      if (entry.where === 'local' && words[entry.id] && entry.original)
        fn.description = fn.description
          .split('\n')
          .map(line =>
            line.startsWith('- ') && line.includes(`${entry.name}. ${entry.original}`)
              ? line.replace(`${entry.name}. ${entry.original}`, `${entry.name}. ${words[entry.id]}`)
              : line,
          )
          .join('\n');
    // (0.6.765) Un défaut choisi pour un usage du verbe : aucun autre modèle n'y est plus dit « par défaut » (la ligne
    // de Krea 2 disait « Modèle d’image par défaut » sous « Default for … : MOSS Image », essais réels du 05/12).
    // Seulement dans ce que reçoit le modèle de chat : le texte gardé, celui de l'utilisateur compris, ne change pas.
    if (chosen.length)
      fn.description = withoutOtherDefaults(
        fn.description,
        entries,
        usages.map(usage => byId.get(defaults[usage.id]?.id)).filter(Boolean),
      );
    // Les modèles CLOUD proposés à Moodix AI : une ligne chacun dans la liste, et leur nom dans `workflow`.
    const lines = clouds.map(
      entry => `- ${cloudLabel(entry)}. ${words[entry.id] ?? entry.description} (${canSay(entry, verb)})`,
    );
    if (lines.length) {
      const at = fn.description.indexOf('\nSources:');
      const list = (fn.description.includes('\nWorkflows:\n') ? '\n' : '\nWorkflows:\n') + lines.join('\n');
      fn.description = at < 0 ? fn.description + list : fn.description.slice(0, at) + list + fn.description.slice(at);
      const property = fn.parameters.properties.workflow;
      const called = clouds.map(entry => cloudCallName(entry, entries));
      if (property?.enum) property.enum = [...new Set([...property.enum, ...called])];
      else {
        // Le modèle local de la liste, nommé comme sa ligne le nomme : son identifiant (« - id: Nom. »), ou son nom.
        const own = namesOf(fn.description)
          .map(line => {
            const local = entries.find(
              entry =>
                entry.where === 'local' && (line.startsWith(`- ${entry.id}: `) || line.startsWith(`- ${entry.name}. `)),
            );
            return local ? (line.startsWith(`- ${local.id}: `) ? local.id : local.name) : null;
          })
          .filter(Boolean);
        fn.parameters.properties.workflow = {
          type: 'string',
          enum: [...own, ...called],
          description:
            'Only when the user names one of the workflows listed above. Omit it otherwise: the application uses ' +
            'the default one, or the one that takes what you pass.',
        };
      }
    }
    // Le modèle par défaut de chaque usage du verbe, quand l'utilisateur l'a choisi : son nom, ce qu'il prend et ne
    // prend pas. Moodix le prend quand rien n'est nommé (ModelDirector.steer) ; dit ici pour que le modèle de chat
    // le sache avant de proposer.
    const said = chosen.map(usage => {
      const entry = byId.get(defaults[usage.id].id);
      return (
        `Default for ${USAGE_ENGLISH[usage.id] ?? usage.id}: ` +
        `${entry.where === 'cloud' ? cloudLabel(entry) : entry.name}; ` +
        `it ${canSay(entry, verb)}.` +
        // (0.6.765) Une durée hors de ses bornes est ramenée à la plus proche (ToolCatalog.route le dit sur la
        // carte) : jamais un autre outil pour la faire (une vidéo de 3 s avec pi H3 proposée en image, le 05/12).
        (entry.where === 'local' && entry.uses[verb]?.durations
          ? ' Another length asked is made at the nearest length it allows.'
          : '')
      );
    });
    if (tools.clips && chosen.some(usage => usage.id === 'video')) {
      const clips = clipsWith(tools.clips, byId.get(defaults.video.id)),
        { duration } = fn.parameters.properties;
      // (Le modèle local ne la lit que dans l'outil du film : rien à remplacer ici.)
      if (duration) duration.description = duration.description.replace(clipWords(tools.clips), () => clipWords(clips));
      tools.clips = clips;
    }
    if (said.length) {
      const at = fn.description.indexOf('\nWorkflows:\n');
      const block = '\n' + said.join('\n');
      fn.description = at < 0 ? fn.description + block : fn.description.slice(0, at) + block + fn.description.slice(at);
    }
  }
  return tools;
}

/**
 * (0.6.765) Les lignes de la liste des modèles d'un verbe, sans ce qui dit « par défaut » un modèle qui ne l'est pas :
 * « Modèle d’image par défaut, rapide. » d'un modèle qui n'est le défaut d'aucun usage du verbe devient « Modèle
 * d’image rapide. », et « SeedVR2 est l’agrandissement par défaut. » disparaît quand SeedVR2 ne l'est plus. Un réglage
 * dit « par défaut » (« Une passe ×2 par défaut », « Qualité 512 par défaut ») reste. `kept` : le modèle de chaque
 * usage du verbe, choisi ou non.
 */
const MODEL_DEFAULT = /\b(Modèle [^.:;]*?) par défaut,?/g,
  NAMED_DEFAULT = /\s*:?\s*([^.:;]+?) est l[’'][^.:;]*? par défaut(?=\.)/g;
function withoutOtherDefaults(description, entries, kept) {
  return description
    .split('\n')
    .map(line => {
      if (!line.startsWith('- ')) return line;
      const own = entries.find(
        entry =>
          entry.where === 'local' && (line.startsWith(`- ${entry.id}: `) || line.startsWith(`- ${entry.name}. `)),
      );
      // (« SeedVR2 » nomme « Upscale SeedVR2 » : l'un dans l'autre, sans espaces ni majuscules.)
      const bare = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      const names = (subject, name) =>
        Boolean(bare(subject)) && (bare(name).includes(bare(subject)) || bare(subject).includes(bare(name)));
      const out = line.replace(NAMED_DEFAULT, (whole, subject) =>
        kept.some(entry => names(subject, entry.name)) ? whole : '',
      );
      return own && !kept.includes(own) ? out.replace(MODEL_DEFAULT, '$1') : out;
    })
    .join('\n');
}

/** L'outil d'un verbe que seuls des modèles CLOUD font (une personne sans carte graphique). */
function buildTool(verb, clouds, { available, capable }) {
  const task = capable ? capableTask(verb) : TASKS[verb];
  const properties = {},
    required = [];
  if (task.prompt) {
    properties.prompt = { type: 'string', minLength: 1, maxLength: 8000, description: task.prompt };
    required.push('prompt');
  }
  for (const [role, spec] of Object.entries(task.roles ?? {})) {
    if (spec.hand) continue;
    const capacity = Math.max(0, ...clouds.map(entry => entry.uses[verb]?.roles?.[role] ?? 0));
    if (!capacity) continue;
    const schema = roleSchema(spec.media, available, capable);
    if (!schema) continue;
    properties[role] = spec.many
      ? { type: 'array', items: schema, maxItems: capacity, description: spec.description }
      : { ...schema, description: spec.description };
  }
  const timed = clouds.map(entry => entry.uses[verb]?.durations).filter(Boolean);
  if (task.output === 'video' && timed.length) {
    properties.duration = {
      type: ['number', 'null'],
      minimum: Math.min(...timed.map(item => item.min)),
      maximum: Math.max(...timed.map(item => item.max)),
      description: 'Clip length in seconds, when the user gave one; null when they gave none.',
    };
    required.push('duration');
  }
  const formats = [...new Set(clouds.flatMap(entry => entry.uses[verb]?.formats ?? []))];
  if (formats.length)
    properties.format = {
      type: 'string',
      enum: formats,
      description: 'Picture format, only when the user asks for one ("vertical" is 9:16, "paysage" 16:9).',
    };
  if (task.output === 'video') {
    properties.intention = {
      type: 'string',
      minLength: 1,
      maxLength: 2000,
      description: 'One or two sentences in the user’s language, shown on the card of the proposal: what it will be.',
    };
    required.push('intention');
  }
  for (const [key, spec] of Object.entries(task.arguments ?? {})) properties[key] = structuredClone(spec);
  const sources = capable
    ? '\nSources: {"take": n} the take « PRISE n » of the project; {"ref": n} the reference #refN of the project; ' +
      '{"image": n} the n-th image the user attached in this conversation (0 = first).'
    : '';
  return {
    type: 'function',
    function: {
      name: verb,
      description: `${task.summary} ${task.guidance}${sources}`,
      parameters: { type: 'object', properties, required, additionalProperties: false },
    },
  };
}
