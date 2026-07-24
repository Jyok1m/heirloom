import { Module } from '@nestjs/common';
import { GedcomController } from './gedcom.controller';
import { GedcomService } from './gedcom.service';

@Module({
  controllers: [GedcomController],
  providers: [GedcomService],
})
export class GedcomModule {}
