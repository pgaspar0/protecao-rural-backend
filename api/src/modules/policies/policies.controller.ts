import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import {
  AcceptQuoteDto,
  CooperativeEnrollDto,
  CreateComplaintDto,
  PayPremiumDto,
} from './dto/policies.dto';
import { PoliciesService } from './policies.service';

@ApiTags('policies')
@ApiBearerAuth()
@Controller()
export class PoliciesController {
  constructor(private readonly policiesService: PoliciesService) {}

  @Post('quotes/:id/accept')
  @Roles('CLIENT')
  @HttpCode(HttpStatus.CREATED)
  acceptQuote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) quoteId: string,
    @Body() dto: AcceptQuoteDto,
  ) {
    return this.policiesService.acceptQuote(user, quoteId, dto);
  }

  @Post('policies/:id/premium-payment')
  @Roles('CLIENT')
  @HttpCode(HttpStatus.OK)
  payPremium(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) policyId: string,
    @Body() dto: PayPremiumDto,
  ) {
    return this.policiesService.payPremium(user, policyId, dto);
  }

  @Post('policies/cooperative-enroll')
  @Roles('MANAGER')
  @HttpCode(HttpStatus.CREATED)
  cooperativeEnroll(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CooperativeEnrollDto,
  ) {
    return this.policiesService.cooperativeEnroll(user, dto);
  }

  @Get('policies')
  @Roles('CLIENT')
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.policiesService.findAllForUser(user.id);
  }

  @Get('policies/:id')
  @Roles('CLIENT', 'MANAGER')
  findOne(
    @Param('id', ParseUUIDPipe) policyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.policiesService.findOne(policyId, user);
  }

  @Get('policies/:id/pdf')
  @Roles('CLIENT', 'MANAGER')
  async getPdf(
    @Param('id', ParseUUIDPipe) policyId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.policiesService.generatePdf(
      policyId,
      user,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': buffer.length,
    });
    res.send(buffer);
  }

  @Get('policies/:id/index')
  @Roles('CLIENT', 'MANAGER', 'OPERATOR')
  getIndex(
    @Param('id', ParseUUIDPipe) policyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.policiesService.getIndex(policyId, user);
  }

  @Get('policies/:id/explanation')
  @Roles('CLIENT', 'MANAGER', 'OPERATOR')
  getExplanation(
    @Param('id', ParseUUIDPipe) policyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.policiesService.getExplanation(policyId, user);
  }

  @Get('policies/:id/claims')
  @Roles('CLIENT', 'MANAGER', 'OPERATOR')
  getClaims(
    @Param('id', ParseUUIDPipe) policyId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.policiesService.getClaims(policyId, user);
  }

  @Post('complaints')
  @Roles('CLIENT')
  @HttpCode(HttpStatus.CREATED)
  createComplaint(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateComplaintDto,
  ) {
    return this.policiesService.createComplaint(user, dto);
  }
}
