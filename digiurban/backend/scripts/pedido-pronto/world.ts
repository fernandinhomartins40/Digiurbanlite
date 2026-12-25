/**
 * Municípios, pessoas e chamadas do smoke. Tudo fictício.
 * Importa o produto: só carregar depois das travas (ver smoke-pedido-pronto.ts).
 */
import '../../src/lib/multer-keep-context';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import http from 'http';
import type { AddressInfo } from 'net';
import { prisma } from '../../src/lib/prisma';
import { runAsPlatform, runAsTenant } from '../../src/lib/tenant-context';
import { tenantContextMiddleware } from '../../src/middleware/tenant-context';
import { tenantStatusMiddleware } from '../../src/middleware/tenant-status';
import { applyServiceCatalog } from '../../src/catalog/services';
import { applyDocumentTemplateCatalog } from '../../src/catalog/document-templates';
import { ensureCatalog } from '../../src/services/ai-gateway/gateway';
import { encryptSecret } from '../../src/services/ai-gateway/secrets';
import { addCredits } from '../../src/services/ai-gateway/billing';
import { runDocReadingSweep } from '../../src/services/doc-reading/doc-reading.service';
import { runReadinessSweep } from '../../src/services/readiness';
import type { PersonalValue } from './leak';

export { prisma, runAsPlatform, runAsTenant };

const STAMP = Date.now();
export const SLUG_PREFIX = 'smoke-pp-';
export const PILOTS = ['PODA_CANTEIRO', 'ALVARA_FUNCIONAMENTO', 'MATRICULA_ESCOLAR'] as const;
export type Pilot = (typeof PILOTS)[number];

// ------------------------------------------------------------------ servidor de teste

