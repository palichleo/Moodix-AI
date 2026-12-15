// Ce que les faux moteurs partagent.

/**
 * Le faux moteur s'arrête quand son parent (le relais) disparaît : un serveur qui tue le relais (Windows ne tue
 * pas les enfants avec lui) ne laisse aucun faux moteur derrière lui.
 */
export function surveillerParent() {
  const parent = process.ppid;
  setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch (erreur) {
      if (erreur.code !== 'EPERM') process.exit(0);
    }
  }, 300).unref();
}
