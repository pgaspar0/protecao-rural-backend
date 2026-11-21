import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClimateZoneCode, UserRole } from '@prisma/client';
import { AngolaClimateDataService } from './angola-climate-data.service';
import { FarmsService } from './farms.service';

describe('FarmsService & AngolaClimateDataService', () => {
  const fixedCreatedAt = new Date('2026-10-15T10:00:00.000Z');
  const clientUser = {
    id: 'client-1',
    role: UserRole.CLIENT,
    name: 'Agricultora Teste',
  };

  function makeService() {
    const configService = {
      get: jest.fn().mockReturnValue('/non-existent-data-dir'),
    } as unknown as ConfigService;
    const climateData = new AngolaClimateDataService(configService);
    const prisma: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'client-1', isActive: true, role: UserRole.CLIENT }),
      },
      productVersion: {
        findMany: jest.fn().mockResolvedValue([
          {
            configJson: {
              productCode: 'PROD_A_CUNENE',
              inametParams: {
                regionName: 'Cunene — Ombadja e Cuanhama',
                climateZoneCode: 'R5',
                crop: 'Massango',
              },
            },
          },
        ]),
      },
      farm: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };
    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };
    const service = new FarmsService(prisma, auditService, climateData);
    return { service, prisma, auditService, climateData };
  }

  it('resolves Ombadja -> R5 and Cuanhama -> R6 (dual-zone Cunene)', () => {
    const { climateData } = makeService();
    const ombadja = climateData.resolveFarmLocation({
      province: 'Cunene',
      municipality: 'Ombadja',
      lat: -16.7467,
      lon: 14.98,
    });
    const cuanhama = climateData.resolveFarmLocation({
      province: 'Cunene',
      municipality: 'Cuanhama',
      lat: -17.0667,
      lon: 15.7333,
    });

    expect(ombadja.climateZone).toBe(ClimateZoneCode.R5);
    expect(ombadja.pixelId).toBe('AO-CUN-OMBADJA-01');
    expect(cuanhama.climateZone).toBe(ClimateZoneCode.R6);
    expect(cuanhama.pixelId).toBe('AO-CUN-CUANHAMA-01');
  });

  it('enforces RN-06 area bounds [0.25, 5.00] ha using Decimal', async () => {
    const { service } = makeService();

    await expect(
      service.create(clientUser, {
        name: 'Small',
        province: 'Cunene',
        municipality: 'Ombadja',
        lat: -16.7467,
        lon: 14.98,
        declaredAreaHa: 0.24,
        declaredCrop: 'massango',
      }),
    ).rejects.toMatchObject({ rule: 'RN-06' });

    await expect(
      service.create(clientUser, {
        name: 'Huge',
        province: 'Cunene',
        municipality: 'Ombadja',
        lat: -16.7467,
        lon: 14.98,
        declaredAreaHa: 5.01,
        declaredCrop: 'massango',
      }),
    ).rejects.toMatchObject({ rule: 'RN-06' });
  });

  it('rejects out-of-Angola (0,0) and uncovered province (Luanda) with RN-02', async () => {
    const { service } = makeService();

    await expect(
      service.create(clientUser, {
        name: 'Ocean',
        province: 'Cunene',
        municipality: 'Ombadja',
        lat: 0,
        lon: 0,
        declaredAreaHa: 1.5,
        declaredCrop: 'massango',
      }),
    ).rejects.toMatchObject({ rule: 'RN-02' });

    await expect(
      service.create(clientUser, {
        name: 'Luanda',
        province: 'Luanda',
        municipality: 'Belas',
        lat: -8.8383,
        lon: 13.2344,
        declaredAreaHa: 1.5,
        declaredCrop: 'massango',
      }),
    ).rejects.toMatchObject({ rule: 'RN-02' });
  });

  it('creates valid Ombadja farm at 0.25 ha boundary and records GGPEN warnings & audit', async () => {
    const { service, prisma, auditService } = makeService();
    prisma.farm.create.mockImplementation(async ({ data }: any) => ({
      id: 'farm-1',
      ...data,
      createdAt: fixedCreatedAt,
      updatedAt: fixedCreatedAt,
    }));

    const farm = await service.create(clientUser, {
      name: 'Lavra Ombadja',
      province: 'Cunene',
      municipality: 'Ombadja',
      lat: -16.7467,
      lon: 14.98,
      declaredAreaHa: 0.25,
      declaredCrop: 'massango',
    });

    expect(farm.climateZone).toBe('R5');
    expect(farm.pixelId).toBe('AO-CUN-OMBADJA-01');
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ action: 'FARM_CREATED', ruleCode: 'RN-02' }),
    );
  });

  it('blocks access to another client farm with 403 and serves land-use / farm-profile', async () => {
    const { service, prisma } = makeService();
    prisma.farm.findUnique.mockResolvedValue({
      id: 'farm-1',
      ownerId: 'client-1',
      name: 'Lavra',
      province: 'Cunene',
      municipality: 'Ombadja',
      climateZone: ClimateZoneCode.R5,
      lat: -16.7467,
      lon: 14.98,
      pixelId: 'AO-CUN-OMBADJA-01',
      nearestInametStationId: 'FRESAN-OMBADJA-01',
      declaredAreaHa: '1.50',
      declaredCrop: 'massango',
      ggpenEstimatedAreaHa: '15362.10',
      ggpenCropType: 'Massango / Sorgo / Feijão-frade',
      ggpenLandUseClass: 'AGRICULTURA_SEQUEIRO_FAMILIAR',
      ggpenNdviBaseline: '0.36',
      ggpenNdviTier: 'VEGETACAO_SPARSA_VULNERAVEL',
      slopePct: '1.4',
      elevationM: '1092',
      drainageClass: 'SEMI_ARID_ALLUVIAL',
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
    expect(Array.isArray(profile.rainfallHistory)).toBe(true);
  });

  it('normalizes province aliases in doesProductCoverLocation and honors explicit non-existent DATA_DIR fallback', () => {
    const { climateData } = makeService();
    const coversKwanza = climateData.doesProductCoverLocation(
      {
        inametParams: { regionName: 'Kwanza Norte — Cazengo', crop: 'Milho', climateZoneCode: 'R2' },
      } as any,
      'Cuanza Norte',
      'Cazengo',
      'R2',
    );
    expect(coversKwanza).toBe(true);

    const series = climateData.get44SeasonSeriesForQuote('AO-CUN-OMBADJA-01', 'Cunene', 'PROD_A_CUNENE');
    expect(series.seasons).toHaveLength(44);
    expect(series.sourceCode).toBe('CHIRPS_V3_FINAL');
  });
});