/** As mesmas rotas e os mesmos middlewares de município do index.ts, sem as rotinas agendadas */
export async function startApi(): Promise<{ port: number; stop: () => void }> {
  const app = express();
  app.use(express.json({ limit: '5mb' }), cookieParser(), tenantContextMiddleware as any);
  app.use('/api', tenantStatusMiddleware);
  const mount = (prefix: string, file: string) => app.use(prefix, require(`../../src/routes/${file}`).default);
  mount('/api/admin/readiness', 'readiness.routes');
  mount('/api/assist-metrics', 'assist-metrics.routes');
  mount('/api/admin/ai-receipts', 'admin-ai-receipts.routes');
  mount('/api/map', 'map.routes');
  mount('/api/citizen/services', 'citizen-services');
  mount('/api', 'protocol-data-fields');
  mount('/api/protocols', 'protocol-documents');
  mount('/api/protocols', 'protocol-pendings');
  mount('/api/protocols', 'protocols-simplified.routes');
  mount('/api/citizen/protocols', 'citizen-protocols');
  mount('/api/citizen/data-cards', 'citizen-data-cards.routes');
  mount('/api', 'assist-understand.routes');
  mount('/api/admin/citizen-cards', 'admin-citizen-cards.routes');
  mount('/api/admin/service-assist-mode', 'service-assist-mode.routes');
  mount('/api', 'assist-document.routes');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

let base = '';
export const useApi = (port: number) => {
  base = `http://127.0.0.1:${port}`;
};

export interface Answer {
  status: number;
  body: any;
}

export async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const form = body instanceof FormData;
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !form ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body ? { body: form ? (body as FormData) : JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  try {
    return { status: response.status, body: text ? JSON.parse(text) : null };
  } catch {
    return { status: response.status, body: text };
  }
}

// ------------------------------------------------------------------ números fictícios válidos

let sequence = Number(String(STAMP).slice(-6)) * 100;

export function newCpf(): string {
  const digits = [...String(700_000_000 + ((sequence += 37) % 99_999_999))].map(Number);
  for (const size of [9, 10]) {
    const sum = digits.slice(0, size).reduce((total, digit, i) => total + digit * (size + 1 - i), 0);
    digits.push(((sum * 10) % 11) % 10);
  }
  return digits.join('');
}

export function newCnpj(): string {
  const digits = [...`${String(80_000_000 + ((sequence += 41) % 9_999_999))}0001`].map(Number);
  for (const weights of [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]) {
    const rest = weights.reduce((total, weight, i) => total + weight * digits[i], 0) % 11;
    digits.push(rest < 2 ? 0 : 11 - rest);
  }
  return digits.join('');
}

export const cpfMask = (cpf: string) => cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

// ------------------------------------------------------------------ pessoas

/** Nomes que não são palavras do português: achar um deles no que saiu é vazamento, não coincidência */
const FIRST = ['Genésia', 'Valdomiro', 'Eufrásia', 'Adalgiso', 'Hermengarda', 'Clodovil', 'Zuleica', 'Orozimbo', 'Deusdete', 'Iracildo'];
const LAST = ['Tramontini', 'Kowalczuk', 'Brzezinski', 'Nakashima', 'Schimanski', 'Zanquetta', 'Wojciechowski', 'Mazzarollo', 'Stroparo', 'Czelusniak'];
const STREET = ['Rua Jacarandazal', 'Travessa Guaricanga', 'Rua Quaresmeirinha', 'Alameda Sibipiruna', 'Rua Marmeleirinho'];
const DISTRICT = ['Vila Paranacity', 'Jardim Itapuãzinho', 'Conjunto Morungava'];
let personCount = 0;

export interface Person {
  id: string;
  name: string;
  cpf: string;
  street: string;
  number: string;
  token: string;
  secrets: PersonalValue[];
}

export interface City {
  id: string;
  slug: string;
  admin: { id: string; name: string; token: string };
  services: Record<Pilot, { id: string; name: string; documents: Array<{ name: string; required: boolean }> }>;
}

const sign = (claims: object) => jwt.sign(claims, process.env.JWT_SECRET as string, { expiresIn: '2h' });

export async function createCity(letter: string): Promise<City> {
  const tenant = await runAsPlatform(async () =>
    prisma.tenant.create({
      data: { slug: `${SLUG_PREFIX}${letter}-${STAMP}`, nome: `Município Teste ${letter.toUpperCase()}`, cnpj: newCnpj(), nomeMunicipio: `Município Teste ${letter.toUpperCase()}`, ufMunicipio: 'PR', status: 'ACTIVE' },
    })
  );
  return runAsTenant(tenant.id, async () => {
    const departments = [];
    for (const [code, name] of [['SERVICOS_PUBLICOS', 'Serviços Públicos'], ['DESENVOLVIMENTO_ECONOMICO', 'Desenvolvimento Econômico'], ['EDUCACAO', 'Educação']]) {
      departments.push(await prisma.department.create({ data: { name, code } as any }));
    }
    // na mesma ordem do provisionamento de um município de verdade
    await applyServiceCatalog(prisma, tenant.id);
    await applyDocumentTemplateCatalog(prisma, tenant.id);
    const name = `Servidor Teste ${letter.toUpperCase()}`;
    const user = await prisma.user.create({ data: { name, email: `servidor-${letter}-${STAMP}@teste.invalid`, password: 'x', role: 'ADMIN', departmentId: departments[0].id, isActive: true } as any });
    const services = {} as City['services'];
    for (const key of PILOTS) {
      const service = await prisma.serviceSimplified.findFirstOrThrow({ where: { catalogKey: key } });
      const documents = (service.requiredDocuments as any[] | null) || [];
      services[key] = { id: service.id, name: service.name, documents: documents.map((item) => ({ name: String(item.name), required: item.required !== false })) };
    }
    return { id: tenant.id, slug: tenant.slug, admin: { id: user.id, name, token: sign({ userId: user.id, type: 'admin', role: 'ADMIN', tenantId: tenant.id }) }, services };
  });
}

export async function createPerson(city: City, options: { consent?: boolean | null; birthDate?: string } = {}): Promise<Person> {
  const index = personCount++;
  // combinação sem repetir: cada pessoa do teste é reconhecível
  const name = `${FIRST[index % FIRST.length]} ${LAST[index % LAST.length]} ${LAST[(index * 3 + 1 + Math.floor(index / 10)) % LAST.length]}`;
  const motherName = `${FIRST[(index + 4) % FIRST.length]} ${LAST[(index + 6) % LAST.length]}`;
  const cpf = newCpf();
  const rg = String(80_000_000 + index * 7919 + (STAMP % 1_000_000)).slice(0, 8);
  const phone = `(42) 9${String(80_000_000 + ((index * 104_729 + STAMP) % 9_999_999)).slice(0, 4)}-${String(1000 + ((index * 613 + STAMP) % 8999))}`;
  const email = `pessoa.${index}.${STAMP}@correio.invalid`;
  const street = STREET[index % STREET.length];
  const number = String(1201 + index * 13);
  const district = DISTRICT[index % DISTRICT.length];
  const cep = `85${String(100_000 + index * 271).slice(0, 6)}`;
  const citizen = await runAsTenant(city.id, async () =>
    prisma.citizen.create({
      data: {
        name, cpf, email, rg, phone, motherName, password: 'x', birthDate: new Date(options.birthDate || '1984-05-17'),
        address: { cep, logradouro: street, numero: number, complemento: '', bairro: district, cidade: 'Município Teste', uf: 'PR' },
        aiConsent: options.consent === undefined ? true : options.consent,
        verificationStatus: 'VERIFIED',
      } as any,
    })
  );
  const pieces = (label: string, value: string) => value.split(' ').filter((part) => part.length > 3 && !/^(rua|vila|jardim|travessa|alameda|conjunto)$/i.test(part)).map((part) => ({ label, value: part }));
  return {
    id: citizen.id, name, cpf, street, number,
    token: sign({ citizenId: citizen.id, type: 'citizen', tenantId: city.id }),
    secrets: [
      ...pieces('nome', name), ...pieces('nome da mãe', motherName), ...pieces('rua', street), ...pieces('bairro', district),
      { label: 'CPF', value: cpf }, { label: 'RG', value: rg }, { label: 'telefone', value: phone }, { label: 'e-mail', value: email },
      { label: 'CEP', value: cep }, { label: 'identificador da pessoa', value: citizen.id },
    ],
  };
}

// ------------------------------------------------------------------ IA de teste

/** Um provedor de texto e um de decisão, os dois no simulador */
export async function connectAi(port: number): Promise<void> {
  await ensureCatalog();
  await runAsPlatform(async () => {
    const key = encryptSecret('chave-de-teste');
    await prisma.aiProviderCredential.updateMany({ data: { isEnabled: false } });
    await prisma.aiProviderCredential.update({ where: { provider: 'deepinfra' }, data: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKeyEnc: key, isEnabled: true } });
    await prisma.aiProviderCredential.update({ where: { provider: 'jev' }, data: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKeyEnc: key, isEnabled: true } });
  });
}

