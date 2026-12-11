import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { z } from "zod";
import { getDb } from "@/db";
import { adminMiddleware, staffMiddleware } from "@/lib/access.functions";
import { getCorporateMailConfig, getRegistrationMailConfig } from "./config";
import { readCrmContactOverrides } from "./contact-settings";
import { sendEmailJob } from "./email";
import { CrmErrorCode, IntakeError, IntakeErrorCode } from "./errors";
import { inquiryContactEditSchema, inquiryContactSchema, inquiryListSchema, inquiryMilestoneSchema, inquiryPageSchema, inquiryTransitionSchema } from "./schemas";
import { addInquiryContact, editInquiryContact } from "./inquiry-contacts";
import { changeInquiry, inquiryDetail, listInquiries, recordInquiryMilestone, retryInquiryEmail } from "./staff";
import { RegistrationAction, registrationActionSchema, registrationDetailSchema, registrationEmailRetrySchema, registrationListSchema,
  registrationSessionListSchema, groupRegistrationActionSchema, groupRegistrationDetailSchema, groupRegistrationEmailRetrySchema, groupRegistrationListSchema,
  groupParticipantReplacementSchema } from "./registration-staff-schemas";
import { changeRegistration, listRegistrations, listRegistrationSessions, registrationDetail,
  registrationSessionDetail, retryRegistrationEmail } from "./registration-staff";
import { changeGroupRegistration, groupRegistrationDetail, listGroupRegistrations, replaceGroupParticipant, retryGroupRegistrationEmail } from "./group-registration-staff";

async function staffAction<T>(action: () => Promise<T>) {
  try { return await action(); }
  catch (error) {
    setResponseStatus(error instanceof IntakeError ? error.status : 503);
    throw new Error(error instanceof IntakeError ? error.code : CrmErrorCode.Unavailable);
  }
}

export const $listInquiries = createServerFn({ method: "GET" }).middleware([staffMiddleware]).validator(inquiryListSchema)
  .handler(({ data }) => staffAction(() => listInquiries(getDb(), data)));

export const $crmAccess = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .handler(({ context }) => ({ role: context.actor.role }));

export const $getInquiry = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(inquiryPageSchema.extend({ id: z.uuid() }))
  .handler(({ data }) => staffAction(() => inquiryDetail(getDb(), data.id, data)));

export const $changeInquiry = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(inquiryTransitionSchema.safeExtend({ id: z.uuid() }))
  .handler(({ data, context }) => staffAction(() => changeInquiry(getDb(), data.id, context.actor, data)));

export const $recordInquiryMilestone = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(inquiryMilestoneSchema.safeExtend({ id: z.uuid() }))
  .handler(({ data, context }) => staffAction(() => recordInquiryMilestone(getDb(), data.id, context.actor, data)));

export const $addInquiryContact = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(inquiryContactSchema.extend({ inquiryId: z.uuid() }))
  .handler(({ data, context }) => staffAction(() => addInquiryContact(getDb(), data.inquiryId, context.actor, data)));

export const $editInquiryContact = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(inquiryContactEditSchema)
  .handler(({ data, context }) => staffAction(() => editInquiryContact(getDb(), context.actor, data)));

export const $retryInquiryEmail = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(z.strictObject({ inquiryId: z.uuid(), jobId: z.uuid() }))
  .handler(({ data, context }) => staffAction(async () => {
    const config = getCorporateMailConfig(await readCrmContactOverrides(getDb()));
    if (!config.CORPORATE_EMAIL_ENABLED) throw new IntakeError(503, IntakeErrorCode.EmailUnavailable);
    return retryInquiryEmail(getDb(), data.inquiryId, data.jobId, context.actor, config.RESEND_API_KEY);
  }));

export const $listRegistrationSessions = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(registrationSessionListSchema).handler(({ data }) => staffAction(() => listRegistrationSessions(getDb(), data)));

export const $getRegistrationSession = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(z.strictObject({ id: z.uuid() })).handler(({ data }) => staffAction(() => registrationSessionDetail(getDb(), data.id)));

export const $listRegistrations = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(registrationListSchema).handler(({ data }) => staffAction(() => listRegistrations(getDb(), data)));

export const $listGroupRegistrations = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(groupRegistrationListSchema).handler(({ data }) => staffAction(() => listGroupRegistrations(getDb(), data)));

export const $getRegistration = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(registrationDetailSchema).handler(({ data }) => staffAction(() => registrationDetail(getDb(), data.id, data)));

export const $getGroupRegistration = createServerFn({ method: "GET" }).middleware([staffMiddleware])
  .validator(groupRegistrationDetailSchema).handler(({ data }) => staffAction(() => groupRegistrationDetail(getDb(), data.id, data.historyOffset)));

export const $changeGroupRegistration = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(groupRegistrationActionSchema).handler(({ data, context }) => staffAction(async () => {
    const db = getDb();
    const config = getRegistrationMailConfig(await readCrmContactOverrides(db));
    const { jobs, ...response } = await changeGroupRegistration(db, context.actor, data, config);
    if (config.REGISTRATION_EMAIL_ENABLED) {
      await Promise.allSettled(jobs.map(id => sendEmailJob(db, id, config.RESEND_API_KEY)));
    }
    return response;
  }));

export const $replaceGroupParticipant = createServerFn({ method: "POST" }).middleware([adminMiddleware])
  .validator(groupParticipantReplacementSchema)
  .handler(({ data, context }) => staffAction(() => replaceGroupParticipant(getDb(), context.actor, data)));

export const $changeRegistration = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(registrationActionSchema).handler(({ data, context }) => staffAction(async () => {
    const db = getDb();
    const config = data.action === RegistrationAction.MarkPaid ? getRegistrationMailConfig(await readCrmContactOverrides(db)) : undefined;
    const { jobs, ...response } = await changeRegistration(db, context.actor, data, config);
    // A delivery failure cannot undo the committed payment verification and saved message.
    if (config?.REGISTRATION_EMAIL_ENABLED) {
      await Promise.allSettled(jobs.map(id => sendEmailJob(db, id, config.RESEND_API_KEY)));
    }
    return response;
  }));

export const $retryRegistrationEmail = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(registrationEmailRetrySchema).handler(({ data, context }) => staffAction(async () => {
    const config = getRegistrationMailConfig(await readCrmContactOverrides(getDb()));
    if (!config.REGISTRATION_EMAIL_ENABLED) throw new IntakeError(503, IntakeErrorCode.EmailUnavailable);
    return retryRegistrationEmail(getDb(), data.registrationId, data.jobId, context.actor, config.RESEND_API_KEY);
  }));

export const $retryGroupRegistrationEmail = createServerFn({ method: "POST" }).middleware([staffMiddleware])
  .validator(groupRegistrationEmailRetrySchema).handler(({ data, context }) => staffAction(async () => {
    const config = getRegistrationMailConfig(await readCrmContactOverrides(getDb()));
    if (!config.REGISTRATION_EMAIL_ENABLED) throw new IntakeError(503, IntakeErrorCode.EmailUnavailable);
    return retryGroupRegistrationEmail(getDb(), data.registrationBookingId, data.jobId, context.actor, config.RESEND_API_KEY);
  }));
