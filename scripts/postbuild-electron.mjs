import fs from 'node:fs/promises';
import path from 'node:path';

const outDir = path.resolve('dist-electron');
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(
  path.join(outDir, 'package.json'),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
  'utf8'
);
