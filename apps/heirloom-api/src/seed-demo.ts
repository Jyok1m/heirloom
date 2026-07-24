// Seeds the public demo tree: a five-generation family, imported through the
// GEDCOM service (which also exercises the importer end-to-end), then exposed
// via the anonymous share link printed at the end.
// Run with: pnpm --filter heirloom-api run db:seed-demo
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { config as loadEnv } from 'dotenv';
import { expand } from 'dotenv-expand';
import { GedcomService } from './gedcom/gedcom.service';
import { PrismaService } from './prisma/prisma.service';

// Same env file as the NestJS app (repo root .env, __dirname = dist/)
expand(loadEnv({ path: path.join(__dirname, '../../../.env'), override: true }));

const DEMO_TREE_NAME = 'The Ashford family';
// Earlier name of the seeded demo tree: found trees are renamed, not duplicated
const LEGACY_TREE_NAMES = ['Famille Moreau (démo)'];

const DEMO_GEDCOM = `0 HEAD
1 SOUR HEIRLOOM
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Henry /Ashford/
1 SEX M
1 BIRT
2 DATE 12 MAR 1898
2 PLAC York, England
1 DEAT
2 DATE 4 NOV 1975
2 PLAC York, England
1 OCCU Carpenter
1 FAMS @F1@
0 @I2@ INDI
1 NAME Jane /Whitfield/
1 SEX F
1 BIRT
2 DATE 27 JUN 1902
2 PLAC Leeds, England
1 DEAT
2 DATE 15 JAN 1988
1 FAMS @F1@
0 @I3@ INDI
1 NAME Lewis /Hartley/
1 SEX M
1 BIRT
2 DATE 3 SEP 1901
2 PLAC Bath, England
1 DEAT
2 DATE 21 MAY 1969
1 OCCU Vintner
1 FAMS @F2@
0 @I4@ INDI
1 NAME Margaret /Ellis/
1 SEX F
1 BIRT
2 DATE 14 FEB 1905
2 PLAC Bristol, England
1 DEAT
2 DATE 30 AUG 1994
1 FAMS @F2@
0 @I5@ INDI
1 NAME Peter /Ashford/
1 SEX M
1 BIRT
2 DATE 8 JAN 1925
2 PLAC York, England
1 DEAT
2 DATE 17 JUL 2001
1 OCCU Schoolteacher
1 FAMC @F1@
1 FAMS @F3@
0 @I6@ INDI
1 NAME Lucy /Ashford/
1 SEX F
1 BIRT
2 DATE 2 APR 1927
1 DEAT
2 DATE 9 DEC 2010
1 FAMC @F1@
1 FAMS @F4@
0 @I7@ INDI
1 NAME Martin /Ashford/
1 SEX M
1 BIRT
2 DATE 19 OCT 1930
1 DEAT
2 DATE 3 MAR 1998
1 OCCU Railwayman
1 FAMC @F1@
0 @I8@ INDI
1 NAME Anne /Hartley/
1 SEX F
1 BIRT
2 DATE 25 MAY 1928
2 PLAC Bath, England
1 DEAT
2 DATE 11 FEB 2015
1 FAMC @F2@
1 FAMS @F3@
0 @I9@ INDI
1 NAME Paul /Hartley/
1 SEX M
1 BIRT
2 DATE 7 JUL 1931
1 DEAT
2 DATE 28 SEP 2005
1 FAMC @F2@
1 FAMS @F5@
0 @I10@ INDI
1 NAME James /Ashford/
1 SEX M
1 BIRT
2 DATE 15 JUN 1951
2 PLAC Bristol, England
1 OCCU Engineer
1 FAMC @F3@
1 FAMS @F6@
0 @I11@ INDI
1 NAME Mary /Ashford/
1 SEX F
1 BIRT
2 DATE 22 SEP 1954
2 PLAC Bristol, England
1 OCCU Pharmacist
1 FAMC @F3@
1 FAMS @F7@
0 @I12@ INDI
1 NAME Sophie /Ashford/
1 SEX F
1 BIRT
2 DATE 30 NOV 1958
2 PLAC Bristol, England
1 OCCU Photographer
1 FAMC @F3@
1 FAMS @F8@
0 @I13@ INDI
1 NAME Andrew /Baxter/
1 SEX M
1 BIRT
2 DATE 16 AUG 1924
1 DEAT
2 DATE 5 APR 2002
1 FAMS @F4@
0 @I14@ INDI
1 NAME Michael /Baxter/
1 SEX M
1 BIRT
2 DATE 12 DEC 1955
1 FAMC @F4@
1 FAMS @F9@
0 @I15@ INDI
1 NAME Colleen /Gardner/
1 SEX F
1 BIRT
2 DATE 9 MAY 1935
1 FAMS @F5@
0 @I16@ INDI
1 NAME Bridget /Hartley/
1 SEX F
1 BIRT
2 DATE 24 MAR 1960
1 FAMC @F5@
0 @I17@ INDI
1 NAME Catherine /Reed/
1 SEX F
1 BIRT
2 DATE 18 FEB 1953
2 PLAC London, England
1 OCCU Architect
1 FAMS @F6@
0 @I18@ INDI
1 NAME Julian /Ashford/
1 SEX M
1 BIRT
2 DATE 6 APR 1978
2 PLAC London, England
1 OCCU Software developer
1 FAMC @F6@
1 FAMS @F10@
0 @I19@ INDI
1 NAME Claire /Ashford/
1 SEX F
1 BIRT
2 DATE 29 JUL 1981
2 PLAC London, England
1 OCCU Journalist
1 FAMC @F6@
1 FAMS @F11@
0 @I20@ INDI
1 NAME Bernard /Peterson/
1 SEX M
1 BIRT
2 DATE 3 JAN 1950
1 FAMS @F7@
0 @I21@ INDI
1 NAME Nicholas /Peterson/
1 SEX M
1 BIRT
2 DATE 14 OCT 1980
1 FAMC @F7@
0 @I22@ INDI
1 NAME Emily /Peterson/
1 SEX F
1 BIRT
2 DATE 8 JUN 1983
1 FAMC @F7@
0 @I23@ INDI
1 NAME Thomas /Ashford/
1 SEX M
1 BIRT
2 DATE 20 FEB 1985
2 PLAC Oxford, England
1 FAMC @F8@
0 @I24@ INDI
1 NAME Isabel /Martin/
1 SEX F
1 BIRT
2 DATE 27 NOV 1957
1 FAMS @F9@
0 @I25@ INDI
1 NAME Laura /Baxter/
1 SEX F
1 BIRT
2 DATE 5 MAY 1982
1 FAMC @F9@
0 @I26@ INDI
1 NAME Chloe /Lawson/
1 SEX F
1 BIRT
2 DATE 11 SEP 1980
2 PLAC Cambridge, England
1 OCCU Teacher
1 FAMS @F10@
0 @I27@ INDI
1 NAME Leah /Ashford/
1 SEX F
1 BIRT
2 DATE 2 JUL 2008
2 PLAC Cambridge, England
1 FAMC @F10@
0 @I28@ INDI
1 NAME Hugh /Ashford/
1 SEX M
1 BIRT
2 DATE 19 OCT 2011
2 PLAC Cambridge, England
1 FAMC @F10@
0 @I29@ INDI
1 NAME Mark /Dawson/
1 SEX M
1 BIRT
2 DATE 23 MAR 1979
1 FAMS @F11@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 MARR
2 DATE 16 JUN 1923
2 PLAC York, England
1 CHIL @I5@
1 CHIL @I6@
1 CHIL @I7@
0 @F2@ FAM
1 HUSB @I3@
1 WIFE @I4@
1 MARR
2 DATE 2 AUG 1926
2 PLAC Bath, England
1 CHIL @I8@
1 CHIL @I9@
0 @F3@ FAM
1 HUSB @I5@
1 WIFE @I8@
1 MARR
2 DATE 21 MAY 1949
2 PLAC Bristol, England
1 CHIL @I10@
1 CHIL @I11@
1 CHIL @I12@
0 @F4@ FAM
1 HUSB @I13@
1 WIFE @I6@
1 MARR
2 DATE 14 JUL 1951
1 CHIL @I14@
0 @F5@ FAM
1 HUSB @I9@
1 WIFE @I15@
1 MARR
2 DATE 30 APR 1957
1 CHIL @I16@
0 @F6@ FAM
1 HUSB @I10@
1 WIFE @I17@
1 MARR
2 DATE 12 JUL 1975
2 PLAC London, England
1 CHIL @I18@
1 CHIL @I19@
0 @F7@ FAM
1 HUSB @I20@
1 WIFE @I11@
1 MARR
2 DATE 26 JUN 1977
1 CHIL @I21@
1 CHIL @I22@
0 @F8@ FAM
1 WIFE @I12@
1 CHIL @I23@
0 @F9@ FAM
1 HUSB @I14@
1 WIFE @I24@
1 MARR
2 DATE 9 SEP 1979
1 CHIL @I25@
0 @F10@ FAM
1 HUSB @I18@
1 WIFE @I26@
1 MARR
2 DATE 18 JUN 2005
2 PLAC Cambridge, England
1 CHIL @I27@
1 CHIL @I28@
0 @F11@ FAM
1 HUSB @I29@
1 WIFE @I19@
1 MARR
2 DATE 7 MAY 2008
1 DIV
2 DATE 12 NOV 2015
0 TRLR
`;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const prisma = new PrismaService({
    getOrThrow: () => url,
  } as unknown as ConfigService);
  await prisma.$connect();
  try {
    let tree = await prisma.tree.findFirst({
      where: { name: { in: [DEMO_TREE_NAME, ...LEGACY_TREE_NAMES] } },
    });
    if (tree && tree.name !== DEMO_TREE_NAME) {
      tree = await prisma.tree.update({
        where: { id: tree.id },
        data: { name: DEMO_TREE_NAME },
      });
    }
    tree ??= await prisma.tree.create({
      data: { name: DEMO_TREE_NAME },
    });
    tree = await prisma.tree.update({
      where: { id: tree.id },
      data: {
        description:
          'Demo tree: five generations of the Ashford family.',
      },
    });

    const gedcom = new GedcomService(prisma);
    const summary = await gedcom.importTree(tree.id, DEMO_GEDCOM);

    if (!tree.publicShareToken) {
      tree = await prisma.tree.update({
        where: { id: tree.id },
        data: { publicShareToken: randomBytes(24).toString('base64url') },
      });
    }

    const frontend = process.env.FRONTEND_URL ?? '';
    console.log(
      `Demo tree "${DEMO_TREE_NAME}" seeded: ${summary.persons} persons, ${summary.unions} unions`,
    );
    console.log(`Public link: ${frontend}/view/${tree.publicShareToken}`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
