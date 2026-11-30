import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ShopBranch } from './entities/shop-branch.entity.js';
import type { ShopAccess } from './shop-access.service.js';

// The branch a request acts in, plus who is acting.
export interface BranchScope {
  shopId: string;
  branchId: string;
  actorUserId: string;
}

@Injectable()
export class BranchScopeService {
  constructor(
    @InjectRepository(ShopBranch)
    private readonly branches: Repository<ShopBranch>,
  ) {}

  // Owners (and platform admins, whose permissions are read-only here) reach
  // every branch of the shop; everyone else only their own. Another branch
  // gets the same answer as one that doesn't exist.
  async resolve(
    access: ShopAccess,
    actorUserId: string,
    branchSlug: string,
  ): Promise<BranchScope> {
    const branch = await this.branches.findOneBy({
      shopId: access.shop.id,
      slug: branchSlug,
    });
    const allBranches = access.isPlatformAdmin || access.role === 'shop_owner';
    if (!branch || (!allBranches && branch.id !== access.member?.branchId)) {
      throw new NotFoundException('ไม่พบสาขานี้');
    }
    return { shopId: access.shop.id, branchId: branch.id, actorUserId };
  }
}
