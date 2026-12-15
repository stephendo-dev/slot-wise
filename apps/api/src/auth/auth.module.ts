import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DemoLoginLimiter, LoginRateLimiter } from './login-rate-limiter.js';
import { RolesGuard } from './roles.guard.js';
import { SessionGuard } from './session.guard.js';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    LoginRateLimiter,
    DemoLoginLimiter,
    SessionGuard,
    RolesGuard,
  ],
  exports: [AuthService, DemoLoginLimiter, SessionGuard, RolesGuard],
})
export class AuthModule {}
