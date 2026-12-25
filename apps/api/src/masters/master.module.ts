import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { ProductController,CustomerController,SupplierController } from './master.controller.js';
import { MasterService } from './master.service.js';
@Module({imports:[DatabaseModule],controllers:[ProductController,CustomerController,SupplierController],providers:[MasterService]})
export class MasterModule {}
