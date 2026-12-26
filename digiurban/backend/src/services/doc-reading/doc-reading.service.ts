/**
 * Leitura automática dos documentos enviados (fotos), pelo motor interno
 * ultrazend-doc-engine (PaddleOCR + ZXing). Uma rotina a cada 2 minutos procura,
 * em cada município, as fotos novas ou reenviadas que ainda não foram lidas —
 * assim vale para TODO caminho de envio (portal, pendência, assistente, balcão)
 * sem amarrar a leitura em cada um deles.
 *
 * Grava só o resultado da conferência (DocumentReading), nunca o texto lido.
 * É um aviso para o servidor: aprovar ou recusar continua sendo de uma pessoa.
 */

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { prisma } from '../../lib/prisma';
import { runAsPlatform, tryGetTenantId } from '../../lib/tenant-context';
import { forEachActiveTenant } from '../../lib/tenant-iterator';
import { uploadUrlToDiskPath } from '../../config/upload';
import { analyzeReading, EngineCode, EngineLine, ExpectedPerson, READING_RULES_VERSION } from './rules';

export type ReadingSource = 'CITIZEN_DOCUMENT' | 'PROTOCOL_DOCUMENT';

const ENGINE_URL = (process.env.DOC_ENGINE_URL || 'http://ultrazend-doc-engine:8000').replace(/\/+$/, '');
const ENGINE_TOKEN = process.env.DOC_ENGINE_TOKEN || '';
const LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
const BATCH = 25;
/** Leituras antigas refeitas por volta, somando todos os municípios: a foto nova tem prioridade */
const REREAD_PER_SWEEP = 10;

class EngineUnavailable extends Error {}

export async function getDocScannerSettings() {
  return runAsPlatform(async () =>
    prisma.docScannerSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: {} })
  );
}

