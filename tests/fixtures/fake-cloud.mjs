import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

/**
 * (cloud-moteur) De faux services CLOUD qui imitent les réponses documentées d'OpenRouter et de Runware (lues le
 * 05/12/2026) : catalogue, envoi, suivi, fichier à récupérer, refus (crédit épuisé, vraie personne), panne, tâche
 * qui échoue. Aucun appel ne part vers un vrai service. Chaque requête est notée (`log`) pour vérifier ce qui part :
 * jamais une clé vers une autre adresse que celle du service.
 *
 * Le prompt décide du scénario : « CREDIT » (402), « PERSON » (vraie personne refusée), « BOOM » (panne à l'envoi),
 * « FAIL » (la tâche échoue chez le fournisseur), « HANG » (la connexion coupée après l'envoi), « SLOW » (aucune
 * réponse), « HTML » (une page à la place du fichier), « REJECT » (Runware : refus dans `errors`), « GONE » (la
 * création est faite, son fichier ne se récupère plus : 410 chez OpenRouter, 404 chez Runware).
 * `fake.delay` : le catalogue répond après tant de millisecondes ; `fake.catalog` (OpenRouter) : le catalogue servi,
 * à changer pendant un test.
 */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);
export const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt '), Buffer.alloc(24)]);

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};
const bytes = (res, mime, data, headers = {}) => {
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': data.length, ...headers });
  res.end(data);
};
const read = req =>
  new Promise(resolve => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text ? JSON.parse(text) : null);
      } catch {
        resolve(text);
      }
    });
  });

async function listen(handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    close: () => {
      server.closeAllConnections();
      return new Promise(resolve => server.close(resolve));
    },
  };
}

/** Un faux OpenRouter : `/api/v1/...` avec la clé `sk-or-test`. `polls` : relectures « en cours » avant la fin. */
export async function fakeOpenRouter({ polls = 1 } = {}) {
  const catalog = JSON.parse(readFileSync(new URL('./cloud-openrouter-catalog.json', import.meta.url), 'utf8'));
  const log = [],
    jobs = new Map(),
    state = { delay: 0 };
  let origin = '';
  const handler = async (req, res) => {
    const url = new URL(req.url, origin),
      path = url.pathname,
      body = req.method === 'POST' ? await read(req) : null,
      authorized = req.headers.authorization === 'Bearer sk-or-test';
    log.push({ method: req.method, path, auth: req.headers.authorization ?? null, body, headers: req.headers });
    if (state.delay && path.endsWith('/models')) await new Promise(resolve => setTimeout(resolve, state.delay));
    if (path === '/api/v1/videos/models') return json(res, 200, catalog.videos);
    if (path === '/api/v1/images/models') return json(res, 200, catalog.images);
    const endpoints = /^\/api\/v1\/images\/models\/(.+)\/endpoints$/.exec(path);
    if (endpoints) {
      const found = catalog.endpoints[endpoints[1]];
      return found ? json(res, 200, found) : json(res, 404, {});
    }
    if (path === '/api/v1/models') return json(res, 200, catalog.models);
    if (!authorized) return json(res, 401, { error: { code: 401, message: 'No auth credentials found' } });
    const prompt = String(body?.prompt ?? body?.input ?? '');
    if (req.method === 'POST' && /CREDIT/.test(prompt))
      return json(res, 402, { error: { code: 402, message: 'Insufficient credits' } });
    if (req.method === 'POST' && /PERSON/.test(prompt))
      return json(res, 400, { error: { code: 400, message: 'Input image may contain real person' } });
    if (req.method === 'POST' && /BOOM/.test(prompt))
      return json(res, 502, { error: { code: 502, message: 'Bad gateway' } });
    if (req.method === 'POST' && /HANG/.test(prompt)) return req.socket.destroy();
    if (req.method === 'POST' && /SLOW/.test(prompt)) return;
    if (req.method === 'POST' && path === '/api/v1/videos') {
      const id = `gen-vid-${jobs.size + 1}`;
      jobs.set(id, { polls: 0, fail: /FAIL/.test(prompt), html: /HTML/.test(prompt), gone: /GONE/.test(prompt) });
      return json(res, 202, { id, polling_url: `${origin}/api/v1/videos/${id}`, status: 'pending' });
    }
    const content = /^\/api\/v1\/videos\/([^/]+)\/content$/.exec(path);
    if (content && jobs.get(content[1])?.gone) return json(res, 410, { error: { code: 410, message: 'Gone' } });
    if (content)
      return jobs.get(content[1])?.html
        ? bytes(res, 'text/html', Buffer.from('<html>oops</html>'))
        : bytes(res, 'video/mp4', MP4);
    const poll = /^\/api\/v1\/videos\/([^/]+)$/.exec(path);
    if (poll) {
      const job = jobs.get(poll[1]);
      if (!job) return json(res, 404, { error: { code: 404, message: 'Not found' } });
      job.polls++;
      if (job.polls <= polls)
        return json(res, 200, { id: poll[1], status: 'in_progress', status_detail: 'generating', progress: 40 });
      if (job.fail)
        return json(res, 200, { id: poll[1], status: 'failed', error: 'Content blocked by provider moderation' });
      return json(res, 200, {
        id: poll[1],
        status: 'completed',
        unsigned_urls: [`${origin}/api/v1/videos/${poll[1]}/content?index=0`],
        usage: { cost: 0.37 },
      });
    }
    if (req.method === 'POST' && path === '/api/v1/images')
      return json(res, 200, {
        created: 1,
        data: [{ b64_json: PNG.toString('base64'), media_type: 'image/png' }],
        usage: { cost: 0.028 },
      });
    if (req.method === 'POST' && path === '/api/v1/audio/speech')
      return bytes(res, 'audio/wav', WAV, { 'X-Generation-Id': 'gen-audio-1' });
    if (path === '/api/v1/key')
      return json(res, 200, {
        data: {
          limit: null,
          limit_remaining: null,
          usage: 1.2,
          usage_daily: 0.4,
          usage_weekly: 0.9,
          usage_monthly: 1.2,
        },
      });
    return json(res, 404, { error: { code: 404, message: 'Unknown' } });
  };
  const server = await listen(handler);
  origin = server.origin;
  return Object.assign(state, { ...server, base: `${origin}/api/v1`, log, jobs, catalog });
}

