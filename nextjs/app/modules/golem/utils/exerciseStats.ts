import { ExerciseHistoryEntry, ExerciseHistorySet } from "../types/exercise";
import { ExerciseKind, ExerciseStat, ExerciseStats, StatCardData, StatChart } from "../types/exerciseStat";
import { ChartDataPoint } from "../components/ProgressionChart";
import { calculateEstimatedOneRepMax } from "./calc";
import { formatDuration, HistoryRange } from "./format";
import { DISTANCE_UNIT_ABBREV, DistanceUnit, metersToUnit, SHORT_DISTANCE_UNITS } from "./units";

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
function groupDataPoints(dataPoints: ChartDataPoint[], strategy: GroupingStrategy, isLowerBetter: boolean): ChartDataPoint[] {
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
        value: (isLowerBetter ? Math.min : Math.max)(...points.map((point) => point.value)),
      };
    })
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

// ─── Set Selection ──────────────────────────────────────────

// Pick the set with the best score, keeping the first in history order on a tie
function pickBest(sets: LoggedSet[], score: (set: LoggedSet) => number, isLowerBetter = false): LoggedSet {
  return sets.reduce((best, set) => (isLowerBetter ? score(set) < score(best) : score(set) > score(best)) ? set : best);
}

// Pick the session with the highest total of an amount across its sets, keeping the first in history order on a tie
function pickBestSession(sets: LoggedSet[], amount: (set: LoggedSet) => number): { sessionId: string; total: number } {
  const totals = new Map<string, number>();
  for (const set of sets) totals.set(set.session_id, (totals.get(set.session_id) ?? 0) + amount(set));
  let best = { sessionId: sets[0].session_id, total: -Infinity };
  for (const [sessionId, total] of totals) if (total > best.total) best = { sessionId, total };
  return best;
}

