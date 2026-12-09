import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getDb } from "@/db";
import { adminMiddleware, staffMiddleware } from "@/lib/access.functions";
import {
  activatePaymentAccount,
  deactivatePaymentAccount,
  makePrimaryPaymentAccount,
  setPaymentSelection,
  archivePaymentAccount,
  createPaymentAccount,
  listPaymentAccounts,
  restorePaymentAccount,
  updatePaymentAccount
} from "./payment-accounts";
import {
  createPaymentAccountInput,
  paymentAccountIdInput,
  paymentSelectionInput,
  paymentAccountListInput,
  updatePaymentAccountInput
} from "./payment-accounts-schemas";

export const $listPaymentAccounts = createServerFn({ method: "GET" })
  .middleware([staffMiddleware])
  .validator(paymentAccountListInput)
  .handler(({ data }) => listPaymentAccounts(getDb(), data));

export const $createPaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(createPaymentAccountInput)
  .handler(({ data, context }) => createPaymentAccount(getDb(), context.actor, data));

export const $updatePaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(updatePaymentAccountInput)
  .handler(({ data, context }) => updatePaymentAccount(getDb(), context.actor, data));

export const $activatePaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(paymentAccountIdInput)
  .handler(({ data, context }) => activatePaymentAccount(getDb(), context.actor, data));

export const $archivePaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(paymentAccountIdInput)
  .handler(({ data, context }) => archivePaymentAccount(getDb(), context.actor, data));

export const $restorePaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(paymentAccountIdInput)
  .handler(({ data, context }) => restorePaymentAccount(getDb(), context.actor, data));

export type PaymentAccount = Awaited<ReturnType<typeof $listPaymentAccounts>>["items"][number];

export const paymentAccountsQueryOptions = (input: z.input<typeof paymentAccountListInput> = {}) =>
  queryOptions({
    queryKey: ["payment-accounts", input],
    queryFn: () => $listPaymentAccounts({ data: input })
  });

export const $deactivatePaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware]).validator(paymentAccountIdInput)
  .handler(({ data, context }) => deactivatePaymentAccount(getDb(), context.actor, data));
export const $makePrimaryPaymentAccount = createServerFn({ method: "POST" })
  .middleware([adminMiddleware]).validator(paymentAccountIdInput)
  .handler(({ data, context }) => makePrimaryPaymentAccount(getDb(), context.actor, data));
export const $setPaymentSelection = createServerFn({ method: "POST" })
  .middleware([adminMiddleware]).validator(paymentSelectionInput)
  .handler(({ data, context }) => setPaymentSelection(getDb(), context.actor, data));
