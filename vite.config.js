import { defineConfig } from 'vite';

export default defineConfig( {
	base: './',
	build: {
		target: 'es2020',
		chunkSizeWarningLimit: 2000,
		assetsInlineLimit: 0,
		rollupOptions: {
			output: {
				entryFileNames: 'assets/lumen-grove.js',
				chunkFileNames: 'assets/[name].js',
				assetFileNames: 'assets/[name][extname]'
			}
		}
	},
	server: { host: true, port: 5173 }
} );
