import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";
import { scopeQuery } from "./tenancy.js";

/** Prisma client whose queries are limited to the current tenant; see tenancy.ts. */
export function createDb(url: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }).$extends({
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          return query(scopeQuery(model, operation, args as never) as typeof args);
        },
      },
    },
  });
}

export type Db = ReturnType<typeof createDb>;

export * from "./generated/prisma/client.js";
