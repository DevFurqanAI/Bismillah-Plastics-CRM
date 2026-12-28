import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentIdentity, RequireAccess, type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { paginationSchema, type Pagination } from '../common/pagination/pagination.js';
import { ApiCreatedRecord, ApiPage, ApiRecord, ApiStandardErrors, ApiZodBody, ApiZodQuery } from '../common/http/openapi.js';
import * as contract from '../common/http/contract.js';
import { id, accountSchema, accountUpdate, employeeCreate, employeeUpdate, categoryCreate, categoryUpdate, masterQuery, type MasterQuery } from './erp.schemas.js';
import { RegistersService, newUserSchema, resetPasswordSchema, settingsSchema, userStatusSchema, type Register } from './registers.service.js';

const registers = z.enum(['accounts','employees','expense-categories']);

@ApiTags('Business registers')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('erp')
export class RegistersController {
  constructor(private readonly service: RegistersService) {}

  @Get('registers/:register') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'List accounts, employees or expense categories'})
  @ApiPage('A page of register records. Accounts also carry a computed `balance`.', contract.register)
  @ApiZodQuery(masterQuery)
  list(@Param('register', new SchemaPipe(registers)) register: Register, @Query(new SchemaPipe(masterQuery)) q: MasterQuery) {
    return this.service.list(register, q);
  }
  @Get('registers/:register/:id') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Get an account, employee or expense category by id'})
  @ApiRecord('A single register record.', contract.register)
  get(@Param('register', new SchemaPipe(registers)) register: Register, @Param('id', new SchemaPipe(id)) key: string) {
    return this.service.get(register, key);
  }
  @Post('registers/accounts') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Create a cash or bank account'})
  @ApiZodBody(accountSchema, 'The opening balance and date are fixed once created.')
  @ApiCreatedRecord('The created account.', contract.paymentAccount)
  createAccount(@Body(new SchemaPipe(accountSchema)) input: z.output<typeof accountSchema>, @CurrentIdentity() user: Identity) {
    return this.service.createAccount(input, user.data.id);
  }
  @Patch('registers/accounts/:id') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Update an account (optimistic concurrency via revision)'})
  @ApiZodBody(accountUpdate, 'Name, details and status only; balances change through postings.')
  @ApiRecord('The updated account.', contract.paymentAccount)
  updateAccount(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(accountUpdate)) input: z.output<typeof accountUpdate>, @CurrentIdentity() user: Identity) {
    return this.service.updateAccount(key, input, user.data.id);
  }
  @Post('registers/employees') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Create an employee record'})
  @ApiZodBody(employeeCreate, 'Business records only; employees are not login accounts. Send a `requestId` (UUID) and repeat it after an uncertain result: the first record is returned instead of a second being created.')
  @ApiCreatedRecord('The created employee.', contract.employee)
  createEmployee(@Body(new SchemaPipe(employeeCreate)) input: z.output<typeof employeeCreate>, @CurrentIdentity() user: Identity) {
    return this.service.createEmployee(input, user.data.id);
  }
  @Patch('registers/employees/:id') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Update an employee (optimistic concurrency via revision)'})
  @ApiZodBody(employeeUpdate, 'The joining date cannot move past existing production for this employee.')
  @ApiRecord('The updated employee.', contract.employee)
  updateEmployee(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(employeeUpdate)) input: z.output<typeof employeeUpdate>, @CurrentIdentity() user: Identity) {
    return this.service.updateEmployee(key, input, user.data.id);
  }
  @Post('registers/expense-categories') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Create an expense category'})
  @ApiZodBody(categoryCreate, 'Send a `requestId` (UUID) and repeat it after an uncertain result: the first record is returned instead of a second being created.')
  @ApiCreatedRecord('The created expense category.', contract.category)
  createCategory(@Body(new SchemaPipe(categoryCreate)) input: z.output<typeof categoryCreate>, @CurrentIdentity() user: Identity) {
    return this.service.createCategory(input, user.data.id);
  }
  @Patch('registers/expense-categories/:id') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Update an expense category (optimistic concurrency via revision)'})
  @ApiZodBody(categoryUpdate)
  @ApiRecord('The updated expense category.', contract.category)
  updateCategory(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(categoryUpdate)) input: z.output<typeof categoryUpdate>, @CurrentIdentity() user: Identity) {
    return this.service.updateCategory(key, input, user.data.id);
  }
  @Get('settings') @RequireAccess({permissions: ['erp.read']})
  @ApiOperation({summary: 'Get business settings (name, branding, contact details, invoice footer)'})
  @ApiRecord('Business settings. `revision` is 0 until settings are first saved.', contract.settings)
  settings() { return this.service.settings(); }
  @Patch('settings') @RequireAccess({permissions: ['erp.write']})
  @ApiOperation({summary: 'Update business settings (optimistic concurrency via revision)'})
  @ApiZodBody(settingsSchema)
  @ApiRecord('The updated business settings.', contract.settings)
  saveSettings(@Body(new SchemaPipe(settingsSchema)) input: z.output<typeof settingsSchema>, @CurrentIdentity() user: Identity) {
    return this.service.saveSettings(input, user.data.id);
  }
  @Get('users') @RequireAccess({roles: ['SUPER_ADMIN'], permissions: ['users.read']})
  @ApiOperation({summary: 'Super Admin only: list administrator accounts'})
  @ApiPage('A page of accounts. Password hashes and MFA secrets are never returned.', contract.user)
  @ApiZodQuery(paginationSchema)
  users(@Query(new SchemaPipe(paginationSchema)) q: Pagination) {return this.service.users(q);}
  @Get('audit') @RequireAccess({roles: ['SUPER_ADMIN'], permissions: ['users.read']})
  @ApiOperation({summary: 'Super Admin only: administrative action audit history'})
  @ApiPage('A page of audit entries, newest first.', contract.auditEntry)
  @ApiZodQuery(paginationSchema)
  audit(@Query(new SchemaPipe(paginationSchema)) q: Pagination) {return this.service.audit(q);}
  @Post('users') @RequireAccess({roles: ['SUPER_ADMIN'], permissions: ['users.write']})
  @ApiOperation({summary: 'Super Admin only: create an administrator account'})
  @ApiZodBody(newUserSchema, 'The new account must enrol an authenticator on first sign-in.')
  @ApiCreatedRecord('The created account, without secrets.', contract.user)
  createUser(@Body(new SchemaPipe(newUserSchema)) input: z.output<typeof newUserSchema>, @CurrentIdentity() user: Identity) {
    return this.service.createUser(input, user.data.id);
  }
  @Post('users/:id/password') @HttpCode(200) @RequireAccess({roles: ['SUPER_ADMIN'], permissions: ['users.write']})
  @ApiOperation({summary: 'Super Admin only: set a temporary password for another account'})
  @ApiZodBody(resetPasswordSchema, 'Revokes that account’s sessions. You cannot reset your own password here.')
  @ApiRecord('The updated account, without secrets.', contract.user)
  resetPassword(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(resetPasswordSchema)) input: z.output<typeof resetPasswordSchema>, @CurrentIdentity() user: Identity) {
    return this.service.resetPassword(key, input, user.data.id);
  }
  @Post('users/:id/authenticator/reset') @HttpCode(200) @RequireAccess({roles: ['SUPER_ADMIN'], permissions: ['users.write']})
  @ApiOperation({summary: 'Super Admin only: clear another account’s authenticator so it enrols again'})
  @ApiRecord('The updated account. Recovery codes and sessions are discarded with the old enrolment.', contract.user)
  resetAuthenticator(@Param('id', new SchemaPipe(id)) key: string, @CurrentIdentity() user: Identity) {
    return this.service.resetAuthenticator(key, user.data.id);
  }
  @Patch('users/:id') @RequireAccess({roles: ['SUPER_ADMIN'], permissions: ['users.write']})
  @ApiOperation({summary: 'Super Admin only: update an administrator account role or status'})
  @ApiZodBody(userStatusSchema, 'Revokes that account’s sessions and pending MFA challenges. You cannot change your own.')
  @ApiRecord('The updated account.', contract.user)
  updateUser(@Param('id', new SchemaPipe(id)) key: string, @Body(new SchemaPipe(userStatusSchema)) input: z.output<typeof userStatusSchema>, @CurrentIdentity() user: Identity) {
    return this.service.userStatus(key, input, user.data.id);
  }
}
