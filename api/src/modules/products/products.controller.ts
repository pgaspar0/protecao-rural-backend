import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { Roles } from '../../common/auth/roles.decorator';
import {
  CreateProductDto,
  CreateProductVersionDto,
} from './dto/create-product.dto';
import { ProductsService } from './products.service';

@ApiTags('products')
@Controller()
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get('catalog/products')
  @Public()
  @ApiQuery({ name: 'direction', required: false, type: String })
  @ApiQuery({ name: 'province', required: false, type: String })
  @ApiQuery({ name: 'crop', required: false, type: String })
  getCatalog(
    @Query('direction') direction?: string,
    @Query('province') province?: string,
    @Query('crop') crop?: string,
  ) {
    return this.productsService.getCatalog({ direction, province, crop });
  }

  @Get('products/active')
  @ApiBearerAuth()
  @ApiQuery({ name: 'farm_id', required: false, type: String })
  getActive(
    @CurrentUser() user: AuthenticatedUser,
    @Query('farm_id', new ParseUUIDPipe({ optional: true })) farmId?: string,
  ) {
    return this.productsService.getActiveForFarm(user, farmId);
  }

  @Get('terms/current')
  @Public()
  @ApiQuery({ name: 'productVersionId', required: false, type: String })
  getCurrentTerms(
    @Query('productVersionId', new ParseUUIDPipe({ optional: true }))
    productVersionId?: string,
  ) {
    return this.productsService.getCurrentTerms(productVersionId);
  }

  @Get('admin/products')
  @ApiBearerAuth()
  @Roles('MANAGER')
  adminListAll() {
    return this.productsService.adminListAll();
  }

  @Get('admin/products/:id')
  @ApiBearerAuth()
  @Roles('MANAGER')
  adminGetById(@Param('id', ParseUUIDPipe) id: string) {
    return this.productsService.adminGetById(id);
  }

  @Post('admin/products')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @HttpCode(HttpStatus.CREATED)
  adminCreate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProductDto,
  ) {
    return this.productsService.adminCreate(user, dto);
  }

  @Post('admin/products/:id/versions')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @HttpCode(HttpStatus.CREATED)
  adminCreateVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) productId: string,
    @Body() dto: CreateProductVersionDto,
  ) {
    return this.productsService.adminCreateVersion(user, productId, dto);
  }

  @Post('admin/products/:id/versions/:v/publish')
  @ApiBearerAuth()
  @Roles('MANAGER')
  @HttpCode(HttpStatus.OK)
  adminPublishVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) productId: string,
    @Param('v', ParseIntPipe) version: number,
  ) {
    return this.productsService.adminPublishVersion(user, productId, version);
  }
}
