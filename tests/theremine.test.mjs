/* Drives the real page in Playwright's Chromium (npx playwright install chromium), with a
   simulated MIDI port and the browser's fake camera. */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.woff2':'font/woff2' };
let server, browser, url;

before(async () => {
  server = createServer(async (req, res) => {
    const path = req.url === '/' ? 'index.html' : req.url.slice(1);
    try {
      const body = await readFile(join(ROOT, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  url = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
});
after(async () => { await browser?.close(); server?.closeAllConnections(); server?.close(); });

/* one simulated controller, plus an unrelated synth listed before it */
function simulateDevices() {
  const port = name => ({ name, state: 'connected' });
  const sent = window.sent = [];
  const output = name => ({ ...port(name), send: data => sent.push([name, ...data]) });
  const input = window.midiInput = port('Pad Controller');
  const access = window.midiAccess = { inputs: new Map([['in', input]]), outputs: new Map([['synth', output('Synth')], ['pad', output('Pad Controller')]]) };
  window.midiRequests = 0;
  navigator.requestMIDIAccess = async () => { window.midiRequests++; return access; };
  window.midi = (...data) => input.onmidimessage({ data, currentTarget: input });

  const open = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices);
  if (open) navigator.mediaDevices.getUserMedia = async constraints => {
    await new Promise(done => setTimeout(done, window.cameraDelay ?? 0));
    return window.cameraStream = await open(constraints);
  };
  if (navigator.keyboard) navigator.keyboard.getLayoutMap = async () => new Map();   // the layout of the machine running the tests must not matter
}

async function openPage(t, { boot = true, address = url, ...context } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', permissions: ['camera'], ...context });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(e.message));
  await page.addInitScript(simulateDevices);
  await page.goto(address);
  if (boot) { await page.click('#bootGo'); await page.waitForFunction(() => Th.Input.boot && getComputedStyle(document.getElementById('boot')).display === 'none'); }
  return page;
}
const sounding = page => page.evaluate(() => Th.V.active);
const connectMidi = async page => { await page.click('#midiBtn'); await page.waitForFunction(() => midiInput.onmidimessage); };
const midi = (page, ...data) => page.evaluate(d => window.midi(...d), data);
const pointer = (page, type, id, x, pressure = 0.5) => page.evaluate(([type, id, x, pressure]) =>
  document.getElementById('stage').dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', button: type === 'pointermove' ? -1 : 0, clientX: x, clientY: 400, pressure, bubbles: true })), [type, id, x, pressure]);

describe('theremine', { concurrency: 3 }, () => {

describe('voice', { concurrency: 4 }, () => {
  test('a click elsewhere does not cut a held MIDI note', async t => {
    const page = await openPage(t); await connectMidi(page);
    await midi(page, 0x90, 60, 100);
    await page.click('[data-w=triangle]');
    assert.equal(await sounding(page), true);
    await midi(page, 0x80, 60, 0);
    assert.equal(await sounding(page), false);
  });

  test('releasing the pointer hands the note back to a held key', async t => {
    const page = await openPage(t);
    await page.keyboard.down('a');
    await page.mouse.move(1200, 400); await page.mouse.down(); await page.mouse.up();
    const [active, tx, expected] = await page.evaluate(() => [Th.V.active, Th.V.tx, Th.posForNote(48)]);
    assert.equal(active, true); assert.equal(tx, expected);
    await page.keyboard.up('a');
    assert.equal(await sounding(page), false);
  });

  test('a second finger neither plays nor stops the first one', async t => {
    const page = await openPage(t);
    await pointer(page, 'pointerdown', 1, 600); await pointer(page, 'pointerdown', 2, 900); await pointer(page, 'pointerup', 2, 900);
    assert.equal(await sounding(page), true);
    await pointer(page, 'pointerup', 1, 600);
    assert.equal(await sounding(page), false);
  });

  test('a constant touch pressure adds no vibrato, a varying one does', async t => {
    const page = await openPage(t);
    await pointer(page, 'pointerdown', 1, 600); await pointer(page, 'pointermove', 1, 610);
    assert.equal(await page.evaluate(() => Th.V.pressure), 0);
    await pointer(page, 'pointermove', 1, 620, 0.8);
    assert.equal(Math.round(await page.evaluate(() => Th.V.pressure) * 10), 8);
  });

  test('only the main mouse button plays', async t => {
    const page = await openPage(t);
    await page.mouse.move(700, 400); await page.mouse.down({ button: 'right' });
    assert.equal(await sounding(page), false);
  });

  test('settings changed during a demo survive it, the others come back', async t => {
    const page = await openPage(t);
    await page.click('#demoBtn'); await page.click('[data-song=cygne]');
    await page.click('[data-w=square]');
    await page.click('#demoBtn');
    assert.deepEqual(await page.evaluate(() => [Th.P.wave, Th.P.reverb]), ['square', 0.35]);
  });

  test('the output never clips, and mute silences it', async t => {
    const page = await openPage(t);
    const [loudest, muted] = await page.evaluate(async () => {
      const wait = ms => new Promise(done => setTimeout(done, ms));
      const A = Th.getAudioNodes(), meter = A.c.createAnalyser(), buf = new Float32Array(meter.fftSize);
      A.out.connect(meter);
      const peak = async ms => { let p = 0; for (const end = performance.now() + ms; performance.now() < end; await wait(15)) { meter.getFloatTimeDomainData(buf); for (const v of buf) p = Math.max(p, Math.abs(v)); } return p; };
      Th.Out.volume = 1; Th.applyVolume();
      Th.setParams({ wave: 'square', res: 22, reverb: 1 });
      Th.V.tx = 0.35; Th.V.ty = 0.5; Th.startVoice();
      const loudest = await peak(2500);
      document.getElementById('muteBtn').click(); await wait(300);
      return [loudest, await peak(200)];
    });
    assert.ok(loudest > 0.3 && loudest <= 1, `peak ${loudest}`);
    assert.ok(muted < 0.001, `muted peak ${muted}`);
  });
});

describe('MIDI', { concurrency: 4 }, () => {
  test('access is only asked for on demand', async t => {
    const page = await openPage(t);
    assert.equal(await page.evaluate(() => midiRequests), 0);
    assert.equal(await page.isVisible('#inSel'), false);
    await connectMidi(page);
    assert.equal(await page.evaluate(() => midiRequests), 1);
    assert.equal(await page.isVisible('#inSel'), true);
  });

  test('switching the input mode releases the held note', async t => {
    const page = await openPage(t); await connectMidi(page);
    await midi(page, 0x90, 60, 100);
    await page.selectOption('#inSel', 'pads');
    assert.equal(await sounding(page), false);
  });

  test('unplugging the controller releases the note and updates the status', async t => {
    const page = await openPage(t); await connectMidi(page);
    await midi(page, 0x90, 60, 100);
    await page.evaluate(() => { midiInput.state = 'disconnected'; midiAccess.onstatechange({ port: midiInput }); });
    assert.equal(await sounding(page), false);
    assert.equal(await page.textContent('#midiTxt'), 'Aucun appareil MIDI');
  });

  test('LED notes only go to the pad controller, in pads mode', async t => {
    const page = await openPage(t); await connectMidi(page);
    await midi(page, 0x90, 60, 100); await page.waitForTimeout(150);
    assert.deepEqual(await page.evaluate(() => sent), []);
    await page.selectOption('#inSel', 'pads');
    await midi(page, 0x90, 60, 100); await page.waitForTimeout(150);
    const targets = await page.evaluate(() => [...new Set(sent.map(m => m[0]))]);
    assert.deepEqual(targets, ['Pad Controller']);
  });

  test('notes beyond the field keep their pitch', async t => {
    const page = await openPage(t); await connectMidi(page);
    for (const [note, hz] of [[24, 33], [100, 2637]]) {
      await midi(page, 0x90, note, 100);
      await page.waitForFunction(hz => Math.round(Th.V.freq) === hz, hz, { timeout: 5000 });
      await midi(page, 0x80, note, 0);
    }
  });

  test('a hidden tab still changes pitch', async t => {
    const page = await openPage(t); await connectMidi(page);
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; Object.defineProperty(document, 'hidden', { get: () => true }); });
    await page.waitForTimeout(100);
    await midi(page, 0x90, 81, 100);
    await page.waitForFunction(() => Math.abs(Th.getAudioNodes().o1.frequency.value - 880) < 5, null, { timeout: 5000, polling: 100 });
  });

  test('the status survives a language switch', async t => {
    const page = await openPage(t); await connectMidi(page);
    await page.click('#langBtn');
    assert.equal(await page.textContent('#midiTxt'), 'Pad Controller');
  });
});

describe('webcam', { concurrency: 4 }, () => {
  test('turning it off while the browser still asks cancels it', async t => {
    const page = await openPage(t);
    await page.evaluate(() => { window.cameraDelay = 500; });
    await page.click('#camBtn'); await page.click('#camBtn');
    await page.waitForFunction(() => window.cameraStream); await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => [Th.Input.camOn, cameraStream.getTracks()[0].readyState]), [false, 'ended']);
  });

  const start = async page => { await page.click('#camBtn'); await page.waitForFunction(() => Th.Input.camOn); await page.evaluate(() => { Th.Input.camActive = true; Th.startVoice(); }); };

  test('a lost camera goes silent and says so', async t => {
    const page = await openPage(t); await start(page);
    await page.evaluate(() => cameraStream.getTracks()[0].dispatchEvent(new Event('ended')));
    assert.deepEqual(await page.evaluate(() => [Th.V.active, Th.Input.camOn]), [false, false]);
    assert.equal(await page.textContent('#camStatus'), 'caméra déconnectée');
  });

  test('hiding the tab ends its note', async t => {
    const page = await openPage(t); await start(page);
    const active = await page.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true }); document.dispatchEvent(new Event('visibilitychange')); return Th.V.active; });
    assert.equal(active, false);
  });
});

