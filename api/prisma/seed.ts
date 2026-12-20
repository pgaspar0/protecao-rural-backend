import {
  ClockMode,
  DataSourceRole,
  Prisma,
  PrismaClient,
  ProductVersionStatus,
  SettlementModel,
  UserRole,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import {
  ANNEX_A5_DROUGHT_TIERS,
  ANNEX_A5_EXCESS_TIERS,
  PCT_OF_NORMAL_PLACEHOLDER,
  type PricingParamsConfig,
  type ProductSchemaConfig,
} from '@shared/engine';
import {
  AUDIT_GENESIS_HASH,
  computeAuditEntryHash,
  normalizeAuditPayload,
} from '../src/common/audit/audit-hash.util';

const prisma = new PrismaClient();

/**
 * Primeira variável com valor. Uma variável vazia (ex.: SERVICE_PASSWORD_* do Coolify sem valor)
 * conta como ausente: sem isto o seed gravava uma palavra-passe vazia e a conta ficava inutilizável,
 * porque o login recusa palavra-passe vazia.
 */
function firstNonEmpty(names: string[], fallback: string): string {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && value.trim().length > 0) {
      return value;
    }
    if (value !== undefined) {
      console.warn(`[seed] ${name} está vazia; a ignorar.`);
    }
  }
  return fallback;
}

/**
 * Palavra-passe de uma conta de demonstração, só a partir do ambiente (nenhuma fica no código).
 * Sem variável, o seed não falha (o arranque do contentor corre o seed): a conta existente fica
 * com a palavra-passe que tem e uma conta nova recebe uma palavra-passe aleatória que ninguém conhece.
 */
function secretFromEnv(names: string[]): string | null {
  const value = firstNonEmpty(names, '');
  if (value.length === 0) {
    console.warn(`[seed] ${names.join(' / ')} não definida: a palavra-passe desta conta não é alterada.`);
    return null;
  }
  return value;
}

/** Campos do upsert para a palavra-passe: actualiza só se houver variável; cria sempre com um hash. */
async function passwordFields(
  password: string | null,
): Promise<{ update: { passwordHash?: string }; create: { passwordHash: string } }> {
  const hash = await argon2.hash(password ?? randomBytes(32).toString('base64url'));
  return { update: password ? { passwordHash: hash } : {}, create: { passwordHash: hash } };
}

