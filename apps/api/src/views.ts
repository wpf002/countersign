import { z } from "zod";
import { Prisma, type User } from "./db.js";
import { HttpError, isReviewer, type Ctx } from "./service.js";

const VIEW_PAGES = ["vendors"] as const;
const MAX_VIEWS_PER_PAGE = 20;
const UNIQUE_VIOLATION = "P2002";
const key = z.string().regex(/^[a-zA-Z]{1,40}$/);

export const pageSchema = z.object({ page: z.enum(VIEW_PAGES) }).strict();

const stateSchema = z
  .object({
    filter: key,
    sort: key,
    dir: z.enum(["asc", "desc"]),
    columns: z.array(key).max(20),
    query: z.string().trim().max(100),
  })
  .strict();

export const createViewSchema = z.object({ page: z.enum(VIEW_PAGES), name: z.string().trim().min(1).max(40), state: stateSchema }).strict();
export const updateViewSchema = z.object({ state: stateSchema }).strict();

type CreateView = z.infer<typeof createViewSchema>;
type ViewState = z.infer<typeof stateSchema>;

const shape = (v: { id: string; name: string; state: Prisma.JsonValue }) => ({ id: v.id, name: v.name, state: v.state as ViewState });

function requireReviewer(user: User) {
  if (!isReviewer(user)) throw new HttpError(403, "Reviewers only");
}

const duplicateName = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === UNIQUE_VIOLATION;

export async function listViews(ctx: Ctx, user: User, page: string) {
  requireReviewer(user);
  const views = await ctx.db.savedView.findMany({ where: { userId: user.id, page }, orderBy: { createdAt: "asc" } });
  return views.map(shape);
}

export async function createView(ctx: Ctx, user: User, body: CreateView) {
  requireReviewer(user);
  const count = await ctx.db.savedView.count({ where: { userId: user.id, page: body.page } });
  if (count >= MAX_VIEWS_PER_PAGE) throw new HttpError(409, `You can save up to ${MAX_VIEWS_PER_PAGE} views. Delete one first.`);
  const created = await ctx.db.savedView
    .create({ data: { userId: user.id, page: body.page, name: body.name, state: body.state } })
    .catch((e: unknown) => {
      if (duplicateName(e)) throw new HttpError(409, `You already have a view named ${body.name}.`);
      throw e;
    });
  return shape(created);
}

export async function updateView(ctx: Ctx, user: User, id: string, state: ViewState) {
  requireReviewer(user);
  const updated = await ctx.db.savedView.updateMany({ where: { id, userId: user.id }, data: { state } });
  if (!updated.count) throw new HttpError(404, "View not found");
  return { ok: true };
}

export async function deleteView(ctx: Ctx, user: User, id: string) {
  requireReviewer(user);
  const deleted = await ctx.db.savedView.deleteMany({ where: { id, userId: user.id } });
  if (!deleted.count) throw new HttpError(404, "View not found");
  return { ok: true };
}
