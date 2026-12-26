import { describe, it, expect, vi, beforeEach } from 'vitest';

const { count, findMany } = vi.hoisted(() => ({ count: vi.fn(), findMany: vi.fn() }));

vi.mock('../core/database/prisma', () => ({
  prisma: { complaint: { count }, statusHistory: { findMany } },
}));

import { MapService } from '../features/map/map.service';

describe('MapService.getMapSummary', () => {
  beforeEach(() => {
    count.mockReset();
    findMany.mockReset();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;
  });

  it('reports zero rate and no average when there are no complaints', async () => {
    count.mockResolvedValue(0);
    findMany.mockResolvedValue([]);
    const { overview } = await MapService.getMapSummary();
    expect(overview.resolutionRate).toBe(0);
    expect(overview.avgResolutionHours).toBeNull();
  });

  it('averages from the latest resolution of each complaint', async () => {
    count.mockResolvedValue(2);
    const at = (h: number) => new Date(Date.UTC(2026, 0, 1, h));
    // Newest first, matching the query order. "a" was reopened and resolved again.
    findMany.mockResolvedValue([
      { complaintId: 'a', createdAt: at(10), complaint: { createdAt: at(0) } },
      { complaintId: 'b', createdAt: at(5), complaint: { createdAt: at(0) } },
      { complaintId: 'a', createdAt: at(2), complaint: { createdAt: at(0) } },
    ]);
    const { overview } = await MapService.getMapSummary();
    expect(overview.avgResolutionHours).toBe(7.5);
  });

  it('throws instead of inventing totals when both sources fail', async () => {
    count.mockRejectedValue(new Error('db down'));
    await expect(MapService.getMapSummary()).rejects.toThrow('unavailable');
  });
});