async function main(): Promise<void> {
  const managerEmail = firstNonEmpty(['SEED_MANAGER_EMAIL', 'E2E_MANAGER_EMAIL'], 'gestor@nossa.ao');
  const managerPassword = secretFromEnv(['SEED_MANAGER_PASSWORD', 'E2E_MANAGER_PASSWORD']);
  const operatorEmail = firstNonEmpty(['SEED_OPERATOR_EMAIL', 'E2E_OPERATOR_EMAIL'], 'operador@nossa.ao');
  const operatorPassword = secretFromEnv(['SEED_OPERATOR_PASSWORD', 'E2E_OPERATOR_PASSWORD']);
  const clientPassword = secretFromEnv(['SEED_CLIENT_PASSWORD']);

  const [managerPw, operatorPw, clientPw] = await Promise.all([
    passwordFields(managerPassword),
    passwordFields(operatorPassword),
    passwordFields(clientPassword),
  ]);

  const manager = await prisma.user.upsert({
    where: { email: managerEmail },
    update: {
      name: 'Gestor Carteira NOSSA (Demo)',
      role: UserRole.MANAGER,
      ...managerPw.update,
      isActive: true,
    },
    create: {
      role: UserRole.MANAGER,
      name: 'Gestor Carteira NOSSA (Demo)',
      phone: '+244900000001',
      email: managerEmail,
      documentId: '000000001LA001',
      ...managerPw.create,
      isActive: true,
    },
  });

  await prisma.user.upsert({
    where: { email: operatorEmail },
    update: {
      name: 'Operador Análise NOSSA (Demo)',
      role: UserRole.OPERATOR,
      ...operatorPw.update,
      isActive: true,
    },
    create: {
      role: UserRole.OPERATOR,
      name: 'Operador Análise NOSSA (Demo)',
      phone: '+244900000002',
      email: operatorEmail,
      documentId: '000000002LA002',
      ...operatorPw.create,
      isActive: true,
    },
  });

  await prisma.user.upsert({
    where: { phone: '+244900000003' },
    update: {
      name: 'Dona Esperança (Demo Fictício)',
      role: UserRole.CLIENT,
      cooperativeName: 'Cooperativa Agrícola da Cela (Demo)',
      ...clientPw.update,
      isActive: true,
    },
    create: {
      role: UserRole.CLIENT,
      name: 'Dona Esperança (Demo Fictício)',
      phone: '+244900000003',
      email: 'esperanca.demo@rural.nossa.ao',
      documentId: '000000003KS003',
      ...clientPw.create,
      cooperativeName: 'Cooperativa Agrícola da Cela (Demo)',
      isActive: true,
    },
  });

  const dataSources: Array<{
    code: string;
    name: string;
    priority: number;
    role: DataSourceRole;
    waitDaysParam: number;
    licenseNote: string;
  }> = [
      {
        code: 'INAMET_STATION',
        name: 'Estações Meteorológicas INAMET (Âncora Nacional)',
        priority: 1,
        role: DataSourceRole.ANCHOR,
        waitDaysParam: 2,
        licenseNote:
          'Uso exclusivo para o Hackathon NOSSA/ITEL — repositório privado, proibido redistribuir séries brutas em exemplos públicos.',
      },
      {
        code: 'FONTE_COMBINADA_NACIONAL',
        name: 'Fonte Combinada Nacional (Estações INAMET do Cuanza Sul; CHIRPS v3 corrigido onde faltar)',
        priority: 2,
        role: DataSourceRole.DECISION,
        waitDaysParam: 5,
        licenseNote:
          'INAMET (uso exclusivo Hackathon NOSSA/ITEL: só totais por época e por década nas caches) + CHIRPS v3 (CC BY 4.0).',
      },
      {
        code: 'CHIRPS_V3_FINAL',
        name: 'UCSB CHIRPS v3.0 Final (~5,5 km)',
        priority: 3,
        role: DataSourceRole.DECISION,
        waitDaysParam: 25,
        licenseNote: 'CC BY 4.0 / Domínio Público UCSB Climate Hazards Center.',
      },
      {
        code: 'CHIRPS_V3_PRELIM',
        name: 'UCSB CHIRPS v3.0 Preliminar (+2 dias pós-pêntada)',
        priority: 4,
        role: DataSourceRole.DECISION,
        waitDaysParam: 5,
        licenseNote: 'CC BY 4.0 / Domínio Público UCSB Climate Hazards Center.',
      },
      {
        code: 'ERA5_LAND',
        name: 'Copernicus ECMWF ERA5-Land (~9 km, ajuste QM)',
        priority: 5,
        role: DataSourceRole.CONFIRMATION,
        waitDaysParam: 5,
        licenseNote: 'Licença Copernicus CDS (compatível com uso comercial com atribuição ECMWF).',
      },
      {
        code: 'GGPEN_TECH_AGRO',
        name: 'GGPEN Tech-Agro (Uso do Solo, Áreas Agrícolas & NDVI)',
        priority: 6,
        role: DataSourceRole.EVIDENCE,
        waitDaysParam: 10,
        licenseNote: 'Institucional GGPEN Tech-Agro (acordo piloto/produção NOSSA Seguros).',
      },
      {
        code: 'REPLAY_SOURCE',
        name: 'Simulador Histórico de Campanha (REPLAY CSV)',
        priority: 7,
        role: DataSourceRole.EVIDENCE,
        waitDaysParam: 0,
        licenseNote:
          'Séries históricas reconstruídas para demonstração (etiqueta SIMULADO, isoladas de PRODUCTION por RN-92).',
      },
    ];

  for (const src of dataSources) {
    await prisma.dataSource.upsert({
      where: { code: src.code },
      update: {
        name: src.name,
        priority: src.priority,
        role: src.role,
        waitDaysParam: src.waitDaysParam,
        licenseNote: src.licenseNote,
        isActive: true,
      },
      create: {
        code: src.code,
        name: src.name,
        priority: src.priority,
        role: src.role,
        waitDaysParam: src.waitDaysParam,
        licenseNote: src.licenseNote,
        isActive: true,
      },
    });
  }

  // ---------------------------------------------------------------- Cuanza Sul (seca)
  // Anexo A: limites em % da normal de cada estação de referência (75/60/45 → 25/50/100%,
  // A.5), prémio em 4 camadas (A.3) e seca decidida só no fim da janela + 10 dias.
  // As normais (mm) saem de data/cache/cuanza_sul_inamet_1991_2025.json, por estação.
  // Janelas, calendário e fases: provisórios, a confirmar com o INAMET / FAO GIEWS.
  const annexAPricing: PricingParamsConfig = {
    version: 'tarifa-anexo-a-v1',
    lambda: '0.30',
    lambdaUncertain: '0.40',
    minYearsForBaseLambda: 30,
    minSeriesYears: 20,
    managementPct: '10',
    distributionPct: '10',
    marginPct: '5',
    taxesPct: '0', // Não inventar: 0 até a NOSSA confirmar.
    minPremiumKz: '0', // Não inventar: 0 até a NOSSA confirmar.
    maxCommercialRatePct: '12',
  };

  const cuanzaSulProducts: Array<{
    code: string;
    name: string;
    crop: string;
    windowId: string;
    windowLabel: string;
    startMonthDay: string;
    endMonthDay: string;
    subscriptionStartMonthDay: string;
    subscriptionEndMonthDay: string;
    cycleDurationDays: number;
    calendar: string;
    phases: string[];
    sensitivePhase: string;
    isPilot: boolean;
    terms: string;
  }> = [
    {
      code: 'CS-MILHO',
      name: 'Seguro de Seca — Milho (Cuanza Sul)',
      crop: 'Milho',
      windowId: 'MILHO_NOV_MAR',
      windowLabel: 'Milho: sementeira à colheita (1 Nov – 31 Mar)',
      startMonthDay: '11-01',
      endMonthDay: '03-31',
      subscriptionStartMonthDay: '09-15',
      subscriptionEndMonthDay: '10-31',
      cycleDurationDays: 151,
      calendar: 'Nov–Mar (a confirmar com FAO GIEWS / INAMET)',
      phases: ['Germinação', 'Crescimento vegetativo', 'Floração', 'Enchimento do grão', 'Maturação'],
      sensitivePhase: 'Floração e enchimento do grão (a confirmar)',
      isPilot: true,
      terms:
        'Condições Gerais v1.0 — Seguro de Seca para Milho (Cuanza Sul). Medimos a chuva de 1 de Novembro a 31 de Março na estação do INAMET mais próxima da sua lavra (até 20 km) e comparamos com a chuva normal dessa estação. Se chover menos de 75% do normal recebe 25% do capital; menos de 60%, recebe 50%; menos de 45%, recebe 100%. A decisão é tomada 10 dias depois do fim do período e o pagamento é automático, sem peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.',
    },
    {
      code: 'CS-BATATA',
      name: 'Seguro de Seca — Batata-doce (Cuanza Sul)',
      crop: 'Batata-doce',
      windowId: 'BATATA_NOV_FEV',
      windowLabel: 'Batata-doce: plantação ao enraizamento (1 Nov – fim de Fev)',
      startMonthDay: '11-01',
      endMonthDay: '02-28',
      subscriptionStartMonthDay: '09-15',
      subscriptionEndMonthDay: '10-31',
      cycleDurationDays: 120,
      calendar: 'Nov–Fev (a confirmar com FAO GIEWS / INAMET)',
      phases: ['Pegamento das ramas', 'Crescimento vegetativo', 'Formação das raízes', 'Engrossamento'],
      sensitivePhase: 'Pegamento e início da formação das raízes (a confirmar)',
      isPilot: false,
      terms:
        'Condições Gerais v1.0 — Seguro de Seca para Batata-doce (Cuanza Sul). Medimos a chuva de 1 de Novembro ao fim de Fevereiro na estação do INAMET mais próxima da sua lavra (até 20 km) e comparamos com a chuva normal dessa estação. Se chover menos de 75% do normal recebe 25% do capital; menos de 60%, recebe 50%; menos de 45%, recebe 100%. A decisão é tomada 10 dias depois do fim do período e o pagamento é automático, sem peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.',
    },
    {
      code: 'CS-FEIJAO-1',
      name: 'Seguro de Seca — Feijão 1.ª época (Cuanza Sul)',
      crop: 'Feijão',
      windowId: 'FEIJAO1_OUT_DEZ',
      windowLabel: 'Feijão 1.ª época (1 Out – 31 Dez)',
      startMonthDay: '10-01',
      endMonthDay: '12-31',
      subscriptionStartMonthDay: '08-15',
      subscriptionEndMonthDay: '09-30',
      cycleDurationDays: 92,
      calendar: 'Out–Dez (a confirmar com FAO GIEWS / INAMET)',
      phases: ['Germinação', 'Crescimento vegetativo', 'Floração', 'Formação das vagens', 'Maturação'],
      sensitivePhase: 'Floração e formação das vagens (a confirmar)',
      isPilot: false,
      terms:
        'Condições Gerais v1.0 — Seguro de Seca para Feijão de 1.ª época (Cuanza Sul). Medimos a chuva de 1 de Outubro a 31 de Dezembro na estação do INAMET mais próxima da sua lavra (até 20 km) e comparamos com a chuva normal dessa estação. Se chover menos de 75% do normal recebe 25% do capital; menos de 60%, recebe 50%; menos de 45%, recebe 100%. A decisão é tomada 10 dias depois do fim do período e o pagamento é automático, sem peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.',
    },
    {
      code: 'CS-FEIJAO-2',
      name: 'Seguro de Seca — Feijão 2.ª época (Cuanza Sul)',
      crop: 'Feijão',
      windowId: 'FEIJAO2_FEV_ABR',
      windowLabel: 'Feijão 2.ª época (1 Fev – 30 Abr)',
      startMonthDay: '02-01',
      endMonthDay: '04-30',
      subscriptionStartMonthDay: '12-01',
      subscriptionEndMonthDay: '01-31',
      cycleDurationDays: 89,
      calendar: 'Fev–Abr (a confirmar com FAO GIEWS / INAMET)',
      phases: ['Germinação', 'Crescimento vegetativo', 'Floração', 'Formação das vagens', 'Maturação'],
      sensitivePhase: 'Floração e formação das vagens (a confirmar)',
      isPilot: false,
      terms:
        'Condições Gerais v1.0 — Seguro de Seca para Feijão de 2.ª época (Cuanza Sul). Medimos a chuva de 1 de Fevereiro a 30 de Abril na estação do INAMET mais próxima da sua lavra (até 20 km) e comparamos com a chuva normal dessa estação. Se chover menos de 75% do normal recebe 25% do capital; menos de 60%, recebe 50%; menos de 45%, recebe 100%. A decisão é tomada 10 dias depois do fim do período e o pagamento é automático, sem peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.',
    },
  ];

  for (const def of cuanzaSulProducts) {
    const config: ProductSchemaConfig = {
      productCode: def.code,
      version: 1,
      inametParams: {
        regionName: 'Cuanza Sul (Cela, Amboim, Mussende)',
        climateZoneCode: 'R3',
        crop: def.crop,
        agriculturalCalendar: def.calendar,
        cycleDurationDays: def.cycleDurationDays,
        phenologicalPhases: def.phases,
        climateRisk: 'Défice hídrico (seca)',
        relevantIndex: 'Chuva acumulada na janela em % da normal da estação (Anexo A.5)',
        mostSensitivePhase: def.sensitivePhase,
      },
      settlementModel: 'PARAMETRIC_AUTOMATIC',
      subscriptionStartMonthDay: def.subscriptionStartMonthDay,
      subscriptionEndMonthDay: def.subscriptionEndMonthDay,
      minCapitalKz: '50000',
      maxCapitalKz: '100000',
      loadingPct: '25',
      minRatePct: '0',
      maxRatePct: '100',
      defaultSubsidyPct: '60',
      pricingParams: annexAPricing,
      windows: [
        {
          windowId: def.windowId,
          label: def.windowLabel,
          startMonthDay: def.startMonthDay,
          endMonthDay: def.endMonthDay,
          weightPct: '100',
          direction: 'SECA',
          triggerT: PCT_OF_NORMAL_PLACEHOLDER,
          exitE: PCT_OF_NORMAL_PLACEHOLDER,
          curveMode: 'ESCALOES',
          breakpoints: [],
          pctOfNormal: { tiers: ANNEX_A5_DROUGHT_TIERS },
        },
      ],
      // Anexo A: seca só se decide no fim + 10 dias; adiantamento desligado por defeito.
      earlyPayout: {
        enabled: false,
        percentileKey: 'P95_RESTANTE',
        minElapsedDekads: 3,
      },
    };

    const product = await prisma.product.upsert({
      where: { code: def.code },
      update: { name: def.name, isPilot: def.isPilot, active: true },
      create: { code: def.code, name: def.name, isPilot: def.isPilot, active: true },
    });

    await prisma.productVersion.upsert({
      where: { productId_version: { productId: product.id, version: 1 } },
      update: {
        status: ProductVersionStatus.PUBLISHED,
        settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
        configJson: config as unknown as Prisma.InputJsonValue,
        termsText: def.terms,
        publishedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
      create: {
        productId: product.id,
        version: 1,
        status: ProductVersionStatus.PUBLISHED,
        settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
        configJson: config as unknown as Prisma.InputJsonValue,
        termsText: def.terms,
        publishedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
    });
  }

  // ---------------------------------------------------------------- Icolo e Bengo (excesso de chuva e cheias)
  // Culturas perenes (mandioca, banana, citrinos): período fixo das cheias, 1 Mar – 30 Abr, os dois meses
  // mais chuvosos nas estações INAMET de Quiminha e Zango (zona R1, com a «pequena estiagem» em Jan–Fev).
  // Anexo A.5, excesso: I > 140% → 25%, I > 160% → 50%, I > 180% → 100% (limites estritos).
  // As normais (mm) saem de data/cache/icolo_bengo_inamet_1991_2025.json, por estação.
  const icoloBengoProducts: Array<{ code: string; crop: string; phases: string[]; sensitivePhase: string }> = [
    {
      code: 'IB-MANDIOCA',
      crop: 'Mandioca',
      phases: ['Estabelecimento', 'Crescimento vegetativo', 'Engrossamento das raízes', 'Colheita (contínua)'],
      sensitivePhase: 'Raízes em solo encharcado (podridão)',
    },
    {
      code: 'IB-BANANA',
      crop: 'Banana',
      phases: ['Rebentação', 'Crescimento vegetativo', 'Floração', 'Enchimento do cacho'],
      sensitivePhase: 'Raízes em solo encharcado e queda de plantas',
    },
    {
      code: 'IB-CITRINOS',
      crop: 'Citrinos',
      phases: ['Repouso', 'Floração', 'Vingamento', 'Crescimento do fruto', 'Maturação'],
      sensitivePhase: 'Raízes em solo encharcado (asfixia e podridão do colo)',
    },
  ];

  for (const def of icoloBengoProducts) {
    const name = `Seguro de Cheias — ${def.crop} (Icolo e Bengo)`;
    const terms = `Condições Gerais v1.0 — Seguro de Cheias para ${def.crop} (Icolo e Bengo). Medimos a chuva de 1 de Março a 30 de Abril na estação do INAMET mais próxima da sua lavra (até 20 km) e comparamos com a chuva normal dessa estação. Se chover mais de 140% do normal recebe 25% do capital; mais de 160%, recebe 50%; mais de 180%, recebe 100%. A decisão é tomada 10 dias depois do fim do período e o pagamento é automático, sem peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.`;
    const config: ProductSchemaConfig = {
      productCode: def.code,
      version: 1,
      inametParams: {
        regionName: 'Icolo e Bengo (Catete, Zango)',
        climateZoneCode: 'R1',
        crop: def.crop,
        agriculturalCalendar: 'Cultura perene: período fixo das cheias, Mar–Abr (a confirmar com o INAMET)',
        cycleDurationDays: 61,
        phenologicalPhases: def.phases,
        climateRisk: 'Excesso de chuva e cheias',
        relevantIndex: 'Chuva acumulada na janela em % da normal da estação (Anexo A.5)',
        mostSensitivePhase: def.sensitivePhase,
      },
      settlementModel: 'PARAMETRIC_AUTOMATIC',
      subscriptionStartMonthDay: '12-01',
      subscriptionEndMonthDay: '02-15',
      minCapitalKz: '50000',
      maxCapitalKz: '100000',
      loadingPct: '25',
      minRatePct: '0',
      maxRatePct: '100',
      defaultSubsidyPct: '60',
      pricingParams: annexAPricing,
      windows: [
        {
          windowId: 'CHEIAS_MAR_ABR',
          label: 'Período das cheias (1 Mar – 30 Abr)',
          startMonthDay: '03-01',
          endMonthDay: '04-30',
          weightPct: '100',
          direction: 'EXCESSO',
          triggerT: PCT_OF_NORMAL_PLACEHOLDER,
          exitE: PCT_OF_NORMAL_PLACEHOLDER,
          curveMode: 'ESCALOES',
          breakpoints: [],
          pctOfNormal: { tiers: ANNEX_A5_EXCESS_TIERS },
        },
      ],
      earlyPayout: {
        enabled: false,
        percentileKey: 'P95_RESTANTE',
        minElapsedDekads: 3,
      },
    };

    const product = await prisma.product.upsert({
      where: { code: def.code },
      update: { name, isPilot: false, active: true },
      create: { code: def.code, name, isPilot: false, active: true },
    });

    await prisma.productVersion.upsert({
      where: { productId_version: { productId: product.id, version: 1 } },
      update: {
        status: ProductVersionStatus.PUBLISHED,
        settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
        configJson: config as unknown as Prisma.InputJsonValue,
        termsText: terms,
        publishedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
      create: {
        productId: product.id,
        version: 1,
        status: ProductVersionStatus.PUBLISHED,
        settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
        configJson: config as unknown as Prisma.InputJsonValue,
        termsText: terms,
        publishedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
    });
  }

  // O antigo piloto do Cunene deixa de ser vendido (as versões ficam para o histórico).
  await prisma.product.updateMany({
    where: { code: 'PROD_A_CUNENE' },
    data: { active: false, isPilot: false },
  });

  const productBConfig: ProductSchemaConfig = {
    productCode: 'PROD_B_EXCESSO',
    version: 1,
    inametParams: {
      regionName: 'Huíla (Matala / Quipungo)',
      climateZoneCode: 'R6',
      crop: 'Milho e Feijão',
      agriculturalCalendar: 'Set–Mai',
      cycleDurationDays: 120,
      phenologicalPhases: [
        'Germinação',
        'Crescimento Vegetativo',
        'Floração',
        'Maturação',
      ],
      climateRisk: 'Excesso hídrico e alagamento',
      relevantIndex: 'Precipitação Acumulada (1 Dez – 31 Mar)',
      mostSensitivePhase: 'Floração e colheita',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '150000',
    loadingPct: '30',
    minRatePct: '5',
    maxRatePct: '20',
    defaultSubsidyPct: '60',
    windows: [
      {
        windowId: 'JANELA_UNICA',
        label: 'Campanha Principal (Dez–Mar)',
        startMonthDay: '12-01',
        endMonthDay: '03-31',
        weightPct: '100',
        direction: 'EXCESSO',
        triggerT: '750.0',
        exitE: '900.0',
        curveMode: 'ESCALOES',
        breakpoints: [
          { rainfallMm: '750.0', payoutPct: '25', severity: 'LEVE' },
          { rainfallMm: '825.0', payoutPct: '50', severity: 'MODERADA' },
          { rainfallMm: '900.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      },
    ],
    earlyPayout: {
      enabled: false,
      percentileKey: 'P95_RESTANTE',
      minElapsedDekads: 3,
    },
  };

  // Produto antigo da Huíla: fica na base (apólices e auditoria antigas), mas fora do catálogo.
  // A cobertura actual é só Cuanza Sul (CS-*) e Icolo e Bengo (IB-*).
  const productB = await prisma.product.upsert({
    where: { code: 'PROD_B_EXCESSO' },
    update: {
      name: 'Seguro Paramétrico de Excesso de Chuva — Huíla',
      isPilot: false,
      active: false,
    },
    create: {
      code: 'PROD_B_EXCESSO',
      name: 'Seguro Paramétrico de Excesso de Chuva — Huíla',
      isPilot: false,
      active: false,
    },
  });

  await prisma.productVersion.upsert({
    where: {
      productId_version: {
        productId: productB.id,
        version: 1,
      },
    },
    update: {
      status: ProductVersionStatus.PUBLISHED,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      configJson: productBConfig as unknown as Prisma.InputJsonValue,
      termsText:
        'Condições Gerais v1.0 — Seguro Paramétrico de Excesso de Chuva (Huíla · Matala/Quipungo). Protege culturas de milho e feijão contra chuva excessiva entre 1 de Dezembro e 31 de Março, com pagamentos por degraus a partir de 750 mm até 100% em 900 mm.',
      publishedAt: new Date('2026-09-01T00:00:00.000Z'),
    },
    create: {
      productId: productB.id,
      version: 1,
      status: ProductVersionStatus.PUBLISHED,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      configJson: productBConfig as unknown as Prisma.InputJsonValue,
      termsText:
        'Condições Gerais v1.0 — Seguro Paramétrico de Excesso de Chuva (Huíla · Matala/Quipungo). Protege culturas de milho e feijão contra chuva excessiva entre 1 de Dezembro e 31 de Março, com pagamentos por degraus a partir de 750 mm até 100% em 900 mm.',
      publishedAt: new Date('2026-09-01T00:00:00.000Z'),
    },
  });

  await prisma.systemClockState.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      mode: ClockMode.REAL,
      simulatedNowIso: null,
      replaySeason: null,
      replayActive: false,
      injectedFailuresJson: {},
    },
  });

  const existingAuditCount = await prisma.auditLog.count();
  if (existingAuditCount === 0) {
    const normalizedPayload = normalizeAuditPayload({
      products: [...cuanzaSulProducts.map((p) => p.code), ...icoloBengoProducts.map((p) => p.code), 'PROD_B_EXCESSO'],
      dataSourcesCount: dataSources.length,
      clockMode: 'REAL',
    });
    const prevHash = AUDIT_GENESIS_HASH;
    const entryHash = computeAuditEntryHash(
      {
        actorId: manager.id,
        actorRole: 'SYSTEM',
        action: 'SEED_INIT',
        entityType: 'System',
        entityId: 'seed-v1',
        ruleCode: 'RN-52',
        payloadJson: normalizedPayload,
      },
      prevHash,
    );

    await prisma.auditLog.create({
      data: {
        actorId: manager.id,
        actorRole: 'SYSTEM',
        action: 'SEED_INIT',
        entityType: 'System',
        entityId: 'seed-v1',
        ruleCode: 'RN-52',
        payloadJson: normalizedPayload as Prisma.InputJsonValue,
        prevHash,
        entryHash,
      },
    });
  }
}

main()
  .catch((error: unknown) => {
    console.error('Database seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
