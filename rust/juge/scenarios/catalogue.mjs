// Le catalogue des workflows, le registre des fichiers et les réglages du Studio (étape 5a) : ce qui se compare sans
// fichier de modèle (les refus, les réglages gardés). Le reste se vérifie par moodix-models et
// rust/outils/comparer-catalogue.mjs, au caractère près.
const workflow = changes => ({
  schemaVersion: 1,
  id: 'essai',
  name: 'Essai',
  description: '',
  enabled: true,
  pipeline: 'krea2',
  mediaType: 'image',
  components: {},
  parameters: {},
  loras: [],
  references: [],
  ...changes,
});

export default {
  nom: 'catalogue',
  preparation: 'vide',
  etapes: [
    { methode: 'POST', chemin: '/api/studio/preset', corps: { workflow: 'krea', preset: { seed: '42', format: '16:9', size: '1344x768', autre: 1 } } },
    { methode: 'POST', chemin: '/api/studio/preset', corps: { workflow: 'krea', preset: { length: 5, styles: [{ name: 'grain.safetensors' }] } } },
    { methode: 'POST', chemin: '/api/studio/preset', corps: { workflow: 'a b', preset: {} } },
    { methode: 'POST', chemin: '/api/studio/preset', corps: { workflow: 'krea', preset: { settings: { denoise: 0 } } } },
    { methode: 'POST', chemin: '/api/studio/preset', corps: { workflow: 'krea', preset: { styles: [{}, {}, {}, {}] } } },
    { methode: 'POST', chemin: '/api/generation/tokenizer', corps: { encoder: 'x', family: 'realesrgan_image' } },
    { methode: 'POST', chemin: '/api/generation/tokenizer', corps: { encoder: 'inconnu', family: 'krea2' } },
    { methode: 'POST', chemin: '/api/generation/assets', corps: { path: 'relatif.safetensors', kind: 'model', family: 'krea2' } },
    { methode: 'POST', chemin: '/api/generation/assets', corps: { path: '/absolu/x.safetensors', kind: 'model', family: 'inconnue' } },
    { methode: 'POST', chemin: '/api/generation/assets', corps: { path: '/absolu/x.safetensors', kind: 'model', family: 'krea2', autre: 1 } },
    { methode: 'POST', chemin: '/api/generation/workflows', corps: {} },
    { methode: 'POST', chemin: '/api/generation/workflows', corps: workflow({ pipeline: 'inconnue' }) },
    { methode: 'POST', chemin: '/api/generation/workflows', corps: workflow({ module: 'os' }) },
    { methode: 'POST', chemin: '/api/generation/workflows', corps: workflow({ parameters: { steps: { policy: 'fixed', value: 99 } } }) },
    { methode: 'POST', chemin: '/api/generation/workflows', corps: workflow({ loras: [{ id: 'a', asset: 'b', description: '', enabled: { policy: 'off' }, strength: { policy: 'fixed', value: 9 } }] }) },
  ],
};