/** Caminho no disco: aceita "/uploads/...", "uploads/..." (relativo ao backend) ou caminho absoluto */
export function resolveDocumentFile(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const candidates: string[] = [];
  if (path.isAbsolute(stored) && !stored.startsWith('/uploads/')) candidates.push(stored);
  try {
    candidates.push(uploadUrlToDiskPath(stored));
  } catch {
    // caminho fora da pasta de envios: ignora esta forma
  }
  candidates.push(path.resolve(process.cwd(), stored.replace(/^\/+/, '')));
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

async function callEngine(image: Buffer, timeoutMs = 60_000): Promise<{ lines: EngineLine[]; codes: EngineCode[]; ms: number }> {
  let response: Response;
  try {
    response = await fetch(`${ENGINE_URL}/v1/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ENGINE_TOKEN ? { Authorization: `Bearer ${ENGINE_TOKEN}` } : {}),
      },
      body: JSON.stringify({ image: image.toString('base64'), codes: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new EngineUnavailable(error instanceof Error ? error.message : 'motor de leitura fora do ar');
  }
  if (response.status >= 500) throw new EngineUnavailable(`motor respondeu ${response.status}`);
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.detail || `motor respondeu ${response.status}`);
  return { lines: body.lines || [], codes: body.codes || [], ms: Number(body.ms) || 0 };
}

/** Tempo que a pessoa espera, no máximo, com a tela aberta (preparo da foto + leitura) */
const LIVE_TIMEOUT_MS = 12_000;
/** Leituras com a pessoa esperando ao mesmo tempo; acima disso responde logo que não deu */
const LIVE_MAX = 3;
const LIVE_MAX_PIXELS = 60_000_000;
let liveReads = 0;

/**
 * Lê uma foto na hora, com a pessoa esperando (pedido assistido). A foto fica só
 * na memória: nada é gravado nem escrito em log. Leitura desligada, motor fora do
 * ar, demora ou imagem ruim = null, e quem chama segue sem a leitura.
 */
export async function readImageNow(file: Buffer, timeoutMs = LIVE_TIMEOUT_MS): Promise<{ lines: EngineLine[]; codes: EngineCode[] } | null> {
  if (liveReads >= LIVE_MAX) return null;
  liveReads += 1;
  const deadline = Date.now() + timeoutMs;
  try {
    const settings = await getDocScannerSettings();
    if (!settings.readingEnabled) return null;
    const image = await sharp(file, { limitInputPixels: LIVE_MAX_PIXELS })
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .timeout({ seconds: Math.max(1, Math.ceil(timeoutMs / 1000)) })
      .toBuffer();
    const left = deadline - Date.now();
    if (left <= 0) return null;
    const { lines, codes } = await callEngine(image, left);
    return { lines, codes };
  } catch (error) {
    // só o tipo do erro: a mensagem poderia trazer algo do arquivo
    console.warn('[doc-reading] leitura na hora não concluída:', error instanceof Error ? error.constructor.name : 'erro');
    return null;
  } finally {
    liveReads -= 1;
  }
}

interface ReadTarget {
  source: ReadingSource;
  documentId: string;
  fileKey: string;
  mimeType: string | null;
  documentType: string | null;
  person: ExpectedPerson;
}

async function saveReading(target: ReadTarget, data: Record<string, unknown>) {
  const tenantId = tryGetTenantId() || null;
  const values = { tenantId, fileKey: target.fileKey, rulesVersion: READING_RULES_VERSION, ...data };
  await prisma.documentReading.upsert({
    where: { source_documentId: { source: target.source, documentId: target.documentId } },
    create: { source: target.source, documentId: target.documentId, ...(values as any) },
    update: values as any,
  });
}

async function readTarget(target: ReadTarget) {
  if (!target.mimeType?.startsWith('image/')) {
    await saveReading(target, { status: 'SKIPPED', note: 'Só fotos são lidas (PDF fica para conferência manual).' });
    return;
  }
  const file = resolveDocumentFile(target.fileKey);
  if (!file) {
    await saveReading(target, { status: 'FAILED', note: 'Arquivo não encontrado no servidor.' });
    return;
  }
  let image: Buffer;
  try {
    image = await sharp(file).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  } catch {
    await saveReading(target, { status: 'FAILED', note: 'Não foi possível abrir a imagem.' });
    return;
  }
  const result = await callEngine(image);
  const analysis = analyzeReading(result.lines, result.codes, target.documentType, target.person);
  await saveReading(target, {
    status: 'DONE',
    note: analysis.lineCount === 0 ? 'Nenhum texto legível na foto.' : null,
    ...analysis,
    engineMs: result.ms,
  });
}

interface DocumentRow {
  id: string;
  mimeType: string | null;
  documentType: string | null;
}

const citizenTarget = (doc: DocumentRow & { filePath: string; citizen: ExpectedPerson | null }): ReadTarget => ({
  source: 'CITIZEN_DOCUMENT',
  documentId: doc.id,
  fileKey: doc.filePath,
  mimeType: doc.mimeType,
  documentType: doc.documentType,
  person: doc.citizen || {},
});

const protocolTarget = (doc: DocumentRow & { fileUrl: string | null; protocol: { citizen: ExpectedPerson | null } | null }): ReadTarget => ({
  source: 'PROTOCOL_DOCUMENT',
  documentId: doc.id,
  fileKey: doc.fileUrl as string,
  mimeType: doc.mimeType,
  documentType: doc.documentType,
  person: doc.protocol?.citizen || {},
});

/** Fotos novas/reenviadas do município atual que ainda não foram lidas */
async function pendingTargets(): Promise<ReadTarget[]> {
  const since = new Date(Date.now() - LOOKBACK_MS);
  const [citizenDocs, protocolDocs] = await Promise.all([
    prisma.citizenDocument.findMany({
      // documentos gerados pela prefeitura (sourceType PROTOCOL) não são lidos
      where: { updatedAt: { gte: since }, OR: [{ sourceType: null }, { sourceType: { not: 'PROTOCOL' } }] },
      select: {
        id: true,
        filePath: true,
        mimeType: true,
        documentType: true,
        citizen: { select: { name: true, cpf: true, birthDate: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: BATCH,
    }),
    prisma.protocolDocument.findMany({
      where: { updatedAt: { gte: since }, fileUrl: { not: null } },
      select: {
        id: true,
        fileUrl: true,
        mimeType: true,
        documentType: true,
        protocol: { select: { citizen: { select: { name: true, cpf: true, birthDate: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
      take: BATCH,
    }),
  ]);

  const targets: ReadTarget[] = [
    ...citizenDocs.map(citizenTarget),
    ...protocolDocs.map(protocolTarget),
  ];
  if (!targets.length) return [];

  const done = await prisma.documentReading.findMany({
    where: { documentId: { in: targets.map((target) => target.documentId) } },
    select: { source: true, documentId: true, fileKey: true },
  });
  const seen = new Map(done.map((reading) => [`${reading.source}:${reading.documentId}`, reading.fileKey]));
  return targets.filter((target) => seen.get(`${target.source}:${target.documentId}`) !== target.fileKey);
}

const OUTDATED = { status: 'DONE', rulesVersion: { lt: READING_RULES_VERSION } };

/**
 * Fotos lidas com regras antigas, da mais recente para a mais velha. Refeita, a leitura
 * fica com a versão atual e sai desta lista (rodar de novo não repete nada).
 */
async function outdatedTargets(limit: number): Promise<ReadTarget[]> {
  const old = await prisma.documentReading.findMany({
    where: OUTDATED,
    select: { id: true, source: true, documentId: true },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  if (!old.length) return [];
  const idsOf = (source: ReadingSource) => old.filter((reading) => reading.source === source).map((reading) => reading.documentId);
  const person = { select: { name: true, cpf: true, birthDate: true } } as const;
  const [citizenDocs, protocolDocs] = await Promise.all([
    prisma.citizenDocument.findMany({
      where: { id: { in: idsOf('CITIZEN_DOCUMENT') } },
      select: { id: true, filePath: true, mimeType: true, documentType: true, citizen: person },
    }),
    prisma.protocolDocument.findMany({
      where: { id: { in: idsOf('PROTOCOL_DOCUMENT') }, fileUrl: { not: null } },
      select: { id: true, fileUrl: true, mimeType: true, documentType: true, protocol: { select: { citizen: person } } },
    }),
  ]);
  const targets = [...citizenDocs.map(citizenTarget), ...protocolDocs.map(protocolTarget)];
  const found = new Set(targets.map((target) => `${target.source}:${target.documentId}`));
  // documento apagado: não há o que ler de novo, e a leitura não volta para a fila
  const gone = old.filter((reading) => !found.has(`${reading.source}:${reading.documentId}`)).map((reading) => reading.id);
  if (gone.length) await prisma.documentReading.updateMany({ where: { id: { in: gone } }, data: { rulesVersion: READING_RULES_VERSION } });
  return targets;
}

let running = false;

/** Terminada a fila, a rotina nem percorre os municípios de novo */
const hasOutdated = () => runAsPlatform(async () => Boolean(await prisma.documentReading.findFirst({ where: OUTDATED, select: { id: true } })));

async function readAll(targets: ReadTarget[]): Promise<number> {
  let read = 0;
  for (const target of targets) {
    try {
      await readTarget(target);
      read += 1;
    } catch (error) {
      if (error instanceof EngineUnavailable) throw error;
      await saveReading(target, { status: 'FAILED', note: String((error as Error)?.message || error).slice(0, 300) });
    }
  }
  return read;
}

/**
 * Uma volta da leitura em todos os municípios. Motor fora do ar: para e tenta na próxima.
 * `reread`: depois das fotos novas, refaz um pouco do que foi lido com regras antigas.
 */
export async function runDocReadingSweep(options: { reread?: boolean } = {}): Promise<{ read: number; reread: number; skipped: boolean }> {
  if (running) return { read: 0, reread: 0, skipped: true };
  const settings = await getDocScannerSettings();
  if (!settings.readingEnabled) return { read: 0, reread: 0, skipped: true };
  running = true;
  let read = 0;
  let reread = 0;
  try {
    await forEachActiveTenant('doc-reading', async () => {
      read += await readAll(await pendingTargets());
    });
    if (options.reread && (await hasOutdated())) {
      let left = REREAD_PER_SWEEP;
      await forEachActiveTenant('doc-reading-again', async () => {
        if (left <= 0) return;
        const targets = await outdatedTargets(left);
        left -= targets.length;
        reread += await readAll(targets);
      });
    }
  } catch (error) {
    if (!(error instanceof EngineUnavailable)) throw error;
    console.warn('[doc-reading] motor de leitura indisponível, tenta de novo depois:', error.message);
  } finally {
    running = false;
  }
  return { read, reread, skipped: false };
}

let kickTimer: NodeJS.Timeout | null = null;

/** Pede uma leitura logo (depois de um envio), sem esperar a rotina de 2 minutos */
export function kickDocReading() {
  if (kickTimer) return;
  kickTimer = setTimeout(() => {
    kickTimer = null;
    runDocReadingSweep().catch((error) => console.error('[doc-reading] falha na leitura:', error));
  }, 3000);
}

/** Resultados para a tela do servidor */
export async function getReadings(source: ReadingSource, documentIds: string[]) {
  if (!documentIds.length) return [];
  return prisma.documentReading.findMany({
    where: { source, documentId: { in: documentIds.slice(0, 200) } },
    select: {
      documentId: true,
      status: true,
      note: true,
      detectedKind: true,
      expectedKind: true,
      kindMatches: true,
      nameMatch: true,
      cpfMatch: true,
      birthDateMatch: true,
      mrzValid: true,
      qrFound: true,
      qrGovUrl: true,
      textQuality: true,
      updatedAt: true,
    },
  });
}
