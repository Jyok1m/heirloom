import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { GedcomService } from './gedcom.service';

// GEDCOM stays on REST (file exchange, out of GraphQL's scope). Export is
// open to anyone who can view the tree; import needs contributor access.
@Controller('api/trees')
export class GedcomController {
  constructor(
    private readonly gedcomService: GedcomService,
    private readonly access: TreeAccessService,
  ) {}

  @Get(':treeId/gedcom')
  async export(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Res() res: Response,
  ) {
    await this.access.assertView(user, treeId);
    const { name, gedcom } = await this.gedcomService.exportTree(treeId);
    const filename = `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'tree'}.ged`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.send(gedcom);
  }

  @Post(':treeId/gedcom/import')
  async import(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Body() body: unknown,
  ) {
    if (!(await this.access.canContribute(user, treeId))) {
      throw new ForbiddenException('You need contributor access to this tree');
    }
    if (typeof body !== 'string' || !body.trim()) {
      throw new BadRequestException(
        'Send the GEDCOM file content as a text/plain body',
      );
    }
    return this.gedcomService.importTree(treeId, body);
  }
}
