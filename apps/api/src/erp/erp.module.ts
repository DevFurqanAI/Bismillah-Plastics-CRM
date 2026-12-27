import { ReportsController } from './reports.controller.js';
import { RegistersController } from './registers.controller.js';
import { RegistersService } from './registers.service.js';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { ErpController } from './erp.controller.js';
import { ErpService } from './erp.service.js';
import { ReturnsService } from './returns.service.js';

@Module({imports: [DatabaseModule], controllers: [ErpController, RegistersController, ReportsController], providers: [ErpService, RegistersService, ReturnsService], exports: [ErpService, ReturnsService]})
export class ErpModule {}
