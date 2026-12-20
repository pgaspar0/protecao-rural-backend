import { E2EHarness, createE2EHarness } from './helpers/harness';
import { COORDS, assertRuleError, createFarm, loginRole, registerClient } from './helpers/auth-and-assertions';

/**
 * R18 na escolha do produto: onde a taxa comercial passa o máximo (12%), o produto não se vende. O agricultor
 * sabe-o logo em /products/active (sellable=false e o motivo em linguagem simples), e não só na simulação.
 */
describe('Produtos que não se vendem na estação da lavra (R18)', () => {
  let harness: E2EHarness;
  let managerToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  it('SELL-01 Gabela, milho: sellable=false com o motivo; a simulação dá 422 R18', async () => {
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, { ...COORDS.GABELA, declaredCrop: 'Milho' });
    const res = await harness
      .agent()
      .get('/api/v1/products/active')
      .query({ farm_id: farm.id })
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    const milho = (res.body as Array<Record<string, unknown>>).find((p) => p.code === 'CS-MILHO');
    expect(milho).toMatchObject({ sellable: false });
    expect(String(milho?.notSellableReason)).toMatch(/Ainda não há seguro de Milho nesta zona/);

    const quote = await harness
      .agent()
      .post('/api/v1/quotes')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ farmId: farm.id, productId: milho?.productId, capitalKz: 100000 });
    assertRuleError(quote, 422, 'R18');
  });

  it('SELL-02 Cela EEAC, milho: sellable=true e vem primeiro', async () => {
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken);
    const res = await harness
      .agent()
      .get('/api/v1/products/active')
      .query({ farm_id: farm.id })
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(200);
    const list = res.body as Array<Record<string, unknown>>;
    expect(list[0]).toMatchObject({ sellable: true, notSellableReason: null });
    expect(list.find((p) => p.code === 'CS-MILHO')).toMatchObject({ sellable: true });
  });
});
