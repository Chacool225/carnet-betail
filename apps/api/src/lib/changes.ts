/** Modifications d'une fiche : ce qui change, avec la valeur avant et la valeur après. Stocké dans le journal d'audit (detail.changes). */
export interface Change {
  field: string;
  label: string;
  before: string | number | null;
  after: string | number | null;
}

const norm = (v: unknown): string | number | null => {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return v;
  const s = String(v).trim();
  return s === '' ? null : s;
};

/**
 * Compare avant et après, champ par champ. Seuls les champs présents dans `labels` sont suivis ;
 * un champ absent de `after` (undefined) n'est pas considéré comme modifié.
 */
export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>, labels: Record<string, string>): Change[] {
  const out: Change[] = [];
  for (const [field, label] of Object.entries(labels)) {
    if (after[field] === undefined) continue;
    const b = norm(before[field]);
    const a = norm(after[field]);
    if (b !== a) out.push({ field, label, before: b, after: a });
  }
  return out;
}

/** « nom, téléphone » à partir d'une liste de modifications (pour les phrases du journal). */
export function changedLabels(changes: unknown): string {
  if (!Array.isArray(changes)) return '';
  return changes.map((c) => (c && typeof c === 'object' ? String((c as Change).label ?? '') : '')).filter(Boolean).join(', ');
}
