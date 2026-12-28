import { ErpModule } from './erp/erp.module.js';
import { SalesModule } from './sales/sales.module.js';
import { MaterialModule } from './materials/material.module.js';
import { MasterModule } from './masters/master.module.js';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './auth/access.guard.js';
import { AccessController } from './auth/access.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { DatabaseModule } from './database/database.module.js';
@Module({ imports: [DatabaseModule, MasterModule, MaterialModule, SalesModule, ErpModule], controllers: [HealthController, AuthController, AccessController], providers: [AuthService, { provide: APP_GUARD, useClass: AccessGuard }] })
export class AppModule {}
