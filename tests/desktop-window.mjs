import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// (0.6.588) The window of Moodix (desktop/src/main.rs): one window only, and the cross that closes Moodix but while a
// creation goes on. What the window does is only seen in the real window; here, what it is written to do.
const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('(0.6.588) one window of Moodix: decided before anything else, the one running brought back, never a second server', async () => {
  const main = await read('desktop/src/main.rs'),
    cargo = await read('desktop/Cargo.toml');
  // Before Tauri is built: a Moodix.exe launched again starts nothing, neither a window nor a server.
  const claimed = main.indexOf('let lock = match claim(port) {'),
    built = main.indexOf('let app = tauri::Builder::default()');
  assert.ok(claimed > 0 && claimed < built, 'claimed before the window is built');
  assert.match(main, /\n {8}Lock::Shown => return,\n {8}Lock::Held\(listener\) => Some\(listener\),\n {8}Lock::Without => None,\n/);
  // A port of this computer only, beside the server's; a window closing is waited for, one starting answers once its
  // window exists; a port held by another program, or refused, does not stop Moodix from starting.
  assert.match(main, /SocketAddr::from\(\(\[127, 0, 0, 1\], port\.wrapping_sub\(1\)\)\)/);
  assert.match(main, /Err\(error\) if error\.kind\(\) != std::io::ErrorKind::AddrInUse => return Lock::Without,/);
  assert.match(main, /Some\(OPENED\) => return Lock::Shown,\n[^\n]*\n {12}Some\(CLOSING\) \| None => \{\}\n {12}Some\(_\) => return Lock::Without,/);
  assert.match(main, /const CLAIM_WITHIN: Duration = Duration::from_secs\(30\);/);
  assert.match(main, /if !quitting \{\n {12}reopen\(&handle\);\n {8}\}/);
  // Answered from the window built on, while the server still starts too.
  assert.match(main, /\.build\(\)\?;\n[^\n]*\n {12}if let Some\(listener\) = lock \{\n {16}let handle = app\.handle\(\)\.clone\(\);\n {16}std::thread::spawn\(move \|\| answer\(listener, handle\)\);/);
  // Nothing more compiled in for it: the library of Rust alone (Moodix.exe under 8 MiB).
  assert.match(cargo, /\[dependencies\]\n(?:#[^\n]*\n)*tauri = \{ version = "2", features = \["unstable", "tray-icon"\] \}\nserde_json = "1"\n\n/);
  assert.doesNotMatch(cargo, /single-instance/);
});

test('(0.6.588) the cross: Moodix stops, but while a creation is made or waits for its turn, then at its end', async () => {
  const main = await read('desktop/src/main.rs'),
    notice = await read('desktop/dist/notice.html');
  assert.match(main, /WindowEvent::CloseRequested \{ api, \.\. \} => \{\n {20}api\.prevent_close\(\);\n {20}let handle = follow\.app_handle\(\)\.clone\(\);\n {20}std::thread::spawn\(move \|\| close\(handle\)\);/);
  assert.doesNotMatch(main, /put_away/);
  // What « a creation » is: the take of the server until the card is given back, or what the page has to make.
  assert.match(main, /matches!\(job\["state"\]\.as_str\(\), Some\("done" \| "error" \| "cancelled"\)\)/);
  assert.match(main, /status\["toolJob"\]\.is_object\(\) && !over\(&status\["toolJob"\]\)/);
  assert.match(main, /eval_with_callback\("Boolean\(window\.moodixCreations\?\.\(\)\)"/);
  // Nothing made: stopped as by « Fermer Moodix »; made: said, then said ended, then stopped.
  assert.match(main, /if !made && quiet >= IDLE \{\n {12}return leave\(&handle\);/);
  assert.match(main, /Some\(\(true, at\)\) if at\.elapsed\(\) >= NOTICE_FOR => return leave\(&handle\),/);
  assert.match(main, /"quit" => finish\(handle\),/);
  assert.match(main, /fn finish\(handle: &AppHandle\) \{\n {4}handle\.state::<Server>\(\)\.quitting\.store\(true, Ordering::SeqCst\);\n {4}handle\.exit\(0\);/);
  // Reopened meanwhile (the icon, the small window, Moodix.exe again): it no longer closes.
  assert.match(main, /server\.hidden\.load\(Ordering::SeqCst\) && server\.closes\.load\(Ordering::SeqCst\) == turn/);
  // The small window says the one or the other.
  assert.match(main, /builder = builder\.initialization_script\(NOTICE_END\);/);
  assert.match(main, /const NOTICE_END: &str = "window\.moodixFin = true;";/);
  assert.match(notice, /<div id="reste">\n {4}<p class="titre">Moodix reste ouvert<\/p>\n {4}<p class="suite">Création en cours · il se fermera après<\/p>/);
  assert.match(notice, /<div id="fin" hidden>\n {4}<p class="titre">Création terminée<\/p>\n {4}<p class="suite">Moodix se ferme · un clic pour le garder<\/p>/);
  assert.match(notice, /if \(window\.moodixFin\) \{/);
});

test('(0.6.588) what the page says a creation is: a take, the queue of the Studio, the Bobine; never an answer of the chat', async () => {
  const app = await read('public/app.js'),
    montage = await read('public/montage.mjs');
  const source = app.match(/\nglobalThis\.moodixCreations = (\(\) => \{\n[^]*?\n\});\n/)?.[1];
  assert.ok(source, 'moodixCreations in app.js');
  const creating = state => runInNewContext(`(${source})`, { state })();
  const job = fields => ({ status: { toolJob: { state: 'generating', ...fields } } });
  // Nothing, or Moodix answering in the chat: Moodix may close.
  assert.equal(creating({}), false);
  assert.equal(creating({ work: { kind: 'turn' }, status: { toolJob: null } }), false);
  // A take being made, of the Chat, of the Studio, or followed again.
  assert.equal(creating(job({})), true);
  assert.equal(creating(job({ state: 'restarting' })), true);
  assert.equal(creating({ work: { kind: 'studio' } }), true);
  assert.equal(creating({ work: { kind: 'follow' } }), true);
  // Its end: done, failed, or the card not confirmed free (nothing to wait for: closing gives it back).
  for (const state of ['done', 'error', 'cancelled']) assert.equal(creating(job({ state })), false);
  assert.equal(creating(job({ blocked: true })), false);
  // The queue of the Studio, between two of its requests too; paused, it waits for the user.
  assert.equal(creating({ studio: { queueHolds: () => true } }), true);
  assert.equal(creating({ studio: { queueHolds: () => false, bobine: () => ({ creating: () => false }) } }), false);
  // The Bobine.
  assert.equal(creating({ studio: { queueHolds: () => false, bobine: () => ({ creating: () => true }) } }), true);
  assert.match(montage, /\n {4}creating: \(\) => Boolean\(making \|\| exporting \|\| filling\?\.stage === 'running'\),\n/);
});
