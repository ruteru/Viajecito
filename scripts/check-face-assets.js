/** Verifies that the bundled face files are exactly the pinned ones. `npm run check:face`. */
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { FACE_FILES } from '../src/face/models.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'face');
let bad = 0;
for (const [name, m] of Object.entries(FACE_FILES)) {
  const got = createHash('sha256')
    .update(readFileSync(join(dir, m.file)))
    .digest('hex');
  const ok = got === m.sha256;
  if (!ok) bad++;
  console.log(`${ok ? 'ok     ' : 'DIFFERS'} ${name} ${m.file}`);
}
process.exit(bad ? 1 : 0);
