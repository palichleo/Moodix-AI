/**
 * (0.6.612) « Refaire » of the window of a take (media-window.mjs; on the server axolithe-agent/passages/refaire.rs and
 * ToolRuntime.remake): why a take cannot be made again, in the same words on its button and in the answer of the
 * server (claude_design/fenetre-media-plan.md, § 4).
 */
export const REMAKE_SAID = {
  old: 'Cette prise est trop ancienne : ses réglages n’ont pas tous été gardés.',
  maquette: 'Refaites-la dans le Studio : le relief qui l’a guidée se dessine là.',
  gone: 'Cette prise n’est plus là.',
  hand: 'Refaire se fait depuis la fenêtre d’une prise.',
  model: name => `${name} n’est plus là : cette prise ne peut pas être refaite.`,
};

/**
 * Why the record of a take does not let it be made again, '' when it does: a take of before the engine of Axolithe (or
 * whose arguments were not kept), or a clip guided by the maquette of the Studio whose guide was not kept with it.
 */
export function remakeHeld(record) {
  const kept = record?.parameters?.replay_args;
  if (record?.provider !== 'native' || typeof kept?.workflow_id !== 'string') return REMAKE_SAID.old;
  if (record.parameters.maquette && typeof record.parameters.guide !== 'string') return REMAKE_SAID.maquette;
  return '';
}
