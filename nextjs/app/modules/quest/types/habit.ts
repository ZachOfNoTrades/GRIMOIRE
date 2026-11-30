import { Difficulty } from './task';
import type { DifficultyMap, QuestFactors } from './settings';

export interface Habit {
  id: string;
  user_id: string;
  title: string;
  difficulty: Difficulty;
  allow_positive: boolean;
  allow_negative: boolean;
  // Manual coin-reward override (persisted). Non-null replaces the difficulty-based reward on a
  // positive tap; null means use the per-difficulty factor. Negative-tap coin/HP damage is
  // unaffected — those stay difficulty-driven from settings.
  manual_reward_override: number | null;
  ts_created: Date;
}

// Find the coins a Reward tap pays on a Habit of a difficulty with no override
export function difficultyRewardCoins(difficulty: Difficulty, factors: QuestFactors): number {
  return Math.max(0, factors[difficulty] ?? 0);
}

// Find the coins a Reward tap on a Habit adds
export function habitRewardCoins(habit: Habit, factors: QuestFactors): number {
  return habit.manual_reward_override != null
    ? Math.max(0, habit.manual_reward_override)
    : difficultyRewardCoins(habit.difficulty, factors);
}

// Find the coins a Damage tap on a Habit takes
export function habitDamageCoins(habit: Habit, coinDamage: DifficultyMap): number {
  return Math.max(0, coinDamage[habit.difficulty] ?? 0);
}
