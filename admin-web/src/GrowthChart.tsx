import type { UserGrowth } from './types';

interface GrowthChartProps {
  growth: UserGrowth;
}

const WIDTH = 720;
const HEIGHT = 180;
const PAD = { top: 12, right: 12, bottom: 24, left: 40 };

const dayLabel = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const label = (date: string) => dayLabel.format(new Date(`${date}T12:00:00`));

/// Le nombre de comptes au soir de chaque jour, et les inscrits du jour en
/// barres sous la courbe.
///
/// L'axe ne part pas de zero : sur une base de quelques dizaines de comptes,
/// trois inscriptions dans le mois feraient une ligne plate, et c'est
/// precisement leur pente qu'on vient lire. Les deux bornes sont ecrites,
/// pour qu'on ne lise pas un doublement la ou il n'y a que trois comptes.
export function GrowthChart({ growth }: GrowthChartProps) {
  const { days } = growth;
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return null;

  const totals = days.map((day) => day.total);
  const low = Math.max(0, Math.min(...totals) - 1);
  const high = Math.max(...totals, low + 1);
  const maxAdded = Math.max(...days.map((day) => day.added), 1);

  const plotWidth = WIDTH - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const step = plotWidth / Math.max(days.length - 1, 1);
  const x = (index: number) => PAD.left + index * step;
  const y = (total: number) => PAD.top + plotHeight * (1 - (total - low) / (high - low));

  const line = days.map((day, index) => `${index === 0 ? 'M' : 'L'}${x(index)},${y(day.total)}`);
  const area = `${line.join(' ')} L${x(days.length - 1)},${PAD.top + plotHeight} L${x(0)},${PAD.top + plotHeight} Z`;
  const barWidth = Math.max(step * 0.5, 2);

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`Évolution du nombre de comptes, de ${low} à ${high}`}
    >
      <line
        className="axis"
        x1={PAD.left}
        x2={WIDTH - PAD.right}
        y1={PAD.top + plotHeight}
        y2={PAD.top + plotHeight}
      />
      <text className="tick" x={PAD.left - 6} y={y(high) + 4} textAnchor="end">
        {high}
      </text>
      <text className="tick" x={PAD.left - 6} y={y(low) + 4} textAnchor="end">
        {low}
      </text>

      {days.map((day, index) =>
        day.added === 0 ? null : (
          <rect
            key={day.date}
            className="bar"
            x={x(index) - barWidth / 2}
            width={barWidth}
            y={PAD.top + plotHeight - (plotHeight * 0.35 * day.added) / maxAdded}
            height={(plotHeight * 0.35 * day.added) / maxAdded}
          />
        ),
      )}

      <path className="area" d={area} />
      <path className="line" d={line.join(' ')} />

      {days.map((day, index) => (
        <circle key={day.date} className="point" cx={x(index)} cy={y(day.total)} r={3}>
          <title>
            {label(day.date)} : {day.total} compte{day.total > 1 ? 's' : ''}
            {day.added > 0 ? `, ${day.added} inscrit${day.added > 1 ? 's' : ''} ce jour-là` : ''}
          </title>
        </circle>
      ))}

      <text className="tick" x={x(0)} y={HEIGHT - 6} textAnchor="start">
        {label(first.date)}
      </text>
      <text className="tick" x={x(days.length - 1)} y={HEIGHT - 6} textAnchor="end">
        {label(last.date)}
      </text>
    </svg>
  );
}
