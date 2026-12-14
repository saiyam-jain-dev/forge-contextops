import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('dist/panel', { recursive: true });
const html = await readFile('static/panel/index.html', 'utf8');
await writeFile('dist/panel/index.html', html.replace('./local.js', './forge.js'));
await copyFile('static/panel/styles.css', 'dist/panel/styles.css');
await build({
  entryPoints: ['static/panel/forge.js'],
  outfile: 'dist/panel/forge.js',
  target: 'es2022', platform: 'browser', bundle: true, minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }
});
console.log('Built Jira Custom UI in dist/panel.');

await mkdir('dist/sample', { recursive: true });
await writeFile('dist/sample/index.html', html.replace('./local.js', './sample.js')
  .replace('<header>', '<p>Interactive sample with fictional tickets. Changes stay in this tab. The Forge installation runs inside Jira.</p><header>'));
await copyFile('static/panel/styles.css', 'dist/sample/styles.css');
await build({
  entryPoints: ['static/panel/sample.js'], outfile: 'dist/sample/sample.js',
  target: 'es2022', platform: 'browser', format: 'esm', bundle: true, minify: true
});
