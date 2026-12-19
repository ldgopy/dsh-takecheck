// The workbench and chat tools load the same pure scoring function.
type Ranked = { checks: string[]; issues: { priority: string }[] };
export function priority(take: Ranked) {
  return take.issues.reduce((n, i) => n + (i.priority === "high" ? 10 : 1), 0);
}
export function best(takes: Ranked[]) {
  if (takes.length < 2 || takes.some((t) => t.checks.join() !== takes[0].checks.join())) return null;
  const sorted = takes.map((t, i) => ({ score: priority(t), i })).sort((a, b) => a.score - b.score);
  return sorted[0].score === sorted[1].score ? null : sorted[0].i;
}