describe('keyboard and accessibility', { concurrency: 4 }, () => {
  test('the boot screen works from the keyboard, both buttons', async t => {
    const page = await openPage(t, { boot: false });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'bootGo');
    await page.keyboard.press('a');
    assert.equal(await sounding(page), false);
    await page.keyboard.press('Tab'); await page.keyboard.press('Space');
    await page.waitForFunction(() => Th.Input.boot && document.getElementById('nowPlaying').classList.contains('on'));
  });

  test('notes stay playable after moving a slider', async t => {
    const page = await openPage(t);
    await page.click('#rRev'); await page.keyboard.down('a');
    assert.equal(await sounding(page), true);
  });

  test('notes stay playable after clicking a list, without changing it', async t => {
    const page = await openPage(t); await connectMidi(page);
    await page.click('#inSel'); await page.click('#inSel');             // opened, then closed, with the mouse alone
    assert.equal(await page.evaluate(() => document.activeElement.id), 'inSel');
    await page.keyboard.down('e');
    assert.equal(await sounding(page), true);
    assert.equal(await page.inputValue('#inSel'), 'keys');
    await page.keyboard.up('e');
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');   // reached with the keyboard: its letters come first
    await page.keyboard.down('e');
    assert.equal(await sounding(page), false);
  });

  test('single-key shortcuts can be turned off, and stay off', async t => {
    const page = await openPage(t);
    await page.click('#helpBtn'); await page.uncheck('#keysOn'); await page.keyboard.press('Escape');
    await page.keyboard.down('a'); assert.equal(await sounding(page), false); await page.keyboard.up('a');
    await page.keyboard.press('Shift+?'); assert.equal(await page.evaluate(() => Th.helpOpen()), false);
    await page.reload();
    assert.equal(await page.evaluate(() => Th.Input.keysOn), false);
  });

  test('dialogs keep the focus inside and give it back', async t => {
    const page = await openPage(t);
    await page.click('#helpBtn');
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement.closest('#help')));
    }
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'helpBtn');
  });

  test('controls expose their name, value and state', async t => {
    const page = await openPage(t);
    await page.getByRole('slider', { name: 'Glissando' }).fill('120');
    assert.equal(await page.getAttribute('#rGli', 'aria-valuetext'), '120 ms');
    await page.getByRole('button', { name: 'Carré', pressed: false }).click();
    assert.equal(await page.getByRole('button', { name: 'Carré', pressed: true }).count(), 1);
    for (const name of ['Octave inférieure', 'Octave supérieure', 'Couper le son']) assert.equal(await page.getByRole('button', { name }).count(), 1, name);
  });

  test('key labels follow the layout', async t => {
    const page = await openPage(t);
    const label = () => page.textContent('#help [data-keys=KeyA]');
    assert.equal(await label(), 'Q');                                   // French browser: AZERTY until proven otherwise
    await page.keyboard.press('a');                                     // a QWERTY key, typed at that very position
    assert.equal(await label(), 'A');
    assert.equal(await page.textContent('#help [data-keys=KeyZ]'), 'Z');
  });
});

