import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClimateZoneCode, UserRole } from '@prisma/client';
import { ANNEX_A5_DROUGHT_TIERS, PCT_OF_NORMAL_PLACEHOLDER } from '@shared/engine';
import * as path from 'path';
import { AngolaClimateDataService } from './angola-climate-data.service';
import { FarmsService } from './farms.service';

describe('FarmsService & AngolaClimateDataService (Cuanza Sul)', () => {
  const fixedCreatedAt = new Date('2026-10-15T10:00:00.000Z');
  const clientUser = {
    id: 'client-1',
    role: UserRole.CLIENT,
    name: 'Agricultora Teste',
  };
  const DATA_DIR = path.resolve(__dirname, '../../../../data');

  // Perto da estação INAMET Cela EEAC (-11,2817; 14,9971): cerca de 6 km.
  const CELA = { province: 'Cuanza Sul', municipality: 'Cela', lat: -11.3, lon: 15.05 };
  // Sumbe, no litoral: mais de 20 km de qualquer estação de referência.
  const SUMBE = { province: 'Cuanza Sul', municipality: 'Sumbe', lat: -11.2061, lon: 13.8437 };

  const milhoConfig = {
    productCode: 'CS-MILHO',
    inametParams: {
      regionName: 'Cuanza Sul (Cela, Amboim, Mussende)',
      climateZoneCode: 'R3',
      crop: 'Milho',
    },
    windows: [
      {
        windowId: 'MILHO_NOV_MAR',
        startMonthDay: '11-01',
        endMonthDay: '03-31',
        weightPct: '100',
        direction: 'SECA',
        triggerT: PCT_OF_NORMAL_PLACEHOLDER,
        exitE: PCT_OF_NORMAL_PLACEHOLDER,
        curveMode: 'ESCALOES',
        breakpoints: [],
        pctOfNormal: { tiers: ANNEX_A5_DROUGHT_TIERS },
      },
    ],
  };

  function makeService(dataDir = DATA_DIR) {
    const configService = {
      get: jest.fn().mockReturnValue(dataDir),
    } as unknown as ConfigService;
    const climateData = new AngolaClimateDataService(configService);
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'client-1', isActive: true, role: UserRole.CLIENT }),
      },
      productVersion: {
        findMany: jest.fn().mockResolvedValue([{ configJson: milhoConfig }]),
      },
      farm: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };
    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };
    const clock: any = { now: jest.fn().mockResolvedValue(new Date('2026-10-15T10:00:00Z')) };
    const service = new FarmsService(prisma, auditService, climateData, clock);
    return { service, prisma, auditService, climateData };
  }

  it('Anexo A.1/A.4: liga a lavra à estação INAMET mais próxima até 20 km', () => {
    const { climateData } = makeService();
    const cela = climateData.resolveFarmLocation(CELA);
    expect(cela.climateZone).toBe(ClimateZoneCode.R3);
    expect(cela.pixelId).toBe('AO-CSU-CELA-EEAC');
    expect(cela.nearestInametStationId).toBe('INAMET-CELA-EEAC');
    expect(cela.normalDecMarRainfallMm).toBe('737.0'); // normal de Nov–Mar da estação

    const station = climateData.findReferenceStation(CELA.lat, CELA.lon);
    expect(station?.stationName).toBe('Cela EEAC');
    expect(Number(station?.distanceKm)).toBeLessThan(10);

    // Junto à Cela Bambuca ganha a Bambuca (as duas estações estão a 18 km)
    expect(climateData.resolveFarmLocation({ ...CELA, lat: -11.12, lon: 15.02 }).pixelId).toBe(
      'AO-CSU-CELA-BAMBUCA',
    );

    // Fora do raio: fica no pixel provincial
    expect(climateData.findReferenceStation(SUMBE.lat, SUMBE.lon)).toBeNull();
    expect(climateData.resolveFarmLocation(SUMBE).pixelId).toBe('AO-CSU-01');
  });

  it('enforces RN-06 area bounds [0.25, 5.00] ha using Decimal', async () => {
    const { service } = makeService();

    await expect(
      service.create(clientUser, { name: 'Small', ...CELA, declaredAreaHa: 0.24, declaredCrop: 'milho' }),
    ).rejects.toMatchObject({ rule: 'RN-06' });

    await expect(
      service.create(clientUser, { name: 'Huge', ...CELA, declaredAreaHa: 5.01, declaredCrop: 'milho' }),
    ).rejects.toMatchObject({ rule: 'RN-06' });
  });

  it('rejects out-of-Angola (0,0), uncovered province (Luanda) and Cuanza Sul beyond 20 km with RN-02', async () => {
    const { service } = makeService();

    await expect(
      service.create(clientUser, { name: 'Ocean', ...CELA, lat: 0, lon: 0, declaredAreaHa: 1.5, declaredCrop: 'milho' }),
    ).rejects.toMatchObject({ rule: 'RN-02' });

    await expect(
      service.create(clientUser, {
        name: 'Luanda',
        province: 'Luanda',
        municipality: 'Belas',
        lat: -8.8383,
        lon: 13.2344,
        declaredAreaHa: 1.5,
        declaredCrop: 'milho',
      }),
    ).rejects.toMatchObject({ rule: 'RN-02' });

    await expect(
      service.create(clientUser, { name: 'Sumbe', ...SUMBE, declaredAreaHa: 1.5, declaredCrop: 'milho' }),
    ).rejects.toMatchObject({ code: 'REGION_NOT_COVERED', rule: 'RN-02' });
  });

  it('creates a Cela farm at the 0.25 ha boundary and records the audit', async () => {
    const { service, prisma, auditService } = makeService();
    prisma.farm.create.mockImplementation(async ({ data }: any) => ({
      id: 'farm-1',
      ...data,
      createdAt: fixedCreatedAt,
      updatedAt: fixedCreatedAt,
    }));

    const farm = await service.create(clientUser, {
      name: 'Lavra da Cela',
      ...CELA,
      declaredAreaHa: 0.25,
      declaredCrop: 'milho',
    });

    expect(farm.climateZone).toBe('R3');
    expect(farm.pixelId).toBe('AO-CSU-CELA-EEAC');
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: 'FARM_CREATED', ruleCode: 'RN-02' }),
    );
  });

  it('guarda o contorno desenhado e recusa um ponto fora dele (decisão 186 do front)', async () => {
    const { service, prisma, auditService } = makeService();
    prisma.farm.create.mockImplementation(async ({ data }: any) => ({
      id: 'farm-2',
      ...data,
      createdAt: fixedCreatedAt,
      updatedAt: fixedCreatedAt,
    }));
    const outline = [
      { lat: -11.3005, lon: 15.0495 },
      { lat: -11.3005, lon: 15.0505 },
      { lat: -11.2995, lon: 15.0505 },
      { lat: -11.2995, lon: 15.0495 },
    ];

    const farm = await service.create(clientUser, { name: 'Com contorno', ...CELA, declaredAreaHa: 1.2, declaredCrop: 'milho', outline });
    expect(farm.outline).toEqual(outline);
    expect(prisma.farm.create).toHaveBeenCalledWith({ data: expect.objectContaining({ outline }) });
    expect(auditService.record).toHaveBeenCalledWith(prisma, expect.objectContaining({ payloadJson: expect.objectContaining({ outlineCorners: 4 }) }));

    const far = outline.map((p) => ({ lat: p.lat + 0.1, lon: p.lon }));
    await expect(
      service.create(clientUser, { name: 'Longe', ...CELA, declaredAreaHa: 1.2, declaredCrop: 'milho', outline: far }),
    ).rejects.toMatchObject({ code: 'CONTORNO_INVALIDO', rule: 'RN-02' });

    const plain = await service.create(clientUser, { name: 'Sem contorno', ...CELA, declaredAreaHa: 1.2, declaredCrop: 'milho' });
    expect(plain.outline).toBeNull();
  });

  it('aptidão das culturas: mapa oficial no ponto da lavra', () => {
    const { climateData } = makeService();
    expect(climateData.getCropSuitability(CELA.lat, CELA.lon, 'Milho')).toMatch(
      /^(MUITO_BOA|BOA|SATISFATORIA|NAO_SATISFATORIA|SEM_MAPA)$/,
    );
    expect(climateData.getCropSuitability(CELA.lat, CELA.lon, 'Café')).toBe('SEM_MAPA');
    expect(climateData.getCropSuitability(-5.0, 12.5, 'Milho')).toBe('SEM_MAPA');
  });

  it('blocks access to another client farm with 403 and serves land-use / farm-profile', async () => {
    const { service, prisma } = makeService();
    prisma.farm.findUnique.mockResolvedValue({
      id: 'farm-1',
      ownerId: 'client-1',
      name: 'Lavra',
      province: 'Cuanza Sul',
      municipality: 'Cela',
      climateZone: ClimateZoneCode.R3,
      lat: CELA.lat,
      lon: CELA.lon,
      pixelId: 'AO-CSU-CELA-EEAC',
      nearestInametStationId: 'INAMET-CELA-EEAC',
      declaredAreaHa: '1.50',
      declaredCrop: 'milho',
      ggpenEstimatedAreaHa: '82300.00',
      ggpenCropType: 'Milho / Feijão / Café',
      ggpenLandUseClass: 'AGRICULTURA_SEQUEIRO_FAMILIAR',
      ggpenNdviBaseline: '0.57',
      ggpenNdviTier: 'MODERADAMENTE_SAUDAVEL',
      slopePct: '3.8',
      elevationM: '1250',
      drainageClass: 'WELL_DRAINED',
      createdAt: fixedCreatedAt,
      updatedAt: fixedCreatedAt,
    });

    await expect(
      service.findOneForUser('farm-1', { id: 'client-2', role: UserRole.CLIENT, name: 'Other' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const landUse = await service.getLandUse('farm-1');
    expect(landUse.eligible).toBe(true);
    expect(landUse.areaDivergencePct).toBeDefined();

    const profile = await service.getFarmProfile('farm-1');
    expect(Array.isArray(profile.vegetationHistory)).toBe(true);
    expect(profile.rainfallHistory).toHaveLength(10);
  });

  it('series por estação: só épocas válidas (A.7) e λ agravado na estação virtual (A.3)', () => {
    const { climateData } = makeService();
    const cela = climateData.getSeasonSeriesForQuote('AO-CSU-CELA-EEAC', 'Cuanza Sul', 'CS-MILHO', milhoConfig as any);
    expect(cela.seasons).toHaveLength(34);
    expect(cela.sourceCode).toBe('FONTE_COMBINADA_NACIONAL');
    expect(cela.seriesFilledBySatellite).toBe(false);
    expect(cela.seasons.find((s) => s.season === '2016/17')?.rainfallMm).toBe('445.1');

    const mussende = climateData.getSeasonSeriesForQuote('AO-CSU-MUSSENDE', 'Cuanza Sul', 'CS-MILHO', milhoConfig as any);
    expect(mussende.seriesFilledBySatellite).toBe(true);

    const resolved = climateData.resolveProductConfig(milhoConfig as any, 'AO-CSU-CELA-EEAC');
    expect(resolved.windows[0].triggerT).toBe('552.75');
    expect(() => climateData.resolveProductConfig(milhoConfig as any, 'AO-CSU-01')).toThrow();
    expect(() => climateData.resolveProductConfig(milhoConfig as any, 'constructor')).toThrow();
  });

  it('normalizes province aliases in doesProductCoverLocation and falls back without a data dir', () => {
    const { climateData } = makeService('/non-existent-data-dir');
    const coversKwanza = climateData.doesProductCoverLocation(
      {
        inametParams: { regionName: 'Kwanza Norte — Cazengo', crop: 'Milho', climateZoneCode: 'R2' },
      } as any,
      'Cuanza Norte',
      'Cazengo',
      'R2',
    );
    expect(coversKwanza).toBe(true);

    const series = climateData.getSeasonSeriesForQuote('AO-HUI-01', 'Huíla', 'PROD_B_EXCESSO');
    expect(series.seasons).toHaveLength(44);
    expect(series.sourceCode).toBe('CHIRPS_V3_FINAL');
  });
});
