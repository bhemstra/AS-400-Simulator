// Zet de webbestanden van de simulator klaar in dist/ voor de desktop-app.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(here, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const item of ['index.html', 'css', 'js']) cpSync(join(root, item), join(dist, item), { recursive: true });
console.log('dist/ klaar');
