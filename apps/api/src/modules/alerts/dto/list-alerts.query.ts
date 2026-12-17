import { ApiPropertyOptional } from '@nestjs/swagger';
import { SpendingAlertStatus, SpendingAlertType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

import { MAX_LIST_PAGE } from '../../../common/utils/pagination';

/** Kept as a named re-export so alerts-specific tests can keep importing it. */
export const MAX_ALERTS_PAGE = MAX_LIST_PAGE;

export class ListAlertsQuery {
  @ApiPropertyOptional({ enum: SpendingAlertStatus })
  @IsOptional()
  @IsEnum(SpendingAlertStatus)
  status?: SpendingAlertStatus;

  @ApiPropertyOptional({ enum: SpendingAlertType })
  @IsOptional()
  @IsEnum(SpendingAlertType)
  type?: SpendingAlertType;

  @ApiPropertyOptional({ default: 1, maximum: MAX_ALERTS_PAGE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ALERTS_PAGE)
  page?: number;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
