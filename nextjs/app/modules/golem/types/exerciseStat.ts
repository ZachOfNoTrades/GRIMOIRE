import { ChartDataPoint } from "../components/ProgressionChart";

// An ExerciseStat is one best result drawn from an exercise's logged sets, shown as a stat card
export enum ExerciseStat {
  EstimatedOneRepMax = 1,
  BestVolume = 2,
  BestWeight = 3,
}

export const EXERCISE_STAT_LABELS: Record<ExerciseStat, string> = {
  [ExerciseStat.EstimatedOneRepMax]: "e1RM",
  [ExerciseStat.BestVolume]: "Best Volume",
  [ExerciseStat.BestWeight]: "Best Weight",
};

// A StatCardData is one stat card's text and the session its best set came from
export interface StatCardData {
  stat: ExerciseStat;
  value: string;
  sessionId: string;
  trendPercent: number | null; // Percent change from the chart's first period to its last; null for no trend
}

// An ExerciseStats is the stat cards and progression chart for one exercise
export interface ExerciseStats {
  cards: StatCardData[];
  chartPoints: ChartDataPoint[];
}
