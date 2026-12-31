/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      /**
       * Tidal Ink design system (migrated from the approved UI reference).
       * Colors resolve to --ds-* custom properties declared in src/index.css,
       * so they follow the [data-theme] switch automatically. Only
       * non-conflicting names are added here: default Tailwind palettes
       * (amber, teal, cyan, rose, ...) are left intact for existing pages.
       */
      fontFamily: {
        sans: ['Geologica', 'Plex Arabic', 'Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
        mono: ['Spline Sans Mono', 'Plex Arabic', 'JetBrains Mono', 'ui-monospace', 'monospace'],
        arabic: ['Plex Arabic', 'IBM Plex Sans Arabic', 'Segoe UI', 'sans-serif'],
      },
      fontWeight: {
        normal: '330',
        medium: '430',
        semibold: '510',
        bold: '600',
      },
      colors: {
        primary: 'var(--ds-accent)',
        danger: 'var(--ds-alert)',
        warning: 'var(--ds-amber)',
        info: 'var(--ds-aqua)',
        teal: '#14b8a6',
        purple: '#8b5cf6',
        cyan: '#06b6d4',
        bg: 'var(--ds-bg)',
        deep: 'var(--ds-deep)',
        raised: 'var(--ds-raised)',
        hover: 'var(--ds-hover)',
        line: {
          DEFAULT: 'var(--ds-line)',
          2: 'var(--ds-line-2)',
        },
        ink: {
          DEFAULT: 'var(--ds-ink)',
          2: 'var(--ds-ink-2)',
          3: 'var(--ds-ink-3)',
        },
        accent: {
          DEFAULT: 'var(--ds-accent)',
          hover: 'var(--ds-accent-hover)',
          ink: 'var(--ds-accent-ink)',
          text: 'var(--ds-accent-text)',
        },
        aqua: 'var(--ds-aqua)',
        wash: 'var(--ds-wash)',
        mineral: 'var(--ds-mineral)',
        sage: 'var(--ds-sage)',
        alert: {
          DEFAULT: 'var(--ds-alert)',
          wash: 'var(--ds-alert-wash)',
        },
        surface: {
          DEFAULT: 'var(--ds-surface)',
          hover: 'var(--ds-hover)',
          active: 'var(--ds-raised)',
        },
      },
      borderRadius: {
        '4xl': '24px',
        '5xl': '32px',
      },
      fontSize: {
        // The reference type scale adds a `md` step between base and lg.
        // PERN keeps its 14px rem root, so the rest of the scale is unchanged.
        md: ['0.9375rem', { lineHeight: '1.6' }],
      },
      boxShadow: {
        'glow-sm': '0 0 12px rgba(16, 185, 129, 0.12)',
        'glow-md': '0 0 24px rgba(16, 185, 129, 0.18)',
        'glow-lg': '0 4px 40px rgba(16, 185, 129, 0.2)',
        'glass': '0 8px 32px rgba(0, 0, 0, 0.3)',
        'glass-lg': '0 16px 48px rgba(0, 0, 0, 0.4)',
        'inner-glow': 'inset 0 1px 0 rgba(255, 255, 255, 0.04)',
        'float': 'var(--ds-shadow)',
      },
      animation: {
        'fade-in': 'fadeIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in-up': 'fadeInUp 0.5s cubic-bezier(0.16, 1, 0.3, 1) both',
        'slide-in-left': 'slideInLeft 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
        'slide-in-right': 'slideInRight 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
        'scale-in': 'scaleIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1) both',
        'bounce-in': 'bounceIn 0.6s cubic-bezier(0.34, 1.56, 0.64, 1) both',
        'float': 'float 30s ease-in-out infinite',
        'float-gentle': 'floatGentle 5s ease-in-out infinite',
        'shimmer': 'shimmer 2s ease-in-out infinite',
        'pulse-glow': 'pulseGlow 2s ease-in-out infinite',
        'glow-pulse': 'glowPulse 2.5s ease-in-out infinite',
        'spin-slow': 'spin 3s linear infinite',
        'gradient': 'gradientShift 6s ease infinite',
        'slide-in-bottom': 'slideInBottom 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) both',
        'notif-slide': 'notifSlide 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) both',
        'page-enter': 'pageEnter 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        fadeInUp: {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        slideInLeft: {
          from: { opacity: '0', transform: 'translateX(-16px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        slideInRight: {
          from: { opacity: '0', transform: 'translateX(20px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        slideInBottom: {
          from: { opacity: '0', transform: 'translateY(30px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        scaleIn: {
          from: { opacity: '0', transform: 'scale(0.95)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        bounceIn: {
          '0%': { opacity: '0', transform: 'scale(0.3)' },
          '50%': { opacity: '1', transform: 'scale(1.08)' },
          '70%': { transform: 'scale(0.96)' },
          '100%': { transform: 'scale(1)' },
        },
        float: {
          '0%, 100%': { transform: 'translate(0, 0) scale(1)' },
          '25%': { transform: 'translate(30px, -40px) scale(1.08)' },
          '50%': { transform: 'translate(-20px, 30px) scale(0.96)' },
          '75%': { transform: 'translate(40px, 20px) scale(1.04)' },
        },
        floatGentle: {
          '0%, 100%': { transform: 'translateY(0) rotate(0deg)' },
          '33%': { transform: 'translateY(-8px) rotate(1deg)' },
          '66%': { transform: 'translateY(4px) rotate(-1deg)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '200% 0' },
          '100%': { backgroundPosition: '-200% 0' },
        },
        pulseGlow: {
          '0%, 100%': { boxShadow: '0 0 12px rgba(16, 185, 129, 0.12)' },
          '50%': { boxShadow: '0 0 24px rgba(16, 185, 129, 0.25)' },
        },
        glowPulse: {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(16,185,129,0.2), 0 0 12px rgba(16,185,129,0.1)' },
          '50%': { boxShadow: '0 0 0 6px rgba(16,185,129,0), 0 0 24px rgba(16,185,129,0.2)' },
        },
        gradientShift: {
          '0%': { backgroundPosition: '0% 50%' },
          '50%': { backgroundPosition: '100% 50%' },
          '100%': { backgroundPosition: '0% 50%' },
        },
        notifSlide: {
          from: { opacity: '0', transform: 'translateX(100%) scale(0.95)' },
          to: { opacity: '1', transform: 'translateX(0) scale(1)' },
        },
        pageEnter: {
          from: { opacity: '0', transform: 'translateY(8px) scale(0.995)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
      },
      backdropBlur: {
        '3xl': '64px',
      },
      transitionDuration: {
        '250': '250ms',
        '350': '350ms',
      },
      transitionTimingFunction: {
        // Reference `--ease-out`, shared by the design system.
        out: 'cubic-bezier(0.22, 0.8, 0.3, 1)',
        'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
        'spring': 'cubic-bezier(0.34, 1.56, 0.64, 1)',
        'bounce': 'cubic-bezier(0.68, -0.55, 0.265, 1.55)',
      },
    },
  },
  plugins: [],
}