export const setAiEnabled = (enabled: boolean) =>
  runAsPlatform(async () => prisma.aiProviderCredential.updateMany({ where: { provider: { in: ['deepinfra', 'jev'] } }, data: { isEnabled: enabled } }));

export async function setBalance(city: City, credits: number): Promise<void> {
  await runAsPlatform(async () => prisma.aiTenantWallet.upsert({ where: { tenantId: city.id }, create: { tenantId: city.id }, update: { balance: 0 } }));
  if (credits > 0) await addCredits(city.id, credits, 'GRANT', 'Saldo de teste');
}

// ------------------------------------------------------------------ rotinas

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** As duas rotinas de 2 minutos, na ordem em que rodam. Espera uma volta que já esteja em curso. */
export async function runRoutines(): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (!(await runDocReadingSweep()).skipped) break;
    await wait(100);
  }
  for (let i = 0; i < 40; i += 1) {
    if (!(await runReadinessSweep()).skipped) break;
    await wait(100);
  }
}

// ------------------------------------------------------------------ banco vazio e limpeza

/** Só roda num banco sem gente: o teste troca o provedor de IA, que é da plataforma inteira */
export async function refuseUsedDatabase(): Promise<string | null> {
  return runAsPlatform(async () => {
    const [tenants, citizens, keys] = await Promise.all([
      prisma.tenant.count({ where: { id: { not: 'tenant-default' }, slug: { not: { startsWith: SLUG_PREFIX } } } }),
      prisma.citizen.count({ where: { OR: [{ tenant: null }, { tenant: { slug: { not: { startsWith: SLUG_PREFIX } } } }] } }),
      prisma.aiProviderCredential.count({ where: { apiKeyEnc: { not: null }, NOT: { baseUrl: { startsWith: 'http://127.0.0.1:' } } } }),
    ]);
    return tenants || citizens || keys ? 'Este banco já tem município, cidadão ou chave de IA. Use um banco novo, só para o teste.' : null;
  });
}

export async function cleanDatabase(): Promise<string[]> {
  return runAsPlatform(async () => {
    const cities = await prisma.tenant.findMany({ where: { slug: { startsWith: SLUG_PREFIX } }, select: { id: true } });
    const ids = cities.map((city) => city.id);
    const tables = (await prisma.$queryRawUnsafe(
      `SELECT c.table_name AS name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND c.column_name = 'tenantId' AND t.table_type = 'BASE TABLE'`
    )) as Array<{ name: string }>;
    // sem conhecer a ordem das ligações: repete enquanto alguma tabela ainda esvaziar
    let left = tables.map((table) => table.name);
    for (let round = 0; round < 15 && left.length; round += 1) {
      const failed: string[] = [];
      for (const name of left) {
        await prisma.$executeRawUnsafe(`DELETE FROM "${name}" WHERE "tenantId" = ANY($1::text[])`, ids).catch(() => failed.push(name));
      }
      if (failed.length === left.length) break;
      left = failed;
    }
    // o "não achou" dos endereços fictícios valeria por 7 dias na próxima volta
    await prisma.geoCache.deleteMany({}).catch(() => undefined);
    await prisma.aiModelConfig.deleteMany({}).catch(() => undefined);
    await prisma.aiProviderCredential.deleteMany({}).catch(() => undefined);
    const removed = await prisma.tenant.deleteMany({ where: { id: { in: ids } } }).then(() => true, () => false);
    return removed ? left : [...left, 'tenants'];
  });
}