/** Un faux Runware : `/v1` (tâches, clé `rw-test`), `/docs/models/...` (catalogue public), `/files/...` (sorties). */
export async function fakeRunware({ polls = 1 } = {}) {
  const catalog = JSON.parse(readFileSync(new URL('./cloud-runware-catalog.json', import.meta.url), 'utf8'));
  const log = [],
    tasks = new Map();
  let origin = '';
  const handler = async (req, res) => {
    const url = new URL(req.url, origin),
      path = url.pathname,
      body = req.method === 'POST' ? await read(req) : null;
    log.push({ method: req.method, path, auth: req.headers.authorization ?? null, body });
    if (path === '/docs/models/index.json') return json(res, 200, catalog.index);
    const schema = /^\/docs\/models\/([^/]+)\/schema\.json$/.exec(path);
    if (schema) return catalog.schemas[schema[1]] ? json(res, 200, catalog.schemas[schema[1]]) : json(res, 404, {});
    if (path === '/files/gone.mp4') return json(res, 404, {});
    if (path.startsWith('/files/'))
      return path.endsWith('.mp4') ? bytes(res, 'video/mp4', MP4) : bytes(res, 'image/png', PNG);
    if (path !== '/v1' || req.method !== 'POST') return json(res, 404, {});
    if (req.headers.authorization !== 'Bearer rw-test')
      return json(res, 401, { errors: [{ code: 'invalidApiKey', message: 'Invalid API key' }] });
    const answers = [];
    for (const task of Array.isArray(body) ? body : []) {
      const prompt = String(task.positivePrompt ?? '');
      if (/CREDIT/.test(prompt))
        return json(res, 402, { errors: [{ code: 'insufficientCredits', message: 'Insufficient' }] });
      if (task.taskType === 'videoInference') {
        if (/REFUSE/.test(prompt))
          return json(res, 200, {
            data: [],
            errors: [{ taskUUID: task.taskUUID, code: 'invalidPrompt', message: 'Refused' }],
          });
        tasks.set(task.taskUUID, {
          polls: 0,
          fail: /FAIL/.test(prompt),
          reject: /REJECT/.test(prompt),
          gone: /GONE/.test(prompt),
        });
        answers.push({ taskType: 'videoInference', taskUUID: task.taskUUID, status: 'processing' });
      } else if (task.taskType === 'getResponse') {
        const kept = tasks.get(task.taskUUID);
        kept.polls++;
        if (kept.polls <= polls)
          answers.push({ taskType: 'videoInference', taskUUID: task.taskUUID, status: 'processing' });
        // Ce que dit la documentation (Task Polling) : une tâche ratée revient dans `errors`, pas dans `data`.
        else if (kept.reject)
          return json(res, 200, {
            data: [],
            errors: [{ taskUUID: task.taskUUID, code: 'contentModeration', message: 'Blocked by moderation' }],
          });
        else if (kept.fail)
          answers.push({
            taskUUID: task.taskUUID,
            status: 'error',
            error: { code: 'failed', message: 'Provider failed' },
          });
        else
          answers.push({
            taskType: 'videoInference',
            taskUUID: task.taskUUID,
            status: 'success',
            videoUUID: '00000000-0000-4000-8000-000000000000',
            videoURL: `${origin}/files/${kept.gone ? 'gone' : 'video'}.mp4`,
            cost: 0.41,
          });
      } else if (task.taskType === 'imageInference')
        answers.push({
          taskType: 'imageInference',
          taskUUID: task.taskUUID,
          imageUUID: '00000000-0000-4000-8000-000000000001',
          imageBase64Data: PNG.toString('base64'),
          cost: 0.02,
        });
    }
    return json(res, 200, { data: answers });
  };
  const server = await listen(handler);
  origin = server.origin;
  return { ...server, base: `${origin}/v1`, catalogBase: `${origin}/docs/models`, log, tasks };
}
