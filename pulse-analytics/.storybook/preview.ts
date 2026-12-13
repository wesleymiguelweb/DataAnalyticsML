import type { Preview } from "@storybook/react";
import "../app/globals.css";

const preview: Preview = {
  parameters: {
    backgrounds: {
      default: "ink",
      values: [{ name: "ink", value: "#0b0f1a" }],
    },
    layout: "padded",
  },
};

export default preview;
