import { E2EHarness, createE2EHarness } from './helpers/harness';
import { acceptQuote, createFarm, createQuote, getProductIdByCode, loginRole, registerClient } from './helpers/auth-and-assertions';

/** G4 Carteira com menos ruído: filtros por produto, província e pesquisa, e o resumo por estado/produto/província. */
describe('GET /admin/policies (filtros) e /admin/policies/summary', () => {
  let harness: E2EHarness;
  let managerToken: string;
  const name = `Agricultora Carteira ${Date.now()}`;
  let policyNumber = '';

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
    await harness.setClock(managerToken, { mode: 'SIMULATED', isoDate: '2026-12-20T10:00:00Z' });
    const client = await registerClient(harness, { name }, managerToken);
    const farm = await createFarm(harness, client.accessToken, {
      province: 'Icolo e Bengo', municipality: 'Catete', lat: -9.06, lon: 13.76, declaredCrop: 'Mandioca', climateZone: undefined,
    });
    const productId = await getProductIdByCode(harness, managerToken, 'IB-MANDIOCA');
    const quote = await createQuote(harness, client.accessToken, { farmId: farm.id, productId });
    policyNumber = String((await acceptQuote(harness, client.accessToken, quote.id)).policyNumber);
  });

  afterAll(async () => {
    if (harness) {
      await harness.setClock(managerToken, { mode: 'REAL' });
      await harness.close();
    }
  });

  const get = (path: string, query: Record<string, string>) =>
    harness.agent().get(path).query(query).set('Authorization', `Bearer ${managerToken}`).expect(200);

  it('PF-01 q (nome ou n.º), product e province filtram a lista', async () => {
    const byName = (await get('/api/v1/admin/policies', { q: name })).body as Array<Record<string, any>>;
    expect(byName.map((p) => p.policyNumber)).toEqual([policyNumber]);
    const byNumber = (await get('/api/v1/admin/policies', { q: policyNumber.toLowerCase() })).body as Array<Record<string, any>>;
    expect(byNumber.map((p) => p.policyNumber)).toEqual([policyNumber]);
    expect((await get('/api/v1/admin/policies', { q: name, product: 'cs-milho' })).body).toEqual([]);
    expect((await get('/api/v1/admin/policies', { q: name, product: 'ib-mandioca', province: 'icolo e bengo' })).body).toHaveLength(1);
  });

  it('PF-02 resumo com os mesmos filtros: total, por estado, produto e província', async () => {
    const s = (await get('/api/v1/admin/policies/summary', { q: name })).body;
    expect(s).toMatchObject({
      total: 1,
      totalCapitalKz: 100000,
      byProduct: [{ code: 'IB-MANDIOCA', count: 1 }],
      byProvince: [{ province: 'Icolo e Bengo', count: 1 }],
    });
    expect(Object.values(s.byStatus as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(1);
  });
});
