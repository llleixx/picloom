import { ref } from "vue";
import { apiPath, type ApiOutput } from "./api-contract";
import { ApiError, decodeError, onUnauthorized, session } from "./api";

export interface PackageUploadState {
  name: string;
  progress: number | null;
  inspecting: boolean;
}

export function usePackageUpload() {
  const state = ref<PackageUploadState | null>(null);

  async function upload<K extends "inspectPlugin" | "inspectTheme">(
    operation: K,
    file: File,
  ) {
    state.value = { name: file.name, progress: null, inspecting: false };
    const form = new FormData();
    form.set("file", file);
    try {
      return await new Promise<ApiOutput<K>>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", apiPath(operation));
        xhr.responseType = "json";
        if (session.value)
          xhr.setRequestHeader("X-CSRF-Token", session.value.csrfToken);
        xhr.upload.onprogress = (event) => {
          if (state.value && event.lengthComputable)
            state.value.progress = Math.floor(
              (event.loaded / event.total) * 100,
            );
        };
        xhr.upload.onload = () => {
          if (state.value) state.value.inspecting = true;
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
          else {
            const error = decodeError(xhr.response, xhr.status);
            reject(error);
            onUnauthorized(error);
          }
        };
        xhr.onerror = () => reject(new ApiError("REQUEST_NETWORK", ""));
        xhr.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
        xhr.send(form);
      });
    } finally {
      state.value = null;
    }
  }

  return { state, upload };
}
