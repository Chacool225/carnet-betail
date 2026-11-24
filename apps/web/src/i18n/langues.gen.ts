// Généré par `pnpm --filter @carnet/web langue:sync` à partir de ajoutelangue/langues.txt. Ne pas modifier à la main.
import d0 from './dyu.json';
import d1 from './bci.json';
import d2 from './sef.json';
import d3 from './gro.json';
import d4 from './bet.json';

export const EXTRA_DICTS: Record<string, Record<string, string>> = { "dyu": d0 as Record<string, string>, "bci": d1 as Record<string, string>, "sef": d2 as Record<string, string>, "gro": d3 as Record<string, string>, "bet": d4 as Record<string, string>, };
export const EXTRA_LANGS: { code: string; label: string; htmlLang: string }[] = [
  { code: "dyu", label: "Dioula", htmlLang: "dyu" },
  { code: "bci", label: "Baoulé", htmlLang: "bci" },
  { code: "sef", label: "senoufo", htmlLang: "sef" },
  { code: "gro", label: "Gouro", htmlLang: "gro" },
  { code: "bet", label: "bété", htmlLang: "bet" },
];
