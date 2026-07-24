import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EventType, Pedigree, Sex, UnionType } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

// GEDCOM 5.5.1 import/export. The Prisma model was designed as a direct
// mapping of the GEDCOM lineage-linked form (INDI / FAM / SOUR, xrefs kept in
// `gedcomId`), so both directions are a straightforward record walk.

const PERSON_EVENT_TAG: Partial<Record<EventType, string>> = {
  BIRTH: 'BIRT',
  BAPTISM: 'BAPM',
  DEATH: 'DEAT',
  BURIAL: 'BURI',
  CREMATION: 'CREM',
  OCCUPATION: 'OCCU',
  RESIDENCE: 'RESI',
  EDUCATION: 'EDUC',
  EMIGRATION: 'EMIG',
  IMMIGRATION: 'IMMI',
  NATURALIZATION: 'NATU',
};

const UNION_EVENT_TAG: Partial<Record<EventType, string>> = {
  MARRIAGE: 'MARR',
  MARRIAGE_BANNS: 'MARB',
  ENGAGEMENT: 'ENGA',
  DIVORCE: 'DIV',
  ANNULMENT: 'ANUL',
};

const TAG_PERSON_EVENT = Object.fromEntries(
  Object.entries(PERSON_EVENT_TAG).map(([type, tag]) => [tag, type]),
) as Record<string, EventType>;

const TAG_UNION_EVENT = Object.fromEntries(
  Object.entries(UNION_EVENT_TAG).map(([type, tag]) => [tag, type]),
) as Record<string, EventType>;

const SEX_TO_GEDCOM: Record<Sex, string> = {
  MALE: 'M',
  FEMALE: 'F',
  NON_BINARY: 'X',
};

const GEDCOM_TO_SEX: Record<string, Sex> = {
  M: Sex.MALE,
  F: Sex.FEMALE,
  X: Sex.NON_BINARY,
};

const UNION_TYPE_FROM_MARR: UnionType = UnionType.MARRIAGE;

const MONTHS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
];

// Approximate sortable date from a fuzzy GEDCOM date string (year precision
// is enough for ordering; the verbatim string stays in dateValue).
function toDateSort(value: string | null | undefined): Date | null {
  if (!value) return null;
  const year = value.match(/\d{4}/)?.[0];
  if (!year) return null;
  const month = MONTHS.findIndex((m) => value.toUpperCase().includes(m));
  return new Date(Date.UTC(Number(year), month >= 0 ? month : 0, 1));
}

interface GedcomLine {
  level: number;
  xref: string | null;
  tag: string;
  value: string;
}

interface ParsedRecord {
  xref: string | null;
  tag: string;
  value: string;
  children: ParsedRecord[];
}

function parseLines(text: string): GedcomLine[] {
  const lines: GedcomLine[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trimStart();
    if (!line) continue;
    const match = line.match(/^(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?:\s(.*))?$/);
    if (!match) continue;
    lines.push({
      level: Number(match[1]),
      xref: match[2] ?? null,
      tag: match[3].toUpperCase(),
      value: match[4] ?? '',
    });
  }
  return lines;
}

// Fold the flat level-numbered lines into a record tree, merging CONT/CONC
// continuation lines into their parent's value.
function buildRecords(lines: GedcomLine[]): ParsedRecord[] {
  const roots: ParsedRecord[] = [];
  const stack: ParsedRecord[] = [];
  for (const line of lines) {
    if (line.tag === 'CONT' || line.tag === 'CONC') {
      const parent = stack[line.level - 1];
      if (parent) {
        parent.value += (line.tag === 'CONT' ? '\n' : '') + line.value;
      }
      continue;
    }
    const record: ParsedRecord = {
      xref: line.xref,
      tag: line.tag,
      value: line.value,
      children: [],
    };
    if (line.level === 0) {
      roots.push(record);
    } else {
      stack[line.level - 1]?.children.push(record);
    }
    stack[line.level] = record;
    stack.length = line.level + 1;
  }
  return roots;
}

const child = (record: ParsedRecord, tag: string): ParsedRecord | undefined =>
  record.children.find((c) => c.tag === tag);

const childValue = (record: ParsedRecord, tag: string): string | null =>
  child(record, tag)?.value.trim() || null;

