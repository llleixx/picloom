import type { Application } from "../bootstrap";
import type { Identity } from "../core/auth";
import type { RequestRoute } from "./contracts";
import type { ProcessingRun } from "../../shared/processing";

export async function processingRequest(
  app: Application,
  actor: Identity,
  op: RequestRoute,
  query: URLSearchParams,
) {
  const processing = app.files.processing,
    presets = processing.presets;
  const id = op.params.id!;
  const json = (value: unknown) =>
    Response.json(value, {
      status: op.status ?? 200,
      headers: { "cache-control": "no-store" },
    });
  const schedule = (run: ProcessingRun) => {
    void app.files.tasks
      .dispatch()
      .catch(() =>
        console.error(JSON.stringify({ event: "task_dispatch_failed" })),
      );
    return json(run);
  };
  switch (op.id) {
    case "listProcessingOptions":
      return json(await presets.options(actor));
    case "listProcessingPresets":
      return json(await presets.list());
    case "getProcessingPreset":
      return json(await presets.get(id));
    case "createProcessingPreset":
    case "updateProcessingPreset":
      return json(await presets.save(actor, await op.readBody(), id));
    case "cloneProcessingStep": {
      const input = await op.readBody();
      return json(
        await presets.clone(actor, input.pipelineId, input.stepId, input.name),
      );
    }
    case "deleteProcessingPreset":
      await presets.delete(actor, id);
      return json({ ok: true });
    case "listProcessingRuns":
      return json(
        await processing.list(
          actor,
          query.get("fileId") ?? undefined,
          Number(query.get("limit") ?? 25),
          Number(query.get("offset") ?? 0),
        ),
      );
    case "getProcessingRun":
      return json(await processing.get(actor, id));
    case "createProcessingRun":
      return schedule(await processing.create(actor, await op.readBody()));
    case "confirmProcessingRun":
      await op.readBody();
      return schedule(await processing.confirm(actor, id));
    case "cancelProcessingRun":
      await op.readBody();
      return json(await processing.cancel(actor, id));
    case "retryProcessingRun": {
      const input = await op.readBody();
      return schedule(
        await processing.retry(
          actor,
          id,
          input.itemIds,
          input.confirmedExternal === true,
        ),
      );
    }
    case "previewProcessingRun": {
      const { file, mimeType } = await processing.preview(actor, id);
      return new Response(file, {
        headers: {
          "content-type": mimeType,
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
        },
      });
    }
    default:
      return null;
  }
}
