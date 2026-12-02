import { ObservationVariable, QualityFlag } from '@prisma/client';
import { ObservationsService } from './observations.service';

describe('ObservationsService', () => {
  const actor = { id: 'mgr-1', role: 'MANAGER' };
  const nowDate = new Date('2026-12-05T10:00:00.000Z');

  function makeDeps(replayActive = false, isSimulated = true) {
    const prisma: any = {
      dataSource: {
        findUnique: jest.fn().mockResolvedValue({ code: 'CHIRPS_V3_FINAL', isActive: true }),
        update: jest.fn().mockResolvedValue({}),
      },
      observation: {
        upsert: jest.fn().mockImplementation(async ({ create }: any) => create),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(prisma)),
    };

    const clockService: any = {
      now: jest.fn().mockResolvedValue(nowDate),
      getClockMetadata: jest.fn().mockResolvedValue({
        now: nowDate.toISOString(),
        mode: isSimulated ? 'SIMULATED' : 'REAL',
        label: isSimulated ? 'SIMULADO' : 'REAL',
        isSimulated,
        replaySeason: replayActive ? '2018/19' : null,
        replayActive,
        injectedFailures: {},
      }),
    };

    const auditService: any = {
      record: jest.fn().mockResolvedValue({ id: '1' }),
    };

    const sourcesService: any = {
      loadCacheObservations: jest.fn().mockReturnValue([
        {
          sourceCode: 'CHIRPS_V3_FINAL',
          datasetVersion: 'v3.0-2026',
          pixelId: 'AO-CUN-CUANHAMA-01',
          observedDate: '2018-12-10',
          variable: 'PRECIP_MM',
          valueDecimal: '18.0',
          unit: 'mm',
          qualityFlag: 'VALID',
          rawFileRef: 'chirps.cog',
          rawFileSha256: 'a'.repeat(64),
        },
      ]),
    };

    const service = new ObservationsService(
      prisma,
      clockService,
      auditService,
      sourcesService,
    );

    return { service, prisma, clockService, auditService, sourcesService };
  }

  it('enforces RN-32 daily bounds (<0 or >300 -> INVALID, [0, 300] -> VALID) and logs AuditLog', async () => {
    const { service, prisma, auditService } = makeDeps(false, true);

    const res = await service.ingestObservations(actor, {
      sourceCode: 'CHIRPS_V3_FINAL',
      datasetVersion: 'v3.0-2026',
      observations: [
        {
          pixelId: 'AO-CUN-OMBADJA-01',
          observedDate: '2026-12-01',
          variable: ObservationVariable.PRECIP_MM,
          valueDecimal: -0.1,
        },
        {
          pixelId: 'AO-CUN-OMBADJA-01',
          observedDate: '2026-12-02',
          variable: ObservationVariable.PRECIP_MM,
          valueDecimal: 300.1,
        },
        {
          pixelId: 'AO-CUN-OMBADJA-01',
          observedDate: '2026-12-03',
          variable: ObservationVariable.PRECIP_MM,
          valueDecimal: 0,
        },
        {
          pixelId: 'AO-CUN-OMBADJA-01',
          observedDate: '2026-12-04',
          variable: ObservationVariable.PRECIP_MM,
          valueDecimal: 300,
        },
      ],
    });

    expect(res.ingestedCount).toBe(4);
    expect(res.invalidCount).toBe(2);
    expect(res.validCount).toBe(2);
    expect(prisma.observation.upsert).toHaveBeenCalledTimes(4);

    const flags = prisma.observation.upsert.mock.calls.map(
      (c: any[]) => c[0].create.qualityFlag,
    );
    expect(flags).toEqual([
      QualityFlag.INVALID,
      QualityFlag.INVALID,
      QualityFlag.VALID,
      QualityFlag.VALID,
    ]);
    expect(prisma.dataSource.update).toHaveBeenCalledWith({
      where: { code: 'CHIRPS_V3_FINAL' },
      data: { lastIngestedAt: nowDate },
    });
    expect(auditService.record).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        action: 'OBSERVATIONS_INGESTED',
        ruleCode: 'RN-31',
      }),
    );
  });

  it('tags QualityFlag.SIMULATED under replayActive / REPLAY_SOURCE while still counting validCount (RN-37)', async () => {
    const { service, prisma } = makeDeps(true, true);

    const res = await service.ingestObservations(actor, {
      sourceCode: 'CHIRPS_V3_FINAL',
      observations: [
        {
          pixelId: 'AO-CUN-CUANHAMA-01',
          observedDate: '2018-12-10',
          variable: ObservationVariable.PRECIP_MM,
          valueDecimal: '18.0',
        },
      ],
    });

    expect(res.validCount).toBe(1);
    expect(res.invalidCount).toBe(0);
    expect(prisma.observation.upsert.mock.calls[0][0].create.qualityFlag).toBe(
      QualityFlag.SIMULATED,
    );
  });

  it('loads canonical observations from SourcesService cache when observations omitted', async () => {
    const { service, sourcesService, prisma } = makeDeps();
    const res = await service.ingestObservations(actor, {
      sourceCode: 'CHIRPS_V3_FINAL',
    });
    expect(sourcesService.loadCacheObservations).toHaveBeenCalledWith(
      'CHIRPS_V3_FINAL',
      undefined,
    );
    expect(res.ingestedCount).toBe(1);
    expect(res.validCount).toBe(1);
    expect(prisma.observation.upsert).toHaveBeenCalledTimes(1);
  });

  it('rejects unknown sourceCode (404), invalid calendar observedDate (400), and invalid SHA-256 (422)', async () => {
    const { service, prisma } = makeDeps();
    prisma.dataSource.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.ingestObservations(actor, {
        sourceCode: 'UNKNOWN_SRC',
        observations: [],
      }),
    ).rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND', status: 404 });

    await expect(
      service.ingestObservations(actor, {
        sourceCode: 'CHIRPS_V3_FINAL',
        observations: [
          {
            pixelId: 'PIX-1',
            observedDate: '2026-02-30',
            variable: ObservationVariable.PRECIP_MM,
            valueDecimal: '5.0',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_OBSERVED_DATE', rule: 'RN-31' });

    await expect(
      service.ingestObservations(actor, {
        sourceCode: 'CHIRPS_V3_FINAL',
        observations: [
          {
            pixelId: 'PIX-1',
            observedDate: '2026-12-01',
            variable: ObservationVariable.PRECIP_MM,
            valueDecimal: '5.0',
            rawFileSha256: 'bad-sha',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RAW_FILE_SHA256', rule: 'RN-31', status: 422 });

    await expect(
      service.ingestObservations(actor, {
        sourceCode: 'CHIRPS_V3_FINAL',
        observations: [
          {
            pixelId: 'PIX-1',
            observedDate: '2026-12-01',
            variable: ObservationVariable.PRECIP_MM,
            valueDecimal: '5.0',
            rawFileSha256: '   ',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RAW_FILE_SHA256', rule: 'RN-31', status: 422 });

    await expect(
      service.ingestObservations(actor, {
        sourceCode: 'CHIRPS_V3_FINAL',
        observations: [
          {
            pixelId: 'PIX-1',
            observedDate: '2026-12-01',
            variable: ObservationVariable.PRECIP_MM,
            valueDecimal: '5.0',
            rawFileSha256: '',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RAW_FILE_SHA256', rule: 'RN-31', status: 422 });
  });

  it('builds evidence snapshot excluding INVALID rows and combines series cleanly', async () => {
    const { service, prisma } = makeDeps();
    prisma.observation.findMany.mockResolvedValueOnce([
      {
        id: 'obs-1',
        sourceCode: 'GGPEN_TECH_AGRO',
        datasetVersion: 'tech-v1',
        pixelId: 'AO-CUN-OMBADJA-01',
        stationId: null,
        observedDate: new Date('2026-12-20T00:00:00.000Z'),
        variable: ObservationVariable.NDVI,
        valueDecimal: '0.2800',
        unit: 'index',
        qualityFlag: QualityFlag.VALID,
        rawFileRef: null,
        rawFileSha256: 'a'.repeat(64),
        ingestedAt: nowDate,
      },
      {
        id: 'obs-2',
        sourceCode: 'ERA5_LAND',
        datasetVersion: 'v1',
        pixelId: 'AO-CUN-OMBADJA-01',
        stationId: null,
        observedDate: new Date('2026-12-20T00:00:00.000Z'),
        variable: ObservationVariable.PRECIP_MM,
        valueDecimal: '-5.0000',
        unit: 'mm',
        qualityFlag: QualityFlag.INVALID,
        rawFileRef: null,
        rawFileSha256: 'b'.repeat(64),
        ingestedAt: nowDate,
      },
    ]);

    const snapshot = await service.getEvidenceSnapshot(
      'AO-CUN-OMBADJA-01',
      '2026-12-01',
      '2026-12-31',
    );
    expect(snapshot.ndvi).toBe('0.2800');
    expect(snapshot.precipObservations).toHaveLength(0);
  });

  it('deduplicates getWindowObservations across datasetVersions retaining latest ingestedAt per observedDate', async () => {
    const { service, prisma } = makeDeps();
    prisma.observation.findMany.mockResolvedValueOnce([
      {
        id: 'obs-old',
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        datasetVersion: 'v1',
        pixelId: 'AO-CUN-OMBADJA-01',
        stationId: null,
        observedDate: new Date('2026-12-01T00:00:00.000Z'),
        variable: ObservationVariable.PRECIP_MM,
        valueDecimal: '10.0000',
        unit: 'mm',
        qualityFlag: QualityFlag.VALID,
        rawFileRef: null,
        rawFileSha256: 'a'.repeat(64),
        ingestedAt: new Date('2026-12-02T10:00:00.000Z'),
      },
      {
        id: 'obs-new',
        sourceCode: 'FONTE_COMBINADA_NACIONAL',
        datasetVersion: 'v2',
        pixelId: 'AO-CUN-OMBADJA-01',
        stationId: null,
        observedDate: new Date('2026-12-01T00:00:00.000Z'),
        variable: ObservationVariable.PRECIP_MM,
        valueDecimal: '14.5000',
        unit: 'mm',
        qualityFlag: QualityFlag.VALID,
        rawFileRef: null,
        rawFileSha256: 'b'.repeat(64),
        ingestedAt: new Date('2026-12-03T10:00:00.000Z'),
      },
    ]);

    const res = await service.getWindowObservations(
      'AO-CUN-OMBADJA-01',
      'FONTE_COMBINADA_NACIONAL',
      '2026-12-01',
      '2026-12-31',
    );
    expect(res).toHaveLength(1);
    expect(res[0].datasetVersion).toBe('v2');
    expect(res[0].valueDecimal).toBe('14.5000');
  });
});
