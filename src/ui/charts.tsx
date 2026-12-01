/** Простые SVG-графики без библиотек. Цвета берутся из CSS-переменных темы. */

interface LinePoint {
  label: string;
  value: number;
}

export function ScoreLine({ points }: { points: LinePoint[] }) {
  const W = 640;
  const H = 200;
  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 26;
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const x = (i: number) => padL + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => padT + ih - (v / 100) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const bands = [
    { v: 90, label: '5' },
    { v: 75, label: '4' },
    { v: 50, label: '3' },
  ];
  return (
    <svg class="chart chart-line" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Результаты последних ${points.length} зачётов в процентах`}>
      {bands.map((b) => (
        <g key={b.v}>
          <line x1={padL} x2={W - padR} y1={y(b.v)} y2={y(b.v)} class="grid" />
          <text x={padL - 6} y={y(b.v) + 4} class="axis" text-anchor="end">
            {b.label}
          </text>
        </g>
      ))}
      <line x1={padL} x2={W - padR} y1={y(0)} y2={y(0)} class="base" />
      <path d={path} class="line" />
      {points.map((p, i) => (
        <circle key={i} cx={x(i)} cy={y(p.value)} r={3.5} class="dot">
          <title>
            {p.label}: {p.value}%
          </title>
        </circle>
      ))}
      {points.length > 1 && (
        <>
          <text x={padL} y={H - 6} class="axis">
            {points[0].label}
          </text>
          <text x={W - padR} y={H - 6} class="axis" text-anchor="end">
            {points[points.length - 1].label}
          </text>
        </>
      )}
    </svg>
  );
}

export interface Bar {
  label: string;
  value: number;
  note: string;
}

/** Горизонтальные полосы: точность по командам, от худшей к лучшей. */
export function Bars({ bars }: { bars: Bar[] }) {
  return (
    <div class="bars" role="list">
      {bars.map((b) => (
        <div class="bar-row" role="listitem" key={b.label}>
          <code class="bar-label">{b.label}</code>
          <div class="bar-track" aria-hidden="true">
            <div class={`bar-fill ${b.value < 50 ? 'is-low' : b.value < 75 ? 'is-mid' : ''}`} style={{ width: `${Math.max(b.value, 2)}%` }} />
          </div>
          <span class="bar-val">
            {b.value}% <small>{b.note}</small>
          </span>
        </div>
      ))}
    </div>
  );
}
