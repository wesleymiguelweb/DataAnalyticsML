/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: v("ink"), soft: v("ink-soft"), mute: v("ink-mute") },
        line: v("line"),
        surface: v("surface"),
        panel: v("panel"),
        ground: v("ground"),
        onfill: v("onfill"),
        accent: v("accent"),
        brand: { DEFAULT: v("brand"), dark: v("brand-dark"), soft: v("brand-soft") },
        good: { DEFAULT: v("good"), soft: v("good-soft") },
        bad: { DEFAULT: v("bad"), soft: v("bad-soft") },
        warn: { DEFAULT: v("warn"), soft: v("warn-soft") },
        deck: { DEFAULT: v("deck"), tile: v("deck-tile"), line: v("deck-line"), ink: v("deck-ink"), soft: v("deck-soft"), good: v("deck-good"), bad: v("deck-bad"), warn: v("deck-warn") },
      },
      fontFamily: {
        sans: ["Red Hat Text", "ui-sans-serif", "system-ui", "Segoe UI", "Roboto", "sans-serif"],
        display: ["Red Hat Display", "Red Hat Text", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      fontSize: {
        xs: ["0.8125rem", "1.15rem"],
        sm: ["0.90625rem", "1.35rem"],
      },
    },
  },
  plugins: [],
};
