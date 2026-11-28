import { describe, it, expect } from 'vitest';
import { ALL_FLAVORS } from '../flavors';
import { directionLabel, isGrowthEntry } from './roles';
import { entryLabel, growsDebt } from '../../watcher/src/lib/format';

// The Watcher keeps its own copy of each role's words and debt direction
// (watcher/src/lib/format.ts). If it drifts from the shop app, the owner's
// arrows point the other way from the grocer's. Phase 45.
const roles = [...ALL_FLAVORS.flatMap((f) => f.roles.map((r) => r.role)), 'member'];

describe('Watcher role words stay in step with the shop app', () => {
  for (const role of roles) {
    it(role, () => {
      for (const type of ['debt', 'payment'] as const) {
        expect(entryLabel(role, type)).toBe(directionLabel(role, type));
        expect(growsDebt(role, type)).toBe(isGrowthEntry(role, type));
      }
    });
  }
});
