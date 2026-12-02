import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import {
  RuleErrorDto,
  RunEvaluationDto,
  VerifyReceiptDto,
} from './dto/evaluation.dto';
import { EvaluationService } from './evaluation.service';

@ApiTags('Evaluation & Receipts')
@ApiExtraModels(RuleErrorDto, VerifyReceiptDto)
@Controller()
export class EvaluationController {
  constructor(private readonly evaluationService: EvaluationService) {}

  @Post('admin/evaluations/run')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @ApiOperation({
    summary: 'Executa avaliação paramétrica e verificação de Segunda Opinião para apólices activas',
  })
  async runEvaluation(
    @Body() dto: RunEvaluationDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evaluationService.runEvaluation(dto, {
      id: user.id,
      role: user.role,
    });
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('public/verify-receipt')
  @ApiOperation({
    summary: 'Verifica criptográfica e matematicamente um recibo de cálculo (RN-96)',
  })
  @ApiBody({ type: VerifyReceiptDto })
  @ApiResponse({ status: 422, type: RuleErrorDto })
  verifyReceipt(@Body() payload: VerifyReceiptDto) {
    return this.evaluationService.verifyReceipt(
      payload as unknown as Record<string, unknown>,
    );
  }
}
