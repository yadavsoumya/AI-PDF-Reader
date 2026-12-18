import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        surface: '#FFFFFF',
        'on-surface': '#0A0A0A',
        'surface-secondary': '#FAFAFA',
        'on-surface-secondary': '#0A0A0A',
        'surface-muted': '#F4F4F5',
        'on-surface-muted': '#52525B',
        primary: '#0A0A0A',
        'on-primary': '#FFFFFF',
        'primary-hover': '#27272A',
        'foreground-muted': '#52525B',
        'foreground-subtle': '#71717A',
        'border-subtle': '#E4E4E7',
        'scanner-laser': '#22C55E',
        'footer-surface': '#0A0A0A',
        'on-footer-surface': '#A1A1AA',
      },
      borderRadius: {
        sm: '6px',
        DEFAULT: '12px',
        md: '16px',
        lg: '24px',
        xl: '32px',
        full: '9999px',
      },
      spacing: {
        88: '22rem',
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '32px',
        'section-y': '80px',
        'section-y-lg': '112px',
      },
      fontFamily: {
        display: ['"Plus Jakarta Sans"', 'sans-serif'],
        headline: ['"Plus Jakarta Sans"', 'sans-serif'],
        title: ['"Plus Jakarta Sans"', 'sans-serif'],
        stat: ['"Plus Jakarta Sans"', 'sans-serif'],
        body: ['"Plus Jakarta Sans"', 'sans-serif'],
        label: ['"Plus Jakarta Sans"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      fontSize: {
        'display-hero': ['60px', { lineHeight: '1.05', letterSpacing: '-0.04em', fontWeight: '800' }],
        'display-hero-mobile': ['32px', { lineHeight: '1.08', letterSpacing: '-0.035em', fontWeight: '800' }],
        'headline-section': ['36px', { lineHeight: '1.15', letterSpacing: '-0.03em', fontWeight: '700' }],
        'headline-section-mobile': ['24px', { lineHeight: '1.2', letterSpacing: '-0.025em', fontWeight: '700' }],
        'headline-subsection': ['24px', { lineHeight: '1.25', letterSpacing: '-0.02em', fontWeight: '600' }],
        'title-card': ['20px', { lineHeight: '1.3', letterSpacing: '-0.015em', fontWeight: '600' }],
        'stat-number': ['30px', { lineHeight: '1.15', letterSpacing: '-0.02em', fontWeight: '800' }],
        'body-lg': ['20px', { lineHeight: '1.6', letterSpacing: '0px', fontWeight: '400' }],
        'body-md': ['16px', { lineHeight: '1.6', letterSpacing: '0px', fontWeight: '400' }],
        'body-sm': ['14px', { lineHeight: '1.5', letterSpacing: '0px', fontWeight: '400' }],
        'label-lg': ['14px', { lineHeight: '1.2', letterSpacing: '0px', fontWeight: '600' }],
        'label-sm': ['12px', { lineHeight: '1.2', letterSpacing: '0.16em', fontWeight: '500' }],
        'mono-sm': ['12px', { lineHeight: '1.4', letterSpacing: '0px', fontWeight: '500' }],
      },
      transitionDuration: {
        'state-change': '150ms',
        'filter-switch': '250ms',
      },
      transitionDelay: {
        'state-change': '0ms',
        'filter-switch': '0ms',
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'filter-switch': 'cubic-bezier(0.2, 0, 0, 1)',
      },
      keyframes: {
        scanSweep: {
          '0%, 100%': { transform: 'translateY(18px)', opacity: '0.85' },
          '50%': { transform: 'translateY(310px)', opacity: '1' },
        },
      },
      animation: {
        'scan-sweep': 'scanSweep 3.8s cubic-bezier(0.4, 0, 0.2, 1) infinite',
      },
    },
  },
  plugins: [],
};

export default config;
