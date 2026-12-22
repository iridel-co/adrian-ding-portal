import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import type { z } from "zod";

import { getDb } from "@/db";
import {
  createInput,
  groupDefaultInput,
  idInput,
  listInput,
  reorderInput,
  statusInput,
  updateInput
} from "@/features/clients/schemas";
import {
  createClient,
  getClient,
  getWorkshopDefaultClients,
  listClients,
  reorderClients,
  setClientStatus,
  setGroupDefaultClient,
  updateClient
} from "@/features/clients/service";
import { authMiddleware } from "@/lib/auth.functions";

export const $listClients = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(listInput)
  .handler(({ data }) => listClients(getDb(), data));

export const $getClient = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(idInput)
  .handler(({ data }) => getClient(getDb(), data));

export const $createClient = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(createInput)
  .handler(({ data, context }) => createClient(getDb(), context.user, data));

export const $updateClient = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(updateInput)
  .handler(({ data, context }) => updateClient(getDb(), context.user, data));

export const $setClientStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(statusInput)
  .handler(({ data, context }) => setClientStatus(getDb(), context.user, data));

export const $reorderClients = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(reorderInput)
  .handler(({ data, context }) => reorderClients(getDb(), context.user, data));

export const $setGroupDefaultClient = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(groupDefaultInput)
  .handler(({ data, context }) => setGroupDefaultClient(getDb(), context.user, data));

export const $getWorkshopDefaultClients = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => getWorkshopDefaultClients(getDb()));

export const workshopDefaultClientsQueryOptions = () =>
  queryOptions({
    queryKey: ["clients", "workshop-defaults"],
    queryFn: () => $getWorkshopDefaultClients()
  });

export type ClientListItem = Awaited<ReturnType<typeof $listClients>>[number];

export type ClientDetail = Awaited<ReturnType<typeof $getClient>>;

export const clientsQueryOptions = (input: z.input<typeof listInput> = {}) =>
  queryOptions({
    queryKey: ["clients", "list", input],
    queryFn: () => $listClients({ data: input })
  });

export const clientQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ["clients", "detail", id],
    queryFn: () => $getClient({ data: { id } })
  });
