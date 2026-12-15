/**
 * What saving manual time [start, end) over clashing entries does: each entry keeps the parts
 * outside the new time (trimmed, split in two, or removed), and the new time is added. Mirrors the
 * server's trimming so the preview shows exactly what will happen. Times are ms since the epoch.
 */
export function overlapPlan(start, end, conflicts) {
  const changes = conflicts.map((c) => {
    const s = Date.parse(c.start_at);
    const e = Date.parse(c.end_at);
    const keep = [];
    if (s < start) keep.push({ s, e: Math.min(e, start) });
    if (e > end) keep.push({ s: Math.max(s, end), e });
    const result = keep.length === 0 ? 'removed' : keep.length === 2 ? 'split' : 'trimmed';
    return { ...c, s, e, keep, result, replaced: { s: Math.max(s, start), e: Math.min(e, end) } };
  });
  const after = [
    ...changes.flatMap((c) => c.keep.map((k) => ({ ...k, source: c.source, project_name: c.project_name }))),
    { s: start, e: end, source: 'new' },
  ].sort((a, b) => a.s - b.s);
  const from = Math.min(start, ...changes.map((c) => c.s));
  const to = Math.max(end, ...changes.map((c) => c.e));
  const sum = (list) => list.reduce((t, x) => t + (x.e - x.s), 0);
  return {
    from,
    to,
    changes,
    after,
    beforeMs: sum(changes),
    replacedMs: sum(changes.map((c) => c.replaced)),
    afterMs: sum(after),
  };
}
