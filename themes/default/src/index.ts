import { createApp } from "vue";
import { defineTheme } from "@picloom/theme-sdk";
import { defaultTheme } from "../../../shared/default-theme";
import Page from "./Page.vue";

export default defineTheme({
  ...defaultTheme,
  mount(container, context) {
    const app = createApp(Page, { context });
    app.mount(container);
    return {
      dispose() {
        app.unmount();
      },
    };
  },
});
