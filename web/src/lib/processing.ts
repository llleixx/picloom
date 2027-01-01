import { computed, onScopeDispose, ref, watch, type Ref } from "vue";
import { QueryObserver, useQuery } from "@tanstack/vue-query";
import { createEventHook } from "@vueuse/core";
import type { PackageView } from "../../../shared/config";
import type {
  ProcessingItem,
  ProcessingRun,
  ProcessingRunInput,
} from "../../../shared/processing";
import {
  ApiError,
  callApi,
  errorText,
  queryClient,
  session,
  sessionCleanups,
} from "./api";

export function manualPlugin(p: PackageView) {
  return p.manifest.kind === "processor"
    ? p.manifest.stages.post_save?.manual
    : undefined;
}

export function isProcessing(run: Pick<ProcessingRun, "status">) {
  return run.status === "pending" || run.status === "running";
}

export const processingHistoryLimit = 20;
export function useProcessingHistory({
  page,
  fileId,
  watchPreviews = false,
}: {
  page?: Ref<number>;
  fileId?: Ref<string | undefined>;
  watchPreviews?: boolean;
} = {}) {
  return useQuery({
    queryKey: computed(
      () => ["processing-runs", fileId?.value, page?.value ?? 0] as const,
    ),
    queryFn: ({ signal, queryKey: [, fileId, page] }) =>
      callApi("listProcessingRuns", {
        signal,
        query: {
          fileId,
          limit: processingHistoryLimit,
          offset: page * processingHistoryLimit,
        },
      }),
    refetchInterval: ({ state }) =>
      state.data?.items.some(
        (run) =>
          isProcessing(run) || (watchPreviews && run.status === "preview"),
      )
        ? 3000
        : false,
    staleTime: 0,
  });
}

const processed = createEventHook<[ProcessingItem[]]>();
export const onImagesProcessed = processed.on;
function refreshLibrary(runs: ProcessingRun[]) {
  void processed.trigger(runs.flatMap((run) => run.items));
  for (const key of ["processing-runs", "files", "organization", "sources"])
    void queryClient.invalidateQueries({ queryKey: [key] });
}

function transientFailure({ status }: ApiError) {
  return status === 0 || status === 408 || status >= 500;
}

export function retryProcessingQuery(_attempt: number, error: Error) {
  return (
    error instanceof ApiError &&
    (transientFailure(error) || error.status === 429)
  );
}

function trackSubmittedRun(id: string) {
  const queryKey = ["processing-completion", id];
  if (queryClient.getQueryCache().find({ queryKey })?.getObserversCount())
    return;
  const observer = new QueryObserver(queryClient, {
    queryKey,
    queryFn: ({ signal }) =>
      callApi("getProcessingRun", { params: { id }, signal }),
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 1250,
    retry: retryProcessingQuery,
  });
  function stop() {
    observer.destroy();
    sessionCleanups.delete(stop);
  }
  sessionCleanups.add(stop);
  observer.subscribe(({ data, status, isFetching }) => {
    if (isFetching || status === "pending") return;
    if (status === "success" && isProcessing(data)) return;
    stop();
    refreshLibrary(status === "success" ? [data] : []);
  });
}

