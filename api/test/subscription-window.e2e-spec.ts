import { E2EHarness, createE2EHarness } from './helpers/harness';
import { COORDS, assertRuleError, createFarm, loginRole, registerClient } from './helpers/auth-and-assertions';

/**
 * RN-04 dito antes da adesão: /products/active e a cotação dizem se a adesão está aberta e quando abre;
 * a recusa usa a mesma frase simples, sem «09-15 a 10-31».
 */
describe('Período de adesão visível antes de aderir (RN-04)', () => {
  let harness: E2EHarness;
  let managerToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
  });

  afterAll(async () => {
    if (harness) {
      await harness.setClock(managerToken, { mode: 'REAL' });
      await harness.close();
    }
  });

  const activeMilho = async (token: string, farmId: string) => {
    const res = await harness.agent().get('/api/v1/products/active').query({ farm_id: farmId })
      .set('Authorization', `Bearer ${token}`).expect(200);
    return (res.body as Array<Record<string, any>>).find((p) => p.code === 'CS-MILHO')!;
  };

  it('SUB-01 20/12: milho fechado com a próxima data; a cotação diz o mesmo; aderir dá 422 RN-04 em linguagem simples', async () => {
    await harness.setClock(managerToken, { mode: 'SIMULATED', isoDate: '2026-12-20T10:00:00Z' });
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken);
    const milho = await activeMilho(client.accessToken, farm.id);
    expect(milho.subscription).toMatchObject({ open: false, opensAt: '2027-09-15T00:00:00.000Z', rule: 'RN-04' });
    expect(milho.subscription.message).toBe(
      'A adesão ao seguro de Milho está fechada. Abre a 15 de Setembro de 2027 e fecha a 31 de Outubro de 2027.',
    );

    const quote = await harness.agent().post('/api/v1/quotes').set('Authorization', `Bearer ${client.accessToken}`)
      .send({ farmId: farm.id, productId: milho.productId, capitalKz: 100000 }).expect(201);
    expect(quote.body.subscription).toMatchObject({ open: false });

    const accept = await harness.agent().post(`/api/v1/quotes/${quote.body.id}/accept`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ acceptBasisRisk: true, acceptedTermsVersion: String(milho.version) });
    assertRuleError(accept, 422, 'RN-04');
    expect(accept.body.message).toMatch(/^A adesão ao seguro de Milho está fechada\. Abre a 15 de Setembro de 2027/);
  });

  it('SUB-02 15/10: milho aberto até 31 de Outubro e a adesão passa', async () => {
    await harness.setClock(managerToken, { mode: 'SIMULATED', isoDate: '2026-10-15T10:00:00Z' });
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken);
    const milho = await activeMilho(client.accessToken, farm.id);
    expect(milho.subscription).toMatchObject({ open: true, closesAt: '2026-10-31T23:59:59.999Z' });
    expect(milho.subscription.message).toBe('Pode aderir ao seguro de Milho até 31 de Outubro de 2026.');
    const quote = await harness.agent().post('/api/v1/quotes').set('Authorization', `Bearer ${client.accessToken}`)
      .send({ farmId: farm.id, productId: milho.productId, capitalKz: 100000 }).expect(201);
    await harness.agent().post(`/api/v1/quotes/${quote.body.id}/accept`)
      .set('Authorization', `Bearer ${client.accessToken}`)
      .send({ acceptBasisRisk: true, acceptedTermsVersion: String(milho.version) }).expect(201);
  });

  it('SUB-03 20/12 no Icolo e Bengo: cheias abertas (1/12 a 15/2, passa o ano novo)', async () => {
    await harness.setClock(managerToken, { mode: 'SIMULATED', isoDate: '2026-12-20T10:00:00Z' });
    const client = await registerClient(harness, {}, managerToken);
    const farm = await createFarm(harness, client.accessToken, {
      province: 'Icolo e Bengo', municipality: 'Catete', lat: -9.06, lon: 13.76, declaredCrop: 'Mandioca', climateZone: undefined,
    });
    const res = await harness.agent().get('/api/v1/products/active').query({ farm_id: farm.id })
      .set('Authorization', `Bearer ${client.accessToken}`).expect(200);
    const ib = (res.body as Array<Record<string, any>>).find((p) => p.code === 'IB-MANDIOCA')!;
    expect(ib.subscription).toMatchObject({ open: true, opensAt: '2026-12-01T00:00:00.000Z', closesAt: '2027-02-15T23:59:59.999Z' });
  });
});
