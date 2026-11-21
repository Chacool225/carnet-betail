// Carte schématique de la Côte d'Ivoire, dessinée en SVG : aucun fond de carte en ligne, elle marche hors connexion.
// Le contour est simplifié (≈ 40 points) : il situe les zones, il ne sert pas à mesurer.
const OUTLINE: [number, number][] = [
  [-8.3, 10.15], [-7.5, 10.4], [-6.6, 10.4], [-5.9, 10.35], [-5.4, 10.4], [-4.9, 10.5], [-4.35, 10.75], [-3.6, 10.7], [-3.0, 10.7],
  [-2.75, 10.2], [-2.7, 9.5], [-2.7, 9.0], [-2.55, 8.2], [-2.6, 7.6], [-2.8, 7.0], [-3.2, 6.4], [-2.95, 5.6], [-2.75, 5.15],
  [-3.5, 5.1], [-4.5, 5.25], [-5.5, 5.0], [-6.5, 4.35], [-7.5, 4.36],
  [-7.55, 5.3], [-7.9, 5.9], [-8.3, 6.3], [-8.45, 7.0], [-8.55, 7.6], [-8.4, 7.7], [-8.2, 8.5], [-8.5, 9.5],
];
const LNG0 = -8.8, LNG1 = -2.4, LAT0 = 4.2, LAT1 = 10.95;
const W = 380, H = Math.round((W * (LAT1 - LAT0)) / ((LNG1 - LNG0) * Math.cos((7.5 * Math.PI) / 180)));
const px = (lng: number) => ((lng - LNG0) / (LNG1 - LNG0)) * W;
const py = (lat: number) => ((LAT1 - lat) / (LAT1 - LAT0)) * H;
const PATH = OUTLINE.map(([lng, lat], i) => `${i ? 'L' : 'M'}${px(lng).toFixed(1)},${py(lat).toFixed(1)}`).join(' ') + 'Z';

export interface MapPoint { id: string; name: string; lat: number; lng: number; count: number; tone: 'red' | 'amber' | 'blue' }

/** Une bulle par zone : plus elle est grosse, plus il y a d'alertes ; la couleur suit la gravité la plus haute. Cliquer une bulle la sélectionne. */
export function CiMap({ points, selected, onSelect, label }: { points: MapPoint[]; selected?: string; onSelect?: (p: MapPoint) => void; label: string }) {
  const max = Math.max(1, ...points.map((p) => p.count));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={label} className="cimap">
      <path d={PATH} className="ci-land" />
      {points.map((p) => {
        const r = p.count ? 11 + 16 * Math.sqrt(p.count / max) : 6;
        const on = selected === p.id;
        return (
          <g key={p.id} className={`ci-pt ${p.count ? p.tone : 'none'} ${on ? 'on' : ''}`} tabIndex={onSelect ? 0 : undefined} role={onSelect ? 'button' : undefined}
            aria-pressed={onSelect ? on : undefined} aria-label={`${p.name} : ${p.count}`}
            onClick={() => onSelect?.(p)} onKeyDown={(e) => { if (onSelect && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(p); } }}>
            <circle cx={px(p.lng)} cy={py(p.lat)} r={r}><title>{`${p.name} : ${p.count}`}</title></circle>
            {p.count > 0 && <text x={px(p.lng)} y={py(p.lat) + 4} textAnchor="middle" className="ci-n">{p.count}</text>}
            <text x={px(p.lng)} y={py(p.lat) + r + 12} textAnchor="middle" className="ci-l">{p.name}</text>
          </g>
        );
      })}
    </svg>
  );
}
