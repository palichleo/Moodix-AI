/**
 * L'état du fil, dit à la page pour son style : vide, c'est l'accueil (`data-fil-vide` sur le corps, accueil.css) ; une demande
 * attend à son bout (`data-demande` sur sa zone). Demandé au style lui-même (« le Chat dont le fil est vide », :has), tout le
 * Chat était revu à chaque mot changé dedans : 4 ms par changement avec 400 messages, 0,3 ainsi.
 */
export const direSiVide = messages => void messages.ownerDocument?.body?.toggleAttribute?.('data-fil-vide', !messages.hasChildNodes());

/** Dit avant l'image suivante ; qui mesure la page dans le même tour le demande lui-même (`direSiVide`). */
export function suivreLeFil({ messages, demandes }) {
  const zone = messages.parentElement,
    dire = () => {
      direSiVide(messages);
      zone.toggleAttribute('data-demande', !demandes.hidden);
    },
    suivi = new MutationObserver(dire);
  suivi.observe(messages, { childList: true });
  suivi.observe(demandes, { attributes: true, attributeFilter: ['hidden'] });
  dire();
}
