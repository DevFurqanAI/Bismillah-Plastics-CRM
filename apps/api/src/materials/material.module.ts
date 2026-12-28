import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module.js';
import { MaterialController } from './material.controller.js';
import { MaterialService } from './material.service.js';
@Module({imports: [DatabaseModule], controllers: [MaterialController], providers: [MaterialService]})
export class MaterialModule {}
