// Difficulty: enemy health and damage multipliers, and how fast waves feed in.
export type Difficulty = 'easy' | 'medium' | 'hard';

export interface DifficultySpec { hp: number; dmg: number; spawnGap: number }

export const DIFFICULTY: Record<Difficulty, DifficultySpec> = {
  easy: { hp: 0.75, dmg: 0.75, spawnGap: 1.2 },
  medium: { hp: 1, dmg: 1, spawnGap: 1 },
  hard: { hp: 1.35, dmg: 1.35, spawnGap: 0.7 },
};
