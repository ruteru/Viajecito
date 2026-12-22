/**
 * End to end run of the app ON A PHONE, with a screenshot of every screen. `npm run e2e:android`.
 *
 * It drives a development build over adb, the way a person would: it finds each button by its testID (the same ids the render tests use),
 * taps it, waits for the next screen and takes the picture. A run that fails keeps the picture and the screen dump of where it stopped.
 *
 * What it needs:
 *  - a phone with USB debugging, AWAKE AND UNLOCKED by you. The script never wakes, unlocks or types a PIN of the phone: if the phone is
 *    asleep, locked or showing another app it stops and says so.
 *  - the development build of this project installed (org.viajecito.app) and `adb reverse tcp:8081 tcp:8081`.
 *  - Metro started with a made up person and a fixed position, so nothing of the tester is in a picture:
 *      EXPO_PUBLIC_SAMPLE_IDENTITY=1 EXPO_PUBLIC_FAKE_POSITION=1 npx expo start --dev-client
 *    (the identity is Cosme Fulanito, the position is the Obelisco; both exist only in development builds, see src/ui/sample.js).
 *
 * The status bar of the phone (clock, notifications of other apps) is replaced by a clean one during the run with Android's own demo mode,
 * and put back at the end. Pictures go to `e2e-screens/` (or `--out <dir>`), full size; `npm run e2e:shrink` makes the small ones.
 * The app is wiped at the start (`pm clear`): it is a development build with no data of anybody.
 */
import { execFileSync } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => (args.includes(name) ? args[args.indexOf(name) + 1] : dflt);
const OUT = opt('--out', join(ROOT, 'e2e-screens'));
const ONLY = opt('--only', null); // run only the scenes whose name starts with this
const PKG = 'org.viajecito.app';
const PIN = '135790';
const ADB =
  process.env.ADB ||
  join(
    process.env.LOCALAPPDATA ?? '',
    'Android',
    'Sdk',
    'platform-tools',
    process.platform === 'win32' ? 'adb.exe' : 'adb',
  );