@Injectable()
export class GedcomService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------------ export

  async exportTree(treeId: string): Promise<{ name: string; gedcom: string }> {
    const tree = await this.prisma.tree.findUnique({
      where: { id: treeId },
      include: {
        persons: { include: { events: true }, orderBy: { createdAt: 'asc' } },
        unions: {
          include: { partners: true, children: true, events: true },
          orderBy: { createdAt: 'asc' },
        },
        sources: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!tree) throw new NotFoundException('Tree not found');

    // Stable xrefs: reuse imported ids, allocate @I…@/@F…@/@S…@ for the rest.
    const used = new Set<string>();
    for (const entity of [...tree.persons, ...tree.unions, ...tree.sources]) {
      if (entity.gedcomId) used.add(entity.gedcomId);
    }
    const allocate = (prefix: string, taken: Set<string>) => {
      let n = 1;
      return () => {
        let ref: string;
        do {
          ref = `@${prefix}${n}@`;
          n += 1;
        } while (taken.has(ref));
        taken.add(ref);
        return ref;
      };
    };
    const nextI = allocate('I', used);
    const nextF = allocate('F', used);
    const nextS = allocate('S', used);
    const personRef = new Map(
      tree.persons.map((p) => [p.id, p.gedcomId ?? nextI()]),
    );
    const unionRef = new Map(
      tree.unions.map((u) => [u.id, u.gedcomId ?? nextF()]),
    );
    const sourceRef = new Map(
      tree.sources.map((s) => [s.id, s.gedcomId ?? nextS()]),
    );

    const out: string[] = [];
    const push = (level: number, tag: string, value?: string | null) => {
      if (value === undefined || value === null || value === '') {
        out.push(`${level} ${tag}`);
        return;
      }
      // Long/multi-line values become CONT (newline) / CONC (length) lines.
      const segments = value.split('\n');
      segments.forEach((segment, index) => {
        const parts = segment.match(/.{1,200}/g) ?? [''];
        parts.forEach((part, j) => {
          if (index === 0 && j === 0) out.push(`${level} ${tag} ${part}`);
          else if (j === 0) out.push(`${level + 1} CONT ${part}`);
          else out.push(`${level + 1} CONC ${part}`);
        });
      });
    };

    push(0, 'HEAD');
    push(1, 'SOUR', 'HEIRLOOM');
    push(1, 'GEDC');
    push(2, 'VERS', '5.5.1');
    push(2, 'FORM', 'LINEAGE-LINKED');
    push(1, 'CHAR', 'UTF-8');

    const famsByPerson = new Map<string, string[]>();
    const famcByPerson = new Map<string, { ref: string; pedigree: Pedigree }[]>();
    for (const union of tree.unions) {
      const ref = unionRef.get(union.id)!;
      for (const partner of union.partners) {
        famsByPerson.set(partner.personId, [
          ...(famsByPerson.get(partner.personId) ?? []),
          ref,
        ]);
      }
      for (const link of union.children) {
        famcByPerson.set(link.personId, [
          ...(famcByPerson.get(link.personId) ?? []),
          { ref, pedigree: link.pedigree },
        ]);
      }
    }

    const pushEvent = (
      tagMap: Partial<Record<EventType, string>>,
      event: {
        type: EventType;
        description: string | null;
        dateValue: string | null;
        place: string | null;
        notes: string | null;
      },
    ) => {
      const tag = tagMap[event.type];
      if (tag) push(1, tag, 'Y');
      else {
        push(1, 'EVEN');
        if (event.description) push(2, 'TYPE', event.description);
      }
      const level = 2;
      if (event.dateValue) push(level, 'DATE', event.dateValue);
      if (event.place) push(level, 'PLAC', event.place);
      if (event.notes) push(level, 'NOTE', event.notes);
    };

    for (const person of tree.persons) {
      out.push(`0 ${personRef.get(person.id)!} INDI`);
      const given = person.firstName ?? '';
      const surname = person.lastName ?? '';
      push(1, 'NAME', `${given} /${surname}/`.trim());
      if (person.firstName) push(2, 'GIVN', person.firstName);
      if (person.lastName) push(2, 'SURN', person.lastName);
      if (person.namePrefix) push(2, 'NPFX', person.namePrefix);
      if (person.nameSuffix) push(2, 'NSFX', person.nameSuffix);
      if (person.nickname) push(2, 'NICK', person.nickname);
      if (person.birthName && person.birthName !== person.lastName) {
        push(1, 'NAME', `${given} /${person.birthName}/`.trim());
        push(2, 'TYPE', 'birth');
      }
      push(1, 'SEX', SEX_TO_GEDCOM[person.sex]);
      if (person.religion !== 'NEUTRAL') push(1, 'RELI', person.religion);
      for (const event of person.events) pushEvent(PERSON_EVENT_TAG, event);
      if (person.notes) push(1, 'NOTE', person.notes);
      for (const { ref, pedigree } of famcByPerson.get(person.id) ?? []) {
        push(1, 'FAMC', ref);
        if (pedigree !== 'BIRTH') push(2, 'PEDI', pedigree.toLowerCase());
      }
      for (const ref of famsByPerson.get(person.id) ?? []) {
        push(1, 'FAMS', ref);
      }
    }

    const personById = new Map(tree.persons.map((p) => [p.id, p]));
    for (const union of tree.unions) {
      out.push(`0 ${unionRef.get(union.id)!} FAM`);
      // GEDCOM only has HUSB/WIFE slots: fill by sex, overflow to the free one
      // (same-sex couples stay round-trippable through the xrefs).
      let husb: string | undefined;
      let wife: string | undefined;
      for (const partner of union.partners) {
        const ref = personRef.get(partner.personId)!;
        const sex = personById.get(partner.personId)?.sex;
        if (sex !== 'FEMALE' && !husb) husb = ref;
        else if (!wife) wife = ref;
        else if (!husb) husb = ref;
      }
      if (husb) push(1, 'HUSB', husb);
      if (wife) push(1, 'WIFE', wife);
      for (const link of union.children) {
        push(1, 'CHIL', personRef.get(link.personId)!);
      }
      for (const event of union.events) pushEvent(UNION_EVENT_TAG, event);
      if (union.notes) push(1, 'NOTE', union.notes);
    }

    for (const source of tree.sources) {
      out.push(`0 ${sourceRef.get(source.id)!} SOUR`);
      push(1, 'TITL', source.title);
      if (source.author) push(1, 'AUTH', source.author);
      if (source.publication) push(1, 'PUBL', source.publication);
      if (source.repository) push(1, 'REPO', source.repository);
      if (source.notes) push(1, 'NOTE', source.notes);
    }

    push(0, 'TRLR');
    return { name: tree.name, gedcom: `${out.join('\n')}\n` };
  }

  // ------------------------------------------------------------------ import

  // Imports INDI / FAM / SOUR records into an existing tree. Records are
  // upserted on their xref, so re-importing the same file updates in place
  // instead of duplicating people.
  async importTree(
    treeId: string,
    gedcom: string,
  ): Promise<{ persons: number; unions: number; sources: number }> {
    const records = buildRecords(parseLines(gedcom));
    const indis = records.filter((r) => r.tag === 'INDI' && r.xref);
    const fams = records.filter((r) => r.tag === 'FAM' && r.xref);
    const sours = records.filter((r) => r.tag === 'SOUR' && r.xref);
    if (indis.length === 0) {
      throw new BadRequestException('No INDI records found in the GEDCOM file');
    }

    await this.prisma.$transaction(async (tx) => {
      const personIdByXref = new Map<string, string>();

      for (const indi of indis) {
        const name = child(indi, 'NAME');
        const nameValue = name?.value ?? '';
        const surnameMatch = nameValue.match(/\/([^/]*)\//);
        const firstName =
          (name && childValue(name, 'GIVN')) ||
          nameValue.replace(/\/[^/]*\//, '').trim() ||
          null;
        const lastName =
          (name && childValue(name, 'SURN')) || surnameMatch?.[1]?.trim() || null;
        const birthNameRecord = indi.children.find(
          (c) =>
            c.tag === 'NAME' &&
            c !== name &&
            childValue(c, 'TYPE')?.toLowerCase() === 'birth',
        );
        const data = {
          firstName,
          lastName,
          birthName:
            birthNameRecord?.value.match(/\/([^/]*)\//)?.[1]?.trim() || null,
          namePrefix: name ? childValue(name, 'NPFX') : null,
          nameSuffix: name ? childValue(name, 'NSFX') : null,
          nickname: name ? childValue(name, 'NICK') : null,
          sex: GEDCOM_TO_SEX[childValue(indi, 'SEX') ?? ''] ?? Sex.MALE,
          notes: childValue(indi, 'NOTE'),
        };
        const person = await tx.person.upsert({
          where: { treeId_gedcomId: { treeId, gedcomId: indi.xref! } },
          create: { treeId, gedcomId: indi.xref!, ...data },
          update: data,
        });
        personIdByXref.set(indi.xref!, person.id);

        // Replace the person's events wholesale (idempotent re-import).
        await tx.event.deleteMany({ where: { personId: person.id } });
        for (const record of indi.children) {
          const type =
            TAG_PERSON_EVENT[record.tag] ??
            (record.tag === 'EVEN' ? EventType.OTHER : undefined);
          if (!type) continue;
          const dateValue = childValue(record, 'DATE');
          await tx.event.create({
            data: {
              personId: person.id,
              type,
              description:
                type === EventType.OTHER ? childValue(record, 'TYPE') : null,
              dateValue,
              dateSort: toDateSort(dateValue),
              place: childValue(record, 'PLAC'),
              notes: childValue(record, 'NOTE'),
            },
          });
        }
      }

      for (const fam of fams) {
        const data = {
          type: child(fam, 'MARR') ? UNION_TYPE_FROM_MARR : UnionType.UNKNOWN,
          notes: childValue(fam, 'NOTE'),
        };
        const union = await tx.union.upsert({
          where: { treeId_gedcomId: { treeId, gedcomId: fam.xref! } },
          create: { treeId, gedcomId: fam.xref!, ...data },
          update: data,
        });

        await tx.unionPartner.deleteMany({ where: { unionId: union.id } });
        await tx.childInUnion.deleteMany({ where: { unionId: union.id } });
        for (const record of fam.children) {
          if (record.tag === 'HUSB' || record.tag === 'WIFE') {
            const personId = personIdByXref.get(record.value.trim());
            if (personId) {
              await tx.unionPartner.create({
                data: { unionId: union.id, personId },
              });
            }
          } else if (record.tag === 'CHIL') {
            const personId = personIdByXref.get(record.value.trim());
            if (personId) {
              await tx.childInUnion.create({
                data: { unionId: union.id, personId, pedigree: Pedigree.BIRTH },
              });
            }
          }
        }

        await tx.event.deleteMany({ where: { unionId: union.id } });
        for (const record of fam.children) {
          const type =
            TAG_UNION_EVENT[record.tag] ??
            (record.tag === 'EVEN' ? EventType.OTHER : undefined);
          if (!type) continue;
          const dateValue = childValue(record, 'DATE');
          await tx.event.create({
            data: {
              unionId: union.id,
              type,
              description:
                type === EventType.OTHER ? childValue(record, 'TYPE') : null,
              dateValue,
              dateSort: toDateSort(dateValue),
              place: childValue(record, 'PLAC'),
              notes: childValue(record, 'NOTE'),
            },
          });
        }
      }

      // Child PEDI lives under INDI.FAMC in GEDCOM — apply it after the links.
      for (const indi of indis) {
        for (const famc of indi.children.filter((c) => c.tag === 'FAMC')) {
          const pedi = childValue(famc, 'PEDI')?.toUpperCase();
          if (!pedi || pedi === 'BIRTH') continue;
          const unionId = (
            await tx.union.findUnique({
              where: {
                treeId_gedcomId: { treeId, gedcomId: famc.value.trim() },
              },
              select: { id: true },
            })
          )?.id;
          const personId = personIdByXref.get(indi.xref!);
          const pedigree = (Pedigree as Record<string, Pedigree>)[pedi];
          if (unionId && personId && pedigree) {
            await tx.childInUnion.update({
              where: { unionId_personId: { unionId, personId } },
              data: { pedigree },
            });
          }
        }
      }

      for (const sour of sours) {
        const data = {
          title: childValue(sour, 'TITL') ?? 'Untitled source',
          author: childValue(sour, 'AUTH'),
          publication: childValue(sour, 'PUBL'),
          repository: childValue(sour, 'REPO'),
          notes: childValue(sour, 'NOTE'),
        };
        await tx.source.upsert({
          where: { treeId_gedcomId: { treeId, gedcomId: sour.xref! } },
          create: { treeId, gedcomId: sour.xref!, ...data },
          update: data,
        });
      }
    });

    return {
      persons: indis.length,
      unions: fams.length,
      sources: sours.length,
    };
  }
}
