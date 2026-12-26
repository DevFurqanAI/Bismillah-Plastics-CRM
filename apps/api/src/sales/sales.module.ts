import { ErpModule } from '../erp/erp.module.js';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { SalesController,StockController } from './sales.controller.js';
import { SalesService } from './sales.service.js';
@Module({imports:[DatabaseModule,ErpModule],controllers:[SalesController,StockController],providers:[SalesService]})
export class SalesModule {}
