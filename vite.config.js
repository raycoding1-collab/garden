import { defineConfig } from 'vite';

export default defineConfig( {
	base: './',
	build: {
		target: 'es2020',
		chunkSizeWarningLimit: 2000,
		assetsInlineLimit: 0,
		rollupOptions: {
			output: {
				// one script: the engine is imported lazily (after the page paints)
				// but stays in the same file, so the page can be a single HTML file
				inlineDynamicImports: true,
				entryFileNames: 'assets/lumen-grove.js',
				chunkFileNames: 'assets/[name].js',
				assetFileNames: 'assets/[name][extname]'
			}
		}
	},
	server: { host: true, port: 5173 },
	preview: { port: 4173 }
} );
