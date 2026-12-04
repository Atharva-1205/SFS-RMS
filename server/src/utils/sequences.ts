import { Prisma } from '@prisma/client';
import { prisma } from '../db/prisma.js';

type DbTx = Prisma.TransactionClient | typeof prisma;

function formatIstDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y.slice(2)}${m}${d}`;
}

export async function nextSequenceNumber(
  tx: DbTx,
  series: 'SES' | 'ORD' | 'KOT' | 'INV',
  prefixOverride?: string
): Promise<string> {
  const dateKey = formatIstDateKey();
  const fiscalBucket = series === 'INV' ? '2026-27' : dateKey;

  const rows = await tx.$queryRaw<{ last_number: number }[]>`
    INSERT INTO "invoice_sequences" ("id", "series", "fiscal_year", "last_number", "updated_at")
    VALUES (gen_random_uuid(), ${series}, ${fiscalBucket}, 1, NOW())
    ON CONFLICT ("series", "fiscal_year")
    DO UPDATE SET "last_number" = "invoice_sequences"."last_number" + 1, "updated_at" = NOW()
    RETURNING "last_number";
  `;

  const seq = rows[0]?.last_number ?? 1;
  const padded = String(seq).padStart(4, '0');

  if (series === 'INV') {
    const prefix = (prefixOverride || 'SFS').trim();
    return `${prefix}/${fiscalBucket}/${padded}`;
  }
  return `${series}-${dateKey}-${padded}`;
}

