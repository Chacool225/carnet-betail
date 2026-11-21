// Lecture d'un fichier CSV exporté d'Excel : séparateur « ; » (Excel français) ou « , » ou tabulation, guillemets, BOM UTF-8.
export interface ParsedCsv { headers: string[]; rows: Record<string, string>[] }

export function parseCsv(input: string): ParsedCsv {
  const text = input.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => (first.match(new RegExp(c === '\t' ? '\\t' : `\\${c}`, 'g')) ?? []).length;
  const delim = [';', ',', '\t'].sort((a, b) => count(b) - count(a))[0]!;
  const table: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); table.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); table.push(row); }
  const lines = table.filter((r) => r.some((c) => c.trim() !== ''));
  const headers = (lines[0] ?? []).map((h) => h.trim());
  const rows = lines.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()])));
  return { headers, rows };
}

/** Modèle à télécharger : en-têtes + 3 exemples. Séparateur « ; » et BOM pour qu'Excel affiche bien les accents. */
export const IMPORT_TEMPLATE = '﻿espece;nom;race;sexe;naissance;effectif;poids;boucle;zone\r\nbovin;Rosalie;Zébu;F;12/03/2023;;310;;\r\nvolaille;Bande 1;Poulet de chair;;;120;;;\r\novin;Bélier 1;Djallonké;M;05/11/2024;;42;;\r\n';
