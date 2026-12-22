/* eslint-disable no-console */
/**
 * Release tooling (run with: npm run release -- <command>). Plain JavaScript executed through `tsx`
 * only so Node can load the app's ES modules; the project itself has no TypeScript.
 *
 *   keygen   --out <file>                         new release-signing key (Ed25519). Keep it OFFLINE, never commit it.
 *   hash     <file>                               sha256 of a distributed artifact (APK, AAB, IPA, bundle…)
 *   source-hash                                   canonical sha256 of the app source (the build identity)
 *   stamp    --version-code N --version X.Y.Z     write src/release/build-info.js (release pipeline only)
 *   body     --draft <json> --out <bin>           encode registry/draft.json into the exact bytes signers sign
 *   sign     --body <bin> --key <file> --out <sig> sign after reviewing `body` output
 *   assemble --body <bin> --sigs <dir> --out <bin> [--roots <json>]   combine signatures, require quorum
 *   verify   --file <bin> [--roots <json>] [--source-hash]            verify a registry the way a phone does
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sha256 } = require('@noble/hashes/sha2.js');
const { randomBytes } = require('crypto');
const { identityFromSeed } = require('../src/p2p/crypto');
const { toHex, fromHex } = require('../src/p2p/bytes');
const snap = require('../src/release/snapshot');
const cfg = require('../src/release/config');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const need = (name) => {
  const v = opt(name);
  if (!v) throw new Error(`missing --${name}`);
  return v;
};
const hex32 = (h) => {
  const b = fromHex(h);
  if (b.length !== 32) throw new Error(`expected 32 bytes: ${h}`);
  return b;
};
const sha256File = (f) => toHex(sha256(fs.readFileSync(f)));

/** Files that do NOT define the running app: docs, registry outputs, CI config and the generated stamp itself. */
const EXCLUDED = [
  /^docs\//,
  /^registry\//,
  /^\.github\//,
  /\.md$/,
  /^src\/release\/build-info\.js$/,
  /^LICENSE$/,
];

function sourceHash({ allowDirty = false } = {}) {
  // The identity must describe COMMITTED code. Untracked or modified files would silently not be covered.
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: ROOT,
  })
    .toString('utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.endsWith('src/release/build-info.js'));
  if (dirty.length && !allowDirty && !args.includes('--allow-dirty')) {
    throw new Error(
      `working tree is not clean (${dirty.length} changes). Commit first, or pass --allow-dirty for experiments only:\n${dirty.slice(0, 5).join('\n')}`,
    );
  }
  const git = (a, o = {}) =>
    execFileSync('git', a, { cwd: ROOT, maxBuffer: 256 * 1024 * 1024, ...o });
  const entries = git(['ls-files', '-s', '-z']).toString('utf8').split('\0').filter(Boolean);
  const lines = [];
  for (const e of entries) {
    const [meta, file] = e.split('\t');
    const blob = meta.split(' ')[1];
    if (EXCLUDED.some((re) => re.test(file))) continue;
    // Hash the committed bytes (not the working tree), so line-ending settings can't change the identity.
    const content = git(['cat-file', 'blob', blob]);
    lines.push(`${file}\0${toHex(sha256(content))}\n`);
  }
  lines.sort();
  return toHex(sha256(Buffer.from(lines.join(''), 'utf8')));
}

const ENUM = {
  platform: snap.PLATFORM,
  kind: snap.ARTIFACT,
  status: snap.STATUS,
  reason: snap.REASON,
};
const en = (kind, v) => {
  const key = String(v).toUpperCase();
  if (!(key in ENUM[kind])) throw new Error(`bad ${kind}: ${v}`);
  return ENUM[kind][key];
};

function loadDraft(file) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    networkId: cfg.NETWORK_ID,
    seq: d.seq,
    issuedAt: d.issuedAt,
    validUntil: d.issuedAt + d.validDays * 86400,
    minSafeVersionCode: d.minSafeVersionCode,
    roots: d.roots,
    platformCerts: Object.fromEntries(
      Object.entries(d.platformCerts).map(([p, list]) => [en('platform', p), list.map(hex32)]),
    ),
    releases: d.releases.map((r) => ({
      versionCode: r.versionCode,
      version: r.version,
      status: en('status', r.status ?? 'ACTIVE'),
      reason: en('reason', r.reason ?? 'NONE'),
      sourceHash: hex32(r.sourceHash),
      artifacts: (r.artifacts ?? []).map((a) => ({
        platform: en('platform', a.platform),
        kind: en('kind', a.kind),
        sha256: hex32(a.sha256),
      })),
    })),
  };
}