export function useProcessingRuns(existing?: ProcessingRun) {
  const userId = session.value?.user.id;
  const runs = ref<ProcessingRun[]>(existing ? [existing] : []);
  const first = computed(() => runs.value[0]);
  const busy = ref(false);
  const error = ref("");
  const pollingError = ref("");
  const queuedBatches = ref<ProcessingRunInput[]>([]);
  const uncertain = ref<{ id: string; itemIds?: string[] }>();
  const needsUpdate = (run: ProcessingRun) =>
    isProcessing(run) || run.id === uncertain.value?.id;
  const active = computed(() => runs.value.some(needsUpdate));
  const items = computed(() => runs.value.flatMap((run) => run.items));
  const failed = computed(() =>
    items.value.filter((item) => item.status === "failed"),
  );
  const retryable = computed(() =>
    runs.value.flatMap((run) =>
      run.items.filter(
        (item, index) =>
          item.status === "failed" && (run.confirmed || index === 0),
      ),
    ),
  );
  const waiting = computed(() =>
    items.value.some((item) => item.status === "waiting"),
  );
  const remaining = computed(() =>
    queuedBatches.value.reduce((n, batch) => n + batch.fileIds.length, 0),
  );
  const unconfirmed = computed(
    () => first.value?.kind === "transform" && !first.value.confirmed,
  );
  const count = computed(() => items.value.length + remaining.value);
  const completed = computed(
    () =>
      items.value.filter(
        (item) =>
          !["pending", "waiting", "running", "preview"].includes(item.status),
      ).length,
  );
  const finished = computed(
    () =>
      !!first.value &&
      !active.value &&
      !remaining.value &&
      !first.value.preview,
  );

  let dismissed = false;
  function trackRemaining() {
    if (!session.value || session.value.user.id !== userId) return;
    const settled: ProcessingRun[] = [];
    for (const run of runs.value) {
      if (needsUpdate(run)) trackSubmittedRun(run.id);
      else if (run.confirmed) settled.push(run);
    }
    if (settled.length) refreshLibrary(settled);
  }
  onScopeDispose(() => {
    dismissed = true;
    if (!busy.value && !finished.value) trackRemaining();
  });

  async function perform(fn: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true;
    error.value = "";
    pollingError.value = "";
    try {
      await fn();
    } catch (e) {
      error.value = errorText(e);
    } finally {
      busy.value = false;
      if (dismissed) trackRemaining();
      void queryClient.invalidateQueries({ queryKey: ["processing-runs"] });
    }
  }
  async function submitQueuedBatches() {
    while (queuedBatches.value.length) {
      const body = queuedBatches.value[0]!;
      if (first.value && unconfirmed.value) return;
      if (first.value?.kind === "transform")
        body.approvedRunId = first.value.id;
      const run = await callApi("createProcessingRun", { body });
      runs.value.push(run);
      queuedBatches.value.shift();
    }
  }
  function start(input: Omit<ProcessingRunInput, "requestId">) {
    if (!queuedBatches.value.length) {
      for (let i = 0; i < input.fileIds.length; i += 100) {
        queuedBatches.value.push({
          ...input,
          fileIds: input.fileIds.slice(i, i + 100),
          requestId: Array.from(
            crypto.getRandomValues(new Uint8Array(16)),
            (v) => v.toString(16).padStart(2, "0"),
          ).join(""),
        });
      }
    }
    return perform(submitQueuedBatches);
  }
  // When a write loses its response, poll its run ID without replaying the write.
  async function updateRun(
    index: number,
    request: Promise<ProcessingRun>,
    itemIds?: string[],
  ) {
    const id = runs.value[index]!.id;
    try {
      runs.value[index] = await request;
    } catch (e) {
      if (!(e instanceof ApiError) || transientFailure(e))
        uncertain.value = { id, itemIds };
      throw e;
    }
  }
  function confirm() {
    return perform(async () => {
      await updateRun(
        0,
        callApi("confirmProcessingRun", {
          params: { id: first.value!.id },
          body: {},
        }),
      );
      await submitQueuedBatches();
    });
  }
  function cancel(adjust = false) {
    return perform(async () => {
      for (const [i, run] of runs.value.entries()) {
        if (
          needsUpdate(run) ||
          run.preview ||
          run.items.some((item) => item.status === "waiting")
        ) {
          runs.value[i] = await callApi("cancelProcessingRun", {
            params: { id: run.id },
            body: {},
          });
        }
      }
      uncertain.value = undefined;
      queuedBatches.value = [];
      if (adjust) runs.value = [];
    });
  }
  function retry(selection: string[], confirmedExternal: boolean) {
    return perform(async () => {
      for (const [i, run] of runs.value.entries()) {
        const itemIds = run.items
          .filter(
            (item) => item.status === "failed" && selection.includes(item.id),
          )
          .map((item) => item.id);
        if (!itemIds.length) continue;
        await updateRun(
          i,
          callApi("retryProcessingRun", {
            params: { id: run.id },
            body: { itemIds, confirmedExternal },
          }),
          itemIds,
        );
      }
    });
  }

  const refresh = ref(0);
  let failures = 0;
  watch(
    [runs, busy, refresh],
    ([snapshot, mutating], _, cleanup) => {
      if (mutating || !snapshot.length) return;
      const watching = snapshot.filter(
        (run) => needsUpdate(run) || run.preview,
      );
      if (!watching.length) return;
      const controller = new AbortController();
      const timer = setTimeout(
        async () => {
          try {
            const next = await Promise.all(
              watching.map((run) =>
                callApi("getProcessingRun", {
                  params: { id: run.id },
                  signal: controller.signal,
                }),
              ),
            );
            if (controller.signal.aborted) return;
            failures = 0;
            pollingError.value = "";
            const pending = uncertain.value;
            if (pending) {
              const { id, itemIds } = pending;
              const updated = next.find((run) => run.id === id);
              const accepted = itemIds
                ? updated?.items.some(
                    (item) =>
                      itemIds.includes(item.id) && item.status !== "failed",
                  )
                : updated?.confirmed;
              if (accepted) error.value = "";
              uncertain.value = undefined;
            }
            runs.value = runs.value.map(
              (run) => next.find((item) => item.id === run.id) ?? run,
            );
          } catch (e) {
            if (controller.signal.aborted) return;
            pollingError.value = errorText(e);
            failures++;
            refresh.value++;
          }
        },
        Math.min((active.value ? 1250 : 5000) * 2 ** failures, 30_000),
      );
      cleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    },
    { immediate: true, deep: true, flush: "sync" },
  );
  watch(finished, (done) => {
    if (done) refreshLibrary(runs.value);
  });
  return {
    first,
    items,
    failed,
    retryable,
    waiting,
    count,
    active,
    busy,
    error,
    pollingError,
    unconfirmed,
    completed,
    remaining,
    finished,
    start,
    confirm,
    cancel,
    retry,
    resume: () => perform(submitQueuedBatches),
    refetch: () => {
      failures = 0;
      refresh.value++;
    },
    resetPending: () => {
      if (!first.value) queuedBatches.value = [];
    },
  };
}
