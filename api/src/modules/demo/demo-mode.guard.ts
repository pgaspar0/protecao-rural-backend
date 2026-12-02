import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RuleException } from '../../common/filters/rule-exception';

@Injectable()
export class DemoModeGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(_context: ExecutionContext): boolean {
    const enabled =
      process.env.DEMO_MODE !== undefined
        ? process.env.DEMO_MODE === 'true'
        : this.configService.get<string>('DEMO_MODE') === 'true';

    if (!enabled) {
      throw new RuleException(
        'DEMO_MODE_DISABLED',
        'Modo demonstração desactivado (DEMO_MODE != true).',
        'RN-90',
        HttpStatus.FORBIDDEN,
      );
    }

    return true;
  }
}
