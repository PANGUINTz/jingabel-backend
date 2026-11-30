import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { USER_ROLES, type PublicUser, type UserRole } from '../user.entity.js';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class UserResponse implements PublicUser {
  @ApiProperty({
    example: 'aZ3kP9qL0x',
    pattern: '^[A-Za-z0-9]{10}$',
    description: 'รหัสอ้างอิงผู้ใช้ (ใช้แทน id)',
  })
  slug: string;

  @ApiProperty({ example: 'owner@shop.com' })
  email: string;

  @ApiProperty({ example: 'อนันต์ ใจดี' })
  fullName: string;

  @ApiProperty({
    enum: USER_ROLES,
    example: 'shop_owner',
    description: 'บทบาทระดับแพลตฟอร์ม — บทบาทในร้านดูที่ GET /shops/mine',
  })
  role: UserRole;

  @ApiProperty({ description: 'สถานะ' })
  status: string;

  @ApiProperty()
  createdAt: Date;
}

export class ProfileShopSummary {
  @ApiProperty({ example: 'Xy7kP2qL0a' })
  slug: string;

  @ApiProperty({ example: 'ร้านกาแฟดอยคำ' })
  name: string;
}

export class ProfileBranchSummary {
  @ApiProperty({ example: 'Bq7kP2qL0a' })
  slug: string;

  @ApiProperty({ example: 'สาขาหลัก' })
  name: string;
}

// GET /auth/me: the profile plus where the user works, from shop_members →
// shops / shop_branches. The UI is single-shop: the oldest membership.
export class ProfileResponse extends UserResponse {
  @ApiProperty({
    type: ProfileShopSummary,
    nullable: true,
    description:
      'ร้านที่เป็นสมาชิก (ร้านแรก) — null สำหรับ platform admin ที่ไม่ได้เป็นสมาชิกร้าน',
  })
  shop: ProfileShopSummary | null;

  @ApiProperty({
    type: ProfileBranchSummary,
    nullable: true,
    description: 'สาขาที่สังกัดในร้านนั้น',
  })
  branch: ProfileBranchSummary | null;

  @ApiProperty({
    type: ProfileBranchSummary,
    isArray: true,
    description:
      'สาขาที่สลับไปดูได้ — Shop Owner ได้ทุกสาขาของร้าน (เรียงตามวันที่สร้าง), บทบาทอื่นได้เฉพาะสาขาของตัวเอง',
  })
  branches: ProfileBranchSummary[];
}

// A shop the user is a member of, and the branch they work at there.
export class UserMembershipSummary {
  @ApiProperty({ type: ProfileShopSummary })
  shop: ProfileShopSummary;

  @ApiProperty({ type: ProfileBranchSummary })
  branch: ProfileBranchSummary;
}

export class AdminUserResponse extends UserResponse {
  @ApiProperty({
    type: UserMembershipSummary,
    isArray: true,
    description: 'เรียงตามวันที่เข้าร่วม — ว่างเมื่อไม่ได้อยู่ร้านใด',
  })
  memberships: UserMembershipSummary[];
}

export class UsersPageMeta {
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}

export class AdminUsersPageResponse {
  @ApiProperty({ type: AdminUserResponse, isArray: true })
  data: AdminUserResponse[];

  @ApiProperty({ type: UsersPageMeta })
  meta: UsersPageMeta;
}

export class AdminShopsPageResponse {
  @ApiProperty({ type: ProfileShopSummary, isArray: true })
  data: ProfileShopSummary[];

  @ApiProperty({ type: UsersPageMeta })
  meta: UsersPageMeta;
}

// pending = invited, hasn't accepted the emailed link (set a password) yet.
export const USER_STATUSES = ['active', 'pending', 'suspended'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

// What an admin may set. `pending` is reached only through an invitation.
export const ADMIN_SETTABLE_STATUSES = ['active', 'suspended'] as const;

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'อนันต์ ใจดี' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  fullName?: string;

  @ApiPropertyOptional({ enum: USER_ROLES })
  @IsOptional()
  @IsIn(USER_ROLES)
  role?: UserRole;

  @ApiPropertyOptional({ enum: ADMIN_SETTABLE_STATUSES })
  @IsOptional()
  @IsIn(ADMIN_SETTABLE_STATUSES)
  status?: (typeof ADMIN_SETTABLE_STATUSES)[number];
}

export class PaginationDto {
  @ApiProperty({ example: '10' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number;

  @ApiProperty({ example: '1' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number;

  @ApiProperty({ example: '1' })
  @IsOptional()
  @IsString()
  search: string;

  @ApiPropertyOptional({
    example: 'Xy7kP2qL0a',
    description: 'slug ของร้าน — เฉพาะผู้ใช้ที่เป็นสมาชิกร้านนี้',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  shop?: string;

  @ApiProperty({ example: '1' })
  @IsOptional()
  branch: string;

  @ApiPropertyOptional({ enum: USER_ROLES })
  @IsOptional()
  @IsIn(USER_ROLES)
  role: string;

  @ApiPropertyOptional({ enum: USER_STATUSES })
  @IsOptional()
  @IsIn(USER_STATUSES)
  status: string;
}

export class ShopOptionsQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiPropertyOptional({ description: 'ชื่อร้าน' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
