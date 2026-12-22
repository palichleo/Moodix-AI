/**
 * Le volume d'une vidéo ou d'un son, jusqu'à 200 % comme dans la bobine. Un lecteur s'arrête à 100 : au-delà, il passe par
 * un gain de l'audio de la page. Sans lui, il reste à 100.
 */
export function volumes() {
  const gains = new Map();
  let audio = null;
  function brancher(lecteur) {
    const Contexte = globalThis.AudioContext;
    if (!Contexte) return null;
    try {
      audio ??= new Contexte();
      const gain = audio.createGain();
      audio.createMediaElementSource(lecteur).connect(gain);
      gain.connect(audio.destination);
      return gain;
    } catch {
      return null;
    }
  }
  return {
    regler(lecteur, volume) {
      if (volume > 1 && !gains.has(lecteur)) gains.set(lecteur, brancher(lecteur));
      const gain = gains.get(lecteur);
      lecteur.volume = gain ? 1 : Math.min(1, volume);
      if (gain) gain.gain.value = volume;
    },
    /** Le film ne joue plus : l'audio de la page se repose. */
    reposer: () => void audio?.suspend().catch(() => {}),
    reprendre: () => void audio?.resume().catch(() => {}),
    fermer() {
      void audio?.close().catch(() => {});
      audio = null;
      gains.clear();
    },
  };
}