const adb = (...a) => execFileSync(ADB, a, { encoding: 'utf8', maxBuffer: 1 << 26 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
mkdirSync(OUT, { recursive: true });

// ---- safety: only ever touch the app, on a phone that its owner has awake and unlocked ----------------------------------------
const SYSTEM_DIALOGS = [
  'com.google.android.permissioncontroller',
  'com.android.permissioncontroller',
];
function guard() {
  if (!/mWakefulness=Awake/.test(adb('shell', 'dumpsys', 'power')))
    throw new Error('The phone is asleep. Wake and unlock it yourself: this script never does.');
  if (/isKeyguardShowing=true/.test(adb('shell', 'dumpsys', 'window')))
    throw new Error('The phone is locked. Unlock it yourself: this script never does.');
  // while one activity replaces another there is a moment with none in front: look again before deciding
  let pkg;
  for (let i = 0; i < 8 && !pkg; i++) {
    pkg = adb('shell', 'dumpsys', 'activity', 'activities').match(
      /topResumedActivity=.*? ([\w.]+)\/[\w.$]+/,
    )?.[1];
    if (!pkg) sleepSync(400);
  }
  if (pkg !== PKG && !SYSTEM_DIALOGS.includes(pkg))
    throw new Error(`The app in front is ${pkg ?? 'unknown'}, not ${PKG}: nothing was touched.`);
  return pkg;
}

// ---- reading the screen -------------------------------------------------------------------------------------------------------
function dump() {
  for (let i = 0; i < 4; i++) {
    try {
      adb('shell', 'uiautomator', 'dump', '/sdcard/viajecito-ui.xml');
      const xml = execFileSync(ADB, ['exec-out', 'cat', '/sdcard/viajecito-ui.xml'], {
        encoding: 'utf8',
        maxBuffer: 1 << 26,
      });
      return xml
        .split('<node ')
        .slice(1)
        .map((n) => {
          const a = (k) => n.match(new RegExp(` ${k}="([^"]*)"`))?.[1] ?? '';
          const b = a('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
          const dec = (s) =>
            s
              .replace(/&quot;/g, '"')
              .replace(/&amp;/g, '&')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&#10;/g, '\n');
          return {
            id: a('resource-id'),
            text: dec(a('text')),
            desc: dec(a('content-desc')),
            pkg: a('package'),
            enabled: a('enabled') === 'true',
            box: b ? b.slice(1).map(Number) : null,
          };
        });
    } catch {
      /* the screen was moving: try again */
    }
  }
  return [];
}
const idOf = (n) => n.id.replace(/^.*:id\//, '');
const matches = (n, sel) =>
  (sel.id ? idOf(n) === sel.id : true) &&
  (sel.text
    ? sel.text instanceof RegExp
      ? sel.text.test(n.text || n.desc)
      : (n.text || n.desc) === sel.text
    : true) &&
  n.box;
const find = (nodes, sel) => nodes.find((n) => matches(n, sel));

async function waitFor(sel, { timeout = 20000, label } = {}) {
  const end = Date.now() + timeout;
  let nodes;
  while (Date.now() < end) {
    guard();
    nodes = dump();
    const hit = find(nodes, sel);
    if (hit) return hit;
    await sleep(500);
  }
  const e = new Error(`Not on screen after ${timeout} ms: ${label ?? JSON.stringify(sel)}`);
  e.nodes = nodes;
  throw e;
}

const centre = (n) => [
  Math.round((n.box[0] + n.box[2]) / 2),
  Math.round((n.box[1] + n.box[3]) / 2),
];
async function tap(sel, o) {
  const n = await waitFor(sel, o);
  guard();
  const [x, y] = centre(n);
  adb('shell', 'input', 'tap', String(x), String(y));
  await sleep(o?.settle ?? 700);
}
async function typeInto(sel, text) {
  await tap(sel);
  guard();
  adb('shell', 'input', 'text', text.replace(/ /g, '%s'));
  await sleep(400);
  adb('shell', 'input', 'keyevent', '4'); // back: closes the keyboard (the app is in front, checked by guard)
  await sleep(500);
}
async function swipeUp(times = 1) {
  for (let i = 0; i < times; i++) {
    guard();
    adb('shell', 'input', 'swipe', '600', '1900', '600', '900', '350');
    await sleep(700);
  }
}

// ---- pictures -----------------------------------------------------------------------------------------------------------------
const taken = [];
async function shot(name, { wait = 900, dir = OUT } = {}) {
  await sleep(wait);
  guard();
  const png = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 });
  writeFileSync(join(dir, `${name}.png`), png);
  if (dir === OUT) taken.push(name);
  console.log(`  picture: ${name}`);
}

// ---- a clean status bar for the pictures ----------------------------------------------------------------------------------------
const demo = (...a) => adb('shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', ...a);
function statusBarOn() {
  adb('shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1');
  demo('-e', 'command', 'enter');
  demo('-e', 'command', 'clock', '-e', 'hhmm', '1000');
  demo('-e', 'command', 'battery', '-e', 'level', '100', '-e', 'plugged', 'false');
  demo('-e', 'command', 'network', '-e', 'wifi', 'show', '-e', 'level', '4');
  demo(
    '-e',
    'command',
    'network',
    '-e',
    'mobile',
    'show',
    '-e',
    'datatype',
    'none',
    '-e',
    'level',
    '4',
  );
  demo('-e', 'command', 'notifications', '-e', 'visible', 'false');
}
const statusBarOff = () => {
  try {
    demo('-e', 'command', 'exit');
  } catch {
    /* already off */
  }
};

// ---- the scenes -------------------------------------------------------------------------------------------------------------------
async function typePin(prefix) {
  for (const d of PIN) await tap({ id: `${prefix}-${d}` }, { settle: 250 });
}

/** From the home screen to the driver's offer. `pics` are the names of the pictures to take on the way (none the second time). */
async function askForRide(pics) {
  await tap({ id: 'where-to' });
  await waitFor({ id: 'destination' });
  if (pics) await shot(pics.destination);
  if (!(await find(dump(), { id: 'quick-0' }))) {
    // a public place, typed by hand: there is no address search on purpose
    await typeInto({ id: 'place-name' }, 'Plaza Italia');
    await typeInto({ id: 'place-lat' }, '-34.5810');
    await typeInto({ id: 'place-lng' }, '-58.4208');
    if (pics) await shot(pics.filled);
    await tap({ id: 'place-save' });
  }
  await tap({ id: 'quick-0' });
  await waitFor({ id: 'price-card' }, { timeout: 40000 });
  await sleep(3000); // the route and the price
  if (pics) await shot(pics.price);
  await tap({ id: 'request-ride' });
  await waitFor({ id: 'offer-choose-0' }, { timeout: 60000 });
  if (pics) await shot(pics.drivers);
  await tap({ id: 'offer-choose-0' });
  await waitFor({ id: 'fare-accept' }, { timeout: 30000 });
  if (pics) await shot(pics.fare);
  await tap({ id: 'fare-accept' });
  await waitFor({ id: 'pickup-rider' }, { timeout: 30000 });
}

const scenes = [
  [
    'start',
    async () => {
      adb('shell', 'pm', 'clear', PKG);
      adb(
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        'exp+viajecito://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081',
      );
      await waitFor(
        { id: 'welcome' },
        { timeout: 120000, label: 'the welcome screen (is Metro running?)' },
      );
      await shot('01-welcome');
      await tap({ id: 'welcome-start' });
    },
  ],
  [
    'pin',
    async () => {
      await waitFor({ id: 'setpin' });
      await typePin('pin');
      await waitFor({ text: /Repet/ });
      await sleep(800);
      await typePin('pin');
    },
  ],
  [
    'identity',
    async () => {
      await waitFor(
        { id: 'kyc-sample' },
        {
          label:
            'the sample identity button (is Metro started with EXPO_PUBLIC_SAMPLE_IDENTITY=1?)',
        },
      );
      await tap({ id: 'kyc-sample' });
    },
  ],
  [
    'home',
    async () => {
      await waitFor({ id: 'rider-home' }, { timeout: 60000 });
      await sleep(6000); // the map tiles
      await shot('02-home');
    },
  ],
  [
    // no trusted contact yet: the safety check must refuse to start the trip
    'gate',
    async () => {
      await askForRide({
        destination: '03-destination',
        filled: '04-destination-filled',
        price: '05-price',
        drivers: '06-drivers',
        fare: '07-fare',
      });
      await shot('08-before-boarding');
      await typeInto({ id: 'pickup-plate' }, 'DE123MO');
      await tap({ id: 'pickup-start' }); // the safety check runs when boarding is asked for
      await waitFor({ id: 'pickup-failures' });
      await shot('09-trip-blocked');
      await tap({ id: 'trip-cancel' });
      await waitFor({ id: 'trip-cancelled' });
      await shot('10-trip-cancelled');
      await tap({ id: 'trip-home' });
      await waitFor({ id: 'rider-home' });
    },
  ],
  [
    'account',
    async () => {
      await tap({ id: 'tab-account' });
      await waitFor({ id: 'account' });
      await shot('11-account');
      for (const [id, name, screen] of [
        ['section-identity', '12-identity', 'identity'],
        ['section-paymentMethods', '13-payment-methods', 'payment-methods'],
        ['section-contacts', null, 'contacts'],
        ['section-security', '16-security', 'security'],
        ['section-network', '17-network', 'network'],
      ]) {
        await tap({ id });
        await waitFor({ id: screen });
        if (name) await shot(name);
        if (screen === 'contacts') {
          await shot('14-contacts-empty');
          await typeInto({ id: 'new-name' }, 'Contacto de ejemplo');
          await typeInto({ id: 'new-phone' }, '+5491155550000');
          await tap({ id: 'list-add' });
          await sleep(800);
          await shot('15-contacts');
        }
        await tap({ id: 'back' });
        await waitFor({ id: 'account' });
      }
      await tap({ id: 'tab-home' });
      await waitFor({ id: 'rider-home' });
    },
  ],
  [
    'trip',
    async () => {
      await askForRide(null);
      await typeInto({ id: 'pickup-plate' }, 'DE123MO');
      await shot('18-ready-to-board');
      await tap({ id: 'pickup-start' });
      await waitFor({ id: 'trip-active' }, { timeout: 30000 });
      await sleep(4000); // the route on the map
      await shot('19-trip');
      await tap({ id: 'pay-claim' });
      await sleep(1500);
      await shot('20-trip-paid');
      await tap({ id: 'trip-end' });
      await waitFor({ id: 'button1' });
      await shot('21-end-trip-confirm');
      await tap({ id: 'button1' }); // "Terminar viaje" of the system dialog
      await waitFor({ id: 'trip-finished' });
      await shot('22-trip-finished');
      await tap({ id: 'trip-home' });
      await waitFor({ id: 'rider-home' });
    },
  ],
  [
    'activity',
    async () => {
      await tap({ id: 'tab-activity' });
      await waitFor({ id: 'activity' });
      await shot('23-activity');
      await tap({ id: 'tab-home' });
    },
  ],
];

// ---- run ------------------------------------------------------------------------------------------------------------------------------
async function main() {
  if (args.includes('--tap')) {
    // for exploring: tap one id (or text) and show what is on the screen after it
    const w = opt('--tap', '');
    await tap(w.startsWith('text:') ? { text: w.slice(5) } : { id: w });
    await sleep(1200);
    args.push('--dump');
  }
  if (args.includes('--dump')) {
    // what is on the screen now: the ids and texts a scene can use
    guard();
    for (const n of dump())
      if (idOf(n) || n.text || n.desc) console.log(`${idOf(n) || '-'}\t${n.text || n.desc}`);
    return;
  }
  console.log(
    `Phone: ${
      adb('devices')
        .split('\n')
        .filter((l) => /\tdevice\r?$/.test(l)).length
    } connected`,
  );
  adb('reverse', 'tcp:8081', 'tcp:8081');
  // the phone must already show something of ours (or be awake and unlocked on the home screen, where the first scene starts the app)
  if (
    !/mWakefulness=Awake/.test(adb('shell', 'dumpsys', 'power')) ||
    /isKeyguardShowing=true/.test(adb('shell', 'dumpsys', 'window'))
  )
    throw new Error('The phone must be awake and unlocked (by you) before the run.');
  statusBarOn();
  let current = '';
  try {
    for (const [name, fn] of scenes) {
      if (ONLY && !name.startsWith(ONLY)) continue;
      current = name;
      console.log(`scene ${name}`);
      await fn();
    }
    console.log(`\nDone: ${taken.length} pictures in ${OUT}`);
  } catch (e) {
    console.error(`\nFAILED in scene "${current}": ${e.message}`);
    try {
      await shot(`failed-${current}`, { wait: 0, dir: OUT });
    } catch {
      /* no picture to keep */
    }
    if (e.nodes)
      writeFileSync(
        join(OUT, `failed-${current}.txt`),
        e.nodes.map((n) => `${idOf(n)}\t${n.text || n.desc}`).join('\n'),
      );
    process.exitCode = 1;
  } finally {
    statusBarOff();
  }
}
main();
