import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createEmptyLedger } from '../domain/scheduler.ts';
import type { DeliveryLedger } from '../domain/types.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEnoentError(error: unknown): boolean {
  return isPlainObject(error) && error['code'] === 'ENOENT';
}

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const parentDir = dirname(filePath);
  await mkdir(parentDir, { recursive: true });
  const tmpPath = `${filePath}.${String(process.pid)}.${randomUUID()}.tmp`;
  const serialized = `${JSON.stringify(value, null, 2)}\n`;

  try {
    await writeFile(tmpPath, serialized, 'utf8');
    await rename(tmpPath, filePath);
  } catch (error: unknown) {
    try {
      await unlink(tmpPath);
    } catch {
      // Ignore cleanup error if temp file was never created or already moved.
    }
    throw error;
  }
}

export function parseDeliveryLedger(raw: unknown): DeliveryLedger | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (raw['version'] !== 1) {
    return null;
  }
  const sentRaw = raw['sent'];
  if (!isPlainObject(sentRaw)) {
    return null;
  }

  const sent: Record<string, string> = {};
  for (const [key, value] of Object.entries(sentRaw)) {
    if (typeof value !== 'string') {
      return null;
    }
    sent[key] = value;
  }

  return {
    version: 1,
    sent,
  };
}

export async function loadLedger(filePath: string): Promise<DeliveryLedger> {
  let content: string;
  try {
    content = await readFile(filePath, 'utf8');
  } catch (error: unknown) {
    if (isEnoentError(error)) {
      return createEmptyLedger();
    }
    throw error;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(content);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Delivery ledger at ${filePath} is not valid JSON: ${detail}`);
  }

  const ledger = parseDeliveryLedger(parsedJson);
  if (ledger === null) {
    throw new Error(`Delivery ledger at ${filePath} has an unsupported schema.`);
  }
  return ledger;
}

export async function saveLedgerAtomic(
  filePath: string,
  ledger: DeliveryLedger,
): Promise<void> {
  await writeJsonAtomic(filePath, ledger);
}
