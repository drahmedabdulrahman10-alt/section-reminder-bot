/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'Tajawal', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#eef7f2',
          100: '#d6ede1',
          200: '#aedbc5',
          300: '#7cc2a3',
          400: '#4aa47f',
          500: '#2f8a66',
          600: '#226e51',
          700: '#1b5741',
          800: '#164535',
          900: '#11392c',
        },
      },
    },
  },
  plugins: [],
};
