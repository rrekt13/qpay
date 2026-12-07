import {defineConfig} from 'vite';
export default defineConfig({
  build:{
    chunkSizeWarningLimit:900,
    rollupOptions:{
      output:{
        entryFileNames:'assets/qhead-[name].js',
        chunkFileNames:'assets/qhead-[name].js',
        assetFileNames:'assets/qhead-[name][extname]'
      }
    }
  }
});
