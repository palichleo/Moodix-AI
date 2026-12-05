// Moteur de voix de test : il répond comme llama-server à /health et à /v1/audio/speech (un WAV de silence dont la
// durée suit le texte), sans modèle. Il écrit sur sa sortie ce qu'il a reçu, que les tests lisent dans les journaux.
import http from 'node:http';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.error('version: 1 (fake)\nbuilt with node');
  process.exit(0);
}
const arg = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
if (!args.includes('--offline') || arg('--host') !== '127.0.0.1') process.exit(2);
// A card that refuses the model (FAKE_REFUSE): what llama.cpp says then, and it stops.
if (process.env.FAKE_REFUSE && Number(arg('--n-gpu-layers')) > 0) {
  console.error('0.01.002.003 E llama_model_load: error loading model: cudaMalloc failed: out of memory');
  process.exit(1);
}
const key = arg('--api-key');
console.log(
  'Lancé : ' +
    JSON.stringify({
      command: process.env.FAKE_COMMAND,
      layers: arg('--n-gpu-layers'),
      context: arg('--ctx-size'),
      model: arg('-m'),
      projector: arg('--mmproj'),
    }),
);
/** A WAV of 44.1 kHz, mono, 16 bits: a tenth of a second a character said. */
function wav(seconds) {
  const rate = 44100,
    data = Math.round(seconds * rate) * 2,
    bytes = Buffer.alloc(44 + data);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(36 + data, 4);
  bytes.write('WAVEfmt ', 8, 'latin1');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'latin1');
  bytes.writeUInt32LE(data, 40);
  return bytes;
}
const server = http.createServer(async (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"status":"ok"}');
  }
  if (req.headers.authorization !== `Bearer ${key}`) {
    res.writeHead(401);
    return res.end();
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (req.url !== '/v1/audio/speech') {
    res.writeHead(404);
    return res.end();
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  console.log(
    'Reçu : ' +
      JSON.stringify({
        ...body,
        speaker_ref_b64: body.speaker_ref_b64 ? `${body.speaker_ref_b64.length} caractères` : undefined,
      }),
  );
  setTimeout(() => {
    if (res.destroyed) return;
    if (process.env.FAKE_FAIL) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end('{"error":"failed"}');
    }
    const bytes = wav(String(body.input).length / 10);
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': bytes.length });
    res.end(bytes);
  }, Number(process.env.FAKE_DELAY || 0));
});
setTimeout(() => server.listen(Number(arg('--port')), '127.0.0.1'), Number(process.env.FAKE_LOAD || 0));
