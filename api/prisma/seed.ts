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
import type { ProductSchemaConfig } from '@shared/engine';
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

async function main(): Promise<void> {
  const managerEmail = firstNonEmpty(['SEED_MANAGER_EMAIL', 'E2E_MANAGER_EMAIL'], 'gestor@nossa.ao');
  const managerPassword = firstNonEmpty(['SEED_MANAGER_PASSWORD', 'E2E_MANAGER_PASSWORD'], '***REMOVIDO***');
  const operatorEmail = firstNonEmpty(['SEED_OPERATOR_EMAIL', 'E2E_OPERATOR_EMAIL'], 'operador@nossa.ao');
  const operatorPassword = firstNonEmpty(
    ['SEED_OPERATOR_PASSWORD', 'E2E_OPERATOR_PASSWORD'],
    '***REMOVIDO***',
  );
  const clientPassword = firstNonEmpty(['SEED_CLIENT_PASSWORD'], '***REMOVIDO***');

  const [managerHash, operatorHash, clientHash] = await Promise.all([
    argon2.hash(managerPassword),
    argon2.hash(operatorPassword),
    argon2.hash(clientPassword),
  ]);

  const manager = await prisma.user.upsert({
    where: { email: managerEmail },
    update: {
      name: 'Gestor Carteira NOSSA (Demo)',
      role: UserRole.MANAGER,
      passwordHash: managerHash,
      isActive: true,
    },
    create: {
      role: UserRole.MANAGER,
      name: 'Gestor Carteira NOSSA (Demo)',
      phone: '+244900000001',
      email: managerEmail,
      documentId: '000000001LA001',
      passwordHash: managerHash,
      isActive: true,
    },
  });

  await prisma.user.upsert({
    where: { email: operatorEmail },
    update: {
      name: 'Operador Análise NOSSA (Demo)',
      role: UserRole.OPERATOR,
      passwordHash: operatorHash,
      isActive: true,
    },
    create: {
      role: UserRole.OPERATOR,
      name: 'Operador Análise NOSSA (Demo)',
      phone: '+244900000002',
      email: operatorEmail,
      documentId: '000000002LA002',
      passwordHash: operatorHash,
      isActive: true,
    },
  });

  await prisma.user.upsert({
    where: { phone: '+244900000003' },
    update: {
      name: 'Dona Ndapandula (Demo Fictício)',
      role: UserRole.CLIENT,
      cooperativeName: 'Cooperativa FRESAN Ombadja (Demo)',
      passwordHash: clientHash,
      isActive: true,
    },
    create: {
      role: UserRole.CLIENT,
      name: 'Dona Ndapandula (Demo Fictício)',
      phone: '+244900000003',
      email: 'ndapandula.demo@rural.nossa.ao',
      documentId: '000000003CN003',
      passwordHash: clientHash,
      cooperativeName: 'Cooperativa FRESAN Ombadja (Demo)',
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
        name: 'Fonte Combinada Nacional (CHIRPS v3 corrigido com Estações INAMET)',
        priority: 2,
        role: DataSourceRole.DECISION,
        waitDaysParam: 5,
        licenseNote:
          'CHIRPS v3 (CC BY 4.0) + Âncora INAMET (Uso exclusivo Hackathon NOSSA/ITEL — séries brutas omitidas de caches públicas).',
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

  const productAConfig: ProductSchemaConfig = {
    productCode: 'PROD_A_CUNENE',
    version: 1,
    inametParams: {
      regionName: 'Cunene — Ombadja e Cuanhama',
      climateZoneCode: 'R5',
      crop: 'Massango',
      agriculturalCalendar: 'Out–Mai',
      cycleDurationDays: 120,
      phenologicalPhases: [
        'Germinação',
        'Crescimento Vegetativo',
        'Floração',
        'Enchimento de Grão',
        'Maturação',
      ],
      climateRisk: 'Défice hídrico severo (seca)',
      relevantIndex: 'Precipitação Acumulada (1 Dez – 31 Mar)',
      mostSensitivePhase: 'Floração e enchimento de grão',
    },
    settlementModel: 'PARAMETRIC_AUTOMATIC',
    subscriptionStartMonthDay: '09-15',
    subscriptionEndMonthDay: '10-31',
    minCapitalKz: '50000',
    maxCapitalKz: '100000',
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
        direction: 'SECA',
        triggerT: '310.0',
        exitE: '185.0',
        curveMode: 'LINEAR',
        breakpoints: [
          { rainfallMm: '310.0', payoutPct: '0', severity: 'SEM_EVENTO' },
          { rainfallMm: '279.0', payoutPct: '24.8', severity: 'LEVE' },
          { rainfallMm: '248.0', payoutPct: '49.6', severity: 'MODERADA' },
          { rainfallMm: '216.0', payoutPct: '75.2', severity: 'SEVERA' },
          { rainfallMm: '185.0', payoutPct: '100', severity: 'MAXIMA' },
        ],
      },
    ],
    earlyPayout: {
      enabled: true,
      percentileKey: 'P95_RESTANTE',
      minElapsedDekads: 3,
    },
  };

  const productA = await prisma.product.upsert({
    where: { code: 'PROD_A_CUNENE' },
    update: {
      name: 'Seguro Paramétrico de Seca — Massango Cunene',
      isPilot: true,
      active: true,
    },
    create: {
      code: 'PROD_A_CUNENE',
      name: 'Seguro Paramétrico de Seca — Massango Cunene',
      isPilot: true,
      active: true,
    },
  });

  await prisma.productVersion.upsert({
    where: {
      productId_version: {
        productId: productA.id,
        version: 1,
      },
    },
    update: {
      status: ProductVersionStatus.PUBLISHED,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      configJson: productAConfig as unknown as Prisma.InputJsonValue,
      termsText:
        'Condições Gerais v1.0 — Seguro Paramétrico de Seca (Massango · Cunene). Medimos a chuva acumulada na sua zona entre 1 de Dezembro e 31 de Março. A chuva mínima para receber pagamento é 310 mm; se chover 185 mm ou menos, recebe 100% do capital seguro. O pagamento é automático após o fecho da campanha, sem necessidade de peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.',
      publishedAt: new Date('2026-09-01T00:00:00.000Z'),
    },
    create: {
      productId: productA.id,
      version: 1,
      status: ProductVersionStatus.PUBLISHED,
      settlementModel: SettlementModel.PARAMETRIC_AUTOMATIC,
      configJson: productAConfig as unknown as Prisma.InputJsonValue,
      termsText:
        'Condições Gerais v1.0 — Seguro Paramétrico de Seca (Massango · Cunene). Medimos a chuva acumulada na sua zona entre 1 de Dezembro e 31 de Março. A chuva mínima para receber pagamento é 310 mm; se chover 185 mm ou menos, recebe 100% do capital seguro. O pagamento é automático após o fecho da campanha, sem necessidade de peritagem. Atenção ao risco de base: o seguro mede a chuva da zona e não a perda directa na lavra.',
      publishedAt: new Date('2026-09-01T00:00:00.000Z'),
    },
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

  const productB = await prisma.product.upsert({
    where: { code: 'PROD_B_EXCESSO' },
    update: {
      name: 'Seguro Paramétrico de Excesso de Chuva — Huíla',
      isPilot: false,
      active: true,
    },
    create: {
      code: 'PROD_B_EXCESSO',
      name: 'Seguro Paramétrico de Excesso de Chuva — Huíla',
      isPilot: false,
      active: true,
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
      products: ['PROD_A_CUNENE', 'PROD_B_EXCESSO'],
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
