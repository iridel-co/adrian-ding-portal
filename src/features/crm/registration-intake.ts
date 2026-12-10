import "@tanstack/react-start/server-only";
import { z } from "zod";
import { getDb } from "@/db";
import { getIntakeOrigins, getRegistrationVerificationConfig, getRegistrationMailConfig } from "./config";
import { readCrmContactOverrides } from "./contact-settings";
import { sendEmailJob } from "./email";
import { IntakeError, IntakeErrorCode } from "./errors";
import { handleOptions, readJson } from "./http";
import { idempotencyKeySchema, registrationSchema } from "./schemas";
import { groupRegistrationContractSchema } from "./registration-pricing";
import { acceptGroupRegistration } from "./group-registration-service";
import { acceptRegistration } from "./registration-service";
import { verifyTurnstile } from "./turnstile";

const individualSubmissionSchema = registrationSchema.extend({
  website: z.string().max(200).default(""),
  turnstileToken: z.string().min(1).max(2048)
});

const groupSubmissionSchema = groupRegistrationContractSchema.extend({
  website: z.string().max(200).default(""),
  turnstileToken: z.string().min(1).max(2048)
});

export async function handleRegistration(request: Request) {
  const headers = new Headers({ Vary: "Origin", "Cache-Control": "no-store" });
  let stage = "origin_config";
  try {
    const origins = getIntakeOrigins();
    stage = "origin_check";
    const origin = request.headers.get("origin");
    if (!origin || !origins.includes(origin)) throw new IntakeError(403, IntakeErrorCode.OriginNotAllowed);
    headers.set("Access-Control-Allow-Origin", origin);
    stage = "method";
    if (request.method === "OPTIONS") return handleOptions(request, headers);
    if (request.method !== "POST") throw new IntakeError(405, IntakeErrorCode.MethodNotAllowed);
    stage = "config";
    const verification = getRegistrationVerificationConfig();
    stage = "validation";
    const key = idempotencyKeySchema.safeParse(request.headers.get("idempotency-key"));
    if (!key.success) throw new IntakeError(400, IntakeErrorCode.InvalidIdempotencyKey);
    const schema = z.union([
      verification.TURNSTILE_SECRET_KEY ? individualSubmissionSchema : individualSubmissionSchema.safeExtend({ turnstileToken: z.string().max(2048) }),
      verification.TURNSTILE_SECRET_KEY ? groupSubmissionSchema : groupSubmissionSchema.safeExtend({ turnstileToken: z.string().max(2048) })
    ]);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new IntakeError(400, IntakeErrorCode.InvalidSubmission);
    const { website, turnstileToken, ...answers } = parsed.data;
    if (website) throw new IntakeError(400, IntakeErrorCode.SubmissionRejected);
    stage = "verification";
    // Every retry needs a fresh token; only accepted answers enter the payload hash.
    if (verification.TURNSTILE_SECRET_KEY) await verifyTurnstile(turnstileToken, verification.TURNSTILE_SECRET_KEY, origins, "workshop-registration");
    stage = "database";
    const db = getDb();
    const config = getRegistrationMailConfig(await readCrmContactOverrides(db));
    if ("bookingType" in answers) {
      stage = "save";
      const { response, jobs } = await acceptGroupRegistration(db, answers, key.data, config);
      stage = "email";
      if (config.REGISTRATION_EMAIL_ENABLED) {
        await Promise.allSettled(jobs.map(id => sendEmailJob(db, id, config.RESEND_API_KEY)));
      }
      console.info(JSON.stringify({ event: "crm_intake_accepted", form: "group_registration", status: 202 }));
      return Response.json(response, { status: 202, headers });
    }
    stage = "save";
    const { response, jobs } = await acceptRegistration(db, answers, key.data, config);
    stage = "email";
    // Delivery failures cannot undo an accepted registration and its saved message.
    if (config.REGISTRATION_EMAIL_ENABLED) {
      await Promise.allSettled(jobs.map(id => sendEmailJob(db, id, config.RESEND_API_KEY)));
    }
    console.info(JSON.stringify({ event: "crm_intake_accepted", form: "registration", status: 202 }));
    return Response.json(response, { status: 202, headers });
  } catch (error) {
    const failure = error instanceof IntakeError ? error : new IntakeError(503, IntakeErrorCode.IntakeUnavailable);
    console.error(JSON.stringify({ event: "crm_intake_failed", form: "registration", stage,
      status: failure.status, code: failure.code, unexpected: !(error instanceof IntakeError),
      fields: error instanceof z.ZodError ? [...new Set(error.issues.filter(issue => issue.path.length > 0).map(issue => String(issue.path[0])))] : undefined }));
    return Response.json({ error: failure.code }, { status: failure.status, headers });
  }
}
