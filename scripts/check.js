import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { validate } from '@forge/manifest';
import * as handlers from '../src/index.js';

for (const folder of ['src', 'static', 'test', 'scripts']) {
  for (const file of readdirSync(folder, { recursive: true })) {
    if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', folder + '/' + file], { stdio: 'inherit' });
  }
}
const result = await validate();
if (!result.success) {
  console.error(result.errors);
  process.exitCode = 1;
} else {
  const manifest = result.manifestObject.typedContent;
  for (const { handler } of manifest.modules.function) {
    if (typeof handlers[handler.split('.')[1]] !== 'function') throw new Error(`Missing export ${handler}`);
  }
  console.log('JavaScript, Forge manifest and handler exports checked.');
  if (manifest.app.id.endsWith('/00000000-0000-0000-0000-000000000000')) {
    console.warn('Registration pending. Run forge register before deploying.');
  }
}
