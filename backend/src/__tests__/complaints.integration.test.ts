/**
 * Integration test against a real PostGIS database (no Prisma mocks).
 *
 *   docker compose -f ../docker-compose.test.yml up -d
 *   export TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/civicfix_test
 *   DATABASE_URL=$TEST_DATABASE_URL DIRECT_URL=$TEST_DATABASE_URL npx prisma migrate deploy
 *   npm test
 *
 * Skipped when TEST_DATABASE_URL is unset. The database name must contain "test".
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';

const testUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testUrl)('createComplaint against PostGIS', () => {
  let prisma: typeof import('../core/database/prisma').prisma;
  let ComplaintsService: typeof import('../features/complaints/complaints.service').ComplaintsService;
  const run = randomUUID();
  const userIds: string[] = [];
  const clusterIds: string[] = [];
  // Random spot so leftover rows from other runs cannot match.
  const lat = 10 + Math.random() * 10;
  const lng = 70 + Math.random() * 10;

  async function submit(label: string, atLat: number) {
    const user = await prisma.user.create({
      data: { email: `${label}-${run}@test.local`, name: label, password: 'unused' },
    });
    userIds.push(user.id);
    const url = `https://test.local/${label}-${run}.jpg`;
    await prisma.upload.create({
      data: { userId: user.id, url, publicId: `${label}-${run}`, sha256: `${label}-${run}` },
    });
    const complaint = await ComplaintsService.createComplaint(user.id, {
      category: 'POTHOLE',
      description: 'Deep pothole near the junction',
      photoUrl: url,
      lat: atLat,
      lng,
      address: 'Test Road',
    });
    if (complaint.clusterId) clusterIds.push(complaint.clusterId);
    return complaint;
  }

  beforeAll(async () => {
    const dbName = new URL(testUrl!).pathname.slice(1);
    if (!dbName.includes('test')) {
      throw new Error(`Refusing to run: database "${dbName}" does not look like a test database.`);
    }
    process.env.DATABASE_URL = testUrl;
    process.env.DIRECT_URL = testUrl;
    process.env.GEMINI_API_KEY = '';
    ({ prisma } = await import('../core/database/prisma'));
    ({ ComplaintsService } = await import('../features/complaints/complaints.service'));
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.ratnaLedger.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.complaintCluster.deleteMany({ where: { id: { in: clusterIds } } });
    await prisma.$disconnect();
  });

  it('saves a complaint that starts a new cluster', async () => {
    const complaint = await submit('first', lat);

    const saved = await prisma.complaint.findUnique({
      where: { id: complaint.id },
      include: { cluster: true },
    });
    expect(saved?.isSeed).toBe(true);
    expect(saved?.cluster?.complaintCount).toBe(1);
  });

  it('saves a complaint that joins an existing cluster', async () => {
    // Seeded directly so this case does not depend on the new-cluster path.
    const owner = await prisma.user.create({
      data: { email: `seed-${run}@test.local`, name: 'seed', password: 'unused' },
    });
    userIds.push(owner.id);
    const point = { lat: lat + 0.05, lng, category: 'POTHOLE' as const };
    const cluster = await prisma.complaintCluster.create({
      data: { centroidLat: point.lat, centroidLng: lng, category: point.category },
    });
    clusterIds.push(cluster.id);
    await prisma.complaint.create({
      data: {
        ...point,
        userId: owner.id,
        clusterId: cluster.id,
        isSeed: true,
        description: 'Seed pothole report',
        photoUrl: `https://test.local/seed-${run}.jpg`,
        photoHash: `seed-${run}`,
      },
    });
    // About 30 m north of the seed.
    const joined = await submit('joiner', lat + 0.05027);

    expect(joined.clusterId).toBe(cluster.id);
    expect(joined.isSeed).toBe(false);
    const updated = await prisma.complaintCluster.findUnique({ where: { id: cluster.id } });
    expect(updated?.complaintCount).toBe(2);
  });
});
