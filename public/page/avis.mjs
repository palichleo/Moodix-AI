/**
 * L'avis de la page : ce qu'il dit, et comment il se retire.
 */
export function avis(axolithe) {
  const { $, state } = axolithe;
  function notice(message) {
    $('notice-text').textContent = message;
    $('notice').hidden = !message;
    // La vue des prises couvre la page : le mot s'y dit aussi, et reste ici pour qui la ferme.
    if (message) state.direDansLaVue?.(message);
  }
  /** Un avis qui n'est plus vrai, retiré s'il est encore celui qu'on lit. */
  function oublierAvis(message) {
    if ($('notice-text').textContent === message) notice('');
  }
  const avisMontre = () => ($('notice').hidden ? '' : $('notice-text').textContent);
  return { notice, oublierAvis, avisMontre };
}