function summary(s) {
  const out = [];
  out.push(
    `network ${toHex(s.networkId)}  seq ${s.seq}  issued ${new Date(s.issuedAt * 1000).toISOString()}  valid until ${new Date(s.validUntil * 1000).toISOString()}`,
  );
  out.push(`minimum safe version code: ${s.minSafeVersionCode}`);
  out.push(`NEXT roots: ${s.roots.threshold}-of-${s.roots.signers.length}`);
  s.roots.signers.forEach((k) => out.push(`   ${k}`));
  for (const [p, certs] of Object.entries(s.platformCerts))
    out.push(
      `official ${Object.keys(snap.PLATFORM).find((k) => snap.PLATFORM[k] === Number(p))} signing certs: ${certs.map(toHex).join(', ')}`,
    );
  for (const r of s.releases) {
    const st = Object.keys(snap.STATUS).find((k) => snap.STATUS[k] === r.status);
    out.push(
      `release ${r.versionCode} (${r.version}) ${st}${r.status === snap.STATUS.REVOKED ? ` [${Object.keys(snap.REASON).find((k) => snap.REASON[k] === r.reason)}]` : ''}  source ${toHex(r.sourceHash)}`,
    );
    for (const a of r.artifacts) out.push(`     artifact ${toHex(a.sha256)}`);
  }
  return out.join('\n');
}

function rootsFrom(file) {
  return file ? JSON.parse(fs.readFileSync(file, 'utf8')) : cfg.TRUST_ROOTS;
}

switch (cmd) {
  case 'keygen': {
    const out = need('out');
    if (fs.existsSync(out)) throw new Error(`${out} already exists`);
    const seed = new Uint8Array(randomBytes(32));
    fs.writeFileSync(out, toHex(seed) + '\n', { mode: 0o600 });
    console.log(`public key: ${toHex(identityFromSeed(seed).pub)}`);
    console.log(
      `secret key written to ${out}. Keep it offline (hardware-backed if possible). NEVER commit it.`,
    );
    break;
  }
  case 'hash':
    console.log(sha256File(args[1]));
    break;
  case 'source-hash':
    console.log(sourceHash());
    break;
  case 'stamp': {
    const versionCode = Number(need('version-code'));
    const version = need('version');
    const text = `/** GENERATED by \`npm run release -- stamp\`. Excluded from the source hash. */\nexport const BUILD_INFO = {\n  versionCode: ${versionCode},\n  version: '${version}',\n  sourceHash: '${sourceHash()}',\n};\n`;
    fs.writeFileSync(path.join(ROOT, 'src/release/build-info.js'), text);
    console.log(`stamped version ${version} (${versionCode})`);
    break;
  }
  case 'body': {
    const s = loadDraft(need('draft'));
    if (!snap.rootsAreSane(s.roots))
      throw new Error('roots must be a strict-majority quorum of 1–15 distinct keys');
    const body = snap.encodeBody(s);
    fs.writeFileSync(need('out'), body);
    console.log(summary(snap.decodeBody(body)));
    console.log(`\nBODY HASH (what you are about to sign): ${toHex(sha256(body))}`);
    break;
  }
  case 'sign': {
    const body = fs.readFileSync(need('body'));
    const id = identityFromSeed(fromHex(fs.readFileSync(need('key'), 'utf8').trim()));
    console.log(summary(snap.decodeBody(body)));
    console.log(`\nsigning body ${toHex(sha256(body))} as ${toHex(id.pub)}`);
    const { pub, sig } = snap.signBody(body, id);
    fs.writeFileSync(need('out'), Buffer.concat([Buffer.from(pub), Buffer.from(sig)]));
    break;
  }
  case 'assemble': {
    const body = fs.readFileSync(need('body'));
    const dir = need('sigs');
    const sigs = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sig'))
      .map((f) => {
        const b = fs.readFileSync(path.join(dir, f));
        return { pub: new Uint8Array(b.subarray(0, 32)), sig: new Uint8Array(b.subarray(32, 96)) };
      });
    const bytes = snap.assemble(new Uint8Array(body), sigs);
    const r = snap.verifySnapshot(bytes, rootsFrom(opt('roots')), {
      networkId: cfg.NETWORK_ID,
      nowSec: Math.floor(Date.now() / 1000),
    });
    if (!r.ok) throw new Error(`quorum not reached: ${r.reason}`);
    fs.writeFileSync(need('out'), bytes);
    console.log(`ok: seq ${r.snapshot.seq}, ${sigs.length} signatures, registry hash ${r.hashHex}`);
    break;
  }
  case 'verify': {
    const bytes = new Uint8Array(fs.readFileSync(need('file')));
    const r = snap.verifySnapshot(bytes, rootsFrom(opt('roots')), {
      networkId: cfg.NETWORK_ID,
      nowSec: Math.floor(Date.now() / 1000),
    });
    if (!r.ok) {
      console.error(`INVALID registry: ${r.reason}`);
      process.exit(1);
    }
    console.log(summary(r.snapshot));
    console.log(
      `\nregistry hash ${r.hashHex}, signed by quorum of ${rootsFrom(opt('roots')).threshold}`,
    );
    if (args.includes('--source-hash')) {
      const h = sourceHash();
      const ok = r.snapshot.releases.some(
        (x) => x.status === snap.STATUS.ACTIVE && toHex(x.sourceHash) === h,
      );
      console.log(
        `current source ${h}: ${ok ? 'AUTHORISED by the registry' : 'NOT in the registry'}`,
      );
      if (!ok) process.exit(1);
    }
    break;
  }
  default:
    console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
    process.exit(cmd ? 1 : 0);
}
