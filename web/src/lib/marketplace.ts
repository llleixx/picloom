import { ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { api, queryClient } from "./api";
import type { RegistryCatalog } from "../../../shared/config";

export function repoUrl(repo: string): string {
  return `https://github.com/${repo}`;
}

export function useMarketplace() {
  const refreshing = ref(false);
  const query = useQuery({
    queryKey: ["marketplace"],
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) =>
      api<RegistryCatalog>("/api/marketplace", { signal }),
  });

  async function refreshCatalog() {
    if (refreshing.value) return;
    refreshing.value = true;
    try {
      const fresh = await api<RegistryCatalog>("/api/marketplace?refresh=1");
      queryClient.setQueryData(["marketplace"], fresh);
    } finally {
      refreshing.value = false;
    }
  }

  return { query, refreshing, refreshCatalog };
}