// Chart the best score of each session in date order, then group it by the range's period
function buildChartPoints(sets: LoggedSet[], score: (set: LoggedSet) => number, range: HistoryRange, isLowerBetter = false): ChartDataPoint[] {
  const bestBySession = new Map<string, { date: Date; value: number }>();
  for (const set of sets) {
    if (!set.started_at) continue;
    const value = score(set);
    const current = bestBySession.get(set.session_id);
    if (!current || (isLowerBetter ? value < current.value : value > current.value)) bestBySession.set(set.session_id, { date: new Date(set.started_at), value });
  }
  const sessionPoints: ChartDataPoint[] = Array.from(bestBySession.values())
    .map(({ date, value }) => ({
      date,
      dateLabel: date.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      value,
    }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  return groupDataPoints(sessionPoints, getGroupingStrategy(range, sessionPoints), isLowerBetter);
}

// Work out the percent change from the chart's first period to its last
function getTrendPercent(chartPoints: ChartDataPoint[]): number | null {
  if (chartPoints.length < 2) return null;
  const firstValue = chartPoints[0].value;
  const lastValue = chartPoints[chartPoints.length - 1].value;
  return firstValue > 0 ? Math.round(((lastValue - firstValue) / firstValue) * 100) : null;
}

// ─── Stats ──────────────────────────────────────────────────

// Format a number of seconds as minutes and seconds, rounded to the second
function formatMinutesSeconds(seconds: number): string {
  const wholeSeconds = Math.round(seconds);
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, "0")}`;
}

// Format a distance in meters in a display unit, to two decimals
function formatDistance(meters: number, distanceUnit: DistanceUnit): string {
  return `${Math.round(metersToUnit(meters, distanceUnit)! * 100) / 100} ${DISTANCE_UNIT_ABBREV[distanceUnit]}`;
}

// Work out the longest distance of the sets as a card, or null when the exercise does not track distance or no set has one
function getLongestDistanceCard(sets: LoggedSet[], distanceUnit: DistanceUnit | null): StatCardData | null {
  if (!distanceUnit) return null;
  const distanceSets = sets.filter((set) => set.distance != null && set.distance > 0);
  if (distanceSets.length === 0) return null;
  const longestSet = pickBest(distanceSets, (set) => set.distance!);
  return { stat: ExerciseStat.LongestDistance, value: formatDistance(longestSet.distance!, distanceUnit), sessionId: longestSet.session_id, trendPercent: null };
}

// Work out the best pace of the sets as a card and chart, or null when the exercise does not track distance or no set has both a time and a distance
function getBestPace(sets: LoggedSet[], range: HistoryRange, distanceUnit: DistanceUnit | null): { card: StatCardData; chart: StatChart } | null {
  if (!distanceUnit) return null;
  const pacedSets = sets.filter((set) => set.time_seconds != null && set.time_seconds > 0 && (metersToUnit(set.distance, distanceUnit) ?? 0) > 0);
  if (pacedSets.length === 0) return null;

  const paceDistance = SHORT_DISTANCE_UNITS.includes(distanceUnit) ? 100 : 1; // Distance one pace covers, in the shown unit
  const pace = (set: LoggedSet) => (set.time_seconds! * paceDistance) / metersToUnit(set.distance, distanceUnit)!; // Seconds per pace distance
  const chartPoints = buildChartPoints(pacedSets, pace, range, true);
  const bestSet = pickBest(pacedSets, pace, true);
  const unitAbbreviation = DISTANCE_UNIT_ABBREV[distanceUnit];
  const paceUnit = paceDistance === 1 ? unitAbbreviation : `${paceDistance}\u00a0${unitAbbreviation}`; // Put 100 before a short unit, joined by a non-breaking space to avoid a wrap between them
  return {
    card: { stat: ExerciseStat.BestPace, value: `${formatMinutesSeconds(pace(bestSet))} /${paceUnit}`, sessionId: bestSet.session_id, trendPercent: getTrendPercent(chartPoints) },
    chart: { stat: ExerciseStat.BestPace, unit: `min/${paceUnit}`, formatValue: formatMinutesSeconds, points: chartPoints },
  };
}

// Work out the stats of a rep exercise
function getRepStats(sets: LoggedSet[], range: HistoryRange, distanceUnit: DistanceUnit | null): ExerciseStats | null {
  const repSets = sets.filter((set) => set.reps != null && set.reps > 0);
  if (repSets.length === 0) return null;

  const weightedRepSets = repSets.filter((set) => set.weight > 0);
  const bodyweightRepSets = repSets.filter((set) => set.weight === 0);
  const reps = (set: LoggedSet) => set.reps!;
  const longestDistanceCard = getLongestDistanceCard(sets, distanceUnit);

  // Chart the most reps of an exercise done only at bodyweight, with its best session's total reps and the longest distance
  if (weightedRepSets.length === 0) {
    const repChartPoints = buildChartPoints(bodyweightRepSets, reps, range);
    const mostRepsSet = pickBest(bodyweightRepSets, reps);
    const bestSession = pickBestSession(bodyweightRepSets, reps);
    const bodyweightCards: StatCardData[] = [
      { stat: ExerciseStat.MostReps, value: `BW x ${mostRepsSet.reps}`, sessionId: mostRepsSet.session_id, trendPercent: getTrendPercent(repChartPoints) },
      { stat: ExerciseStat.BestSessionReps, value: `${bestSession.total} reps`, sessionId: bestSession.sessionId, trendPercent: null },
    ];
    if (longestDistanceCard) bodyweightCards.push(longestDistanceCard);
    return { cards: bodyweightCards, chart: { stat: ExerciseStat.MostReps, unit: "reps", formatValue: String, points: repChartPoints } };
  }

  // Chart the e1RM of the weighted sets, adding the most reps of any bodyweight sets and the longest distance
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
  if (bodyweightRepSets.length > 0) {
    const mostRepsSet = pickBest(bodyweightRepSets, reps);
    cards.push({ stat: ExerciseStat.MostReps, value: `BW x ${mostRepsSet.reps}`, sessionId: mostRepsSet.session_id, trendPercent: null });
  }
  if (longestDistanceCard) cards.push(longestDistanceCard);

  return { cards, chart: { stat: ExerciseStat.EstimatedOneRepMax, unit: "lbs", formatValue: String, points: chartPoints } };
}

// Work out the stats of a timed exercise
function getTimedStats(sets: LoggedSet[], range: HistoryRange, kind: ExerciseKind): ExerciseStats | null {
  const timedSets = sets.filter((set) => set.time_seconds != null && set.time_seconds > 0);
  if (timedSets.length === 0) return null;

  const duration = (set: LoggedSet) => set.time_seconds!;
  const chartPoints = buildChartPoints(timedSets, duration, range);
  const longestSet = pickBest(timedSets, duration);
  const longestDurationCard: StatCardData = { stat: ExerciseStat.LongestDuration, value: formatDuration(longestSet.time_seconds!), sessionId: longestSet.session_id, trendPercent: getTrendPercent(chartPoints) };
  const longestDistanceCard = getLongestDistanceCard(sets, kind.distanceUnit);

  // Lead a cardio exercise with its best pace when its sets have one, charting the pace; any other timed exercise falls through
  const bestPace = kind.isCardio ? getBestPace(timedSets, range, kind.distanceUnit) : null;
  if (bestPace) {
    const paceCards = [bestPace.card, ...(longestDistanceCard ? [longestDistanceCard] : []), { ...longestDurationCard, trendPercent: null }];
    return { cards: paceCards, chart: bestPace.chart };
  }

  const cards: StatCardData[] = [longestDurationCard];

  // Add the best session's total time and, when any set carries weight, the heaviest set, for an exercise that is not cardio
  if (!kind.isCardio) {
    const bestSession = pickBestSession(timedSets, duration);
    cards.push({ stat: ExerciseStat.BestSessionTime, value: formatDuration(bestSession.total), sessionId: bestSession.sessionId, trendPercent: null });

    const weightedTimedSets = timedSets.filter((set) => set.weight > 0);
    if (weightedTimedSets.length > 0) {
      const heaviestSet = pickBest(weightedTimedSets, (set) => set.weight);
      cards.push({ stat: ExerciseStat.BestWeight, value: `${heaviestSet.weight} x ${formatDuration(heaviestSet.time_seconds!)}`, sessionId: heaviestSet.session_id, trendPercent: null });
    }
  }

  if (longestDistanceCard) cards.push(longestDistanceCard);

  return { cards, chart: { stat: ExerciseStat.LongestDuration, unit: "min", formatValue: formatMinutesSeconds, points: chartPoints } };
}

// Work out the stat cards and progression chart for an exercise's logged history, or null when no set has what its kind's stats need
export function getExerciseStats(history: ExerciseHistoryEntry[], range: HistoryRange, kind: ExerciseKind): ExerciseStats | null { // TODO: Replace the text HistoryRange with an enum
  const workingSets: LoggedSet[] = history.flatMap((entry) =>
    entry.sets
      .filter((set) => !set.is_warmup)
      .map((set) => ({ ...set, session_id: entry.session_id, started_at: entry.started_at }))
  );
  return kind.isTimed ? getTimedStats(workingSets, range, kind) : getRepStats(workingSets, range, kind.distanceUnit);
}

// Read an exercise's kind from its timed flag, category, and distance unit
export function getExerciseKind(isTimed: boolean, category: string | null, distanceUnit: DistanceUnit | undefined): ExerciseKind {
  return { isTimed, isCardio: isTimed && category === "Cardio", distanceUnit: distanceUnit ?? null }; // TODO: Replace the text category with an enum
}