describe('layout', { concurrency: 4 }, () => {
  for (const [width, height] of [[1920, 1080], [1366, 768], [768, 1024], [390, 844], [844, 390], [320, 568]]) {
    test(`every control is on screen at ${width}x${height}`, async t => {
      const page = await openPage(t, { viewport: { width, height } });
      if (await page.isVisible('#setBtn')) await page.click('#setBtn');
      const lost = await page.evaluate(() => [...document.querySelectorAll('header button, header input, .dock button, .dock input')].filter(el => {
        const r = el.getBoundingClientRect();
        return r.width && (r.left < 0 || r.right > innerWidth || r.top < 0 || el.closest('header') && r.bottom > innerHeight);
      }).map(el => el.id || el.textContent));
      assert.deepEqual(lost, []);
      const field = await page.evaluate(() => ({ top: Th.Geo.oy, bottom: Th.Geo.oy + Th.Geo.sideH, header: document.querySelector('.midi').getBoundingClientRect().bottom, h: innerHeight }));
      assert.ok(field.top >= field.header && field.bottom <= field.h, JSON.stringify(field));
    });
  }

  test('the diagram shows in Full HD and can be reopened anywhere', async t => {
    const page = await openPage(t, { viewport: { width: 1920, height: 1080 } });
    assert.equal(await page.isVisible('#thereminFig'), true);
    await page.click('#figClose'); assert.equal(await page.isVisible('#thereminFig'), false);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.click('#figBtn'); assert.equal(await page.isVisible('#thereminFig'), true);
  });

  test('the field follows the bottom bar on a language switch', async t => {
    const page = await openPage(t);
    await page.click('#langBtn');
    const [field, panel, title] = await page.evaluate(() => [Th.Geo.sideW, document.querySelector('.panel').getBoundingClientRect().width, document.title]);
    assert.equal(field, panel); assert.equal(title, 'Theremin · X/Y field');
  });

  test('the canvas rests when nothing moves', async t => {
    const page = await openPage(t);
    await page.mouse.move(700, 850);
    await page.waitForTimeout(4500);
    const frames = () => page.evaluate(async () => { let n = 0; const render = Th.render; Th.render = dt => { n++; render(dt); }; await new Promise(done => setTimeout(done, 300)); Th.render = render; return n; });
    assert.equal(await frames(), 0);
    await page.mouse.move(700, 400);
    assert.ok(await frames() > 0);
  });

  test('the page still runs from a double-clicked file', async t => {
    const page = await openPage(t, { address: pathToFileURL(join(ROOT, 'index.html')).href, permissions: [] });
    await page.keyboard.down('a');
    assert.equal(await sounding(page), true); assert.deepEqual(page.errors, []);
  });
});

});
