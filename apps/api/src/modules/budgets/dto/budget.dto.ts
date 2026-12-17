import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { CURRENCY_REGEX, toCurrencyCode } from '../../../common/utils/currency';
import { MONEY_REGEX } from '../../../common/utils/money';
import { MONTH_REGEX } from '../../../common/utils/period';

export class CreateBudgetDto {
  @ApiProperty({ example: 'Ngân sách ăn uống tháng 10' })
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiPropertyOptional({ description: 'Bỏ trống để tạo ngân sách tổng' })
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @ApiProperty({ example: '2026-10' })
  @Matches(MONTH_REGEX, { message: 'Tháng phải có định dạng YYYY-MM' })
  month!: string;

  @ApiProperty({ example: '3000000' })
  @Matches(MONEY_REGEX, { message: 'Hạn mức phải là số dương, tối đa 2 chữ số thập phân' })
  limitAmount!: string;

  @ApiPropertyOptional({ example: 'VND', description: 'Mặc định theo tiền tệ của người dùng' })
  @IsOptional()
  @Transform(toCurrencyCode)
  @Matches(CURRENCY_REGEX, { message: 'currency phải là mã 3 ký tự, ví dụ VND' })
  currency?: string;

  @ApiPropertyOptional({ example: [80, 100] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(200, { each: true })
  warningThresholds?: number[];
}

export class UpdateBudgetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(MONEY_REGEX, { message: 'Hạn mức phải là số dương, tối đa 2 chữ số thập phân' })
  limitAmount?: string;

  @ApiPropertyOptional({ example: [80, 100] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(5)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(200, { each: true })
  warningThresholds?: number[];
}

export class ListBudgetsQuery {
  @ApiPropertyOptional({ example: '2026-10' })
  @IsOptional()
  @Matches(MONTH_REGEX, { message: 'Tháng phải có định dạng YYYY-MM' })
  month?: string;

  @ApiPropertyOptional({
    example: 'VND',
    description: 'Chỉ lấy ngân sách của một loại tiền tệ; bỏ trống để lấy tất cả',
  })
  @IsOptional()
  @Transform(toCurrencyCode)
  @Matches(CURRENCY_REGEX, { message: 'currency phải là mã 3 ký tự, ví dụ VND' })
  currency?: string;
}
