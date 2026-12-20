import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { Roles } from '../../common/auth/roles.decorator';
import { CreateFarmDto, FarmKycDecisionDto } from './dto/create-farm.dto';
import { FarmsService } from './farms.service';

@ApiTags('farms')
@ApiBearerAuth()
@Controller()
export class FarmsController {
  constructor(private readonly farmsService: FarmsService) {}

  @Post('farms')
  @Roles('CLIENT')
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateFarmDto,
  ) {
    return this.farmsService.create(user, dto);
  }

  @Get('farms')
  @Roles('CLIENT')
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.farmsService.findAllForUser(user.id);
  }

  @Get('farms/:id')
  @Roles('CLIENT')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.farmsService.findOneForUser(id, user);
  }

  @Get('admin/land-use')
  @Roles('MANAGER', 'OPERATOR')
  getLandUse(@Query('farm_id', ParseUUIDPipe) farmId: string) {
    return this.farmsService.getLandUse(farmId);
  }

  @Get('admin/farms')
  @Roles('MANAGER', 'OPERATOR')
  listForKyc(@Query('kycStatus') kycStatus?: string) {
    return this.farmsService.listForKyc(kycStatus);
  }

  @Post('admin/farms/:id/kyc')
  @Roles('MANAGER', 'OPERATOR')
  @HttpCode(HttpStatus.OK)
  decideKyc(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FarmKycDecisionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.farmsService.decideKyc(id, dto, user);
  }

  @Get('admin/farm-profile')
  @Roles('MANAGER', 'OPERATOR')
  getFarmProfile(@Query('farm_id', ParseUUIDPipe) farmId: string) {
    return this.farmsService.getFarmProfile(farmId);
  }
}
