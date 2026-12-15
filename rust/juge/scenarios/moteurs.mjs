// Les moteurs (étape 4) : le faux llama-server démarré par le serveur, prêt, rendu par le Studio, la mémoire
// libérée, arrêté ; ses réglages refusés puis écrits ; la dictée et la voix sans leurs modèles (leurs réglages, un
// son refusé, un enregistrement gardé avec l'accord de l'utilisateur, une réplique refusée faute de modèle).
// Repris de tests/smoke.mjs, tests/memory-free.mjs, tests/dictation.mjs, tests/voice.mjs (ce qui passe par HTTP).

/** Un WAV PCM 16 bits mono de `secondes` de silence, à `debit` échantillons par seconde. */
function wav(debit, secondes) {
  const donnees = Math.round(debit * secondes) * 2,
    octets = Buffer.alloc(44 + donnees);
  octets.write('RIFF', 0, 'latin1');
  octets.writeUInt32LE(36 + donnees, 4);
  octets.write('WAVEfmt ', 8, 'latin1');
  octets.writeUInt32LE(16, 16);
  octets.writeUInt16LE(1, 20);
  octets.writeUInt16LE(1, 22);
  octets.writeUInt32LE(debit, 24);
  octets.writeUInt32LE(debit * 2, 28);
  octets.writeUInt16LE(2, 32);
  octets.writeUInt16LE(16, 34);
  octets.write('data', 36, 'latin1');
  octets.writeUInt32LE(donnees, 40);
  return octets;
}
const son = { 'Content-Type': 'audio/wav' };

