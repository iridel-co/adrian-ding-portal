import "@tanstack/react-start/server-only";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { media, paymentAccount } from "@/db/schema";
import type { Tx } from "@/features/shared/db-types";

import { IntakeError, IntakeErrorCode } from "./errors";

// Every account mutation and registration snapshot uses this same lock.
export async function lockPaymentSelection(tx: Tx, shared = false) {
  await tx.execute(sql`set local lock_timeout = '5s'`);
  await tx.execute(sql`set local statement_timeout = '10s'`);
  if (shared) await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended('crm:payment-selection', 0))`);
  else await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('crm:payment-selection', 0))`);
}

function validPaymentQr(qr: typeof media.$inferSelect | undefined) {
  return Boolean(qr && !qr.archivedAt && qr.key && ["image/png", "image/jpeg", "image/webp"].includes(qr.contentType)
    && qr.sizeBytes > 0 && qr.sizeBytes <= 1024 * 1024);
}

export async function readPaymentSelection(tx: Tx) {
  await lockPaymentSelection(tx, true);
  const accounts = await tx.select().from(paymentAccount).where(eq(paymentAccount.isActive, true))
    .orderBy(desc(paymentAccount.isPrimary), asc(paymentAccount.position), asc(paymentAccount.id)).for("share");
  if (accounts.length < 1 || accounts.length > 3 || accounts.filter(account => account.isPrimary).length !== 1) {
    throw new IntakeError(503, IntakeErrorCode.IntakeUnavailable);
  }
  const destinations = [];
  for (const account of accounts) {
    if (!account.qrMediaId) throw new IntakeError(503, IntakeErrorCode.IntakeUnavailable);
    const [qr] = await tx.select().from(media)
      .where(and(eq(media.id, account.qrMediaId), isNull(media.archivedAt))).for("share");
    if (account.archivedAt || !account.providerName.trim() || !account.accountName.trim() || !account.accountNumber.trim() || !validPaymentQr(qr)) {
      throw new IntakeError(503, IntakeErrorCode.IntakeUnavailable);
    }
    destinations.push({ account, qr: qr! });
  }
  return destinations;
}
