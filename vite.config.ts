import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' lets the same build work on localhost, GitHub Pages, or Netlify.
export default defineConfig({
  base: './',
  plugins: [react()],
});
