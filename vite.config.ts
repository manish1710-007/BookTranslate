import { defineConfig } from 'vite';

// Cross-origin isolation lets onnxruntime-web use multiple threads (much faster on CPU).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  build: { target: 'es2022' },
  server: { headers: isolation },
  preview: { headers: isolation },
});
