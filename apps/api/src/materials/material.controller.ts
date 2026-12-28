import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentIdentity, RequireAccess, type Identity } from '../auth/access.decorators.js';
import { SchemaPipe } from '../common/validation/schema.pipe.js';
import { ApiCreatedRecord, ApiPage, ApiRecord, ApiStandardErrors, ApiZodBody, ApiZodQuery } from '../common/http/openapi.js';
import * as contract from '../common/http/contract.js';
import { idSchema, type StatusInput } from '../masters/master.schemas.js';
import { movementListSchema, type MovementQuery } from '../sales/sales.schemas.js';
import { MaterialService } from './material.service.js';
import { materialCreateSchema, materialListSchema, materialOpeningSchema, materialReportSchema, materialUpdateSchema, statusSchema,
  type MaterialCreateInput, type MaterialListQuery, type MaterialOpeningInput, type MaterialReportQuery, type MaterialUpdateInput } from './material.schemas.js';

@ApiTags('materials')
@ApiCookieAuth('session')
@ApiBearerAuth('bearer')
@ApiStandardErrors()
@Controller('materials')
export class MaterialController {
  constructor(private readonly service: MaterialService) {}

  @Get() @RequireAccess({permissions: ['products.read']})
  @ApiOperation({summary: 'List materials with their stock, searching by name, classification and notes'})
  @ApiPage('A page of materials. Quantities are in each material’s own unit and must not be added together across units.', contract.material)
  @ApiZodQuery(materialListSchema)
  list(@Query(new SchemaPipe(materialListSchema)) q: MaterialListQuery) { return this.service.list(q); }

  @Get('report') @RequireAccess({permissions: ['stock.read']})
  @ApiOperation({summary: 'What came in and went out of each material over a period'})
  @ApiPage('A page of materials. `closing` = `opening` + `purchased` - `returned` + `recycled` - `used` - `damaged` + `adjusted`.', contract.materialReport)
  @ApiZodQuery(materialReportSchema)
  report(@Query(new SchemaPipe(materialReportSchema)) q: MaterialReportQuery) { return this.service.report(q); }

  @Get(':id') @RequireAccess({permissions: ['products.read']})
  @ApiOperation({summary: 'Get a material by id'})
  @ApiRecord('A material.', contract.material)
  get(@Param('id', new SchemaPipe(idSchema)) id: string) { return this.service.get(id); }

  @Get(':id/movements') @RequireAccess({permissions: ['stock.read']})
  @ApiOperation({summary: 'List stock movements for a material'})
  @ApiPage('A page of movements, newest first.', contract.materialMovementRow)
  @ApiZodQuery(movementListSchema)
  movements(@Param('id', new SchemaPipe(idSchema)) id: string, @Query(new SchemaPipe(movementListSchema)) q: MovementQuery) { return this.service.movements(id, q); }

  @Post() @RequireAccess({permissions: ['products.write']})
  @ApiOperation({summary: 'Create a material'})
  @ApiZodBody(materialCreateSchema, 'Once a material exists, clients that do not send `X-BP-Features: materials` are answered with 426.')
  @ApiCreatedRecord('The created material, or the original one when a `requestId` is replayed.', contract.material)
  create(@Body(new SchemaPipe(materialCreateSchema)) input: MaterialCreateInput, @CurrentIdentity() user: Identity) { return this.service.create(input, user.data.id); }

  @Post('opening') @RequireAccess({permissions: ['stock.write']})
  @ApiOperation({summary: 'Record one-time opening stock for a material'})
  @ApiZodBody(materialOpeningSchema, 'Permitted once, before any other movement; otherwise 409 OPENING_EXISTS.')
  @ApiCreatedRecord('The opening stock movement.', contract.materialMovement)
  opening(@Body(new SchemaPipe(materialOpeningSchema)) input: MaterialOpeningInput, @CurrentIdentity() user: Identity) { return this.service.opening(input, user.data.id); }

  @Patch(':id') @RequireAccess({permissions: ['products.write']})
  @ApiOperation({summary: 'Update a material (optimistic concurrency via revision)'})
  @ApiZodBody(materialUpdateSchema, 'The unit and classification cannot change once the material has been used: 409 MATERIAL_IN_USE.')
  @ApiRecord('The updated material with an incremented `revision`.', contract.material)
  update(@Param('id', new SchemaPipe(idSchema)) id: string, @Body(new SchemaPipe(materialUpdateSchema)) input: MaterialUpdateInput, @CurrentIdentity() user: Identity) {
    return this.service.update(id, input, user.data.id);
  }

  @Patch(':id/status') @RequireAccess({permissions: ['products.write']})
  @ApiOperation({summary: 'Activate or deactivate a material'})
  @ApiZodBody(statusSchema)
  @ApiRecord('The material with its new status.', contract.material)
  status(@Param('id', new SchemaPipe(idSchema)) id: string, @Body(new SchemaPipe(statusSchema)) input: StatusInput, @CurrentIdentity() user: Identity) {
    return this.service.status(id, input, user.data.id);
  }
}
