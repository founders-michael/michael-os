import { privateJson, readAdminJson, withAdminApi } from "@/lib/admin/admin-context";
import { modelRemoveSchema, modelSaveSchema, removeModel, saveModel } from "@/lib/admin/ai-service";

/** Adds a model to the catalogue, or changes one. */
export async function POST(request: Request) {
  return withAdminApi(request, { permission: "ai.models", action: "ai.model.save", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await saveModel(actor, modelSaveSchema.parse(await readAdminJson(request)), meta)));
}

/** Removes a model no route uses. Its past usage keeps its tokens and loses its price. */
export async function DELETE(request: Request) {
  return withAdminApi(request, { permission: "ai.models", action: "ai.model.remove", category: "ai", kind: "write" }, async ({ actor, meta }) =>
    privateJson(await removeModel(actor, modelRemoveSchema.parse(await readAdminJson(request)), meta)));
}
