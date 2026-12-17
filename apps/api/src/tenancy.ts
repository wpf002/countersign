import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Who the current unit of work acts for. HTTP requests run as one tenant (or anonymous until
 * signed in); sweeps and sign-in lookups run as system, which sees every tenant.
 */
export type Scope = { kind: "tenant"; tenantId: string } | { kind: "system" } | { kind: "anonymous" };

const storage = new AsyncLocalStorage<Scope>();

export const runAs = <T>(scope: Scope, fn: () => T): T => storage.run(scope, fn);
export const asSystem = <T>(fn: () => T): T => storage.run({ kind: "system" }, fn);
export const asTenant = <T>(tenantId: string, fn: () => T): T => storage.run({ kind: "tenant", tenantId }, fn);

/** Work outside any request (scripts, tests calling the db directly) runs as system. */
export const currentScope = (): Scope => storage.getStore() ?? { kind: "system" };

export class TenantScopeError extends Error {}

export function currentTenantId(): string {
  const scope = currentScope();
  if (scope.kind !== "tenant") throw new TenantScopeError("This needs a tenant");
  return scope.tenantId;
}

/** Models that carry tenantId themselves. */
const OWNED = new Set(["User", "Vendor", "VendorRequest", "AuditLog", "Outbox", "BaselineCase", "PlaybookVersion", "Integration"]);

/** Models scoped through their parent: the filter reaches the parent's tenantId. */
const THROUGH: Record<string, (tenantId: string) => object> = {
  ReviewTask: (t) => ({ request: { tenantId: t } }),
  TaskEvent: (t) => ({ request: { tenantId: t } }),
  Document: (t) => ({ request: { tenantId: t } }),
  EvidenceRenewal: (t) => ({ request: { tenantId: t } }),
  Finding: (t) => ({ request: { tenantId: t } }),
  QuestionnaireAnswer: (t) => ({ request: { tenantId: t } }),
  VendorInvite: (t) => ({ request: { tenantId: t } }),
  InfoRequest: (t) => ({ request: { tenantId: t } }),
  RiskException: (t) => ({ request: { tenantId: t } }),
  VendorScan: (t) => ({ vendor: { tenantId: t } }),
  SavedView: (t) => ({ user: { tenantId: t } }),
};

const FILTERED = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy", "update", "updateMany", "delete", "deleteMany", "upsert"]);
const CREATES = new Set(["create", "createMany", "createManyAndReturn"]);

type Args = { where?: { AND?: object | object[] }; data?: object | object[]; create?: object };

const asList = (value: object | object[] | undefined): object[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

function stamp(data: object | object[] | undefined, tenantId: string) {
  if (Array.isArray(data)) return data.map((row) => ({ ...row, tenantId }));
  return data ? { ...data, tenantId } : data;
}

/** Rewrites one query so it can only read or write the current tenant's rows. */
export function scopeQuery(model: string, operation: string, args: Args): Args {
  const scope = currentScope();
  if (scope.kind === "system") return args;
  const owned = OWNED.has(model);
  const through = THROUGH[model];
  if (!owned && !through) return args;
  if (scope.kind === "anonymous") throw new TenantScopeError(`Anonymous access to ${model}`);
  const filter = owned ? { tenantId: scope.tenantId } : through!(scope.tenantId);
  const next: Args = { ...args };
  if (FILTERED.has(operation)) next.where = { ...args.where, AND: [...asList(args.where?.AND), filter] };
  if (owned && CREATES.has(operation)) next.data = stamp(args.data, scope.tenantId);
  if (owned && operation === "upsert") next.create = stamp(args.create, scope.tenantId) as object;
  return next;
}
