import { ChartDataPoint } from "../components/ProgressionChart";
import { DistanceUnit } from "../utils/units";

// An ExerciseStat is one best result drawn from an exercise's logged sets, shown as a stat card
export enum ExerciseStat {
  EstimatedOneRepMax = 1,
  BestVolume = 2,
  BestWeight = 3,
  LongestDuration = 4,
  BestSessionTime = 5,
  MostReps = 6,
  BestSessionReps = 7,
  LongestDistance = 8,
  BestPace = 9,
}

export const EXERCISE_STAT_LABELS: Record<ExerciseStat, string> = {
  [ExerciseStat.EstimatedOneRepMax]: "e1RM",
  [ExerciseStat.BestVolume]: "Best Volume",
  [ExerciseStat.BestWeight]: "Best Weight",
  [ExerciseStat.LongestDuration]: "Longest Duration",
  [ExerciseStat.BestSessionTime]: "Best Session",
  [ExerciseStat.MostReps]: "Most Reps",
  [ExerciseStat.BestSessionReps]: "Best Session",
  [ExerciseStat.LongestDistance]: "Longest Distance",
  [ExerciseStat.BestPace]: "Best Pace",
};

export const LOWER_IS_BETTER_STATS: ReadonlySet<ExerciseStat> = new Set([ExerciseStat.BestPace]);

// An ExerciseKind is what an exercise logs, which decides the stats it shows
export interface ExerciseKind {
  isTimed: boolean;
  isCardio: boolean;
  distanceUnit: DistanceUnit | null; // Unit its distance shows in; null when it does not track distance
}

// A StatCardData is one stat card's text and the session its best set came from
export interface StatCardData {
  stat: ExerciseStat;
  value: string;
  sessionId: string;
  trendPercent: number | null; // Percent change from the chart's first period to its last; null for no trend
}

// A StatChart is the progression chart of one stat, with the unit and format of its values
export interface StatChart {
  stat: ExerciseStat;
  unit: string;
  formatValue: (value: number) => string;
  points: ChartDataPoint[];
}

// An ExerciseStats is the stat cards and progression chart for one exercise
export interface ExerciseStats {
  cards: StatCardData[];
  chart: StatChart;
}
