import type { Change } from '../api/types';

const show = (v: string | number | null): string => (v === null || v === '' ? '—' : String(v));

/** « Nom : Awa Koné → Awa K. » : la valeur avant et la valeur après d'une modification. */
export function ChangeList({ changes }: { changes?: Change[] | null }) {
  if (!changes?.length) return null;
  return (
    <ul className="changes" aria-label="Modifications">
      {changes.map((c) => (
        <li key={c.field}>
          <b>{c.label}</b> : <del className="before">{show(c.before)}</del> <span aria-hidden="true">→</span> <ins className="after">{show(c.after)}</ins>
          <span className="sr-only"> (avant : {show(c.before)}, après : {show(c.after)})</span>
        </li>
      ))}
    </ul>
  );
}
