import { E2EHarness, createE2EHarness } from './helpers/harness';
import { assertRuleError, loginRole, registerClient } from './helpers/auth-and-assertions';

/**
 * Chuva por estação INAMET para o painel do Gestor (GET /admin/stations/precipitation).
 * Só agregados (total anual, média mensal), só com sessão de Gestor: a licença do INAMET não permite
 * que as séries vão no código público do portal.
 */
describe('Stations — chuva anual e mensal por estação (só Gestor)', () => {
  let harness: E2EHarness;
  let managerToken: string;

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  it('ST-01 sem sessão 401; cliente e operador 403', async () => {
    await harness.agent().get('/api/v1/admin/stations/precipitation').expect(401);
    const client = await registerClient(harness, {}, managerToken);
    await harness
      .agent()
      .get('/api/v1/admin/stations/precipitation')
      .set('Authorization', `Bearer ${client.accessToken}`)
      .expect(403);
    const operator = (await loginRole(harness, 'OPERATOR')).accessToken;
    await harness.agent().get('/api/v1/admin/stations/precipitation').set('Authorization', `Bearer ${operator}`).expect(403);
  });

  it('ST-02 Cuanza Sul: 4 estações (Caculo excluída), Cela EEAC 1991 = 1088,7 mm, Cela Bambuca 2024 sem total', async () => {
    const res = await harness
      .agent()
      .get('/api/v1/admin/stations/precipitation?province=cuanza-sul')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(res.body.cacheSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.provinces).toHaveLength(1);
    const p = res.body.provinces[0];
    expect(p.key).toBe('cuanza-sul');
    expect(p.excluded.map((e: { file: string }) => e.file)).toEqual(['CaculoVS.csv']);
    const names = p.stations.map((s: { name: string }) => s.name);
    expect(names).toEqual(['Cela EEAC', 'Cela Bambuca', 'Gabela', 'Mussende (estação virtual)']);
    const cela = p.stations[0];
    expect(typeof cela.lat).toBe('number');
    expect(cela.annual.find((a: { year: number }) => a.year === 1991).mm).toBe('1088.7');
    expect(cela.monthlyMean).toHaveLength(12);
    const bambuca2024 = p.stations[1].annual.find((a: { year: number }) => a.year === 2024);
    expect(bambuca2024).toMatchObject({ mm: null, valid: false });
    // Só agregados: nenhuma série diária na resposta.
    expect(JSON.stringify(res.body)).not.toMatch(/"date"|observedDate|daily/i);
  });

  it('ST-03 Icolo e Bengo: Quiminha e Zango; sem província devolve as duas; província desconhecida 400', async () => {
    const all = await harness
      .agent()
      .get('/api/v1/admin/stations/precipitation')
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(all.body.provinces.map((p: { key: string }) => p.key)).toEqual(['cuanza-sul', 'icolo-e-bengo']);
    const ib = all.body.provinces[1];
    expect(ib.stations.map((s: { name: string }) => s.name)).toEqual(['Quiminha', 'Zango']);
    expect(ib.stations[0].annual.find((a: { year: number }) => a.year === 1991).mm).toBe('652.3');

    const bad = await harness
      .agent()
      .get('/api/v1/admin/stations/precipitation?province=cunene')
      .set('Authorization', `Bearer ${managerToken}`);
    assertRuleError(bad, 400, 'RN-02');
  });
});
