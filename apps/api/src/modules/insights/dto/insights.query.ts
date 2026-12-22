import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { CURRENCY_REGEX, toCurrencyCode } from '../../../common/utils/currency';
import { MONEY_REGEX } from '../../../common/utils/money';
import { MONTH_REGEX } from '../../../common/utils/period';
import { MAX_ANALYSIS_MONTHS } from '../savings-recommendation';
import { MIN_PROFILE_MONTHS } from '../spending-profile';

export const MAX_INSIGHT_MONTHS = 24;

export class InsightsQuery {
  @ApiPropertyOptional({ example: '2026-10', description: 'Tháng cần phân tích (YYYY-MM)' })
  @IsOptional()
  @Matches(MONTH_REGEX, { message: 'month phải có định dạng YYYY-MM' })
  month?: string;

  @ApiPropertyOptional({ example: 'VND', description: 'Mã tiền tệ 3 ký tự' })
  @IsOptional()
  @Transform(toCurrencyCode)
  @Matches(CURRENCY_REGEX, { message: 'currency phải là mã 3 ký tự, ví dụ VND' })
  currency?: string;
}

export class MonthlyInsightsQuery extends InsightsQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_INSIGHT_MONTHS, default: 6 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'months phải là số nguyên' })
  @Min(1)
  @Max(MAX_INSIGHT_MONTHS)
  months?: number;
}

export class SpendingProfileQuery {
  @ApiPropertyOptional({ example: 'VND', description: 'Mã tiền tệ 3 ký tự' })
  @IsOptional()
  @Transform(toCurrencyCode)
  @Matches(CURRENCY_REGEX, { message: 'currency phải là mã 3 ký tự, ví dụ VND' })
  currency?: string;

  @ApiPropertyOptional({
    minimum: MIN_PROFILE_MONTHS,
    maximum: MAX_ANALYSIS_MONTHS,
    default: MAX_ANALYSIS_MONTHS,
    description: 'Số tháng đã kết thúc gần nhất được phân tích',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'months phải là số nguyên' })
  @Min(MIN_PROFILE_MONTHS)
  @Max(MAX_ANALYSIS_MONTHS)
  months?: number;
}

export class SavingsRecommendationQuery {
  @ApiPropertyOptional({ example: 'VND', description: 'Mã tiền tệ 3 ký tự' })
  @IsOptional()
  @Transform(toCurrencyCode)
  @Matches(CURRENCY_REGEX, { message: 'currency phải là mã 3 ký tự, ví dụ VND' })
  currency?: string;

  @ApiPropertyOptional({
    example: '3000000',
    description: 'Mức tiết kiệm giả định mỗi tháng để mô phỏng (không ghi dữ liệu)',
  })
  @IsOptional()
  @Matches(MONEY_REGEX, { message: 'assumedMonthlySaving phải là số tiền không âm' })
  assumedMonthlySaving?: string;
}
