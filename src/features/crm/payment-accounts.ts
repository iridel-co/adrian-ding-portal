import "@tanstack/react-start/server-only";

import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import { media, paymentAccount } from "@/db/schema";
import { publicMediaUrl } from "@/features/media/r2";
import type { PortalActor } from "@/lib/access";
import { createdByValues, diffChanges, logActivity, updatedByValues } from "@/features/shared/audit";
import type { DbOrTx, Tx } from "@/features/shared/db-types";
import { CmsValidationError } from "@/features/shared/errors";
import type {
  createPaymentAccountInput,
  paymentAccountIdInput,
  paymentAccountListInput,
  updatePaymentAccountInput
} from "./payment-accounts-schemas";

import { lockPaymentSelection } from "./payment-selection";
import type { paymentSelectionInput } from "./payment-accounts-schemas";

const ENTITY_TYPE = "payment_account";
const QR_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_QR_BYTES = 1024 * 1024;

function assertAdmin(actor: PortalActor) {
  if (actor.role !== "admin") throw new CmsValidationError("Only portal admins can change payment accounts.");
}

async function getAccount(db: DbOrTx, id: string) {
  const [account] = await db.select().from(paymentAccount).where(eq(paymentAccount.id, id));
  if (!account) throw new CmsValidationError("This payment account no longer exists.");
  return account;
}

async function validateQr(db: DbOrTx, id: string) {
  if (!id) throw new CmsValidationError("Choose an active PNG, JPEG, or WebP QR image no larger than 1 MiB.");
  const [qr] = await db.select().from(media).where(and(eq(media.id, id), isNull(media.archivedAt))).for("share");
  if (!qr || !QR_TYPES.includes(qr.contentType) || !qr.key || qr.sizeBytes <= 0 || qr.sizeBytes > MAX_QR_BYTES) {
    throw new CmsValidationError("Choose an active PNG, JPEG, or WebP QR image no larger than 1 MiB.");
  }
  return qr;
}

export async function listPaymentAccounts(db: DbOrTx, input: z.infer<typeof paymentAccountListInput>) {
  const order = input.direction === "asc" ? asc : desc;
  const columns = {
    method: paymentAccount.method,
    providerName: paymentAccount.providerName,
    accountName: paymentAccount.accountName,
    isActive: paymentAccount.isActive
  };
  const rows = await db.select({
    id: paymentAccount.id,
    method: paymentAccount.method,
    providerName: paymentAccount.providerName,
    accountName: paymentAccount.accountName,
    accountNumber: paymentAccount.accountNumber,
    qrMediaId: paymentAccount.qrMediaId,
    isActive: paymentAccount.isActive,
    isPrimary: paymentAccount.isPrimary,
    position: paymentAccount.position,
    archivedAt: paymentAccount.archivedAt,
    qrUrl: media.key,
    qrAlt: media.alt,
    qrFileName: media.fileName
  }).from(paymentAccount).leftJoin(media, eq(media.id, paymentAccount.qrMediaId))
    .where(input.includeArchived ? undefined : isNull(paymentAccount.archivedAt))
    .orderBy(order(columns[input.sort]), asc(paymentAccount.position), asc(paymentAccount.providerName), desc(paymentAccount.id))
    .limit(input.limit + 1)
    .offset(input.offset);

  return {
    items: rows.slice(0, input.limit).map((row) => ({ ...row, selectedForNewRegistrations: row.isActive, qrUrl: row.qrUrl ? publicMediaUrl(row.qrUrl) : null })),
    hasMore: rows.length > input.limit
  };
}

async function accountValues(db: DbOrTx, data: Pick<z.infer<typeof createPaymentAccountInput>, "method" | "providerName" | "accountName" | "accountNumber" | "qrMediaId">) {
  await validateQr(db, data.qrMediaId);
  return { ...data };
}

export async function createPaymentAccount(db: DbOrTx, actor: PortalActor, data: z.infer<typeof createPaymentAccountInput>) {
  assertAdmin(actor);
  return db.transaction(async (tx) => {
    await lockPaymentSelection(tx);
    const [created] = await tx.insert(paymentAccount).values({ ...await accountValues(tx, data), ...createdByValues(actor.id) }).returning();
    await logActivity(tx, { userId: actor.id, action: "create", entityType: ENTITY_TYPE, entityId: created.id,
      changes: { providerName: { from: null, to: created.providerName }, method: { from: null, to: created.method } } });
    return created;
  });
}

export async function updatePaymentAccount(db: DbOrTx, actor: PortalActor, data: z.infer<typeof updatePaymentAccountInput>) {
  assertAdmin(actor);
  return db.transaction(async (tx) => {
    await lockPaymentSelection(tx);
    const before = await getAccount(tx, data.id);
    if (before.archivedAt) throw new CmsValidationError("Restore this account before editing it.");
    const { id: _id, ...fields } = data;
    const values = await accountValues(tx, fields);
    await tx.update(paymentAccount).set({ ...values, ...updatedByValues(actor.id) }).where(eq(paymentAccount.id, data.id));
    await logActivity(tx, { userId: actor.id, action: "update", entityType: ENTITY_TYPE, entityId: data.id,
      changes: diffChanges(before, { ...before, ...values }) });
  });
}

