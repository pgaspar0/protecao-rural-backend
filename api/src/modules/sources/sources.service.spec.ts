import { ConfigService } from '@nestjs/config';
import { DataSourceRole } from '@prisma/client';
import { createHash } from 'crypto';
import Decimal from 'decimal.js';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { GenericCacheAdapter } from './generic-cache.adapter';
import { SourcesController } from './sources.controller';
import { SourcesService } from './sources.service';

describe('SourcesService & GenericCacheAdapter', () => {
  const realDataDir = path.resolve(__dirname, '../../../../data');

  function makeDeps(injectedFailuresJson: unknown = {}) {
    const configService = {
      get: jest.fn((key: string) => (key === 'DATA_DIR' ? realDataDir : undefined)),
    } as unknown as ConfigService;

    const adapter = new GenericCacheAdapter(configService);
    const prisma: any = {
      dataSource: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ds-1',
            code: 'INAMET_STATION',
            name: 'Estações Meteorológicas INAMET',
            priority: 1,
            role: DataSourceRole.ANCHOR,
            waitDaysParam: 2,
            licenseNote: 'Uso exclusivo Hackathon',
            isActive: true,
            lastIngestedAt: null,
          },
          {
            id: 'ds-2',
            code: 'FONTE_COMBINADA_NACIONAL',
            name: 'Fonte Combinada Nacional',
            priority: 2,
            role: DataSourceRole.DECISION,
            waitDaysParam: 5,
            licenseNote: 'CHIRPS + INAMET',
            isActive: true,
            lastIngestedAt: null,
          },
          {
            id: 'ds-3',
            code: 'CHIRPS_V3_FINAL',
            name: 'UCSB CHIRPS v3.0 Final',
            priority: 3,
            role: DataSourceRole.DECISION,
            waitDaysParam: 25,
            licenseNote: 'CC BY 4.0',
            isActive: true,
            lastIngestedAt: null,
          },
          {
            id: 'ds-5',
            code: 'ERA5_LAND',
            name: 'Copernicus ERA5-Land',
            priority: 5,
            role: DataSourceRole.CONFIRMATION,
            waitDaysParam: 5,
            licenseNote: 'Copernicus CDS',
            isActive: true,
            lastIngestedAt: null,
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({ isActive: true }),
      },
    };

    const clockService: any = {
      getState: jest.fn().mockResolvedValue({
        id: 1,
        injectedFailuresJson,
      }),
    };

    const service = new SourcesService(prisma, clockService, adapter);
    return { service, adapter, prisma, clockService };
  }

  it('verifies manifest.json SHA-256 and loads replay CSV, second_opinion.json, params_pilot.json, and P95', () => {
    const { service } = makeDeps();
    const manifest = service.getManifest();
    expect(manifest.artifacts.length).toBeGreaterThanOrEqual(4);

    // CS-MILHO em Cela EEAC, 2016/17: 15 décadas de 1/11 a 31/3, 445,1 mm (I = 60,4% → 25%)
    const replay = service.readReplayCsv('2016/17');
    expect(replay).toHaveLength(15);
    expect(replay[0].dekadKey).toBe('2016-11-D1');
    expect(replay[14].accumulatedMm).toBe('445.1');

    const so = service.readSecondOpinionConfig();
    expect(so.ruleCode).toBe('RN-85');
    expect(so.decisionRule.kThreshold).toBe(3);

    const pilot = service.readParamsPilot();
    expect(pilot.productA.productCode).toBe('CS-MILHO');
    expect(pilot.productA.triggerTMm).toBe('552.75');

    // P95 da janela do produto na estação (15 décadas; a última é 0)
    const p95 = service.getP95RemainingByDekad('AO-CSU-CELA-EEAC', 'MILHO_NOV_MAR');
    expect(p95).toHaveLength(15);
    expect(p95[0]).toBe('835.6');
    expect(p95[14]).toBe('0.0');
    // Píxeis nacionais continuam com as 12 décadas Dez–Mar
    expect(service.getP95RemainingByDekad('AO-HUI-01')).toHaveLength(12);
  });

  it('throws DATA_MANIFEST_SHA256_MISMATCH (RN-30) if cache file checksum does not match manifest', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nossa-cache-test-'));
    try {
      const cacheDir = path.join(tmpDir, 'cache');
      fs.mkdirSync(cacheDir, { recursive: true });
      const payload = Buffer.from('{"tampered":true}', 'utf8');
      fs.writeFileSync(path.join(cacheDir, 'test_artifact.json'), payload);
      const validSha = createHash('sha256').update('{"tampered":false}').digest('hex');
      fs.writeFileSync(
        path.join(cacheDir, 'manifest.json'),
        JSON.stringify({
          manifestVersion: '1.0',
          generatedAtUtc: '2026-11-20T05:00:00Z',
          artifacts: [
            {
              sourceCode: 'CHIRPS_V3_FINAL',
              datasetVersion: 'v3',
              file: 'test_artifact.json',
              rawFileName: 'test.cog',
              rawFileSha256: validSha,
              license: 'CC BY 4.0',
              recordCount: 1,
            },
          ],
        }),
      );

      const adapter = new GenericCacheAdapter({
        get: jest.fn(() => tmpDir),
      } as unknown as ConfigService);

      expect(() => adapter.readCacheJsonWithManifestCheck('test_artifact.json')).toThrow(
        expect.objectContaining({
          code: 'DATA_MANIFEST_SHA256_MISMATCH',
          rule: 'RN-30',
        }),
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('fails closed (RN-30) when manifest.json is missing or cache artifact is unlisted', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nossa-manifest-test-'));
    try {
      const cacheDir = path.join(tmpDir, 'cache');
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(path.join(cacheDir, 'unlisted.json'), '{"ok":true}', 'utf8');

      const adapter = new GenericCacheAdapter({
        get: jest.fn(() => tmpDir),
      } as unknown as ConfigService);

      expect(() => adapter.readCacheJsonWithManifestCheck('unlisted.json')).toThrow(
        expect.objectContaining({
          code: 'DATA_MANIFEST_NOT_FOUND',
          rule: 'RN-30',
          status: 500,
        }),
      );

      fs.writeFileSync(
        path.join(cacheDir, 'manifest.json'),
        JSON.stringify({
          manifestVersion: '1.0',
          generatedAtUtc: '2026-11-20T05:00:00Z',
          artifacts: [],
        }),
      );

      expect(() => adapter.readCacheJsonWithManifestCheck('unlisted.json')).toThrow(
        expect.objectContaining({
          code: 'CACHE_ARTIFACT_UNLISTED',
          rule: 'RN-30',
          status: 500,
        }),
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('loadCacheObservations devolve as décadas da demo do Cuanza Sul (2016/17 soma 445,1 mm)', () => {
    const { adapter } = makeDeps();
    const records = adapter.loadCacheObservations(
      'FONTE_COMBINADA_NACIONAL',
      'AO-CSU-CELA-EEAC',
      '2016-11-01',
      '2017-03-31',
    );
    expect(records).toHaveLength(15);
    const sum = records.reduce((acc, r) => acc.plus(r.valueDecimal), new Decimal(0));
    expect(sum.toFixed(1)).toBe('445.1');
  });

  it('never exposes raw INAMET_STATION daily series in loadCacheObservations (RN-35)', async () => {
    const { service } = makeDeps();
    expect(service.loadCacheObservations('INAMET_STATION')).toEqual([]);
    // Só somas por década (uma por década), nunca dias: 2 épocas × 15 décadas
    const station = service.loadCacheObservations('FONTE_COMBINADA_NACIONAL', 'AO-CSU-CELA-EEAC');
    expect(station).toHaveLength(45); // 3 réplicas (2016/17, 1999/00, 2013/14) × 15 décadas
    expect(station.every((obs) => obs.sourceCode === 'FONTE_COMBINADA_NACIONAL')).toBe(true);
  });

  it('marks injected FONTE_INDISPONIVEL sources degraded across single and array failure shapes', async () => {
    const single = makeDeps({
      type: 'FONTE_INDISPONIVEL',
      sourceCode: 'FONTE_COMBINADA_NACIONAL',
    });
    const listSingle = await single.service.findAll();
    const combined = listSingle.find((s) => s.code === 'FONTE_COMBINADA_NACIONAL');
    expect(combined).toMatchObject({
      isActive: false,
      available: false,
      degraded: true,
      status: 'INDISPONIVEL',
      failureCount: 1,
    });

    const multi = makeDeps({
      unavailableSources: ['FONTE_COMBINADA_NACIONAL', 'CHIRPS_V3_FINAL'],
    });
    expect(await multi.service.isSourceAvailable('FONTE_COMBINADA_NACIONAL')).toBe(false);
    expect(await multi.service.isSourceAvailable('CHIRPS_V3_FINAL')).toBe(false);
    expect(await multi.service.isSourceAvailable('ERA5_LAND')).toBe(true);
  });

  it('computes source comparison, bias correction, and RN-36 conflict detection with Decimal', async () => {
    const { service } = makeDeps();
    // Por omissão: Huíla (CHIRPS v3 vs ERA5-Land QM), 18 de 44 épocas com |diferença| > 75 mm
    const cmp: any = await service.getComparison();
    expect(cmp.pixelId).toBe('AO-HUI-01');
    expect(cmp.seasonsCompared).toBe(44);
    expect(cmp.conflictCount).toBe(18);
    expect(cmp.conflictRatePct).toBe('40.91');
    expect(cmp.toleranceDeltaMm).toBe('75');

    // Estações do Cuanza Sul: comparação pendente (sem ERA5-Land extraído para elas)
    const station: any = await service.getComparison({ pixel: 'AO-CSU-CELA-EEAC' });
    expect(station.status).toBe('PENDENTE');
    expect(station.conflictRatePct).toBeNull();

    expect(service.biasCorrectConfirmation('100.0', '0.96', '0')).toBe('96.0');

    const conflict = service.detectSourceConflict({
      decisionMm: '330.0',
      confirmationQmMm: '280.0',
      triggerT: '310.0',
      deltaMm: '25.0',
      direction: 'SECA',
    });
    expect(conflict.conflict).toBe(true);
    expect(conflict.crossesTrigger).toBe(true);
    expect(conflict.diffMm).toBe('50.0');
  });

  it('supports Huila/Benguela and 18-province pixels, rejects unknown pixels (404), filters from/to, and returns null correlation for <=1 season', async () => {
    const { service } = makeDeps();

    await expect(service.getComparison({ pixel: 'AO-UNKNOWN-99' })).rejects.toMatchObject({
      code: 'PIXEL_NOT_FOUND',
      rule: 'RN-36',
      status: 404,
    });

    const bgu = await service.getComparison({ pixel: 'AO-BGU-01' });
    expect(bgu.pixelId).toBe('AO-BGU-01');
    expect(bgu.seasonsCompared).toBe(44);

    const cab = await service.getComparison({ pixel: 'AO-CAB-01' });
    expect(cab.pixelId).toBe('AO-CAB-01');
    expect(cab.seasonsCompared).toBe(44);

    const singleSeason = await service.getComparison({
      pixel: 'AO-HUI-01',
      from: '2018-12-01',
      to: '2019-03-31',
    });
    expect(singleSeason.seasonsCompared).toBe(1);
    expect(singleSeason.correlation).toBeNull();
    expect(singleSeason.conflictCount).toBe(0);

    const twoSeasons = await service.getComparison({
      pixel: 'AO-HUI-01',
      from: '2018-12-01',
      to: '2020-03-31',
    });
    expect(twoSeasons.seasonsCompared).toBe(2);
    expect(twoSeasons.correlation).not.toBeNull();
  });

  it('rejects prototype-chain keys in getComparison with 404 PIXEL_NOT_FOUND (RN-36)', async () => {
    const { service } = makeDeps();
    for (const key of ['constructor', 'toString', '__proto__', 'valueOf']) {
      await expect(service.getComparison({ pixel: key })).rejects.toMatchObject({
        code: 'PIXEL_NOT_FOUND',
        rule: 'RN-36',
        status: 404,
      });
    }
  });

  it('restricts SourcesController strictly to MANAGER role (E2E Tier 2/3 RBAC)', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, SourcesController);
    expect(roles).toEqual(['MANAGER']);
  });
});
