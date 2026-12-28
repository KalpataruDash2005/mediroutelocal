// Theme copied verbatim from docs/design (identical in all three pages).
import containerQueries from '@tailwindcss/container-queries';
import forms from '@tailwindcss/forms';

export default {
  content: ['./*.html', './src/**/*.js'],
  plugins: [forms, containerQueries],

  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: '#F6F6F3',
        surface: '#FFFFFF',
        'surface-subtle': '#FAFAF8',
        'primary-dark': '#0E1116',
        'on-primary-dark': '#FFFFFF',
        'secondary-dark': '#1A1E26',
        'on-secondary-dark': '#FFFFFF',
        primary: '#00E5A3',
        'on-primary': '#0E1116',
        secondary: '#00E5A3',
        'on-secondary': '#0E1116',
        'text-main': '#0E1116',
        'text-secondary': '#4A505A',
        border: '#E4E4DF',
        'border-strong': '#C8C8C2',
        success: '#00E5A3',
        'on-success': '#0E1116',
        'success-container': '#E0FFF5',
        'on-success-container': '#0E1116',
        warning: '#00E5A3',
        'on-warning': '#0E1116',
        'warning-container': '#ECECE8',
        'on-warning-container': '#0E1116',
        critical: '#0E1116',
        'on-critical': '#00E5A3',
        'critical-container': '#0E1116',
        'on-critical-container': '#00E5A3',
        'primary-container': '#E0FFF5',
        'on-primary-container': '#0E1116',
        'neutral-container': '#ECECE8',
        'on-neutral-container': '#0E1116'
      },
      borderRadius: {
        sm: '6px',
        DEFAULT: '10px',
        md: '12px',
        lg: '14px',
        full: '9999px'
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '12px',
        'gutter-lg': '16px',
        'gutter-xl': '20px',
        'page-margin': '24px',
        section: '28px'
      },
      fontFamily: {
        display: ['"Inter"', 'sans-serif'],
        headline: ['"Inter"', 'sans-serif'],
        title: ['"Inter"', 'sans-serif'],
        body: ['"Inter"', 'sans-serif'],
        label: ['"Inter"', 'sans-serif'],
        mono: ['"Spline Sans Mono"', 'monospace']
      },
      fontSize: {
        'display-md': ['28px', { lineHeight: '36px', letterSpacing: '-0.5px', fontWeight: '600' }],
        'display-md-mobile': [
          '22px',
          { lineHeight: '28px', letterSpacing: '-0.25px', fontWeight: '600' }
        ],
        'headline-lg': [
          '20px',
          { lineHeight: '28px', letterSpacing: '-0.25px', fontWeight: '600' }
        ],
        'headline-md': ['16px', { lineHeight: '24px', letterSpacing: '-0.1px', fontWeight: '600' }],
        'title-sm': ['14px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '600' }],
        'body-md': ['14px', { lineHeight: '20px', letterSpacing: '0px', fontWeight: '400' }],
        'body-sm': ['13px', { lineHeight: '18px', letterSpacing: '0px', fontWeight: '400' }],
        'label-md': ['12px', { lineHeight: '16px', letterSpacing: '0.1px', fontWeight: '500' }],
        'label-sm': ['12px', { lineHeight: '14px', letterSpacing: '0.3px', fontWeight: '600' }],
        'mono-sm': ['12px', { lineHeight: '16px', letterSpacing: '0px', fontWeight: '500' }]
      },
      transitionDuration: {
        'state-change': '120ms',
        'surface-enter': '200ms',
        'surface-exit': '150ms'
      },
      transitionDelay: {
        'state-change': '0ms',
        'surface-enter': '0ms',
        'surface-exit': '0ms'
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)'
      }
    }
  }
};
