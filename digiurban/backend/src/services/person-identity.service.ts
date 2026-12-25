import { Prisma, PrismaClient } from '@prisma/client';
import { normalizeCpf, normalizeEmail, normalizeNullableString } from '../utils/identity';

type IdentityDbClient = Prisma.TransactionClient | PrismaClient;

interface PersonIdentityInput {
  currentPersonId?: string | null;
  cpf?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  /** Aceito e ignorado: o RG não é mais copiado para Person (fica só no cadastro de origem) */
  rg?: string | null;
  birthDate?: Date | null;
  isActive?: boolean | null;
}

interface SyncUserIdentityInput extends PersonIdentityInput {
  userId: string;
}

interface SyncCitizenIdentityInput extends PersonIdentityInput {
  citizenId: string;
}

type PersonRecord = Awaited<ReturnType<typeof fetchPersonById>>;

async function fetchPersonById(db: IdentityDbClient, id: string) {
  return db.person.findUnique({
    where: { id },
    include: {
      user: { select: { id: true } },
      citizens: { select: { id: true } },
    },
  });
}

async function fetchPersonByCpf(db: IdentityDbClient, cpf: string) {
  return db.person.findUnique({
    where: { cpf },
    include: {
      user: { select: { id: true } },
      citizens: { select: { id: true } },
    },
  });
}

function buildPersonPayload(input: PersonIdentityInput) {
  return {
    cpf: normalizeCpf(input.cpf),
    name: normalizeNullableString(input.name) || 'Pessoa sem nome',
    email: normalizeEmail(input.email),
    phone: normalizeNullableString(input.phone),
    birthDate: input.birthDate ?? null,
    isActive: input.isActive ?? true,
  };
}

function mergePersonPayload(existing: NonNullable<PersonRecord>, input: PersonIdentityInput) {
  const payload = buildPersonPayload(input);

  return {
    cpf: payload.cpf ?? existing.cpf ?? null,
    name: payload.name || existing.name,
    email: payload.email ?? existing.email ?? null,
    phone: payload.phone ?? existing.phone ?? null,
    birthDate: payload.birthDate ?? existing.birthDate ?? null,
    isActive: input.isActive ?? existing.isActive,
  };
}

async function ensurePersonRecord(
  db: IdentityDbClient,
  input: PersonIdentityInput
) {
  const normalizedCpf = normalizeCpf(input.cpf);

  const personByCpf = normalizedCpf ? await fetchPersonByCpf(db, normalizedCpf) : null;
  const currentPerson =
    input.currentPersonId && (!personByCpf || personByCpf.id !== input.currentPersonId)
      ? await fetchPersonById(db, input.currentPersonId)
      : null;

  const targetPerson = personByCpf || currentPerson;

  if (!targetPerson) {
    return db.person.create({
      data: buildPersonPayload(input),
    });
  }

  return db.person.update({
    where: { id: targetPerson.id },
    data: mergePersonPayload(targetPerson, input),
  });
}

export async function syncUserPersonIdentity(
  db: IdentityDbClient,
  input: SyncUserIdentityInput
) {
  const person = await ensurePersonRecord(db, input);

  const matchingCitizen = person.cpf
    ? await db.citizen.findFirst({
        where: { cpf: person.cpf },
        select: { id: true, personId: true },
      })
    : null;

  if (matchingCitizen && matchingCitizen.personId !== person.id) {
    await db.citizen.update({
      where: { id: matchingCitizen.id },
      data: { personId: person.id },
    });
  }

  await db.user.update({
    where: { id: input.userId },
    data: { personId: person.id },
  });

  if (input.cpf === null) {
    const linkedCitizenByPerson = await db.citizen.findFirst({
      where: { personId: person.id },
      select: { cpf: true },
    });

    if (!linkedCitizenByPerson?.cpf) {
      await db.person.update({
        where: { id: person.id },
        data: { cpf: null },
      });
    }
  }

  return { personId: person.id, linkedCitizenId: matchingCitizen?.id ?? null };
}

export async function syncCitizenPersonIdentity(
  db: IdentityDbClient,
  input: SyncCitizenIdentityInput
) {
  const person = await ensurePersonRecord(db, input);

  const matchingUser = person.cpf
    ? await db.user.findFirst({
        where: { cpf: person.cpf },
        select: { id: true, personId: true },
      })
    : null;

  if (matchingUser && matchingUser.personId !== person.id) {
    await db.user.update({
      where: { id: matchingUser.id },
      data: { personId: person.id },
    });
  }

  await db.citizen.update({
    where: { id: input.citizenId },
    data: { personId: person.id },
  });

  return { personId: person.id, linkedUserId: matchingUser?.id ?? null };
}
