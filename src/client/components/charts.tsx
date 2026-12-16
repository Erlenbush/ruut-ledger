import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";

/** Track an element's rendered width so SVG text renders at true pixel size. */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
import type { Point } from "../../shared/api";
import { dateTime, shortDate } from "../format";
import { SERIES } from "../tokens";

/**
 * Hand-rolled SVG charts following the dataviz skill: 2px lines, recessive
 * grid, one y-axis, hover crosshair + tooltip, legend for >= 2 series, and a
 * table view for accessibility. Values are step-wise (they only change when
 * the game state changes), so lines are drawn as steps.
 */

function stepPath(pts: { x: number; y: number }[]): string {
  if (!pts.length) return "";
  let d = `M${pts[0]!.x},${pts[0]!.y}`;
  for (let i = 1; i < pts.length; i++) d += `H${pts[i]!.x}V${pts[i]!.y}`;
  return d;
}

function nearestIndex(points: Point[], ts: number): number {
  let best = 0;
  for (let i = 1; i < points.length; i++) if (Math.abs(points[i]!.ts - ts) < Math.abs(points[best]!.ts - ts)) best = i;
  return best;
}

/** Single-series sparkline (no legend: one series). Extends the last value to `until`. */
export function Sparkline({
  points,
  until = Date.now() / 1000,
  since,
  width = 96,
  height = 24,
  format = (v: number) => String(v),
  label,
}: {
  points: Point[];
  until?: number;
  since?: number;
  width?: number;
  height?: number;
  format?: (v: number) => string;
  label: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  if (points.length === 0) return <span className="muted spark-empty">no history</span>;
  if (points.length === 1) return <span className="muted spark-empty">no change</span>;
  const t0 = since ?? points[0]!.ts;
  const t1 = Math.max(until, points.at(-1)!.ts, t0 + 1);
  const vs = points.map((p) => p.v);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const pad = 3;
  const x = (ts: number) => pad + ((ts - t0) / (t1 - t0)) * (width - pad * 2);
  const y = (v: number) => (hi === lo ? height / 2 : pad + (1 - (v - lo) / (hi - lo)) * (height - pad * 2));
  const pts = [...points.map((p) => ({ x: x(Math.max(p.ts, t0)), y: y(p.v) })), { x: x(t1), y: y(points.at(-1)!.v) }];
  const first = points[0]!.v;
  const last = points.at(-1)!.v;
  const onMove = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const ts = t0 + ((e.clientX - r.left - pad) / (r.width - pad * 2)) * (t1 - t0);
    setHover(nearestIndex(points, ts));
  };
  const h = hover != null ? points[hover]! : null;
  return (
    <span className="spark">
      <svg
        ref={ref}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${label}: ${format(first)} to ${format(last)} over ${Math.round((t1 - t0) / 86400)} days`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <path d={stepPath(pts)} fill="none" stroke={SERIES.primary} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {h && <circle cx={x(Math.max(h.ts, t0))} cy={y(h.v)} r={4} fill={SERIES.primary} stroke="var(--surface)" strokeWidth={2} />}
      </svg>
      {h && (
        <span className="spark-tip" role="status">
          {format(h.v)} · {shortDate(h.ts)}
        </span>
      )}
    </span>
  );
}

export interface Series {
  name: string;
  color: string;
  points: Point[];
}

/** Multi-series time chart with crosshair tooltip, legend and table view. */
export function TimeChart({
  series,
  format,
  height = 200,
  label,
}: {
  series: Series[];
  format: (v: number) => string;
  height?: number;
  label: string;
}) {
  const id = useId();
  const ref = useRef<SVGSVGElement>(null);
  const [hoverTs, setHoverTs] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [boxRef, width] = useWidth<HTMLDivElement>(340);
  const m = { l: 64, r: 12, t: 10, b: 24 };

  const all = series.flatMap((s) => s.points);
  const { t0, t1, lo, hi, ticks } = useMemo(() => {
    const ts = all.map((p) => p.ts);
    const vs = all.map((p) => p.v);
    const lo0 = Math.min(...vs);
    const hi0 = Math.max(...vs);
    const span = hi0 - lo0 || Math.max(1, hi0 * 0.1);
    const lo = Math.max(0, lo0 - span * 0.1);
    const hi = hi0 + span * 0.1;
    return { t0: Math.min(...ts), t1: Math.max(...ts), lo, hi, ticks: [...new Set([lo, (lo + hi) / 2, hi].map(Math.round))] };
  }, [all]);

  if (all.length === 0) return <p className="empty">No price history yet.</p>;
  const x = (ts: number) => m.l + (t1 === t0 ? 0.5 : (ts - t0) / (t1 - t0)) * (width - m.l - m.r);
  const y = (v: number) => m.t + (1 - (v - lo) / (hi - lo || 1)) * (height - m.t - m.b);

  const onMove = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * width;
    const ts = t0 + ((px - m.l) / (width - m.l - m.r)) * (t1 - t0);
    const longest = series.reduce((a, s) => (s.points.length > a.points.length ? s : a), series[0]!);
    setHoverTs(longest.points[nearestIndex(longest.points, ts)]?.ts ?? null);
  };
  const at = (s: Series, ts: number) => s.points.find((p) => p.ts === ts);

  return (
    <figure className="chart">
      {series.length > 1 && (
        <figcaption className="legend">
          {series.map((s) => (
            <span key={s.name} className="legend-item">
              <span className="legend-swatch" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
          <button className="link" onClick={() => setTable((t) => !t)} aria-controls={id}>
            {table ? "Chart" : "Table"}
          </button>
        </figcaption>
      )}
      {table ? (
        <div className="table-wrap" id={id}>
          <table className="data">
            <thead>
              <tr>
                <th>Time</th>
                {series.map((s) => (
                  <th key={s.name}>{s.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...new Set(all.map((p) => p.ts))]
                .sort((a, b) => b - a)
                .map((ts) => (
                  <tr key={ts}>
                    <td>{dateTime(ts)}</td>
                    {series.map((s) => {
                      const p = at(s, ts);
                      return <td key={s.name}>{p ? format(p.v) : "—"}</td>;
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-box" ref={boxRef}>
          <svg
            ref={ref}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={label}
            id={id}
            onPointerMove={onMove}
            onPointerLeave={() => setHoverTs(null)}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line x1={m.l} x2={width - m.r} y1={y(v)} y2={y(v)} className="grid" />
                <text x={m.l - 6} y={y(v)} className="axis" textAnchor="end" dominantBaseline="middle">
                  {format(v)}
                </text>
              </g>
            ))}
            <text x={m.l} y={height - 6} className="axis">
              {shortDate(t0)}
            </text>
            {t1 !== t0 && (
              <text x={width - m.r} y={height - 6} className="axis" textAnchor="end">
                {shortDate(t1)}
              </text>
            )}
            {series.map((s) => (
              <g key={s.name}>
                <path d={stepPath(s.points.map((p) => ({ x: x(p.ts), y: y(p.v) })))} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" />
                {/* Few points: show each as a marker so a single observation is visible. */}
                {s.points.length <= 3 &&
                  s.points.map((p) => <circle key={p.ts} cx={x(p.ts)} cy={y(p.v)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
              </g>
            ))}
            {hoverTs != null && (
              <g>
                <line x1={x(hoverTs)} x2={x(hoverTs)} y1={m.t} y2={height - m.b} className="crosshair" />
                {series.map((s) => {
                  const p = at(s, hoverTs);
                  return p ? <circle key={s.name} cx={x(p.ts)} cy={y(p.v)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} /> : null;
                })}
              </g>
            )}
          </svg>
          {hoverTs != null && (
            <div className="tooltip" style={{ left: `${(x(hoverTs) / width) * 100}%` }} role="status">
              <div className="tooltip-time">{dateTime(hoverTs)}</div>
              {series.map((s) => {
                const p = at(s, hoverTs);
                return (
                  <div key={s.name}>
                    <span className="legend-swatch" style={{ background: s.color }} /> {s.name}: <strong>{p ? format(p.v) : "—"}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
