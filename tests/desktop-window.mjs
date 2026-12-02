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

test('(0.6.592) the frame of the window has the colour of the room, its first from the room saved', async () => {
  const main = await read('desktop/src/main.rs'),
    css = await read('public/moodix.css'),
    bar = await read('desktop/dist/bar.html'),
    splash = await read('desktop/dist/index.html');
  // The table of main.rs is the --room-bg of each room of the sheet.
  const sheet = {};
  sheet.salle = css.match(/:root:not\(\[data-theme='light'\]\) \{[^}]*--room-bg: (#[0-9a-f]{6});/)[1];
  for (const [, room, value] of css.matchAll(
    /:root\[data-room='(\w+)'\]:not\(\[data-theme='light'\]\) \{[^}]*?--room-bg: (#[0-9a-f]{6});/g,
  ))
    sheet[room] = value;
  const table = {};
  for (const [, room, r, g, b] of main.matchAll(/\("(\w+)", Color\(0x(\w\w), 0x(\w\w), 0x(\w\w), 255\)\)/g))
    table[room] = '#' + r + g + b;
  assert.deepEqual(Object.keys(table), ['salle', 'ecran', 'nuit', 'velours', 'tirage', 'lavande']);
  assert.deepEqual(table, sheet);
  // No colour of its own any more: the window, its three views, the bar and the splash start in the room saved.
  assert.doesNotMatch(main + bar + splash + css, /#070609|Color\(7, 6, 9, 255\)/);
  assert.match(main, /let fond = saved_room\(\);/);
  assert.equal(main.match(/\.background_color\(fond\)/g).length, 4);
  assert.equal(main.match(/\.initialization_script\(&start\)/g).length, 2);
  for (const page of [bar, splash])
    assert.match(page, /if \(window\.moodixFondDepart\) window\.moodixFond\(window\.moodixFondDepart\);/);
  // Around the page: the frame in the colour of the room, a very light edge.
  assert.match(css, /0 0 0 10px var\(--room-bg\),\n {4}inset 0 0 0 1px rgba\(238, 232, 222, 0\.06\);/);
  assert.match(splash, /box-shadow: 0 0 0 10px var\(--fond\), inset 0 0 0 1px rgba\(238, 232, 222, \.06\);/);
});

test('(0.6.592) the page says it is ready with the colour of its room, at each room; « Fermer l’application » closes the window', async () => {
  const main = await read('desktop/src/main.rs'),
    app = await read('public/app.js');
  const watch = main.match(/const WATCH: &str = r#"([^]*?)"#;/)[1];
  // A page of Moodix, its attributes watched as the real one.
  const observers = [];
  const root = { dataset: {}, style: { room: '#0c0b0e' } };
  const document = { documentElement: root, title: 'Moodix' };
  const window = {};
  runInNewContext(watch, {
    location: { hostname: '127.0.0.1' },
    document,
    window,
    addEventListener() {},
    getComputedStyle: element => ({ getPropertyValue: name => (name === '--room-bg' ? ' ' + element.style.room : '') }),
    MutationObserver: class {
      constructor(look) {
        this.look = look;
        observers.push(this);
      }
      observe(target, options) {
        assert.deepEqual([...options.attributeFilter], ['data-ready', 'data-room']);
      }
    },
  });
  const change = () => observers.forEach(observer => observer.look());
  assert.equal(document.title, 'Moodix', 'nothing said before it is ready');
  root.dataset.ready = 'true';
  change();
  assert.equal(document.title, 'Moodix · prêt · #0c0b0e');
  root.style.room = '#110f18';
  change();
  assert.equal(document.title, 'Moodix · prêt · #110f18');
  window.moodixFermer();
  root.style.room = '#16151a';
  change();
  assert.equal(document.title, 'Moodix · fermé', 'once stopped, nothing more');
  // The window: ready, then its colour; stopped, it goes.
  assert.match(main, /const READY: &str = "Moodix · prêt";/);
  assert.match(main, /const CLOSED: &str = "Moodix · fermé";/);
  assert.match(main, /if title == CLOSED \{\n[^]*?return finish\(handle\);\n {24}\}/);
  assert.match(main, /let Some\(rest\) = title\.strip_prefix\(READY\) else \{ return \};\n {24}reveal\(handle\);/);
  assert.match(main, /rest\.strip_prefix\(" · "\)\.and_then\(parse_css\)/);
  assert.match(
    app,
    /if \(typeof globalThis\.moodixFermer === 'function'\) globalThis\.moodixFermer\(\);\n {4}else notice\('Application arrêtée\. Vous pouvez fermer cet onglet\.'\);/,
  );
});

test('(0.6.592) the buttons of the bar drawn as those of Windows: 10 px, a stroke of 1 px on the pixels', async () => {
  const bar = await read('desktop/dist/bar.html');
  assert.match(
    bar,
    /\.barre-bouton svg \{ width: 10px; height: 10px; overflow: visible; fill: none; stroke: currentColor; stroke-width: 1;\n {4}stroke-linecap: butt;/,
  );
  assert.match(bar, /\.barre-bouton svg\.is-droit \{ shape-rendering: crispEdges; \}/);
  assert.equal(bar.match(/viewBox="0 0 10 10"/g).length, 4);
  assert.match(bar, /d="M0 5\.5h10"/);
  assert.match(bar, /x="\.5" y="\.5" width="9" height="9" rx="1"/);
  assert.match(bar, /x="\.5" y="2\.5" width="7" height="7" rx="1"\/>/);
  // The square behind of Restaurer half a pixel in: its right and bottom edges on the pixels, not astride two.
  assert.match(bar, /d="M2\.5 2\.5V2A1\.5 1\.5 0 0 1 4 \.5H8A1\.5 1\.5 0 0 1 9\.5 2V6A1\.5 1\.5 0 0 1 8 7\.5"/);
  assert.match(bar, /d="M\.5 \.5l9 9M9\.5 \.5l-9 9"/);
  assert.equal(bar.match(/vector-effect="non-scaling-stroke"/g).length, 6);
  // At rest grey, hovered ivory; the whole button filled, square, never red.
  assert.match(bar, /--hover: rgba\(238, 232, 222, 0\.08\)/);
  assert.match(bar, /\.barre-bouton\.is-fermer:hover \{ background: rgba\(238, 232, 222, 0\.14\); \}/);
  assert.doesNotMatch(bar, /#ffffff|#e81123|\bred\b/i);
});

test('(0.6.592) the icons drawn again on the pixels of the screen at each scale of Windows; the frame of 5 px', async () => {
  const bar = await read('desktop/dist/bar.html'),
    main = await read('desktop/src/main.rs');
  const source = bar.match(/\n {2}function icones\(\) \{\n[^]*?\n {2}\}\n/)[0];
  const draw = scale => {
    const svgs = ['reduire', 'icone-agrandir', 'icone-restaurer', 'fermer'].map(name => ({
      name,
      attributes: {},
      style: {},
      classList: { contains: value => value === name },
      setAttribute(key, value) {
        this.attributes[key] = value;
      },
      closest: () => ({ id: name, getBoundingClientRect: () => ({ left: 1134.3, top: 0, width: 46, height: 40 }) }),
    }));
    const set = {};
    runInNewContext('let echelle;' + source + 'icones();', {
      devicePixelRatio: scale,
      document: {
        documentElement: { style: { setProperty: (key, value) => (set[key] = value) } },
        querySelectorAll: () => svgs,
      },
      matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }),
    });
    return { set, svgs };
  };
  // At 100 %, the drawing of the maquette.
  const at100 = draw(1);
  assert.equal(at100.set['--icone'], '10px');
  assert.deepEqual(
    at100.svgs.map(svg => svg.innerHTML),
    [
      '<path d="M0 5.5h10"/>',
      '<rect x="0.5" y="0.5" width="9" height="9" rx="1"/>',
      '<rect x="0.5" y="2.5" width="7" height="7" rx="1"/><path d="M2.5 2.5V2A1.5 1.5 0 0 1 4 0.5H8A1.5 1.5 0 0 1 9.5 2' +
        'V6A1.5 1.5 0 0 1 8 7.5"/>',
      '<path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5"/>',
    ],
  );
  // At 125 % and 150 %: 13 and 15 pixels of the screen, a stroke of one. Never moved: the browser puts each icon on a
  // whole pixel already, and half a pixel more set its lines astride two (measured in the window, 2/12).
  for (const [scale, side] of [
    [1.25, 13],
    [1.5, 15],
  ]) {
    const { set, svgs } = draw(scale);
    assert.equal(set['--icone'], side / scale + 'px');
    for (const svg of svgs) {
      assert.equal(svg.attributes.viewBox, `0 0 ${side} ${side}`);
      assert.equal(svg.style.strokeWidth, 1);
      assert.equal(svg.style.transform, undefined);
    }
    assert.equal(svgs[0].innerHTML, `<path d="M0 ${Math.floor(side / 2) + 0.5}h${side}"/>`);
  }
  assert.equal(draw(2).svgs[3].style.strokeWidth, 2);
  // The frame: 5 px on the left, on the right and at the bottom, where the edge is caught.
  assert.match(main, /\nconst EDGE: f64 = 5\.0;\n/);
  assert.match(bar, /\.bord\.is-gauche, \.bord\.is-droite \{ top: 40px; bottom: 0; width: 5px; cursor: ew-resize; \}/);
  assert.match(bar, /\.bord\.is-bas \{ left: 0; right: 0; bottom: 0; height: 5px; cursor: ns-resize; \}/);
});
