/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'], display: ['"Plus Jakarta Sans"', 'Inter', 'sans-serif'] },
      colors: {
        ink: { 50: '#f5f7fb', 100: '#eaeef6', 200: '#d3dbea', 300: '#a9b6cf', 400: '#7587a8', 500: '#52648a', 600: '#3b4b6e', 700: '#2b3956', 800: '#1b2640', 900: '#0f1830', 950: '#080e1f' },
        volt: { 50: '#fff8e6', 100: '#ffefc0', 200: '#ffdf85', 300: '#ffcb47', 400: '#ffb81f', 500: '#f59e0b', 600: '#d97706', 700: '#b45309' },
        grid: { 400: '#38bdf8', 500: '#0ea5e9', 600: '#0284c7', 700: '#0369a1' },
      },
      boxShadow: {
        card: '0 1px 2px rgba(15,24,48,.04), 0 4px 16px rgba(15,24,48,.06)',
        glow: '0 0 0 1px rgba(245,158,11,.25), 0 8px 32px rgba(245,158,11,.25)',
      },
      keyframes: {
        flow: { '0%': { strokeDashoffset: '200' }, '100%': { strokeDashoffset: '0' } },
        rise: { '0%': { opacity: 0, transform: 'translateY(8px)' }, '100%': { opacity: 1, transform: 'none' } },
      },
      animation: { flow: 'flow 4s linear infinite', rise: 'rise .45s ease-out both' },
    },
  },
  plugins: [],
}
