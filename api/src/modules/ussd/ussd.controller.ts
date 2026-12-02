import { Body, Controller, Header, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/public.decorator';
import { UssdRequestDto } from './dto/ussd.dto';
import { UssdService } from './ussd.service';

@ApiTags('USSD Gateway')
@Controller()
export class UssdController {
  constructor(private readonly ussdService: UssdService) {}

  @Public()
  @Post('ussd')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; charset=ascii')
  @ApiOperation({
    summary: "Gateway USSD *123# compatível com Africa's Talking (ASCII <= 160 chars, RN-89)",
  })
  handleUssd(@Body() dto: UssdRequestDto): Promise<string> {
    return this.ussdService.handleRequest(dto);
  }
}