// The ordered selection is committed together, including primary and audit entries.
async function saveSelection(tx: Tx, actor: PortalActor, ids: string[], primaryId: string) {
  if (ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length || !ids.includes(primaryId)) {
    throw new CmsValidationError("Choose 1–3 accounts, including exactly one primary.");
  }
  const selected = await tx.select().from(paymentAccount).where(inArray(paymentAccount.id, ids));
  if (selected.length !== ids.length) throw new CmsValidationError("One of these accounts no longer exists.");
  for (const account of selected) {
    if (account.archivedAt || !account.providerName.trim() || !account.accountName.trim() || !account.accountNumber.trim()) {
      throw new CmsValidationError("Selected accounts must be complete and unarchived.");
    }
    await validateQr(tx, account.qrMediaId ?? "");
  }
  const previous = await tx.select().from(paymentAccount).where(eq(paymentAccount.isActive, true));
  await tx.update(paymentAccount).set({ isPrimary: false, isActive: false, ...updatedByValues(actor.id) })
    .where(eq(paymentAccount.isActive, true));
  const ordered = [primaryId, ...ids.filter(id => id !== primaryId)];
  for (const [position, id] of ordered.entries()) {
    await tx.update(paymentAccount).set({ isActive: true, isPrimary: id === primaryId, position, ...updatedByValues(actor.id) })
      .where(eq(paymentAccount.id, id));
  }
  await logActivity(tx, { userId: actor.id, action: "status_change", entityType: ENTITY_TYPE, entityId: primaryId,
    changes: { selection: {
      from: previous.map(account => ({ id: account.id, isPrimary: account.isPrimary, position: account.position })),
      to: ordered.map((id, position) => ({ id, isPrimary: id === primaryId, position }))
    } } });
}

export async function setPaymentSelection(db: DbOrTx, actor: PortalActor, data: z.infer<typeof paymentSelectionInput>) {
  assertAdmin(actor);
  return db.transaction(async tx => {
    await lockPaymentSelection(tx);
    await saveSelection(tx, actor, data.accountIds, data.primaryId);
  });
}

async function changeSelection(db: DbOrTx, actor: PortalActor, id: string, mode: "activate" | "deactivate" | "primary") {
  assertAdmin(actor);
  return db.transaction(async tx => {
    await lockPaymentSelection(tx);
    const current = await tx.select().from(paymentAccount).where(eq(paymentAccount.isActive, true))
      .orderBy(desc(paymentAccount.isPrimary), asc(paymentAccount.position), asc(paymentAccount.id));
    const ids = current.map(account => account.id);
    const primary = current.find(account => account.isPrimary)?.id;
    if (mode === "deactivate" && primary === id) throw new CmsValidationError("Choose a replacement primary before removing this account.");
    const next = mode === "deactivate" ? ids.filter(value => value !== id) : ids.includes(id) ? ids : [...ids, id];
    await saveSelection(tx, actor, next, mode === "primary" ? id : primary ?? id);
  });
}

export const activatePaymentAccount = (db: DbOrTx, actor: PortalActor, data: z.infer<typeof paymentAccountIdInput>) =>
  changeSelection(db, actor, data.id, "activate");
export const deactivatePaymentAccount = (db: DbOrTx, actor: PortalActor, data: z.infer<typeof paymentAccountIdInput>) =>
  changeSelection(db, actor, data.id, "deactivate");
export const makePrimaryPaymentAccount = (db: DbOrTx, actor: PortalActor, data: z.infer<typeof paymentAccountIdInput>) =>
  changeSelection(db, actor, data.id, "primary");

export async function archivePaymentAccount(db: DbOrTx, actor: PortalActor, data: z.infer<typeof paymentAccountIdInput>) {
  assertAdmin(actor);
  return db.transaction(async tx => {
    await lockPaymentSelection(tx);
    const before = await getAccount(tx, data.id);
    if (before.isActive) throw new CmsValidationError("Remove this account from payment instructions before archiving it. Choose a replacement primary first if needed.");
    if (before.archivedAt) return;
    await tx.update(paymentAccount).set({ archivedAt: new Date(), ...updatedByValues(actor.id) }).where(eq(paymentAccount.id, data.id));
    await logActivity(tx, { userId: actor.id, action: "archive", entityType: ENTITY_TYPE, entityId: data.id });
  });
}

export async function restorePaymentAccount(db: DbOrTx, actor: PortalActor, data: z.infer<typeof paymentAccountIdInput>) {
  assertAdmin(actor);
  return db.transaction(async tx => {
    await lockPaymentSelection(tx);
    const before = await getAccount(tx, data.id);
    if (!before.archivedAt) return;
    await validateQr(tx, before.qrMediaId ?? "");
    await tx.update(paymentAccount).set({ archivedAt: null, isActive: false, isPrimary: false, ...updatedByValues(actor.id) }).where(eq(paymentAccount.id, data.id));
    await logActivity(tx, { userId: actor.id, action: "restore", entityType: ENTITY_TYPE, entityId: data.id });
  });
}
