import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
await copyFile('dist/index.html', 'miniapp.html');
for (const name of await readdir('dist/assets')) {
  if (!/^qhead-[\w-]+\.(js|css)$/.test(name)) continue;
  const source = 'dist/assets/' + name;
  const target = 'public/assets/' + name;
  await copyFile(source, target);
  await writeFile(target + '.gz', gzipSync(await readFile(source), {level:9}));
}

