import React, { useMemo, useState } from 'react';
import type { MetricsResponse } from '../types';
import { formatLocalTime } from './StatusBadge';

interface MetricChartProps {
  data: MetricsResponse | null;
  height?: number;
}

export const MetricChart: React.FC<MetricChartProps> = ({ data, height = 220 }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const chart = useMemo(() => {
    if (!data || !data.points.length) return null;
    const pts = data.points;
    const numericVals = pts
      .map((p) => p.metric_value)
      .filter((v): v is number => v !== null && !Number.isNaN(v));

    if (!numericVals.length) return { pts, emptyMetrics: true as const };

    const candidates = [...numericVals];
    if (data.warning_threshold != null && data.warning_threshold <= Math.max(...numericVals) * 2.5) {
      candidates.push(data.warning_threshold);
    }
    if (data.critical_threshold != null && data.critical_threshold <= Math.max(...numericVals) * 2.5) {
      candidates.push(data.critical_threshold);
    }

    const rawMin = Math.min(...candidates, 0);
    const rawMax = Math.max(...candidates);
    const span = Math.max(rawMax - rawMin, 1);
    const minY = Math.max(0, rawMin - span * 0.05);
    const maxY = rawMax + span * 0.12;

    const width = 640;
    const padL = 52;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const toX = (i: number) =>
      pts.length === 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW;
    const toY = (v: number) => padT + plotH - ((v - minY) / (maxY - minY)) * plotH;

    let pathD = '';
    let areaD = '';
    let inSegment = false;
    let segStartX = padL;
    let lastX = padL;

    const coords: Array<{ x: number; y: number | null; p: (typeof pts)[number]; idx: number }> = [];

    pts.forEach((p, idx) => {
      const x = toX(idx);
      if (p.metric_value == null) {
        if (inSegment) {
          areaD += ` L ${lastX.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${segStartX.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
          inSegment = false;
        }
        coords.push({ x, y: null, p, idx });
      } else {
        const y = toY(p.metric_value);
        coords.push({ x, y, p, idx });
        if (!inSegment) {
          pathD += ` M ${x.toFixed(1)} ${y.toFixed(1)}`;
          areaD += ` M ${x.toFixed(1)} ${y.toFixed(1)}`;
          segStartX = x;
          inSegment = true;
        } else {
          pathD += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
          areaD += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
        }
        lastX = x;
      }
    });

    if (inSegment) {
      areaD += ` L ${lastX.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${segStartX.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
    }

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => {
      const v = minY + (maxY - minY) * r;
      return { val: v, y: toY(v) };
    });

    const warnY =
      data.warning_threshold != null && data.warning_threshold <= maxY && data.warning_threshold >= minY
        ? toY(data.warning_threshold)
        : null;
    const critY =
      data.critical_threshold != null && data.critical_threshold <= maxY && data.critical_threshold >= minY
        ? toY(data.critical_threshold)
        : null;

    return {
      pts,
      emptyMetrics: false as const,
      width,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      pathD,
      areaD,
      coords,
      yTicks,
      warnY,
      critY,
      minVal: Math.min(...numericVals),
      maxVal: Math.max(...numericVals),
      avgVal: numericVals.reduce((a, b) => a + b, 0) / numericVals.length,
    };
  }, [data, height]);

  if (!data || !chart) {
    return (
      <div className="flex h-44 items-center justify-center rounded-lg border border-slate-800 bg-slate-950/60 text-xs text-slate-500">
        Aucune donnée historique disponible pour cette période.
      </div>
    );
  }

  if (chart.emptyMetrics) {
    return (
      <div className="flex h-44 flex-col items-center justify-center rounded-lg border border-slate-800 bg-slate-950/60 text-xs text-slate-400">
        <span>Aucune mesure numérique sur la période ({chart.pts.length} checks sans réponse).</span>
      </div>
    );
  }

  const hovered = hoverIdx != null ? chart.coords[hoverIdx] : null;
  const unit = data.unit || '';

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-slate-400">
          <span>
            Min: <strong className="font-mono text-slate-200">{chart.minVal.toFixed(1)} {unit}</strong>
          </span>
          <span>
            Moy: <strong className="font-mono text-sky-300">{chart.avgVal.toFixed(1)} {unit}</strong>
          </span>
          <span>
            Max: <strong className="font-mono text-slate-200">{chart.maxVal.toFixed(1)} {unit}</strong>
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          {data.warning_threshold != null && (
            <span className="flex items-center gap-1 text-amber-400">
              <span className="inline-block h-0.5 w-3 border-t border-dashed border-amber-400" />
              Warn: {data.warning_threshold} {unit}
            </span>
          )}
          {data.critical_threshold != null && (
            <span className="flex items-center gap-1 text-rose-400">
              <span className="inline-block h-0.5 w-3 border-t border-dashed border-rose-400" />
              Crit: {data.critical_threshold} {unit}
            </span>
          )}
        </div>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${chart.width} ${height}`}
          className="h-auto w-full select-none overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={`grad-${data.service_id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal grid lines */}
          {chart.yTicks.map((t, i) => (
            <g key={i}>
              <line
                x1={chart.padL}
                x2={chart.width - chart.padR}
                y1={t.y}
                y2={t.y}
                className="stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={chart.padL - 8}
                y={t.y + 3.5}
                textAnchor="end"
                className="fill-slate-500 font-mono text-[10px]"
              >
                {t.val >= 1000 ? `${(t.val / 1000).toFixed(1)}k` : t.val.toFixed(t.val < 10 ? 1 : 0)}
              </text>
            </g>
          ))}

          {/* Threshold lines */}
          {chart.warnY != null && (
            <line
              x1={chart.padL}
              x2={chart.width - chart.padR}
              y1={chart.warnY}
              y2={chart.warnY}
              stroke="#f59e0b"
              strokeWidth="1.2"
              strokeDasharray="4 4"
              opacity="0.8"
            />
          )}
          {chart.critY != null && (
            <line
              x1={chart.padL}
              x2={chart.width - chart.padR}
              y1={chart.critY}
              y2={chart.critY}
              stroke="#ef4444"
              strokeWidth="1.2"
              strokeDasharray="4 4"
              opacity="0.85"
            />
          )}

          {/* Area & Line */}
          <path d={chart.areaD} fill={`url(#grad-${data.service_id})`} />
          <path d={chart.pathD} fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinejoin="round" />

          {/* Status anomaly markers */}
          {chart.coords.map((c) => {
            if (c.y == null) {
              return (
                <circle
                  key={c.idx}
                  cx={c.x}
                  cy={chart.padT + chart.plotH}
                  r="3"
                  className="fill-rose-500"
                />
              );
            }
            if (c.p.status === 'WARNING' || c.p.status === 'CRITICAL') {
              return (
                <circle
                  key={c.idx}
                  cx={c.x}
                  cy={c.y}
                  r="3.2"
                  className={c.p.status === 'CRITICAL' ? 'fill-rose-500' : 'fill-amber-400'}
                />
              );
            }
            return null;
          })}

          {/* Hover vertical guide & active point */}
          {hovered && (
            <g>
              <line
                x1={hovered.x}
                x2={hovered.x}
                y1={chart.padT}
                y2={chart.padT + chart.plotH}
                stroke="#64748b"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
              {hovered.y != null && (
                <circle cx={hovered.x} cy={hovered.y} r="4.5" fill="#38bdf8" stroke="#0f172a" strokeWidth="2" />
              )}
            </g>
          )}

          {/* Interactive hit zones */}
          {chart.coords.map((c) => {
            const step = chart.plotW / Math.max(chart.coords.length, 1);
            return (
              <rect
                key={`hit-${c.idx}`}
                x={Math.max(chart.padL, c.x - step / 2)}
                y={chart.padT}
                width={Math.max(step, 4)}
                height={chart.plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(c.idx)}
              />
            );
          })}

          {/* X-axis start/mid/end labels */}
          {[0, Math.floor(chart.pts.length / 2), chart.pts.length - 1]
            .filter((v, i, arr) => arr.indexOf(v) === i)
            .map((i) => {
              const p = chart.pts[i];
              const x = chart.coords[i].x;
              return (
                <text
                  key={`xl-${i}`}
                  x={x}
                  y={height - 6}
                  textAnchor={i === 0 ? 'start' : i === chart.pts.length - 1 ? 'end' : 'middle'}
                  className="fill-slate-500 font-mono text-[10px]"
                >
                  {p.checked_at.slice(11, 16)}
                </text>
              );
            })}
        </svg>

        {hovered && (
          <div className="pointer-events-none absolute right-3 top-2 rounded-lg border border-slate-700 bg-slate-900/95 px-2.5 py-1.5 text-[11px] shadow-xl">
            <div className="font-mono text-slate-400">{formatLocalTime(hovered.p.checked_at)}</div>
            <div className="mt-0.5 flex items-center gap-2">
              <span className="font-semibold text-slate-100">
                {hovered.p.metric_value != null ? `${hovered.p.metric_value} ${unit}` : 'No response'}
              </span>
              <span
                className={`rounded px-1 text-[10px] font-bold ${
                  hovered.p.status === 'OK'
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : hovered.p.status === 'WARNING'
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-rose-500/20 text-rose-400'
                }`}
              >
                {hovered.p.status}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
