// Palette « atelier » : un vert foncé pour agir, des gris verts, puis orange (à vérifier) et rouge (en retard, banni).
// Les couleurs de base sont dans src/index.css ; les teintes Tailwind ci-dessous s'y accordent.
const green = {50:'#eaf4ee',100:'#d9ecdf',200:'#b5dcc7',300:'#8fc4ad',400:'#4f9b7c',500:'#0b6b4a',600:'#0c5c42',700:'#0a5039',800:'#084632',900:'#10352a',950:'#0a241c'}
const neutral = {50:'#f6f9f7',100:'#e8eeeb',200:'#d5ddd9',300:'#b9c5bf',400:'#5a6961',500:'#54625b',600:'#46534c',700:'#33413a',800:'#212e28',900:'#14211c',950:'#0c1511'}
const red = {50:'#fdeeeb',100:'#fde8e4',500:'#cf3428',600:'#c0271c',700:'#a91f15',800:'#8d1a12',900:'#71150e'}
const orange = {50:'#fff5e2',100:'#ffeccb',200:'#edd195',500:'#ab5f00',600:'#9c5500',700:'#8f4f00',800:'#7a4300',900:'#653800',950:'#4a2900'}

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {teal: green, purple: green, green, slate: neutral, gray: neutral, red, rose: red, orange, amber: orange},
      borderRadius: {md: '6px', lg: '8px', xl: '8px', '2xl': '12px', '3xl': '12px'},
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'],
        mono: ['"Cascadia Mono"', '"Cascadia Code"', 'Consolas', 'ui-monospace', '"SF Mono"', 'Menlo', 'monospace'],
      },
      fontSize: {xs: ['13px', '18px'], sm: ['14.5px', '21px'], base: ['15px', '22px'], lg: ['17px', '24px']},
    },
  },
  plugins: [],
}
