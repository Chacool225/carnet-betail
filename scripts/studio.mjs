// Atelier des langues : compile l'interface (studio/src) puis lance le serveur local sur http://localhost:5180.
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudio } from '../studio/server.mjs';
const here = join(dirname(fileURLToPath(import.meta.url)), '../studio');
await build({ entryPoints: [join(here, 'src/main.tsx')], bundle: true, format: 'esm', target: 'es2022', outfile: join(here, 'dist/app.js'), jsx: 'automatic', loader: { '.css': 'css' }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
const port = Number(process.env.STUDIO_PORT ?? 5180);
createStudio().listen(port, '127.0.0.1', () => console.log(`\nAtelier des langues : http://localhost:${port}\n(Ctrl+C pour arrêter ; les fichiers du projet sont modifiés directement.)\n`));
