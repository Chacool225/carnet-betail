// Abréviation proposée pour une langue : table des langues courantes (codes ISO 639-3) sinon 3 lettres tirées du nom.
// Les codes de la table sont ceux que je connais ; pour une langue peu documentée, vérifiez sur iso639-3.sil.org avant de vous y fier.
const TABLE = {
  dioula: 'dyu', jula: 'dyu', dyula: 'dyu', baoule: 'bci', bambara: 'bam', bamanankan: 'bam', malinke: 'mlq', maninka: 'mlq',
  senoufo: 'sef', senufo: 'sef', cebaara: 'sef', bete: 'bev', agni: 'any', anyi: 'any', gouro: 'goa', guro: 'goa', yacouba: 'dnj', dan: 'dnj',
  attie: 'ati', abbey: 'abb', abe: 'aba', gagou: 'ggu', lobi: 'lob', koulango: 'nku', kulango: 'nku', moore: 'mos', mossi: 'mos',
  peul: 'ful', peulh: 'ful', fulfulde: 'ful', haoussa: 'hau', hausa: 'hau', wolof: 'wol', twi: 'twi', ewe: 'ewe', fon: 'fon', yoruba: 'yor',
  lingala: 'lin', swahili: 'swa', kinyarwanda: 'kin', anglais: 'eng', english: 'eng', arabe: 'ara', portugais: 'por', espagnol: 'spa',
};
const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

/** → { code, source: 'table' | 'nom', alternatives: [...] } ; évite les codes déjà pris (`taken`). */
export function suggestCode(name, taken = []) {
  const n = plain(name);
  if (n.length < 2) return { code: '', source: 'nom', alternatives: [] };
  const used = new Set(['fr', ...taken]);
  const cand = [];
  if (TABLE[n]) cand.push([TABLE[n], 'table']);
  const l = n.split('');
  [n.slice(0, 3), l[0] + (l[2] ?? '') + (l[1] ?? ''), l[0] + l.at(-2) + l.at(-1), l[0] + l[1] + l.at(-1), l[0] + l.at(-1) + (l[1] ?? '')]
    .filter((c) => c.length === 3).forEach((c) => cand.push([c, 'nom']));
  const free = cand.filter(([c], i, a) => !used.has(c) && a.findIndex(([x]) => x === c) === i);
  const [first, ...rest] = free;
  return first ? { code: first[0], source: first[1], alternatives: rest.slice(0, 3).map(([c]) => c) } : { code: '', source: 'nom', alternatives: [] };
}
