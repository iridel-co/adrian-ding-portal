import "@tanstack/react-start/server-only";
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "@/db";
import { corporateInquiry, inquiryContact } from "@/db/schema";
import { logActivity } from "@/features/shared/audit";
import type { PortalActor } from "@/lib/access";
import { IntakeError, IntakeErrorCode } from "./errors";
import type { inquiryContactEditSchema, inquiryContactSchema } from "./schemas";

export const inquiryHasContactRoute = sql<boolean>`(
  ${corporateInquiry.email} IS NOT NULL OR ${corporateInquiry.phone} IS NOT NULL OR EXISTS (
    SELECT 1 FROM ${inquiryContact} WHERE ${inquiryContact.inquiryId} = ${corporateInquiry.id}
      AND (${inquiryContact.email} IS NOT NULL OR ${inquiryContact.phone} IS NOT NULL)
  )
)`;

export async function addInquiryContact(db: Db, inquiryId: string, actor: PortalActor,
  input: z.output<typeof inquiryContactSchema>) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    const [inquiry] = await tx.select({ id: corporateInquiry.id }).from(corporateInquiry)
      .where(eq(corporateInquiry.id, inquiryId)).for("update");
    if (!inquiry) throw new IntakeError(404, IntakeErrorCode.InquiryNotFound);
    const [contact] = await tx.insert(inquiryContact).values({
      inquiryId, name: input.name, email: input.email, phone: input.phone, createdBy: actor.id
    }).returning();
    await logActivity(tx, {
      userId: actor.id, action: "create", entityType: "corporate_inquiry", entityId: inquiryId,
      changes: {
        contactAdded: { from: null, to: { id: contact.id, name: contact.name, email: contact.email, phone: contact.phone } },
        actor: { from: null, to: { id: actor.id, name: actor.name, email: actor.email } }
      }
    });
    return contact;
  });
}

export async function editInquiryContact(db: Db, actor: PortalActor, input: z.output<typeof inquiryContactEditSchema>) {
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '5s'`);
    await tx.execute(sql`set local statement_timeout = '10s'`);
    // Match the owner-before-contact lock order used by additions and reminders.
    const [inquiry] = await tx.select({ id: corporateInquiry.id }).from(corporateInquiry)
      .where(eq(corporateInquiry.id, input.inquiryId)).for("update");
    if (!inquiry) throw new IntakeError(404, IntakeErrorCode.InquiryNotFound);
    const where = and(eq(inquiryContact.id, input.contactId), eq(inquiryContact.inquiryId, input.inquiryId));
    const [before] = await tx.select().from(inquiryContact).where(where).for("update");
    if (!before) throw new IntakeError(404, IntakeErrorCode.InquiryContactNotFound);
    for (const field of ["name", "email", "phone"] as const) {
      if (before[field] !== input.expected[field]) throw new IntakeError(409, IntakeErrorCode.InquiryContactChanged);
    }
    if (before.name === input.name && before.email === input.email && before.phone === input.phone) return before;
    const [after] = await tx.update(inquiryContact).set({ name: input.name, email: input.email, phone: input.phone })
      .where(where).returning();
    const snapshot = (contact: typeof before) => ({ id: contact.id, name: contact.name, email: contact.email, phone: contact.phone });
    await logActivity(tx, {
      userId: actor.id, action: "update", entityType: "corporate_inquiry", entityId: input.inquiryId,
      changes: {
        contactEdited: { from: snapshot(before), to: snapshot(after) },
        actor: { from: null, to: { id: actor.id, name: actor.name, email: actor.email } }
      }
    });
    return after;
  });
}
