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
    built = main.indexOf('tauri::Builder::default()');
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
  assert.match(main, /let \(salle, fond\) = saved_room\(\);/);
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
  // The window: the words after « Moodix · »; ready, then its colour; stopped, it goes.
  assert.match(main, /const READY: &str = "prêt";/);
  assert.match(main, /const CLOSED: &str = "Moodix · fermé";/);
  assert.match(main, /if title == CLOSED \{\n[^]*?return finish\(handle\);\n {24}\}/);
  assert.match(
    main,
    /let Some\(rest\) = title\.strip_prefix\("Moodix · "\) else \{ return \};\n {24}let words: Vec<&str> = rest\.split\(" · "\)\.collect\(\);/,
  );
  assert.match(main, /let Some\(at\) = words\.iter\(\)\.position\(\|word\| \*word == READY\) else \{ return \};[^]*?\n {24}reveal\(handle\);\n {24}note\(handle\);/);
  assert.match(main, /words\.get\(at \+ 1\)\.and_then\(\|word\| parse_css\(word\)\)/);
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

// (0.6.601) The start of Moodix (desktop/dist/scene.js, plan of 4/12): one scene, on one clock, in the screen of launch
// and then in the page, which takes over unseen (the relay); the Éclipse joins the bar.
test('(0.6.601) the launcher before the window; the scene in the page from its creation; an early failure said again', async () => {
  const main = await read('desktop/src/main.rs');
  // The launcher first: it waited for the window and its three views (1.2 s on his computer, 4/12).
  const claimed = main.indexOf('let lock = match claim(port) {'),
    probed = main.indexOf('let running = listening(port);'),
    launched = main.indexOf('Some(at) => match launch(port, at) {'),
    built = main.indexOf('tauri::Builder::default()');
  assert.ok(claimed > 0 && claimed < probed && probed < launched && launched < built, 'le lanceur avant la fenêtre');
  assert.match(main, /const PROBE: Duration = Duration::from_millis\(150\);/);
  assert.match(main, /TcpStream::connect_timeout\(&SocketAddr::from\(\(\[127, 0, 0, 1\], port\)\), PROBE\)\.is_ok\(\)/);
  // Something listens but does not answer as Moodix: the launcher started as before, which says what holds the port.
  assert.match(main, /if running && token\(port\)\.is_none\(\) \{/);
  assert.match(main, /const POLL: Duration = Duration::from_millis\(100\);/);
  // Asked only once it listens: a connection to a port nobody holds is tried again by Windows for half a second.
  assert.match(main, /while !\(listening\(port\) && token\(port\)\.is_some\(\)\) \{[^]*?std::thread::sleep\(POLL\);/);
  // Without a window, the launcher started before it does not stay alone.
  assert.match(main, /Err\(error\) => \{\n[^\n]*\n {12}if let Some\(mut started\) = child\.lock\(\)\.unwrap\(\)\.take\(\) \{\n {16}let _ = started\.kill\(\);/);
  // The scene: one file, read by the screen of launch and the bar, and set in the page before anything of it.
  assert.match(main, /const SCENE: &str = include_str!\("\.\.\/dist\/scene\.js"\);/);
  assert.match(main, /\.initialization_script\(WATCH\)\n {20}\.initialization_script\(FRAMED\)\n {20}\.initialization_script\(&scene\)/);
  assert.match(main, /let scene = format!\("\{SCENE\}\\n;window\.moodixScene\?\.dansLaPage\(\{options\}\);"\);/);
  assert.match(main, /let start = format!\("window\.moodixFondDepart = '\{\}';\\nwindow\.moodixDepart = \{options\};", css\(fond\)\);/);
  for (const key of ['depart', 'sorte', 'historique', 'fond', 'salle', 'bord', 'barre', 'cible'])
    assert.match(main, new RegExp(`\n {16}"${key}": `), key);
  // A failure, even before the screen of launch is there (Node.js missing, Moodix.exe moved): said in safe JavaScript,
  // kept, and said again once it is loaded; the icon of the bar back, no flight will come.
  assert.match(main, /format!\("window\.moodixEchec\?\.\(\{\}\)", serde_json::to_string\(reason\)/);
  assert.match(main, /\.on_page_load\(\|view, payload\| \{[^]*?if let Some\(script\) = failure \{\n {32}let _ = view\.eval\(&script\);/);
  assert.match(main, /window\.moodixEtape\?\.\('serveur', \{ms\}\)/);
  assert.match(main, /let fail = \|script: String\| \{\n[^\n]*failure = Some\(script\.clone\(\)\);\n {20}show_icon\(&handle\);/);
  assert.doesNotMatch(main, /\{reason:\?\}|moodixAvance/);
});

test('(0.6.601) the title says it all at once: the scene drawn, usable, its flight, then ready in its room', async () => {
  const main = await read('desktop/src/main.rs'),
    scene = await read('desktop/dist/scene.js');
  const watch = main.match(/const WATCH: &str = r#"([^]*?)"#;/)[1];
  const observers = [];
  const root = { dataset: {}, style: { room: '#0c0b0e' } };
  const document = { documentElement: root, title: 'Moodix' };
  const window = {};
  runInNewContext(watch, {
    location: { hostname: '127.0.0.1' },
    document,
    window,
    addEventListener() {},
    getComputedStyle: element => ({ getPropertyValue: name => (name === '--room-bg' ? element.style.room : '') }),
    MutationObserver: class {
      constructor(look) {
        this.look = look;
        observers.push(this);
      }
      observe() {}
    },
  });
  window.moodixDire('scene', 'scène');
  assert.equal(document.title, 'Moodix · scène');
  window.moodixDire('utilisable', 'utilisable');
  window.moodixDire('vol', 'vol 1764972000123.4 640 351 104 23 20 18');
  // Nothing else is said through it.
  window.moodixDire('autre', 'rien');
  const flown = 'Moodix · scène · utilisable · vol 1764972000123.4 640 351 104 23 20 18';
  assert.equal(document.title, flown);
  root.dataset.ready = 'true';
  observers.forEach(observer => observer.look());
  assert.equal(document.title, flown + ' · prêt · #0c0b0e');
  window.moodixFermer();
  window.moodixDire('vol', 'vol place');
  assert.equal(document.title, 'Moodix · fermé');
  // The words the window looks for are those the scene says.
  assert.match(main, /const SHOWN: &str = "scène";\nconst USABLE: &str = "utilisable";\nconst FLIGHT: &str = "vol ";/);
  assert.match(scene, /dire\('scene', 'scène'\);/);
  assert.match(scene, /dire\('utilisable', 'utilisable'\);/);
  assert.match(scene, /'vol ' \+ \[vol\.depart, vol\.x0, vol\.y0, vol\.s0, vol\.x1, vol\.y1, vol\.s1\]/);
  assert.match(main, /if let Some\(flight\) = words\.iter\(\)\.find_map\(\|word\| word\.strip_prefix\(FLIGHT\)\) \{\n {28}fly\(handle, flight\);/);
});

test('(0.6.601) the relay: the screen of launch closes once the page drew the scene; an older page as before', async () => {
  const main = await read('desktop/src/main.rs'),
    bar = await read('desktop/dist/bar.html'),
    page = await read('public/index.html'),
    scene = await read('desktop/dist/scene.js');
  // Drawn in the page: closed at once, nothing said to it (the same picture is under it).
  const relay = main.match(/\nfn relay\(handle: &AppHandle\) \{\n[^]*?\n\}\n/)[0];
  assert.match(relay, /splash\.close\(\)/);
  assert.doesNotMatch(relay, /eval/);
  assert.match(main, /if words\.contains\(&SHOWN\) \{\n {28}relay\(handle\);/);
  // An older page (no scene): the screen stays until it says it is ready, its Éclipse fades in place, the icon back.
  const reveal = main.match(/\nfn reveal\(handle: &AppHandle\) \{\n[^]*?\n\}\n/)[0];
  assert.match(reveal, /if boot\.relayed \{\n {12}return;/);
  assert.match(reveal, /show_icon\(handle\);[^]*splash\.eval\("window\.moodixEffacer\?\.\(\)"\)[^]*std::thread::sleep\(FADE\);\n {8}let _ = splash\.close\(\);/);
  assert.match(main, /std::thread::sleep\(READY_WITHIN\);\n {16}reveal\(&handle\);/);
  assert.match(page, /<meta name="moodix-scene" content="1">/);
  assert.match(scene, /if \(!document\.querySelector\('meta\[name="moodix-scene"\]'\)\) return void sans\(\);/);
  // The flight given on to the bar; « vol place » or anything else: the icon back.
  assert.match(
    main,
    /let &\[depart, x0, y0, s0, x1, y1, s1\] = numbers\.as_slice\(\) else \{\n {8}let _ = bar\.eval\("window\.moodixIcone\?\.\(\)"\);/,
  );
  assert.match(main, /"window\.moodixVol\?\.\(\{\{ depart: \{depart\}, x0: \{x0\}, y0: \{y0\}, s0: \{s0\}, x1: \{x1\}, y1: \{y1\}, s1: \{s1\} \}\}\)"/);
  // Its target: the Éclipse of the bar (3 px from the edge, a button of 40 × 40, an icon of 18 px), in the window.
  assert.match(main, /const ECLIPSE: \(f64, f64, f64\) = \(23\.0, 20\.0, 18\.0\);/);
  assert.match(bar, /\.barre \{ display: flex; align-items: center; height: 40px; padding: 0 0 0 3px;/);
  assert.match(bar, /\.barre-accueil \{ width: 40px;/);
  assert.match(bar, /\.barre-accueil svg \{ width: 18px; height: 18px; \}/);
  assert.match(main, /const BAR: f64 = 40\.0;/);
});

test('(0.6.601) each launch noted once for the next ones: its kind, its times, the last forty', async () => {
  const main = await read('desktop/src/main.rs'),
    scene = await read('desktop/dist/scene.js');
  assert.match(main, /const LAUNCHES: &str = "demarrage\.json";/);
  assert.match(main, /const KEPT: usize = 40;/);
  // The kind: the server running already, the first after an update (the version changed), or cold.
  assert.match(
    main,
    /let sorte = if running \{\n {8}"ouvert"\n {4}\} else if !before\.is_empty\(\) && before != version \{\n {8}"maj"\n {4}\} else \{\n {8}"froid"\n {4}\};/,
  );
  // Noted once the page is ready, in the words the scene reads back (estimer).
  for (const [name, field] of [
    ['serveur', 'server'],
    ['page', 'page'],
    ['utilisable', 'usable'],
    ['pret', 'ready'],
  ])
    assert.match(main, new RegExp(`\\("${name}", boot\\.${field}\\)`), name);
  assert.match(main, /"depart": server\.depart\.round\(\) as u64,\n {12}"version": server\.version,\n {12}"sorte": server\.sorte,/);
  assert.match(main, /json!\(\{ "lancements": kept \}\)/);
  assert.match(main, /saved\["lancements"\]\.as_array\(\)/);
  assert.match(main, /if boot\.noted \{\n {12}return;\n {8}\}\n {8}boot\.noted = true;/);
  for (const name of ['serveur', 'page', 'utilisable']) assert.ok(scene.includes(`'${name}'`), name);
  assert.match(scene, /l\.sorte === sorte/);
  // What the window notes, as it sees it: the server answering, the scene drawn, usable, ready.
  assert.match(main, /handle\.state::<Server>\(\)\.boot\.lock\(\)\.unwrap\(\)\.server = Some\(answered\);/);
  assert.match(main, /boot\.page\.get_or_insert\(/);
  assert.match(main, /\.usable\.get_or_insert\(at\);/);
  assert.match(main, /\.ready\.get_or_insert\(moment\);/);
});

test('(0.6.601) the screen of launch: the scene from its first frame, its failure in amber, no bar of progress', async () => {
  const splash = await read('desktop/dist/index.html');
  assert.ok(splash.indexOf('<script src="scene.js"></script>') < splash.indexOf('<body>'));
  assert.doesNotMatch(splash, /class="(?:nom|barre|halo|tache|plongee)"|moodixAvance|Gloock|blur\(|gradient\(/);
  // Its colour on <html> alone: a background on <body> is painted over the layer of the lights (z-index -1, after
  // <body>), which then never showed (the real try of 5/12).
  assert.match(splash, /\n {2}html, body \{ height: 100%; margin: 0; overflow: hidden; \}\n/);
  assert.match(splash, /\n {2}html \{ background: var\(--fond\); \}\n/);
  for (const [, selectors, rules] of splash.matchAll(/\n {2}([^\n{]*?)\{([^}]*)\}/g))
    if (/\bbody\b/.test(selectors)) assert.doesNotMatch(rules, /background/, selectors);
  const script = [...splash.matchAll(/<script>([^]*?)<\/script>/g)].at(-1)[1];
  const calls = [],
    given = {},
    dataset = {};
  const scene = {
    etape: (...said) => calls.push(['etape', ...said]),
    effacer: () => calls.push(['effacer']),
    echec: reason => calls.push(['echec', reason]),
  };
  const historique = [];
  const window = {
    moodixDepart: { depart: 123, sorte: 'froid', historique, fond: '#110f18' },
    moodixScene: { poser: options => (Object.assign(given, options), scene) },
  };
  runInNewContext(script, { window, document: { documentElement: { dataset } } });
  assert.deepEqual(given, {
    depart: 123,
    sorte: 'froid',
    historique,
    fond: '#110f18',
    calques: 'ecran',
    tuile: 'tramage-64.png',
    police: 'fonts/JetBrainsMono-Variable.ttf',
  });
  assert.equal(window.moodixScenePosee, scene);
  window.moodixEtape('serveur', 812);
  window.moodixEffacer();
  window.moodixEchec('Le serveur ne répond pas.');
  assert.deepEqual(calls, [['etape', 'serveur', 812], ['effacer'], ['echec', 'Le serveur ne répond pas.']]);
  window.moodixCadre(true);
  assert.equal(dataset.fenetre, 'plein');
});

test('(0.6.601) the bar draws the end of the flight at the same moment, then its icon takes over in 0.16 s', async () => {
  const bar = await read('desktop/dist/bar.html');
  const loaded = bar.indexOf('<script src="scene.js"></script>');
  assert.ok(loaded > 0 && loaded < bar.indexOf('const fenetre = window.__TAURI__'));
  assert.match(bar, /\.barre-accueil svg \{ transition: opacity \.16s linear; \}\n {2}html\[data-vol\] \.barre-accueil svg \{ opacity: 0; \}/);
  const source = bar.match(/<script src="scene\.js"><\/script>\n<script>\n([^]*?)<\/script>/)[1];
  const run = ({ sortie = 'barre', reduced = false } = {}) => {
    const dataset = {},
      appended = [],
      frames = [],
      timers = [],
      clock = { now: 0 };
    const element = () => ({
      style: {},
      className: '',
      append() {},
      remove() {
        this.removed = true;
      },
    });
    // The flight played by the graphics card (Web Animations): its key frames and its start, as the bar gives them.
    const played = [];
    const window = {
      moodixScene: {
        SORTIE: sortie,
        RELAIS: 160,
        VOL: 900,
        horloge: () => clock.now,
        eclipse: () => ({ svg: {}, poser() {} }),
        imagesDuVol: vol => [{ depuis: vol.x0 }, { vers: vol.x1 }],
        jouer: (element, images, debut, duree) => played.push({ element, images, debut, duree }),
      },
    };
    runInNewContext(source, {
      window,
      document: {
        documentElement: { dataset },
        createElement: element,
        body: { append: item => appended.push(item) },
        querySelector: () => appended.find(item => !item.removed) ?? null,
      },
      matchMedia: () => ({ matches: reduced }),
      setTimeout: (done, ms) => timers.push([done, ms]),
      requestAnimationFrame: next => frames.push(next),
    });
    return { window, dataset, appended, frames, timers, clock, played };
  };
  const vol = { depart: 1000, x0: 640, y0: 351, s0: 104, x1: 23, y1: 20, s1: 18 };
  // A flight to come: the icon waits for it; the copy flies; arrived, the icon is back and the copy fades.
  const flying = run();
  assert.equal(flying.dataset.vol, 'attente');
  assert.ok(flying.timers.some(([, ms]) => ms === 45000), 'jamais plus longtemps que la scène');
  flying.window.moodixVol(vol);
  assert.equal(flying.appended.length, 1);
  assert.equal(flying.dataset.vol, 'attente');
  // Its key frames are those of the page (scene.js, imagesDuVol), started on the common clock, played by the card.
  assert.deepEqual(
    flying.played.map(({ element, images, debut, duree }) => [
      element === flying.appended[0],
      images.length,
      debut,
      duree,
    ]),
    [[true, 2, 1000, 900]],
  );
  assert.equal(flying.frames.length, 0, 'aucune image calculée par la barre');
  // Arrived at 1900: the icon back, the copy fading in 0.16 s.
  const [arrived, at] = flying.timers.at(-1);
  assert.equal(at, 1900);
  arrived();
  assert.equal(flying.dataset.vol, undefined);
  assert.equal(flying.appended[0].style.opacity, '0');
  // A flight said again (the title says it at each change): drawn once.
  flying.window.moodixVol(vol);
  assert.equal(flying.appended.length, 1);
  // Said too late (the window hidden meanwhile): the icon at once.
  const late = run();
  late.clock.now = 5000;
  late.window.moodixVol(vol);
  assert.equal(late.timers.at(-1)[1], 0);
  late.timers.at(-1)[0]();
  assert.equal(late.dataset.vol, undefined);
  // No flight: fewer animations asked, or the Éclipse fading in place (scene.js); the icon is there from the start.
  for (const options of [{ reduced: true }, { sortie: 'place' }]) {
    const still = run(options);
    assert.equal(still.dataset.vol, undefined);
    still.window.moodixVol(vol);
    assert.equal(still.appended.length, 0);
  }
  // « vol place », a page of before, a failure: the icon back.
  const back = run();
  back.window.moodixIcone();
  assert.equal(back.dataset.vol, undefined);
});

test('(0.6.601) the scene without CSS gradient nor blur; its tile and its font are those of the page', async () => {
  const scene = await read('desktop/dist/scene.js');
  assert.doesNotMatch(scene, /(?:linear|radial|conic)-gradient\(|blur\(/);
  // The lights, computed in floats: exp(−3·r²)·(1−r²)², colour × 0.5, ±1 level of dither, in screen.
  assert.match(scene, /Math\.exp\(-3 \* r2\) \* \(1 - r2\) \*\* 2/);
  assert.match(scene, /px\[j\] = Math\.floor\(r \* v \+ bruit\);/);
  assert.match(scene, /canvas \{ mix-blend-mode: screen;/);
  // The tile at the pixels of the screen, in overlay at 7 %.
  assert.match(scene, /\.tramage \{ mix-blend-mode: overlay; opacity: \.07; image-rendering: pixelated;\n {6}background-size: calc\(64px \/ var\(--dpr, 1\)\)/);
  // The constants of the plan, one place each.
  for (const [name, value] of [
    ['SORTIE', "'barre'"],
    ['SEUIL', '1300'],
    ['RETARD', '800'],
    ['RELAIS', '160'],
    ['TAILLE', '104'],
    ['COTE', '384'],
    ['LUMIERE', '480'],
    ['FORCE', '0.5'],
    ['DERIVE', '10'],
  ])
    assert.match(scene, new RegExp(`\\n {2}const ${name} = ${value};\\n`), name);
  assert.match(scene, /color: #85818b;[^}]*font: 400 10\.5px\/1 'Moodix Scene Mono', ui-monospace/);
  const bytes = name => readFile(new URL('../' + name, import.meta.url));
  for (const [copy, original] of [
    ['desktop/dist/tramage-64.png', 'public/assets/tramage-64.png'],
    ['desktop/dist/fonts/JetBrainsMono-Variable.ttf', 'public/fonts/JetBrainsMono-Variable.ttf'],
    ['desktop/dist/fonts/OFL-JetBrainsMono.txt', 'public/fonts/OFL-JetBrainsMono.txt'],
  ])
    assert.ok((await bytes(copy)).equals(await bytes(original)), copy);
});
