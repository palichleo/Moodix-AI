/** Étape 9, les Paramètres : chaque page, dans la situation de la maquette. */

const ouvrir = async (a, onglet) => {
  await a.clic('#settings-open');
  await a.attendre(`document.getElementById('settings').open`);
  if (onglet) await a.clic(`#settings-tab-${onglet}`);
  await a.pause(900);
};

export default {
  'p-axolithe': a => ouvrir(a, 'ai'),
  'p-creation': a => ouvrir(a, 'workflows'),
  'p-cloud': a => ouvrir(a, 'cloud'),
  'p-interface': a => ouvrir(a, 'interface'),
  'p-application': a => ouvrir(a, 'application'),
};
