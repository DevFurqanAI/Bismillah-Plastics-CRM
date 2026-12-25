import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { DatabaseModule } from './database/database.module.js';
@Module({ imports: [DatabaseModule], controllers: [HealthController, AuthController], providers: [AuthService] })
export class AppModule {}
