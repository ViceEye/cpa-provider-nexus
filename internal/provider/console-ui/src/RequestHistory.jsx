import React, { useEffect, useMemo, useRef, useState } from 'react';
import './RequestHistory.css';

// Map CPA recent_requests buckets onto right-aligned cells, 1:1 with the
// official panel. Each bucket keeps its success rate so the status bar uses
// the same red -> amber -> green interpolation as CPA.
const STATUS_CELLS = 20;
const STATUS_CELL_MS = 10 * 60 * 1000;

function pad2(n) {
  return n.toString().padStart(2, '0');
}

function clock(ms) {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

// One detail per right-aligned cell: state + counts + time window, so each
// block can show the same hover tooltip the official panel does.
function buildStatusCells(recent) {
  const buckets = Array.isArray(recent) ? recent : [];
  const tail = buckets.slice(-STATUS_CELLS);
  const pad = STATUS_CELLS - tail.length;
  const stats = [
    ...Array.from({ length: pad }, () => ({ success: 0, failed: 0 })),
    ...tail.map((b) => ({
      time: b?.time,
      start: b?.start,
      success: Number(b?.success) || 0,
      failed: Number(b?.failed ?? b?.failure) || 0,
    })),
  ];
  const windowStart = (Math.floor(Date.now() / STATUS_CELL_MS) + 1 - STATUS_CELLS) * STATUS_CELL_MS;
  return stats.map((b, i) => {
    const total = b.success + b.failed;
    const state =
      total === 0 ? 'idle' : b.failed === 0 ? 'success' : b.success === 0 ? 'failure' : 'mixed';
    const startTime = b.start ? b.start * 1000 : windowStart + i * STATUS_CELL_MS;
    return {
      state,
      rate: total > 0 ? b.success / total : -1,
      success: b.success,
      failure: b.failed,
      time: b.time || `${clock(startTime)} – ${clock(startTime + STATUS_CELL_MS)}`,
    };
  });
}

function rateToColor(rate) {
  const t = Math.max(0, Math.min(1, rate));
  const segment = t < 0.5 ? 0 : 1;
  const localT = segment === 0 ? t * 2 : (t - 0.5) * 2;
  const stops = [
    [239, 68, 68],
    [250, 204, 21],
    [34, 197, 94],
  ];
  const from = stops[segment];
  const to = stops[segment + 1];
  const rgb = from.map((value, index) => Math.round(value + (to[index] - value) * localT));
  return `rgb(${rgb.join(', ')})`;
}

export function RequestHistory({ success, failure, recent }) {
  const cells = useMemo(() => buildStatusCells(recent), [recent]);
  const ok = cells.reduce((n, c) => n + c.success, 0);
  const bad = cells.reduce((n, c) => n + c.failure, 0);
  const total = ok + bad;
  const hasData = total > 0;
  const successRate = hasData ? (ok / total) * 100 : 0;
  const [active, setActive] = useState(null);
  const bar = useRef(null);
  const open = active !== null;
  useEffect(() => {
    if (!open) return;
    const dismiss = (e) => {
      if (!bar.current?.contains(e.target)) setActive(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  const rateClass = !hasData
    ? ''
    : successRate >= 90
      ? 'statusRateHigh'
      : successRate >= 50
        ? 'statusRateMedium'
        : 'statusRateLow';
  const rounded = successRate.toFixed(1);
  const rateText = hasData ? `${rounded.endsWith('.0') ? rounded.slice(0, -2) : rounded}%` : '--';
  return (
    <div className="health">
      <div className="healthHead">
        <span className="healthLabel">{success == null ? '近期请求记录' : '请求记录'}</span>
        <span className="healthCounts">
          <span className={`countOk ${(success ?? ok) > 0 ? 'countLive' : ''}`}>
            成功 {success ?? ok}
          </span>
          <span className={`countFail ${(failure ?? bad) > 0 ? 'countLive' : ''}`}>
            失败 {failure ?? bad}
          </span>
        </span>
      </div>
      <div className="statusBar">
        <div
          className="statusBlocks"
          ref={bar}
          tabIndex={0}
          role="group"
          aria-label="最近 20 个十分钟时段"
          onFocus={(e) => {
            if (e.target.matches(':focus-visible')) setActive(STATUS_CELLS - 1);
          }}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setActive(null);
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              setActive((old) =>
                Math.max(
                  0,
                  Math.min(
                    STATUS_CELLS - 1,
                    (old ?? STATUS_CELLS - 1) + (e.key === 'ArrowLeft' ? -1 : 1),
                  ),
                ),
              );
            }
          }}
        >
          {cells.map((c, i) => (
            <div
              className={`statusBlockWrapper${active === i ? ' statusBlockActive' : ''}`}
              key={i}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setActive(i);
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === 'mouse') setActive(null);
              }}
              onPointerUp={(e) => {
                if (e.pointerType !== 'mouse') setActive((old) => (old === i ? null : i));
              }}
            >
              <div
                className={`statusBlock statusBlock-${c.state}`}
                style={c.rate >= 0 ? { backgroundColor: rateToColor(c.rate) } : undefined}
              />
              {active === i && (
                <div
                  className="statusTooltip"
                  role="tooltip"
                  aria-live="polite"
                  style={{
                    left: `clamp(0px, ${((i + 0.5) * 100) / STATUS_CELLS}% - 86px, 100% - 172px)`,
                  }}
                >
                  <span className="tooltipTime">{c.time}</span>
                  {c.success + c.failure > 0 ? (
                    <span className="tooltipStats">
                      <span className="tooltipSuccess">成功 {c.success}</span>
                      <span className="tooltipFailure">失败 {c.failure}</span>
                      <span>({(c.rate * 100).toFixed(1)}%)</span>
                    </span>
                  ) : (
                    <span className="tooltipStats">无请求</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        <span className={`statusRate ${rateClass}`} title="最近 20 个时段的请求成功率">
          {rateText}
        </span>
      </div>
    </div>
  );
}
