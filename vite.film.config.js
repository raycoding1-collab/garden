// Build of the offline film renderer (film.html): npx vite build -c vite.film.config.js
import { defineConfig } from 'vite';

export default defineConfig( {
	base: './',
	build: {
		target: 'es2020',
		outDir: 'dist-film',
		chunkSizeWarningLimit: 4000,
		rollupOptions: { input: 'film.html' }
	},
	preview: { port: 4174 }
} );
