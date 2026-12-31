import DefaultTheme from "vitepress/theme";
import type { Theme } from "vitepress";
import "../../../src/sdk/styles.css";
import "./custom.css";
import KinetUIDemo from "./components/KinetUIDemo.vue";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("KinetUIDemo", KinetUIDemo);
  },
} satisfies Theme;