export default {
  nom: 'moteurs',
  preparation: 'moteurs',
  journaux: ['llama'],
  etapes: [
    { chemin: '/api/status' },
    // Les réglages du modèle de chat : refusés, puis écrits tels qu'ils étaient.
    { methode: 'POST', chemin: '/api/config', corps: {} },
    { methode: 'POST', chemin: '/api/config', corps: { enginePath: '', modelPath: '', projectorPath: '', contextSize: 512, gpuLayers: 0 } },
    ({ dossiers }) => ({
      nom: 'POST /api/config (écrits)',
      methode: 'POST',
      chemin: '/api/config',
      corps: {
        enginePath: dossiers.bin + (process.platform === 'win32' ? '\\llama-server.exe' : '/llama-server'),
        modelPath: dossiers.modeles + (process.platform === 'win32' ? '\\LLMs\\Juge\\juge-Q4_K_M.gguf' : '/LLMs/Juge/juge-Q4_K_M.gguf'),
        projectorPath: '',
        contextSize: 8192,
        gpuLayers: 0,
      },
    }),
    { methode: 'POST', chemin: '/api/start', corps: {} },
    // Deux démarrages : le second est refusé tant que le premier charge ou tourne.
    { methode: 'POST', chemin: '/api/start', corps: {} },
    { chemin: '/api/status', attendre: { jusqua: r => r?.state === 'ready', delai: 30000 } },
    // Un réglage changé pendant que le modèle tourne : refusé.
    { methode: 'POST', chemin: '/api/config', corps: { enginePath: '', modelPath: '', projectorPath: '', contextSize: 4096, gpuLayers: 0 } },
    // Un mode du Studio s'ouvre : le modèle quitte la carte.
    { methode: 'POST', chemin: '/api/studio/release', corps: {} },
    { methode: 'POST', chemin: '/api/studio/release', corps: {} },
    { methode: 'POST', chemin: '/api/start', corps: {} },
    { chemin: '/api/status', attendre: { jusqua: r => r?.state === 'ready', delai: 30000 } },
    // « Libérer la mémoire » : le modèle arrêté, la dictée et la voix rendues ; une seconde fois, rien de plus.
    { methode: 'POST', chemin: '/api/memory/free', corps: {} },
    { methode: 'POST', chemin: '/api/memory/free', corps: {} },
    { methode: 'POST', chemin: '/api/start', corps: {} },
    { chemin: '/api/status', attendre: { jusqua: r => r?.state === 'ready', delai: 30000 } },
    { methode: 'POST', chemin: '/api/stop', corps: {} },
    { chemin: '/api/status' },
    // Les réglages qui s'enregistrent d'eux-mêmes (/api/settings) : les consignes, la mémoire d'un LLM, des refus.
    { methode: 'POST', chemin: '/api/settings', corps: { instructions: 'Réponds en français.' } },
    { methode: 'POST', chemin: '/api/settings', corps: { instructions: 'x'.repeat(16001) } },
    { methode: 'POST', chemin: '/api/settings', corps: { llms: [] } },
    { methode: 'POST', chemin: '/api/settings', corps: { llms: { '../x': {} } } },
    {
      methode: 'POST',
      chemin: '/api/settings',
      corps: { llms: { ['a'.repeat(64)]: { contextSize: 4096, maxOutputTokens: 1024, gpuLayers: 20 } } },
    },
    { methode: 'POST', chemin: '/api/settings', corps: { config: { enginePath: '', modelPath: '', projectorPath: '', contextSize: 512 } } },
    // La dictée, sans son modèle.
    { chemin: '/api/dictation' },
    { methode: 'POST', chemin: '/api/dictation/settings', corps: { language: 'en', place: 'gpu', words: 'Moodix, Bobine' } },
    { methode: 'POST', chemin: '/api/dictation/settings', corps: { language: 'klingon', place: 'ailleurs' } },
    { methode: 'POST', chemin: '/api/dictation/warm', corps: {} },
    { methode: 'POST', chemin: '/api/dictation/transcribe', corps: Buffer.from('pas un son'), entetes: son },
    { methode: 'POST', chemin: '/api/dictation/transcribe', corps: wav(44100, 1), entetes: son },
    // Moins d'un tiers de seconde : rien n'a été dit, sans démarrer le moteur.
    { methode: 'POST', chemin: '/api/dictation/transcribe', corps: wav(16000, 0.2), entetes: son },
    // Un son à écrire, sans modèle : refusé en disant comment l'installer.
    { methode: 'POST', chemin: '/api/dictation/transcribe', corps: wav(16000, 1), entetes: son },
    { methode: 'POST', chemin: '/api/dictation/cancel', corps: {} },
    { methode: 'POST', chemin: '/api/dictation/remove', corps: {} },
    { chemin: '/api/dictation' },
    // La voix, sans son modèle.
    { chemin: '/api/voice' },
    { methode: 'POST', chemin: '/api/voice/settings', corps: { model: 'inconnu', folder: 'relatif' } },
    { methode: 'POST', chemin: '/api/voice/samples?name=Ma%20voix', corps: wav(16000, 6), entetes: son },
    { methode: 'POST', chemin: '/api/voice/samples?name=Trop%20court&consent=1', corps: wav(16000, 2), entetes: son },
    {
      methode: 'POST',
      chemin: '/api/voice/samples?name=%20Ma%20%20voix%20&consent=1',
      corps: wav(16000, 6),
      entetes: son,
      garder: { echantillon: r => r.id },
    },
    { chemin: '/api/voice' },
    { chemin: '/api/voice/samples/{{echantillon}}' },
    { chemin: '/api/voice/samples/00000000-0000-4000-8000-000000000000' },
    { methode: 'POST', chemin: '/api/voice/speak', corps: { text: '   ' } },
    { methode: 'POST', chemin: '/api/voice/speak', corps: { text: 'Bonjour', keep: false, language: 'xx' } },
    { methode: 'POST', chemin: '/api/voice/speak', corps: { text: 'Bonjour', keep: false, seed: -1 } },
    { methode: 'POST', chemin: '/api/voice/speak', corps: { text: 'Bonjour', conversationId: 'pas-un-id' } },
    { methode: 'POST', chemin: '/api/voice/speak', corps: { text: 'Bonjour', keep: false, voice: { builtin: 'Personne_fr_M_1' } } },
    { methode: 'POST', chemin: '/api/voice/speak', corps: { text: 'Bonjour', keep: false, voice: { builtin: 'Imogen_en-British_F_1' } } },
    { methode: 'POST', chemin: '/api/voice/import?conversationId=pas-un-id', corps: wav(16000, 1), entetes: son },
    { methode: 'POST', chemin: '/api/voice/cancel', corps: {} },
  ],
};
