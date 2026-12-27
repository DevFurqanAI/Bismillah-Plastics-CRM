import { Controller, Get, Header } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiRecord, ApiStandardErrors } from '../common/http/openapi.js';
import * as contract from '../common/http/contract.js';
import { DatabaseService } from '../database/database.service.js';
import { CurrentIdentity, RequireAccess, type Identity } from './access.decorators.js';
import { permissionsFor } from './access-policy.js';

@ApiTags('Authorization')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('access')
export class AccessController {
  constructor(private readonly database: DatabaseService) {}
  @Get('me') @Header('Cache-Control', 'no-store')
  @RequireAccess({ permissions: ['account.read.self'] })
  @ApiOperation({ summary: 'Return current role and granted permissions' })
  @ApiRecord('The caller’s role and the exact permission strings it grants.', contract.access)
  me(@CurrentIdentity() identity: Identity) {
    return { data: { role: identity.data.role, permissions: permissionsFor(identity.data.role) } };
  }
  @Get('users/summary') @Header('Cache-Control', 'no-store')
  @RequireAccess({ roles: ['SUPER_ADMIN'], permissions: ['users.read'] })
  @ApiOperation({ summary: 'Super Admin only: aggregate account counts' })
  @ApiRecord('Account counts grouped by role and active status.', contract.userSummary)
  async userSummary() {
    const counts = await this.database.requireClient().appUser.groupBy({ by: ['role', 'isActive'], _count: { _all: true } });
    return { data: counts.map(row => ({ role: row.role, isActive: row.isActive, count: row._count._all })) };
  }
}
