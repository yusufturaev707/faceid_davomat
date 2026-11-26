/** @type {import('tailwindcss').Config} */

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

// Tailwind v3 asl qiymatlari — faqat zaxira (o'zgaruvchi aniqlanmagan sahifa uchun,
// masalan Mini App: u o'z miniapp.css ini ishlatadi va gray/slate ga tayanmaydi).
const FALLBACK = {
  gray: ["249 250 251", "243 244 246", "229 231 235", "209 213 219", "156 163 175", "107 114 128", "75 85 99", "55 65 81", "31 41 55", "17 24 39", "3 7 18"],
  slate: ["248 250 252", "241 245 249", "226 232 240", "203 213 225", "148 163 184", "100 116 139", "71 85 105", "51 65 85", "30 41 59", "15 23 42", "2 6 23"],
};

/**
 * MD3 "tinted neutral": gray (neutral) va slate (neutral-variant) palitralari tanlangan
 * mavzu rangi tusiga bo'yaladi (index.css → --gray-*, --slate-*). Yorug'lik darajalari
 * Tailwind bilan bir xil — kontrast o'zgarmaydi, faqat tus mavzuga moslashadi.
 */
const neutralRamp = (name) =>
  Object.fromEntries(
    STEPS.map((s, i) => [s, `rgb(var(--${name}-${s}, ${FALLBACK[name][i]}) / <alpha-value>)`]),
  );

const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ["./index.html", "./miniapp/index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
  theme: {
    /*
     * Breakpointlar CSS piksellarida (media query'dagi rem html font-size'ga bog'lanmaydi).
     * 3xl–5xl — Full HD, 2K (QHD) va 4K/UHD monitorlar uchun. Root font-size ham
     * ekran o'lchamiga qarab suyuq kattalashadi (index.css), shuning uchun katta ekranda
     * interfeys ham kattaroq, ham ko'proq ustun sig'adi.
     */
    screens: {
      xs: "420px",
      sm: "640px",
      md: "768px",
      lg: "1024px",
      xl: "1280px",
      "2xl": "1536px",
      "3xl": "1920px",
      "4xl": "2560px",
      "5xl": "3840px",
    },
    extend: {
      fontFamily: {
        sans: [
          '"Inter Variable"',
          "Inter",
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          "Roboto",
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        mono: [
          '"JetBrains Mono"',
          '"Cascadia Code"',
          "ui-monospace",
          "SFMono-Regular",
          "Consolas",
          "monospace",
        ],
      },
      colors: {
        gray: neutralRamp("gray"),
        slate: neutralRamp("slate"),
        primary: {
          50: v("color-primary-50"),
          100: v("color-primary-100"),
          200: v("color-primary-200"),
          300: v("color-primary-300"),
          400: v("color-primary-400"),
          500: v("color-primary-500"),
          600: v("color-primary-600"),
          700: v("color-primary-700"),
          800: v("color-primary-800"),
          900: v("color-primary-900"),
          950: v("color-primary-950"),
          // MD3 rollari
          container: v("md-primary-container"),
          "on-container": v("md-on-primary-container"),
        },
        // MD3 surface ierarxiyasi: lowest (eng past) → highest (eng baland tonal qatlam)
        surface: {
          DEFAULT: v("color-surface"),
          secondary: v("color-surface-secondary"),
          bg: v("color-bg"),
          "container-lowest": v("md-sc-lowest"),
          "container-low": v("md-sc-low"),
          container: v("md-sc"),
          "container-high": v("md-sc-high"),
          "container-highest": v("md-sc-highest"),
        },
        "on-surface": {
          DEFAULT: v("md-on-surface"),
          variant: v("md-on-surface-variant"),
        },
        outline: {
          DEFAULT: v("md-outline"),
          variant: v("md-outline-variant"),
        },
        // Telegram Mini App — Telegram mavzusi ranglari (src/miniapp/miniapp.css).
        tg: {
          bg: "var(--tg-bg)",
          secondary: "var(--tg-secondary-bg)",
          section: "var(--tg-section-bg)",
          text: "var(--tg-text)",
          hint: "var(--tg-hint)",
          link: "var(--tg-link)",
          accent: "var(--tg-accent)",
          button: "var(--tg-button)",
          "button-text": "var(--tg-button-text)",
          header: "var(--tg-section-header)",
          destructive: "var(--tg-destructive)",
          separator: "var(--tg-separator)",
          success: "var(--tg-success)",
          warning: "var(--tg-warning)",
        },
      },
      boxShadow: {
        // Legacy — rem emas, px: soya ekranda ingichka bo'lib qolishi kerak
        card: "0 1px 2px 0 rgb(0 0 0 / 0.04), 0 1px 3px 0 rgb(0 0 0 / 0.03)",
        "card-hover":
          "0 2px 4px -1px rgb(0 0 0 / 0.06), 0 4px 12px -2px rgb(0 0 0 / 0.06)",
        elevated:
          "0 10px 15px -3px rgb(0 0 0 / 0.08), 0 4px 6px -4px rgb(0 0 0 / 0.04)",
        // Material Design 3 elevations
        "md-1": "0 1px 2px 0 rgb(0 0 0 / 0.06), 0 1px 3px 1px rgb(0 0 0 / 0.04)",
        "md-2": "0 1px 2px 0 rgb(0 0 0 / 0.06), 0 2px 6px 2px rgb(0 0 0 / 0.05)",
        "md-3": "0 4px 8px 3px rgb(0 0 0 / 0.05), 0 1px 3px 0 rgb(0 0 0 / 0.08)",
        "md-4": "0 6px 10px 4px rgb(0 0 0 / 0.06), 0 2px 3px 0 rgb(0 0 0 / 0.09)",
        "md-5": "0 8px 12px 6px rgb(0 0 0 / 0.08), 0 4px 4px 0 rgb(0 0 0 / 0.10)",
      },
      borderRadius: {
        // MD3 shape scale: xl = 28dp (dialog, katta karta)
        "4xl": "2rem",
        "md-xl": "1.75rem",
      },
      transitionTimingFunction: {
        "md-standard": "cubic-bezier(0.2, 0, 0, 1)",
        "md-emphasized": "cubic-bezier(0.3, 0, 0, 1)",
        "md-decelerate": "cubic-bezier(0.05, 0.7, 0.1, 1)",
      },
      maxWidth: {
        "8xl": "88rem",
        "9xl": "100rem",
      },
    },
  },
  plugins: [],
};
