import { problem } from './engine.mjs';
import { MAX_IMPORT_BYTES, MAX_SAMPLE_BYTES, builtinVoice } from './voice.mjs';

/**
 * (0.6.720) Les adresses de la voix (lib/voice.mjs), gardées ici pour que server.mjs n'en ait que deux appels :
 * `voiceRequest` avant la lecture d'un corps JSON (ce qui se lit, et les sons envoyés tels quels), `voiceAction`
 * après (ce qui change quelque chose).
 *
 * - GET  /api/voice                      l'état : modèle, fichiers, voix intégrées, enregistrements gardés
 * - GET  /api/voice/samples/<id>         le son d'un enregistrement gardé (« Écouter »)
 * - POST /api/voice/samples?name=&consent=1   un enregistrement (WAV ou MP3, 5 à 60 s), le corps tel quel
 * - POST /api/voice/speak                { text, language, seed, voice, conversationId, project, keep, character }
 *                                        keep (par défaut) : la prise ; keep: false : le WAV seul
 * - POST /api/voice/import?conversationId=&project=&name=   (0.6.722) un WAV du Studio, gardé comme prise de son
 * - POST /api/voice/samples/remove       { id }
 * - POST /api/voice/download | cancel | settings
 */
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const HEAVY = 'Enregistrement trop lourd : 20 Mo au plus.';
async function bytesOf(req, limit, heavy = HEAVY) {
  if (Number(req.headers['content-length'] || 0) > limit) throw problem(heavy, 413);
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw problem(heavy, 413);
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

const sound = (res, bytes, mime) => {
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': bytes.length });
  res.end(bytes);
};

/** What is read, and a recording sent as it is. True when the request was this module's. */
export async function voiceRequest({ voice, path, req, res, url, send, busy = () => false, nameProject = () => {} }) {
  if (!path.startsWith('/api/voice')) return false;
  if (path === '/api/voice' && req.method === 'GET') {
    send(200, { ...(await voice.status()), samples: await voice.samples() });
    return true;
  }
  const heard = req.method === 'GET' && path.match(/^\/api\/voice\/samples\/([0-9a-f-]{36})$/);
  if (heard) {
    const { bytes, mime } = await voice.sampleSound(heard[1]);
    sound(res, bytes, mime);
    return true;
  }
  if (path === '/api/voice/samples' && req.method === 'POST') {
    if (busy()) throw problem('L’application est occupée.', 409);
    const bytes = await bytesOf(req, MAX_SAMPLE_BYTES);
    send(
      201,
      await voice.addSample(bytes, {
        name: url.searchParams.get('name') ?? '',
        consent: url.searchParams.get('consent') === '1',
      }),
    );
    return true;
  }
  // (0.6.722) A WAV of the computer put in the case « Réplique » of the Studio: a take of sound of its conversation.
  if (path === '/api/voice/import' && req.method === 'POST') {
    if (busy()) throw problem('L’application est occupée.', 409);
    const conversationId = url.searchParams.get('conversationId') ?? '';
    if (!ID.test(conversationId)) throw problem('Conversation du son invalide.', 400);
    const bytes = await bytesOf(req, MAX_IMPORT_BYTES, 'Son trop lourd : 50 Mo au plus.');
    if (url.searchParams.has('project')) nameProject(conversationId, url.searchParams.get('project'));
    send(201, { record: await voice.importSound(bytes, { conversationId, name: url.searchParams.get('name') ?? '' }) });
    return true;
  }
  return false;
}

/** (0.6.766) The language of a voice of the model (« Imogen_en-British_F_1 » : « en ») ; French otherwise. */
function spoken(voice) {
  const language = typeof voice?.builtin === 'string' ? builtinVoice(voice.builtin).language : '';
  return /^[a-z]{2}$/.test(language) ? language : 'fr';
}

/** What changes something, its body read as JSON. True when the request was this module's. */
export async function voiceAction({ voice, path, body, res, send, nameProject = () => {}, memberVoice = null }) {
  if (!path.startsWith('/api/voice/')) return false;
  if (path === '/api/voice/speak') {
    const keep = body.keep !== false;
    if (keep) {
      if (typeof body.conversationId !== 'string' || !ID.test(body.conversationId))
        throw problem('Conversation de la réplique invalide.', 400);
      if (body.project !== undefined) nameProject(body.conversationId, body.project);
    }
    let chosen = body.voice ?? null,
      character = typeof body.character === 'string' ? body.character : '';
    // (0.6.723) Said by a character of the Distribution (`member`): the voice kept in its sheet, and its name.
    if (body.member !== undefined) {
      const member = memberVoice ? await memberVoice(body.project, body.member) : null;
      if (!member) throw problem('Ce personnage n’est plus dans la distribution.', 404);
      chosen = member.voice ?? chosen;
      if (!chosen) throw problem(`${member.name} n’a pas de voix : choisissez-la dans sa fiche.`, 400);
      character = member.name;
    }
    const asked = {
      text: body.text,
      // (0.6.766) A voice of the model speaks its own language (Imogen, British English: « en »), unless the page asks
      // for one; a recording, or no voice (Gaspard), French as before. An English line said by Imogen was sent « fr »
      // (essais réels of 05/12).
      language: body.language ?? spoken(chosen),
      seed: body.seed,
      voice: chosen,
      keep,
      conversationId: body.conversationId,
      character,
    };
    const made = await voice.speak(asked);
    if (keep) send(200, { record: made });
    else {
      res.setHeader('X-Voice-Seconds', String(made.seconds));
      sound(res, made.bytes, 'audio/wav');
    }
    return true;
  }
  if (path === '/api/voice/samples/remove') {
    send(200, await voice.removeSample(body.id));
    return true;
  }
  if (path === '/api/voice/download') {
    send(202, await voice.download());
    return true;
  }
  if (path === '/api/voice/cancel') {
    voice.cancel();
    send(200, await voice.status());
    return true;
  }
  if (path === '/api/voice/settings') {
    send(200, await voice.save(body));
    return true;
  }
  return false;
}
