import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { es } from './strings';
import { ui } from './copy';

const files = (d) =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? files(p) : /\.(jsx?)$/.test(f) && !/test/.test(f) ? [p] : [];
  });
const walk = (root, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), root);

describe('screen text', () => {
  const src = files(join(__dirname)).map((f) => [f, readFileSync(f, 'utf8')]);

  it('every ui.x.y and es.x.y used by a screen exists', () => {
    const missing = [];
    for (const [f, text] of src) {
      for (const [, root, path] of text.matchAll(
        /\b(ui|es)\.([A-Za-z][A-Za-z0-9_.]*[A-Za-z0-9_])/g,
      )) {
        // dynamic keys such as ui.common.methods[m] stop at the bracket: only the static part is checked
        const v = walk(root === 'ui' ? ui : es, path);
        if (v === undefined) missing.push(`${f.split(/[\\/]/).slice(-1)[0]}: ${root}.${path}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('never talks about verifiers: nobody verifies anybody, and the network is just "la red"', () => {
    const everything = JSON.stringify(ui) + JSON.stringify(es);
    expect(everything).not.toMatch(/verificador|verifier|avalad|aval\b/i);
    expect(everything).not.toMatch(/red real/i);
    expect(everything).not.toMatch(/posta/i);
    expect(es.release.devBanner()).toBe('Ambiente de desarrollo');
    for (const [, text] of src) expect(text).not.toMatch(/trustedVerifiers|devVerifier/);
  });

  it('never contains the forbidden dash character', () => {
    const dash = String.fromCharCode(0x2014);
    expect(JSON.stringify(ui).includes(dash)).toBe(false);
    for (const [, text] of src) expect(text.includes(dash)).toBe(false);
  });
});
