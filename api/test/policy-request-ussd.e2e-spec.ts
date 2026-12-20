import { E2EHarness, createE2EHarness } from './helpers/harness';
import { loginRole } from './helpers/auth-and-assertions';

/**
 * Pedido de apólice pelo USSD (gateway externo com o AngoFind): dados reais trazem fotos em base64 e, por vezes,
 * o carácter \u0000, que o Postgres recusa. Antes davam 500; agora o pedido fica registado e o resto descartado.
 */
describe('POST /auth/request-apolice com dados do AngoFind', () => {
  let harness: E2EHarness;
  let managerToken: string;
  let seq = 0;
  const phone = () => `9${String(Date.now() % 1e7).padStart(7, '0')}${seq++ % 10}`;

  beforeAll(async () => {
    harness = await createE2EHarness();
    managerToken = (await loginRole(harness, 'MANAGER')).accessToken;
  });

  afterAll(async () => {
    if (harness) await harness.close();
  });

  const stored = async (id: string) =>
    (await harness.agent().get(`/api/v1/policy-requests/${id}`).set('Authorization', `Bearer ${managerToken}`).expect(200))
      .body as { angofindData: Record<string, unknown> | null; customerName: string | null };

  it('USSD-01 \\u0000 no nome e no angofindData: 201, guardado sem o carácter', async () => {
    const res = await harness.agent().post('/api/v1/auth/request-apolice').send({
      ni: '000999001LA041',
      phoneNumber: phone(),
      insuranceValue: 50000,
      customerName: 'Maria\u0000 Ficticia',
      angofindData: { nome: 'Maria\u0000 Ficticia', morada: { bairro: 'Cela\u0000' }, ['chave\u0000']: 'x' },
    });
    expect(res.status).toBe(201);
    const row = await stored(res.body.request.id);
    expect(row.customerName).toBe('Maria Ficticia');
    expect(row.angofindData).toEqual({ nome: 'Maria Ficticia', morada: { bairro: 'Cela' }, chave: 'x' });
  });

  it('USSD-02 foto em base64 (~300 KB): 201, a foto não se guarda', async () => {
    const res = await harness.agent().post('/api/v1/auth/request-apolice').send({
      ni: '000999002LA041',
      phoneNumber: phone(),
      insuranceValue: 75000,
      angofindData: { nome: 'Joao Ficticio', foto: 'A'.repeat(300_000) },
    });
    expect(res.status).toBe(201);
    expect((await stored(res.body.request.id)).angofindData).toEqual({ nome: 'Joao Ficticio' });
  });

  it('USSD-03 corpo acima de 1 MB: 413 PAYLOAD_TOO_LARGE, não 500', async () => {
    const res = await harness.agent().post('/api/v1/auth/request-apolice').send({
      ni: '000999003LA041',
      phoneNumber: phone(),
      insuranceValue: 50000,
      angofindData: { foto: 'A'.repeat(1_200_000) },
    });
    expect(res.status).toBe(413);
    expect(res.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('USSD-04 JSON inválido: 400, não 500', async () => {
    const res = await harness
      .agent()
      .post('/api/v1/auth/request-apolice')
      .set('Content-Type', 'application/json')
      .send('{"ni": ');
    expect(res.status).toBe(400);
  });
});
