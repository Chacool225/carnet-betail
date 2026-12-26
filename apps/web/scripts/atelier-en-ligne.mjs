// Atelier des langues EN LIGNE.
//   node scripts/atelier-en-ligne.mjs dev            compile l'interface et lance l'atelier sur http://localhost:5181 (pour essayer chez vous)
//   node scripts/atelier-en-ligne.mjs pack [dossier] prépare un dossier AUTONOME à mettre en ligne (par défaut : ../../atelier-en-ligne)
// Le dossier préparé ne contient rien de l'application : seulement l'atelier, le français de référence et vos langues actuelles.
import { build } from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { i18nDir, readJson, readLangues } from './langues.mjs';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(web, 'studio-online');

export async function buildUi(outDir = join(src, 'dist')) {
  mkdirSync(outDir, { recursive: true });
  await build({ entryPoints: [join(src, 'src/main.tsx')], bundle: true, format: 'esm', target: 'es2022', minify: true, outfile: join(outDir, 'app.js'), jsx: 'automatic', loader: { '.css': 'css' }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
  copyFileSync(join(src, 'index.html'), join(outDir, 'index.html'));
}

/** Langues et textes déjà écrits dans le projet : l'atelier en ligne démarre avec (les voix ne sont pas reprises, elles sont à enregistrer). */
export function writeSeed(dir) {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(join(dir, 'tr'), { recursive: true });
  const { langs } = readLangues(), fr = readJson('fr.json');
  writeFileSync(join(dir, 'langs.json'), JSON.stringify(langs, null, 1) + '\n');
  for (const l of langs) {
    const f = join(i18nDir, `${l.code}.json`); if (!existsSync(f)) continue;
    const d = JSON.parse(readFileSync(f, 'utf8'));
    writeFileSync(join(dir, 'tr', `${l.code}.json`), JSON.stringify(Object.fromEntries(Object.entries(d).filter(([k, v]) => k in fr && String(v).trim())), null, 1) + '\n');
  }
  return langs;
}

const DOCKERFILE = `FROM node:22-slim
# ffmpeg convertit les enregistrements (micro ou fichier) en mp3, le seul format lu par l'application.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
ENV NODE_ENV=production DATA_DIR=/data PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
`;

export async function pack(target) {
  const out = resolve(target);
  // On remet le dossier à neuf SAUF « .git » : si vous l'avez relié à GitHub, ce lien doit survivre aux mises à jour.
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out)) if (f !== '.git') rmSync(join(out, f), { recursive: true, force: true });
  await buildUi(join(out, 'dist'));
  copyFileSync(join(src, 'server.mjs'), join(out, 'server.mjs'));
  copyFileSync(join(src, 'zip.mjs'), join(out, 'zip.mjs'));
  copyFileSync(join(web, 'studio/codes.mjs'), join(out, 'codes.mjs')); // copie autonome (le fichier du projet ne fait que renvoyer vers l'Atelier local)
  copyFileSync(join(i18nDir, 'fr.json'), join(out, 'fr.json'));
  const langs = writeSeed(join(out, 'seed'));
  writeFileSync(join(out, 'Dockerfile'), DOCKERFILE);
  writeFileSync(join(out, '.dockerignore'), 'data\n.git\nnode_modules\n');
  writeFileSync(join(out, '.gitignore'), 'data/\nnode_modules/\n.env\n');
  writeFileSync(join(out, 'package.json'), JSON.stringify({ name: 'atelier-des-langues', version: '1.0.0', private: true, type: 'module', engines: { node: '>=22' }, scripts: { start: 'node server.mjs' } }, null, 2) + '\n');
  if (existsSync(join(src, 'LISEZ-MOI.md'))) copyFileSync(join(src, 'LISEZ-MOI.md'), join(out, 'LISEZ-MOI.md'));
  return { out, langs };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cmd = process.argv[2];
  if (cmd === 'dev') {
    await buildUi();
    const seed = join(src, '.dev-seed'); writeSeed(seed);
    const { createOnline } = await import(pathToFileURL(join(src, 'server.mjs')).href);
    const adminCode = process.env.ADMIN_CODE ?? randomBytes(9).toString('base64url');
    const port = Number(process.env.PORT ?? 5181);
    createOnline({ adminCode, dataDir: process.env.DATA_DIR ?? join(src, '.data'), frPath: join(i18nDir, 'fr.json'), seedDir: seed })
      .listen(port, '127.0.0.1', () => console.log(`\nAtelier des langues EN LIGNE (essai local) : http://localhost:${port}\nCode administrateur : ${adminCode}\n(Ctrl+C pour arrêter ; les données d'essai sont dans studio-online/.data)\n`));
  } else if (cmd === 'pack') {
    const { out, langs } = await pack(process.argv[3] ?? join(web, '../../atelier-en-ligne'));
    console.log(`\nDossier prêt : ${out}\nLangues reprises : ${langs.map((l) => `${l.label} (${l.code})`).join(', ') || 'aucune'}\n`);
  } else console.log('Usage : node scripts/atelier-en-ligne.mjs dev | pack [dossier]');
}
