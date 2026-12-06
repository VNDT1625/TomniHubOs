/** Pure local fishing progression. No AI, network, paid currency or background timer. */
export const FISH = [
  { id: 'carp', island: 0, rarity: 0, coins: 8, weight: 46, vi: 'Cá chép', en: 'Carp', color: '#e0a75a' },
  { id: 'perch', island: 0, rarity: 0, coins: 12, weight: 30, vi: 'Cá rô', en: 'Perch', color: '#91b88b' },
  { id: 'koi', island: 0, rarity: 1, coins: 30, weight: 17, vi: 'Cá koi', en: 'Koi', color: '#f0a6a0' },
  { id: 'gold', island: 0, rarity: 2, coins: 75, weight: 6, vi: 'Cá vàng', en: 'Golden fish', color: '#ffce63' },
  { id: 'moon', island: 0, rarity: 3, coins: 160, weight: 1, vi: 'Cá trăng', en: 'Moonfish', color: '#c5befb' },
  { id: 'mackerel', island: 1, rarity: 0, coins: 22, weight: 46, vi: 'Cá thu', en: 'Mackerel', color: '#93c8da' },
  { id: 'clown', island: 1, rarity: 0, coins: 28, weight: 30, vi: 'Cá hề', en: 'Clownfish', color: '#ffa16b' },
  { id: 'seahorse', island: 1, rarity: 1, coins: 65, weight: 17, vi: 'Cá ngựa', en: 'Seahorse', color: '#f5d585' },
  { id: 'ray', island: 1, rarity: 2, coins: 130, weight: 6, vi: 'Cá đuối', en: 'Ray', color: '#a6b4f1' },
  { id: 'coral', island: 1, rarity: 3, coins: 300, weight: 1, vi: 'Cá san hô', en: 'Coral spirit', color: '#fb93c2' },
  { id: 'ice', island: 2, rarity: 0, coins: 45, weight: 46, vi: 'Cá tuyết', en: 'Ice cod', color: '#c1e6f0' },
  { id: 'salmon', island: 2, rarity: 0, coins: 55, weight: 30, vi: 'Cá hồi', en: 'Salmon', color: '#e7a6a8' },
  { id: 'crystal', island: 2, rarity: 1, coins: 110, weight: 17, vi: 'Cá pha lê', en: 'Crystal fish', color: '#9bddeb' },
  { id: 'aurora', island: 2, rarity: 2, coins: 250, weight: 6, vi: 'Cá cực quang', en: 'Aurora fish', color: '#b6e2cb' },
  { id: 'star', island: 2, rarity: 3, coins: 500, weight: 1, vi: 'Cá sao', en: 'Starlight fish', color: '#e6cfff' },
  { id: 'eel', island: 3, rarity: 0, coins: 80, weight: 46, vi: 'Lươn biển', en: 'Sea eel', color: '#8593cf' },
  { id: 'jelly', island: 3, rarity: 0, coins: 95, weight: 30, vi: 'Sứa phát sáng', en: 'Glow jelly', color: '#d8a3ee' },
  { id: 'abyss', island: 3, rarity: 1, coins: 180, weight: 17, vi: 'Cá vực sâu', en: 'Abyss fish', color: '#82d2db' },
  { id: 'phoenix', island: 3, rarity: 2, coins: 400, weight: 6, vi: 'Cá phượng', en: 'Phoenix fish', color: '#ffad83' },
  { id: 'dragon', island: 3, rarity: 3, coins: 900, weight: 1, vi: 'Long ngư', en: 'Dragon fish', color: '#f8d78e' },
] as const;
export const ISLANDS = [
  { vi: 'Hồ Bình Yên', en: 'Stillwater', cost: 0, catches: 0, sky: '#accbd7', water: '#548b9e' },
  { vi: 'Đảo San Hô', en: 'Coral Cove', cost: 180, catches: 12, sky: '#eed6b2', water: '#399eaa' },
  { vi: 'Đảo Tuyết', en: 'Frost Isle', cost: 650, catches: 35, sky: '#d0deed', water: '#6d9dbb' },
  { vi: 'Vực Ánh Sao', en: 'Star Abyss', cost: 1800, catches: 75, sky: '#343955', water: '#545d9a' },
] as const;
export const RODS = [
  { vi: 'Cần tre', en: 'Bamboo', cost: 0, bonus: 0, window: 1250 },
  { vi: 'Cần gỗ', en: 'Wooden', cost: 100, bonus: 0.35, window: 1500 },
  { vi: 'Cần bạc', en: 'Silver', cost: 350, bonus: 0.7, window: 1750 },
  { vi: 'Cần pha lê', en: 'Crystal', cost: 950, bonus: 1.05, window: 2000 },
  { vi: 'Cần ánh sao', en: 'Starlight', cost: 2500, bonus: 1.5, window: 2300 },
] as const;
export type Fish = (typeof FISH)[number];
export type Progress = { version: 1; coins: number; rod: number; island: number; unlocked: number; collection: Record<string, number>; streak: number; best: number };
export const newProgress = (): Progress => ({ version: 1, coins: 0, rod: 0, island: 0, unlocked: 0, collection: {}, streak: 0, best: 0 });
const int = (value: unknown, max: number): number => typeof value === 'number' && Number.isSafeInteger(value) ? Math.max(0, Math.min(max, value)) : 0;
export function normalizeProgress(value: unknown): Progress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return newProgress();
  const data = value as Partial<Progress>;
  if (data.version !== 1) return newProgress();
  const collection: Record<string, number> = {};
  if (data.collection && typeof data.collection === 'object') for (const fish of FISH) {
    const count = int(data.collection[fish.id], 1000000);
    if (count) collection[fish.id] = count;
  }
  const unlocked = int(data.unlocked, ISLANDS.length - 1);
  return { version: 1, coins: int(data.coins, 100000000), rod: int(data.rod, RODS.length - 1), unlocked,
    island: int(data.island, unlocked), collection, streak: int(data.streak, 1000000), best: int(data.best, 1000000) };
}
export const totalCatches = (state: Progress): number => Object.values(state.collection).reduce((a, b) => a + b, 0);
export function chooseFish(state: Progress, roll: number): Fish {
  const pool = FISH.filter(f => f.island === state.island);
  const weights = pool.map(f => f.weight * (1 + f.rarity * RODS[state.rod].bonus));
  let cursor = Math.max(0, Math.min(0.999999999, Number.isFinite(roll) ? roll : 0)) * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { cursor -= weights[i]; if (cursor < 0) return pool[i]; }
  return pool[pool.length - 1];
}
export function catchFish(state: Progress, fish: Fish): Progress {
  if (fish.island !== state.island) return state;
  const streak = Math.min(1000000, state.streak + 1);
  return { ...state, coins: Math.min(100000000, state.coins + fish.coins + Math.min(5, streak - 1) * 2), streak,
    best: Math.max(state.best, streak), collection: { ...state.collection, [fish.id]: Math.min(1000000, (state.collection[fish.id] ?? 0) + 1) } };
}
export const missFish = (state: Progress): Progress => ({ ...state, streak: 0 });
export function upgradeRod(state: Progress): Progress {
  const next = RODS[state.rod + 1];
  return next && state.coins >= next.cost ? { ...state, rod: state.rod + 1, coins: state.coins - next.cost } : state;
}
export function visitIsland(state: Progress, index: number): Progress {
  if (!Number.isInteger(index) || index < 0 || index >= ISLANDS.length) return state;
  if (index <= state.unlocked) return { ...state, island: index };
  const next = ISLANDS[index];
  if (index !== state.unlocked + 1 || state.coins < next.cost || totalCatches(state) < next.catches) return state;
  return { ...state, island: index, unlocked: index, coins: state.coins - next.cost };
}
export type Cast = { biteAt: number; endsAt: number };
export const castLine = (now: number, roll: number, rod: number): Cast => {
  const biteAt = now + 1800 + Math.round(Math.max(0, Math.min(1, roll)) * 3000);
  return { biteAt, endsAt: biteAt + RODS[rod].window };
};
export const castPhase = (cast: Cast, now: number): 'waiting' | 'bite' | 'miss' => now < cast.biteAt ? 'waiting' : now <= cast.endsAt ? 'bite' : 'miss';
