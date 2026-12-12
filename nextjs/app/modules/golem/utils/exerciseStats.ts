import { ExerciseHistoryEntry, ExerciseHistorySet } from "../types/exercise";
import { ExerciseStat, ExerciseStats, StatCardData } from "../types/exerciseStat";
import { ChartDataPoint } from "../components/ProgressionChart";
import { calculateEstimatedOneRepMax } from "./calc";
import { HistoryRange } from "./format";

// A LoggedSet is one working set with the session it was logged in
type LoggedSet = ExerciseHistorySet & { session_id: string; started_at: Date | null };

// ─── Chart Grouping ─────────────────────────────────────────

type GroupingStrategy = "week" | "month" | "year";

// Pick weeks for 6 months, months for 1 year, and a size from the span of the data for any other range
function getGroupingStrategy(range: HistoryRange, dataPoints: ChartDataPoint[]): GroupingStrategy {
  if (range === "6m") return "week";
  if (range === "1y") return "month";
  if (dataPoints.length < 2) return "week";
  const spanMs = dataPoints[dataPoints.length - 1].date.getTime() - dataPoints[0].date.getTime();
  const spanYears = spanMs / (365.25 * 24 * 60 * 60 * 1000);
  if (spanYears < 1) return "week";
  if (spanYears < 3) return "month";
  return "year";
}

// Key a date by the Monday of its week, its month or its year
function getBucketKey(date: Date, strategy: GroupingStrategy): string {
  if (strategy === "year") return `${date.getFullYear()}`;
  if (strategy === "month") return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

  // Week: use Monday of that ISO week
  const monday = new Date(date);
  const dayOfWeek = monday.getDay();
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  monday.setDate(monday.getDate() + offsetToMonday);
  return `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, "0")}-${String(monday.getDate()).padStart(2, "0")}`;
}

// Turn a bucket key back into the date its bucket starts on
function getBucketDate(bucketKey: string, strategy: GroupingStrategy): Date {
  if (strategy === "year") return new Date(parseInt(bucketKey), 0, 1);
  const parts = bucketKey.split("-").map(Number);
  if (strategy === "month") return new Date(parts[0], parts[1] - 1, 1);
  return new Date(parts[0], parts[1] - 1, parts[2]); // week: Monday date
}

// Label a bucket's date for the chart's axis
function getBucketLabel(date: Date, strategy: GroupingStrategy): string {
  if (strategy === "year") return `${date.getFullYear()}`;
  if (strategy === "month") return date.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" }); // week
}

// Group per-session points into buckets, keeping the best value of each
function groupDataPoints(dataPoints: ChartDataPoint[], strategy: GroupingStrategy): ChartDataPoint[] {
  const buckets = new Map<string, ChartDataPoint[]>();
  for (const point of dataPoints) {
    const key = getBucketKey(point.date, strategy);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(point);
  }
  return Array.from(buckets.entries())
    .map(([key, points]) => {
      const bucketDate = getBucketDate(key, strategy);
      return {
        date: bucketDate,
        dateLabel: getBucketLabel(bucketDate, strategy),
        estimatedOneRepMax: Math.max(...points.map((point) => point.estimatedOneRepMax)),
      };
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

// ─── Set Selection ──────────────────────────────────────────

// Pick the set with the highest score, keeping the first in history order on a tie
function pickBest(sets: LoggedSet[], score: (set: LoggedSet) => number): LoggedSet {
  return sets.reduce((best, set) => (score(set) > score(best) ? set : best));
}

// Chart the best score of each session in date order, then group it by the range's period
function buildChartPoints(sets: LoggedSet[], score: (set: LoggedSet) => number, range: HistoryRange): ChartDataPoint[] {
  const bestBySession = new Map<string, { date: Date; value: number }>();
  for (const set of sets) {
    if (!set.started_at) continue;
    const value = score(set);
    const current = bestBySession.get(set.session_id);
    if (!current || value > current.value) bestBySession.set(set.session_id, { date: new Date(set.started_at), value });
  }
  const sessionPoints: ChartDataPoint[] = Array.from(bestBySession.values())
    .map(({ date, value }) => ({
      date,
      dateLabel: date.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      estimatedOneRepMax: value,
    }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  return groupDataPoints(sessionPoints, getGroupingStrategy(range, sessionPoints));
}

// Work out the percent change from the chart's first period to its last
function getTrendPercent(chartPoints: ChartDataPoint[]): number | null {
  if (chartPoints.length < 2) return null;
  const firstValue = chartPoints[0].estimatedOneRepMax;
  const lastValue = chartPoints[chartPoints.length - 1].estimatedOneRepMax;
  return firstValue > 0 ? Math.round(((lastValue - firstValue) / firstValue) * 100) : null;
}

// ─── Stats ──────────────────────────────────────────────────

// Work out the stat cards and progression chart for an exercise's logged history, or null when it has no weighted sets with reps
export function getExerciseStats(history: ExerciseHistoryEntry[], range: HistoryRange): ExerciseStats | null { // TODO: Replace the text HistoryRange with an enum
  const workingSets: LoggedSet[] = history.flatMap((entry) =>
    entry.sets
      .filter((set) => !set.is_warmup)
      .map((set) => ({ ...set, session_id: entry.session_id, started_at: entry.started_at }))
  );

  const weightedRepSets = workingSets.filter((set) => set.weight > 0 && set.reps != null && set.reps > 0);
  if (weightedRepSets.length === 0) return null;

  const oneRepMax = (set: LoggedSet) => calculateEstimatedOneRepMax(set.weight, set.reps!);
  const chartPoints = buildChartPoints(weightedRepSets, oneRepMax, range);

  const bestOneRepMaxSet = pickBest(weightedRepSets, oneRepMax);
  const bestVolumeSet = pickBest(weightedRepSets, (set) => set.weight * set.reps!);
  const bestWeightSet = pickBest(weightedRepSets, (set) => set.weight);

  const cards: StatCardData[] = [
    { stat: ExerciseStat.EstimatedOneRepMax, value: `${oneRepMax(bestOneRepMaxSet)} lbs`, sessionId: bestOneRepMaxSet.session_id, trendPercent: getTrendPercent(chartPoints) },
    { stat: ExerciseStat.BestVolume, value: `${bestVolumeSet.weight} x ${bestVolumeSet.reps}`, sessionId: bestVolumeSet.session_id, trendPercent: null },
    { stat: ExerciseStat.BestWeight, value: `${bestWeightSet.weight} x ${bestWeightSet.reps}`, sessionId: bestWeightSet.session_id, trendPercent: null },
  ];

  return { cards, chartPoints };
}
