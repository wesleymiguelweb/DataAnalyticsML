import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./stories/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ink: "#0b0f1a",
        ink2: "#0e1424",
        mist: "#f1f5fb",
        accent: "#f5c542",
        mint: "#06d6a0",
      },
      fontFamily: {
        display: ["Syne", "ui-sans-serif", "system-ui", "sans-serif"],
        sans: ["Syne", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["'Geist Mono'", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      letterSpacing: {
        tightest2: "-0.04em",
      },
      keyframes: {
        "cell-pop": {
          "0%": { transform: "scale(0)", opacity: "0" },
          "60%": { transform: "scale(1.18)", opacity: "1" },
          "100%": { transform: "scale(1)", opacity: "1" },
        },
        "feed-in": {
          "0%": { transform: "translateX(24px)", opacity: "0" },
          "100%": { transform: "translateX(0)", opacity: "1" },
        },
        "modal-in": {
          "0%": { opacity: "0", transform: "translateY(8px) scale(0.98)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "live-dot": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.25" },
        },
      },
      animation: {
        "cell-pop": "cell-pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) both",
        "feed-in": "feed-in 300ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "modal-in": "modal-in 300ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "live-dot": "live-dot 1.6s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
