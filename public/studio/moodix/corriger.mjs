/**
 * Ce que l’utilisateur change d’une proposition avant de l’accepter, et une proposition qui revient changée.
 */
import { settingValue } from '../reglages.mjs';

export function corriger(studio) {
  const {
    etat, assets, drafts, offered, current, stageOf, boxes, loraArgs, roleOfSlot, giveBackSeed, modelsOf, setMode,
  } = studio;
  /** What the user changed in the Studio from the proposal, as the server takes it. */
  function edits() {
    const { values, request } = etat.proposal,
      plan = request.plan || {},
      items = new Map((plan.editable?.parameters || []).map(item => [item.key, item])),
      draft = drafts[etat.proposal.mode],
      workflow = offered(values.verb).find(item => item.id === values.workflow) ?? current(),
      changes = {};
    const prompt = draft.prompt.trim();
    if (!prompt) throw Error('Écrivez un prompt.');
    if (plan.editable?.prompt && prompt !== values.prompt.trim()) changes.prompt = prompt;
    if (
      values.size &&
      draft.size &&
      draft.size !== values.size &&
      items.has('width') &&
      items.has('height') &&
      !etat.extending
    ) {
      const stage = workflow?.stages ? stageOf(workflow, draft.size) : null,
        [width, height] = draft.size.split('x').map(Number);
      // The size chosen goes in any case, and with it the version it belongs to when that changes
      // (a large picture is a final). « final » alone gave the size of that profile in the format
      // of the proposal: not the format, nor the size, the Studio showed.
      Object.assign(changes, { width, height });
      if (stage && values.stage && stage !== values.stage && plan.editable?.stages?.includes(stage))
        changes.stage = stage;
    }
    // (0.6.477) A proposal made with boxes: their layout made again around the prompt changed, at the size made.
    const relaid = values.boxes && plan.editable?.prompt && (changes.prompt || changes.width),
      laid = relaid ? boxes.prompt(workflow, draft, prompt, changes.width ? changes : null) : null;
    if (laid) changes.prompt = laid;
    // Only when Moodix AI set the length of this proposal on its bar (`lengthShown`): a workflow
    // whose length is « Fixe » shows no bar, and what the draft holds then is the length of another
    // model, which went as a change of the user (241 frames proposed, 121 made).
    if (values.lengthShown !== undefined && values.seconds !== null && items.has('frames') && values.fps) {
      const wanted = draft[etat.extending ? 'extension' : 'length'];
      if (Number.isFinite(wanted) && wanted !== values.lengthShown && Math.abs(wanted - values.seconds) > 0.01) {
        let frames = Math.round(wanted * values.fps) + values.overlap;
        const choices = values.framesChoices;
        if (choices?.length)
          frames = choices.reduce((best, value) => (Math.abs(value - frames) < Math.abs(best - frames) ? value : best));
        if (frames !== values.frames) changes.frames = frames;
      }
    }
    const seed = draft.seed.trim();
    if (seed && values.seed !== null && Number(seed) !== values.seed && items.has('seed')) {
      const number = Number(seed);
      if (!Number.isSafeInteger(number) || number < 0) throw Error('Seed : un entier positif.');
      changes.seed = number;
    }
    // The LoRAs of the user for this family, shown with the proposal (added, taken out or left as
    // they were): it is made with them, as « Générer » by hand makes it. Moodix AI proposes none
    // itself: left out here, what the Studio showed was not what was made, and the settings of
    // that take then emptied the list.
    if (workflow?.styled && etat.proposal.mode !== 'audio' && !etat.extending) {
      const styles = draft.styles.filter(style => style.name).map(({ name, strength }) => ({ name, strength }));
      if (JSON.stringify(styles) !== JSON.stringify(request.styles ?? [])) changes.styles = styles;
    }
    // The LoRAs of the workflow switched or set here.
    if (etat.proposal.lorasShown !== undefined && workflow) {
      const now = loraArgs(workflow, draft);
      if (JSON.stringify(now) !== etat.proposal.lorasShown) changes.loras = now ?? {};
    }
    for (const key of Object.keys(values.settings)) {
      const item = items.get(key),
        value = draft.settings[workflow?.id]?.[key];
      if (!item || item.locked || value === undefined || String(value) === String(values.settings[key])) continue;
      // (0.6.102) Within the bounds the proposal gives it (its workflow's, « Fixe » as « Assistant »),
      // shown so; a switch as true or false.
      const made = settingValue(item, value);
      if (made === '' || String(made) === String(values.settings[key])) continue;
      if (workflow) draft.settings[workflow.id][key] = made;
      changes[key] = made;
    }
    // An image dragged to another slot changes role: said by the name the server gave that role
    // (the slot of the family, « msr_image » for a reference of LTX 2.5), the one it takes back.
    const roles = [];
    for (const [role, list] of Object.entries(draft.inputs))
      for (const item of list ?? []) {
        if (item?.ref === undefined || item.role === role) continue;
        const choice = (values.roleChoices[item.ref] ?? []).find(option => roleOfSlot(workflow, option.role) === role);
        roles.push({ index: item.ref, role: choice?.role ?? role });
      }
    if (roles.length) changes.references = roles;
    return changes;
  }
  /**
   * The proposal is answered (generated, refused, stopped with its turn): the images it put in the
   * slots are the user's from now on. They no longer carry what tied them to it (`ref`, `role`: an
   * image of a proposal changes role only as its workflow offers), and move like any other: kept,
   * a drag to another slot was refused once the proposal was gone.
   */
  function releaseInputs(answered) {
    const inputs = drafts[answered.mode].inputs;
    for (const [role, list] of Object.entries(inputs))
      inputs[role] = (list ?? []).map(item => {
        // An image joined to the message was the proposal's alone: the Studio has nothing to name it
        // by (no take, no reference). Left in its slot, « Générer » by hand sent it as `null`, which
        // the server refuses at each try.
        if (!item?.source) return null;
        const own = { ...item };
        delete own.ref;
        delete own.role;
        return own;
      });
  }
  /** Acceptée : ce qu'elle a mis est à l'utilisateur. */
  function accept(answered) {
    etat.reprise = answered;
    answered.siennes = new Set(casesDe(drafts[answered.mode].inputs).flatMap(({ item }) => (item.ref === undefined ? [] : [JSON.stringify(item.source)])));
    releaseInputs(answered);
  }
  const casesDe = inputs =>
    Object.entries(inputs).flatMap(([role, items]) => (items ?? []).flatMap((item, index) => (item ? [{ role, index, item }] : [])));
  const pareil = (un, autre) => JSON.stringify(un) === JSON.stringify(autre),
    TAILLE = ['format', 'size', 'resolution', 'sized', 'formatChosen'],
    BOITES = ['boxes', 'layout'];
  /**
   * Refusée ou arrêtée : le Studio d'avant elle. Ce qui est encore comme elle l'a mis (`pose`) reprend sa valeur d'avant ;
   * ce que l'utilisateur a changé depuis reste. `page` : son mode aussi, avec ce qui allait avec.
   */
  function rendreAvant(answered, { page = true } = {}) {
    const { avant, pose } = answered;
    // (Pas encore mise en place : rien n'a changé, sauf par celle qu'elle reprend.)
    if (!avant || !pose) return answered.reprise ? rendreAvant(answered.reprise, { page }) : releaseInputs(answered);
    if (answered.extending) etat.extending = null;
    giveBackSeed(answered);
    const draft = drafts[answered.mode],
      models = modelsOf(answered.mode),
      modele = id => models.find(item => item.id === id) ?? models.find(item => !item.unavailable) ?? models[0],
      rendre = (ici, eu, mis, cles) => {
        if (!cles.every(cle => pareil(ici[cle], mis[cle]))) return;
        for (const cle of cles)
          if (eu[cle] === undefined) delete ici[cle];
          else ici[cle] = eu[cle];
      };
    // Le texte. Changé, il reste, et celui d'avant est à un clic (enrichRow).
    if ([pose.prompt, avant.draft.prompt].includes(draft.prompt))
      for (const cle of ['prompt', 'before', 'ecrit']) draft[cle] = avant.draft[cle];
    else if (avant.draft.prompt.trim()) draft.before ??= avant.draft.prompt;
    // Le modèle, avec les LoRA de sa famille.
    if (draft.workflow === pose.workflow) {
      const eu = modele(avant.draft.workflow);
      if (eu) studio.takeModel(draft, answered.mode, eu);
      draft.workflow = avant.draft.workflow;
    }
    rendre(draft, avant.draft, pose, TAILLE);
    rendre(draft, avant.draft, pose, BOITES);
    for (const cle of ['length', 'extension', 'lyrics']) rendre(draft, avant.draft, pose, [cle]);
    // Les réglages et les LoRA du modèle proposé, un par un.
    for (const cle of ['settings', 'workflowLoras']) {
      const mis = pose[cle][pose.workflow] ?? {},
        ici = (draft[cle][pose.workflow] ??= {});
      for (const reglage of Object.keys(mis)) rendre(ici, avant.draft[cle][pose.workflow] ?? {}, mis, [reglage]);
    }
    rendreImages(answered, modele(draft.workflow));
    if (!page) return;
    if (etat.mode !== avant.mode) {
      // (Pas quand il en a changé lui-même.)
      if (answered.bougee) return;
      setMode(avant.mode);
    }
    if (etat.tries === 1) etat.tries = avant.tries;
    if (!etat.extending) ({ extending: etat.extending, refilmId: etat.refilmId } = avant);
    etat.finishing ??= avant.finishing;
  }
  /**
   * La même proposition, un réglage changé dans le Chat (`change`) : ce que l'utilisateur avait changé au Studio (`sien`,
   * comparé à ce que l'ancienne y avait mis) se remet par-dessus la nouvelle, sauf ce que le Chat vient de choisir.
   */
  function reposer(ancienne, sien, current) {
    const draft = drafts[current.mode],
      { pose } = ancienne,
      change = current.change,
      autre = cles => cles.some(cle => !pareil(sien.draft[cle], pose[cle])),
      remettre = cles => {
        if (autre(cles)) for (const cle of cles) draft[cle] = sien.draft[cle];
      },
      // (Une taille du Chat garde la durée d'avant, et la redit : elle n'est pas choisie.)
      duree = 'seconds' in change || ('frames' in change && !('width' in change));
    if (autre(['prompt'])) Object.assign(draft, { prompt: sien.draft.prompt, before: sien.draft.before });
    if (autre(['workflow']) && !('workflow' in change)) {
      const choisi = modelsOf(current.mode).find(item => item.id === sien.draft.workflow);
      if (choisi) studio.takeModel(draft, current.mode, choisi);
    }
    if (!('width' in change)) remettre(TAILLE);
    remettre(BOITES);
    if (!duree) for (const cle of ['length', 'extension']) remettre([cle]);
    for (const cle of ['lyrics', 'seed']) remettre([cle]);
    if (sien.draft.camera) draft.camera = sien.draft.camera;
    if (pose.workflow === current.pose.workflow)
      for (const cle of ['settings', 'workflowLoras']) {
        const mis = pose[cle][pose.workflow] ?? {};
        for (const [reglage, valeur] of Object.entries(sien.draft[cle][pose.workflow] ?? {}))
          if (!(reglage in change) && !pareil(valeur, mis[reglage])) (draft[cle][pose.workflow] ??= {})[reglage] = valeur;
      }
    const cases = inputs => casesDe(inputs).map(({ role, index, item }) => [role, index, item.ref ?? item.source]);
    if (!pareil(cases(sien.draft.inputs), cases(pose.inputs))) {
      const neuves = new Map(casesDe(draft.inputs).map(({ item }) => [item.ref, item]));
      draft.inputs = {};
      for (const { role, index, item } of casesDe(sien.draft.inputs)) {
        const image = item.ref === undefined ? item : neuves.get(item.ref);
        if (image) (draft.inputs[role] ??= [])[index] = image;
      }
    }
    if (sien.mode !== current.mode) return;
    if (!('nombre' in change)) etat.tries = sien.tries;
    if (ancienne.extending && !sien.extending) etat.extending = null;
  }
  /**
   * Les cases : les images de la proposition partent, où qu'elles aient été glissées ; celles que l'utilisateur a posées
   * pendant elle gardent leur case ; celles d'avant reviennent dans la leur, sinon dans une case libre du même rôle.
   */
  function rendreImages({ avant, mode: target, siennes }, workflow) {
    const draft = drafts[target],
      posees = casesDe(draft.inputs).filter(({ item }) => item.source && item.ref === undefined && !siennes?.has(JSON.stringify(item.source))),
      groupe = role => (workflow?.exclusive ?? []).find(roles => roles.includes(role)),
      exclue = role => posees.some(autre => groupe(role) && groupe(autre.role) && groupe(autre.role) !== groupe(role)),
      deja = (role, { source }) => posees.some(autre => autre.role === role && JSON.stringify(autre.item.source) === JSON.stringify(source)),
      // (Une référence effacée depuis ; une prise mise à la corbeille est déjà partie d'ici : forgetTake.)
      partie = ({ source }) => Boolean(source?.resource && assets.resource && !assets.resource(source.resource));
    draft.inputs = {};
    for (const { role, index, item } of posees) (draft.inputs[role] ??= [])[index] = item;
    for (const { role, index, item } of casesDe(avant.draft.inputs)) {
      if (partie(item) || exclue(role) || deja(role, item)) continue;
      const cases = (draft.inputs[role] ??= []);
      let place = index;
      if (cases[place]) for (place = 0; cases[place]; ) place++;
      if (place === index || place < (workflow?.roles?.[role]?.count ?? 0)) cases[place] = item;
    }
  }
  return { edits, releaseInputs, accept, rendreAvant, reposer };
}
