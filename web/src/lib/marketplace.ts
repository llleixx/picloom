import { ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { callApi, queryClient } from "./api";

export function repoUrl(repo: string): string {
  return `https://github.com/${repo}`;
}

export function useMarketplace() {
  const refreshing = ref(false);
  const query = useQuery({
    queryKey: ["marketplace"],
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => callApi("getMarketplace", { signal }),
  });

  async function refreshCatalog() {
    if (refreshing.value) return;
    refreshing.value = true;
    try {
      const fresh = await callApi("getMarketplace", {
        query: { refresh: "1" },
      });
      queryClient.setQueryData(["marketplace"], fresh);
    } finally {
      refreshing.value = false;
    }
  }

  return { query, refreshing, refreshCatalog };
}
