import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, Matches } from 'class-validator';
import { CURRENCY_REGEX, toCurrencyCode } from '../../../common/utils/currency';
import { DATE_ONLY_REGEX } from '../../../common/utils/period';

export class AnalyticsQuery {
  @ApiPropertyOptional({ example: '2026-10-01' })
  @IsOptional()
  @Matches(DATE_ONLY_REGEX, { message: 'from phải có định dạng YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-10-31' })
  @IsOptional()
  @Matches(DATE_ONLY_REGEX, { message: 'to phải có định dạng YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({
    example: 'VND',
    description: 'Chỉ tổng hợp giao dịch của loại tiền này; mặc định theo người dùng',
  })
  @IsOptional()
  @Transform(toCurrencyCode)
  @Matches(CURRENCY_REGEX, { message: 'currency phải là mã 3 ký tự, ví dụ VND' })
  currency?: string;
}

export class TrendQuery extends AnalyticsQuery {
  @ApiPropertyOptional({ enum: ['day', 'month'], default: 'day' })
  @IsOptional()
  @IsIn(['day', 'month'])
  interval?: 'day' | 'month';
}
