function pause(signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 500);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

/**
 * (0.6.774, relecture de l'interface, N) What a message needs before it goes, said where it is set: `null` when it can
 * go (a remote model, or a local one with its file and its engine), else `{ said, tab }`. The LLM chosen, its engine
 * missing (an installation of llama.cpp that did not end): Application, where it is installed. It said « Choisissez
 * votre LLM » and opened Moodix AI, where all was done already.
 */
export function beforeSending(config = {}, status = null) {
  if (status?.remote || (config.enginePath && config.modelPath)) return null;
  if (config.modelPath)
    return {
      said: 'Le moteur llama.cpp manque : installez-le dans Paramètres › Application, Ordinateur et moteurs.',
      tab: 'application',
    };
  return { said: 'Choisissez votre LLM dans Paramètres › Moodix AI avant le premier envoi.', tab: 'ai' };
}

export async function waitForModel(api, signal, onStatus) {
  const read = async (route, body) => {
    signal.throwIfAborted();
    return (await api(route, body, { signal })).json();
  };
  let status = await read('status');
  // A model on its way out (the Studio frees the GPU) is waited out, then started again.
  while (status.state === 'stopping') {
    await pause(signal);
    status = await read('status');
  }
  if (['stopped', 'error'].includes(status.state)) {
    try {
      status = await read('start', {});
    } catch (error) {
      if (error.status !== 409) throw error;
      status = await read('status');
      if (!['loading', 'ready'].includes(status.state)) throw error;
    }
  }
  while (status.state === 'loading') {
    onStatus(status);
    await pause(signal);
    status = await read('status');
  }
  signal.throwIfAborted();
  onStatus(status);
  if (status.state !== 'ready')
    throw new Error(status.error || 'Le démarrage du modèle a été interrompu. Votre message a été conservé.');
  return status;
}
