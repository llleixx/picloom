import { computed, ref, unref, watch, type MaybeRef } from "vue";
import {
  QueryObserver,
  type MutationState,
  type QueryFunctionContext,
  useMutation,
  useMutationState,
  useQuery,
} from "@tanstack/vue-query";
import {
  ApiError,
  callApi,
  errorText,
  isAdmin,
  queryClient,
  session,
  sessionCleanups,
} from "./api";
import type { ApiOutput } from "./api-contract";
import { isProcessing, retryProcessingQuery } from "./processing";

export function canOfferRetry(
  task: ApiOutput<"getFileOperations">["tasks"][number],
) {
  return task.status === "failed" && task.retryError !== "CONFLICT";
}

function operationsQuery(id: string) {
  return {
    queryKey: ["operations", id],
    queryFn: ({ signal }: QueryFunctionContext) =>
      callApi("getFileOperations", { params: { id }, signal }),
  };
}

function refreshGallery() {
  return queryClient.invalidateQueries({ queryKey: ["files"] });
}

async function refreshAfterRetry(id: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["file", id] }),
    queryClient.invalidateQueries({ queryKey: ["sources"] }),
    refreshGallery(),
  ]);
}

// A retry can outlive both panels. Keep its mutation pending until the task settles.
function trackRetry(id: string, taskId: string) {
  const observer = new QueryObserver(queryClient, {
    ...operationsQuery(id),
    refetchOnMount: false,
    refetchInterval: 2000,
    retry: retryProcessingQuery,
  });
  return new Promise<void>((resolve) => {
    function stop(refresh?: Promise<void>) {
      observer.destroy();
      sessionCleanups.delete(stop);
      resolve(refresh);
    }
    sessionCleanups.add(stop);
    let queued = false;
    observer.subscribe(({ data, status, fetchStatus }) => {
      if (fetchStatus !== "idle") return;
      const running =
        status === "success" &&
        data.tasks.some((task) => task.id === taskId && isProcessing(task));
      if (running && queued) return;
      queued = running;
      const refresh = refreshAfterRetry(id);
      if (!running) stop(refresh);
    });
    void observer.refetch();
  });
}

export function useFileOperations(
  id: string,
  enabled: MaybeRef<boolean> = true,
) {
  const missing = ref(false);
  const active = computed(() => unref(enabled) && !missing.value);
  const detail = useQuery({
    enabled: active,
    queryKey: ["file", id],
    queryFn: ({ signal }) => callApi("getFile", { params: { id }, signal }),
    refetchInterval: ({ state: { data } }) =>
      data?.status === "deleting" ||
      data?.status === "deleted" ||
      data?.status === "preparing"
        ? 1500
        : data?.backgroundPending
          ? 3000
          : false,
  });
  const file = detail.data;
  const mutationKey = ["retryTask", id];
  const pending = useMutationState<MutationState<unknown, Error, string>>({
    filters: { mutationKey, status: "pending" },
  });
  const retrying = computed(() => pending.value[0]?.variables);
  const observing = computed(() => active.value && !retrying.value);
  const operations = useQuery({
    ...operationsQuery(id),
    enabled: computed(() => observing.value && isAdmin.value),
    refetchInterval: ({ state }) =>
      file.value?.status === "deleting" || state.data?.tasks.some(isProcessing)
        ? 2000
        : false,
  });
  const pipeline = computed(() =>
    operations.data.value?.tasks.find((task) => task.kind === "action"),
  );
  watch([detail.error, operations.error], (errors) => {
    if (errors.some((e) => e instanceof ApiError && e.status === 404)) {
      if (observing.value) void refreshGallery();
      missing.value = true;
    }
  });
  watch(file, (current, previous) => {
    if (!observing.value || !current) return;
    if (previous && current.status !== previous.status && isAdmin.value)
      void operations.refetch();
    if (previous || current.status !== "ready") void refreshGallery();
  });
  watch(
    [
      () => pipeline.value?.status === "failed",
      () =>
        !!operations.data.value?.tasks.some(
          (task) => task.kind !== "action" && task.status === "failed",
        ),
    ],
    () => {
      if (observing.value) void refreshGallery();
    },
  );
  watch(
    () => pipeline.value && isProcessing(pipeline.value),
    (running, wasRunning) => {
      if (observing.value && wasRunning && !running) void detail.refetch();
    },
  );

  const operationError = ref("");
  const userId = session.value?.user.id;
  const retry = useMutation({
    mutationKey,
    mutationFn: (taskId: string) =>
      callApi("retryTask", { params: { id: taskId } }),
    onSuccess: (_, taskId) => {
      if (session.value?.user.id === userId) return trackRetry(id, taskId);
    },
    onError: (error) => {
      operationError.value = errorText(error);
    },
  });
  function retryTask(taskId: string) {
    if (retrying.value) return;
    operationError.value = "";
    retry.mutate(taskId);
  }
  return {
    detail,
    file,
    missing,
    operations,
    pipeline,
    operationError,
    retrying,
    retryTask,
  };
}
