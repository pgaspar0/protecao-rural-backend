import { E2EHarness, createE2EHarness } from './helpers/harness';
import { acceptQuote, assertRuleError, createQuote, getProductIdByCode, loginRole, registerClient } from './helpers/auth-and-assertions';

/**
 * KYC simulado da propriedade da lavra (RN-97): o mesmo documento da terra ou um contorno sobreposto de outro
 * titular bloqueiam; o resto fica VERIFICADA ou EM_ANALISE, e o Operador decide com justificação.
 */
describe('KYC da lavra (RN-97, simulado)', () => {
  let harness: E2EHarness;
  let managerToken: string;
  // Pontos únicos por corrida, dentro dos 20 km de Cela EEAC, longe das lavras dos outros testes.
  const base = { lat: -11.33 - Math.random() * 0.03, lon: 15.06 + Math.random() * 0.03 };
  let shift = 0;
  const spot = () => ({ lat: base.lat - (shift += 0.004), lon: base.lon });
  const doc = `TC-${Date.now()}`;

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

  const postFarm = (token: string, at: { lat: number; lon: number }, extra: Record<string, unknown> = {}) =>
    harness.agent().post('/api/v1/farms').set('Authorization', `Bearer ${token}`).send({
      name: 'Lavra KYC', province: 'Cuanza Sul', municipality: 'Cela', declaredAreaHa: 1.5, declaredCrop: 'Milho', ...at, ...extra,
    });
  const owner = (name: string, docNumber = doc, more: Record<string, unknown> = {}) => ({
    ownership: { relation: 'DONO', docType: 'TITULO_CONCESSAO', docNumber, holderName: name, declaration: true, photoAttached: true, ...more },
  });
  const square = (c: { lat: number; lon: number }, d = 0.0004) => [
    { lat: c.lat - d, lon: c.lon - d }, { lat: c.lat - d, lon: c.lon + d }, { lat: c.lat + d, lon: c.lon + d }, { lat: c.lat + d, lon: c.lon - d },
  ];

  it('KYC-01 dono com o nome da conta e fotografia → VERIFICADA; GET /farms devolve os campos', async () => {
    const name = 'Maria Ficticia Kyc';
    const c = await registerClient(harness, { name }, managerToken);
    const res = await postFarm(c.accessToken, spot(), owner('MARIA  Fictícia kyc'));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      kycStatus: 'VERIFICADA', kycSimulated: true, landRelation: 'DONO', landDocType: 'TITULO_CONCESSAO',
      landDocNumber: doc.replace(/-/g, ''), landHolderDocument: null, landPhotoAttached: true,
    });
    const list = await harness.agent().get('/api/v1/farms').set('Authorization', `Bearer ${c.accessToken}`).expect(200);
    expect(list.body[0]).toMatchObject({ kycStatus: 'VERIFICADA' });
  });

  it('KYC-02 o mesmo documento noutra conta (escrito de outra forma) → 409 DOCUMENTO_DA_TERRA_EM_USO', async () => {
    const c = await registerClient(harness, { name: 'Outro Ficticio' }, managerToken);
    const res = await postFarm(c.accessToken, spot(), owner('Outro Ficticio', ` ${doc.toLowerCase().replace('-', ' ')} `));
    assertRuleError(res, 409, 'RN-97');
    expect(res.body.code).toBe('DOCUMENTO_DA_TERRA_EM_USO');
  });

  it('KYC-03 arrendatário: sem BI do titular dá 400; com BI fica EM_ANALISE', async () => {
    const c = await registerClient(harness, { name: 'Arrendatario Ficticio' }, managerToken);
    const lease = { relation: 'ARRENDATARIO', docType: 'CONTRATO_ARRENDAMENTO', holderName: 'Dono Ficticio' };
    expect((await postFarm(c.accessToken, spot(), owner('x', `CA-${Date.now()}`, lease))).status).toBe(400);
    const ok = await postFarm(c.accessToken, spot(), owner('x', `CA-${Date.now()}`, { ...lease, holderDocument: '000111222LA049' }));
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ kycStatus: 'EM_ANALISE', landHolderDocument: '000111222LA049' });
    expect(ok.body.kycReason).toMatch(/arrendatário/);
  });

  it('KYC-04 sem declaração verdadeira dá 400; sem ownership fica EM_ANALISE', async () => {
    const c = await registerClient(harness, { name: 'Sem Documento Ficticio' }, managerToken);
    expect((await postFarm(c.accessToken, spot(), owner('Sem Documento Ficticio', `TC-D-${Date.now()}`, { declaration: false }))).status).toBe(400);
    const res = await postFarm(c.accessToken, spot());
    expect(res.body).toMatchObject({ kycStatus: 'EM_ANALISE', kycReason: expect.stringMatching(/Sem documento da terra/) });
  });

  it('KYC-05 contorno sobreposto ao de outro titular → 409; ponto a menos de 100 m → EM_ANALISE', async () => {
    const at = spot();
    const a = await registerClient(harness, { name: 'Titular A Ficticio' }, managerToken);
    expect((await postFarm(a.accessToken, at, { ...owner('Titular A Ficticio', `TC-A-${Date.now()}`), outline: square(at) })).status).toBe(201);

    const b = await registerClient(harness, { name: 'Titular B Ficticio' }, managerToken);
    const near = { lat: at.lat + 0.0003, lon: at.lon };
    const overlap = await postFarm(b.accessToken, near, { ...owner('Titular B Ficticio', `TC-B-${Date.now()}`), outline: square(near) });
    assertRuleError(overlap, 409, 'RN-97');
    expect(overlap.body.code).toBe('LAVRA_DE_OUTRO_TITULAR');

    const close = await postFarm(b.accessToken, near, owner('Titular B Ficticio', `TC-B2-${Date.now()}`));
    expect(close.body).toMatchObject({ kycStatus: 'EM_ANALISE', kycReason: expect.stringMatching(/a menos de 100 m/) });
  });

  it('KYC-06 o Operador recusa com justificação (auditoria); aderir nessa lavra dá 422 LAVRA_RECUSADA', async () => {
    await harness.setClock(managerToken, { mode: 'SIMULATED', isoDate: '2026-10-15T10:00:00Z' });
    const c = await registerClient(harness, { name: 'Recusado Ficticio' }, managerToken);
    const farm = (await postFarm(c.accessToken, spot(), owner('Nome Diferente', `TC-R-${Date.now()}`))).body;
    expect(farm.kycStatus).toBe('EM_ANALISE');
    const operator = (await loginRole(harness, 'OPERATOR')).accessToken;
    const queue = await harness.agent().get('/api/v1/admin/farms').set('Authorization', `Bearer ${operator}`).expect(200);
    expect((queue.body as Array<{ id: string }>).some((f) => f.id === farm.id)).toBe(true);
    expect((await harness.agent().post(`/api/v1/admin/farms/${farm.id}/kyc`).set('Authorization', `Bearer ${operator}`)
      .send({ decision: 'RECUSADA', justification: 'curta' })).status).toBe(400);
    const decided = await harness.agent().post(`/api/v1/admin/farms/${farm.id}/kyc`).set('Authorization', `Bearer ${operator}`)
      .send({ decision: 'RECUSADA', justification: 'O titular do documento não confirmou a autorização.' }).expect(200);
    expect(decided.body).toMatchObject({ kycStatus: 'RECUSADA' });
    expect((await harness.agent().post(`/api/v1/admin/farms/${farm.id}/kyc`).set('Authorization', `Bearer ${c.accessToken}`)
      .send({ decision: 'VERIFICADA', justification: 'eu proprio confirmo isto' })).status).toBe(403);

    const productId = await getProductIdByCode(harness, managerToken, 'CS-MILHO');
    const quote = await createQuote(harness, c.accessToken, { farmId: farm.id, productId });
    const accept = await harness.agent().post(`/api/v1/quotes/${quote.id}/accept`).set('Authorization', `Bearer ${c.accessToken}`)
      .send({ acceptedTermsVersion: 'v1.0', acceptBasisRisk: true });
    assertRuleError(accept, 422, 'RN-97');
    expect(accept.body.code).toBe('LAVRA_RECUSADA');
  });

  it('KYC-07 lavra EM_ANALISE ainda pode aderir', async () => {
    await harness.setClock(managerToken, { mode: 'SIMULATED', isoDate: '2026-10-15T10:00:00Z' });
    const c = await registerClient(harness, { name: 'Em Analise Ficticio' }, managerToken);
    const farm = (await postFarm(c.accessToken, spot())).body;
    const productId = await getProductIdByCode(harness, managerToken, 'CS-MILHO');
    const quote = await createQuote(harness, c.accessToken, { farmId: farm.id, productId });
    await expect(acceptQuote(harness, c.accessToken, quote.id)).resolves.toBeTruthy();
  });
});
