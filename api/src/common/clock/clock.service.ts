import { HttpStatus, Injectable } from '@nestjs/common';
import { ClockMode, Prisma, SystemClockState } from '@prisma/client';
import { RuleException } from '../filters/rule-exception';
import { PrismaService } from '../prisma/prisma.service';

export interface ClockMetadata {
  now: string;
  mode: ClockMode;
  label: 'REAL' | 'SIMULADO';
  isSimulated: boolean;
  replaySeason: string | null;
  replayActive: boolean;
  injectedFailures: unknown;
}

export interface SetClockInput {
  isoDate?: string;
  advanceDays?: number;
  mode?: 'REAL' | 'SIMULATED';
}

export interface SetReplayStateInput {
  replaySeason?: string | null;
  replayActive?: boolean;
}

const MS_PER_DAY = 86_400_000;

@Injectable()
export class ClockService {
  constructor(private readonly prisma: PrismaService) {}

  async getState(): Promise<SystemClockState> {
    const existing = await this.prisma.systemClockState.findUnique({
      where: { id: 1 },
    });
    if (existing) {
      return existing;
    }
    return this.prisma.systemClockState.upsert({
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
  }

  async now(): Promise<Date> {
    const state = await this.getState();
    if (state.mode === ClockMode.SIMULATED) {
      if (!state.simulatedNowIso || state.simulatedNowIso.trim().length === 0) {
        throw new RuleException(
          'CLOCK_MISSING_SIMULATED_DATE',
          'Data simulada em falta no estado do relógio.',
          'RN-90',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      const parsed = new Date(state.simulatedNowIso);
      if (Number.isNaN(parsed.getTime())) {
        throw new RuleException(
          'CLOCK_INVALID_SIMULATED_DATE',
          'Data simulada inválida no estado do relógio.',
          'RN-90',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      return parsed;
    }
    return new Date();
  }

  async nowPlusMs(offsetMs: number): Promise<Date> {
    const base = await this.now();
    return new Date(base.getTime() + offsetMs);
  }

  async isSimulated(): Promise<boolean> {
    const state = await this.getState();
    return state.mode === ClockMode.SIMULATED;
  }

  async getClockMetadata(): Promise<ClockMetadata> {
    const state = await this.getState();
    const current = await this.now();
    const simulated = state.mode === ClockMode.SIMULATED;
    return {
      now: current.toISOString(),
      mode: state.mode,
      label: simulated ? 'SIMULADO' : 'REAL',
      isSimulated: simulated,
      replaySeason: state.replaySeason,
      replayActive: state.replayActive,
      injectedFailures: state.injectedFailuresJson,
    };
  }

  async setClock(input: SetClockInput): Promise<ClockMetadata> {
    if (
      input.mode === 'REAL' &&
      input.isoDate === undefined &&
      input.advanceDays === undefined
    ) {
      await this.prisma.systemClockState.upsert({
        where: { id: 1 },
        update: {
          mode: ClockMode.REAL,
          simulatedNowIso: null,
        },
        create: {
          id: 1,
          mode: ClockMode.REAL,
          simulatedNowIso: null,
          replaySeason: null,
          replayActive: false,
          injectedFailuresJson: {},
        },
      });
      return this.getClockMetadata();
    }

    const targetMode = input.mode === 'REAL' ? ClockMode.REAL : ClockMode.SIMULATED;
    let nextIso: string | null = null;

    if (input.isoDate !== undefined) {
      const parsed = new Date(input.isoDate);
      if (Number.isNaN(parsed.getTime())) {
        throw new RuleException(
          'CLOCK_INVALID_ISO_DATE',
          'Data ISO inválida para configuração do relógio simulado.',
          'RN-90',
          HttpStatus.BAD_REQUEST,
        );
      }
      nextIso = parsed.toISOString();
    } else if (input.advanceDays !== undefined) {
      if (typeof input.advanceDays !== 'number' || !Number.isFinite(input.advanceDays)) {
        throw new RuleException(
          'CLOCK_INVALID_ADVANCE_DAYS',
          'Número de dias inválido para avanço do relógio.',
          'RN-90',
          HttpStatus.BAD_REQUEST,
        );
      }
      const current = await this.now();
      const advanced = new Date(current.getTime() + input.advanceDays * MS_PER_DAY);
      nextIso = advanced.toISOString();
    } else {
      const current = await this.now();
      nextIso = current.toISOString();
    }

    await this.prisma.systemClockState.upsert({
      where: { id: 1 },
      update: {
        mode: targetMode,
        simulatedNowIso: targetMode === ClockMode.SIMULATED ? nextIso : null,
      },
      create: {
        id: 1,
        mode: targetMode,
        simulatedNowIso: targetMode === ClockMode.SIMULATED ? nextIso : null,
        replaySeason: null,
        replayActive: false,
        injectedFailuresJson: {},
      },
    });

    return this.getClockMetadata();
  }

  async setReplayState(input: SetReplayStateInput): Promise<SystemClockState> {
    await this.getState();
    return this.prisma.systemClockState.update({
      where: { id: 1 },
      data: {
        ...(input.replaySeason !== undefined ? { replaySeason: input.replaySeason } : {}),
        ...(input.replayActive !== undefined ? { replayActive: input.replayActive } : {}),
      },
    });
  }

  async setInjectedFailures(failuresJson: Record<string, unknown>): Promise<SystemClockState> {
    await this.getState();
    return this.prisma.systemClockState.update({
      where: { id: 1 },
      data: {
        injectedFailuresJson: failuresJson as Prisma.InputJsonValue,
      },
    });
  }
}
