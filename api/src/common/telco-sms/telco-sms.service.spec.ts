import { Test, TestingModule } from '@nestjs/testing';
import { TelcoSmsService } from './telco-sms.service';

describe('TelcoSmsService', () => {
  let service: TelcoSmsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [TelcoSmsService],
    }).compile();

    service = module.get<TelcoSmsService>(TelcoSmsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
