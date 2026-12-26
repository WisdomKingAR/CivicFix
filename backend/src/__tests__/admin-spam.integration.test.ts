/**
 * Admin spam actions against a real PostGIS database.
 * Skipped when TEST_DATABASE_URL is unset; see complaints.integration.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('admin spam actions', () => {
  let prisma: typeof import('../core/database/prisma').prisma;
  let AdminService: typeof import('../features/admin/admin.service').AdminService;
  let userId: string;
  const clusterIds: string[] = [];

  beforeAll(async () => {
    const dbName = new URL(testUrl!).pathname.slice(1);
    if (!dbName.includes('test')) {
      throw new Error(`Refusing to run: database "${dbName}" does not look like a test database.`);
    }
    process.env.DATABASE_URL = testUrl;
    process.env.DIRECT_URL = testUrl;
    process.env.GEMINI_API_KEY = '';
    ({ prisma } = await import('../core/database/prisma'));
    ({ AdminService } = await import('../features/admin/admin.service'));
    const user = await prisma.user.create({
      data: { email: `spam-${randomUUID()}@test.local`, name: 'spam', password: 'unused' },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const own = await prisma.complaint.findMany({ where: { userId }, select: { clusterId: true } });
    await prisma.user.deleteMany({ where: { id: userId } });
    const ids = [...clusterIds, ...own.map((c) => c.clusterId).filter((id): id is string => !!id)];
    await prisma.complaintCluster.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  async function cluster(count: number) {
    const created = await prisma.complaintCluster.create({
      data: { centroidLat: -30, centroidLng: 20, category: 'GARBAGE', complaintCount: count },
    });
    clusterIds.push(created.id);
    return created.id;
  }

  function complaint(data: { isSpamHeld: boolean; clusterId?: string; isSeed?: boolean; status?: 'SUBMITTED' | 'UNDER_REVIEW' | 'IN_PROGRESS' }) {
    const ref = randomUUID();
    return prisma.complaint.create({
      data: {
        userId,
        category: 'GARBAGE',
        description: 'Overflowing garbage bin',
        photoUrl: `https://test.local/${ref}.jpg`,
        photoHash: ref,
        lat: -30,
        lng: 20,
        status: 'UNDER_REVIEW',
        ...data,
      },
    });
  }

  const find = (id: string) => prisma.complaint.findUniqueOrThrow({ where: { id } });
  const findCluster = (id: string) => prisma.complaintCluster.findUniqueOrThrow({ where: { id } });

  it('refuses to release a complaint that is not held', async () => {
    const item = await complaint({ isSpamHeld: false, status: 'IN_PROGRESS' });
    await expect(AdminService.releaseSpamComplaint(item.id, userId)).rejects.toThrow('not held');
    expect((await find(item.id)).status).toBe('IN_PROGRESS');
  });

  it('refuses to reject a complaint that is not held', async () => {
    const item = await complaint({ isSpamHeld: false, status: 'IN_PROGRESS' });
    await expect(AdminService.rejectSpamComplaint(item.id, userId)).rejects.toThrow('not held');
    expect((await find(item.id)).status).toBe('IN_PROGRESS');
  });

  it('releases a held complaint into a cluster', async () => {
    const item = await complaint({ isSpamHeld: true });
    await AdminService.releaseSpamComplaint(item.id, userId);
    const saved = await find(item.id);
    expect(saved).toMatchObject({ isSpamHeld: false, status: 'SUBMITTED' });
    expect((await findCluster(saved.clusterId!)).complaintCount).toBe(1);
  });

  it('rejects a held complaint and takes it out of its cluster', async () => {
    const clusterId = await cluster(2);
    const spam = await complaint({ isSpamHeld: true, clusterId, isSeed: true });
    const real = await complaint({ isSpamHeld: false, clusterId, status: 'IN_PROGRESS' });

    await AdminService.rejectSpamComplaint(spam.id, userId);

    expect(await find(spam.id)).toMatchObject({ isSpamHeld: false, status: 'REJECTED', clusterId: null });
    expect(await findCluster(clusterId)).toMatchObject({ complaintCount: 1, status: 'IN_PROGRESS' });
    expect((await find(real.id)).isSeed).toBe(true);
  });

  it('closes a cluster left empty by a rejection', async () => {
    const clusterId = await cluster(1);
    const spam = await complaint({ isSpamHeld: true, clusterId, isSeed: true });
    await AdminService.rejectSpamComplaint(spam.id, userId);
    expect(await findCluster(clusterId)).toMatchObject({ complaintCount: 0, status: 'REJECTED' });
  });
});
