import { pipeline, env } from '@huggingface/transformers';

const MODEL = 'Xenova/nllb-200-distilled-600M';

env.allowLocalModels = false;
env.useBrowserCache = true; // weights are downloaded once, then served from the browser cache

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let translator: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const post = (m: unknown) => (self as any).postMessage(m);

async function load() {
  const progress_callback = (p: unknown) => post({ type: 'progress', p });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const make = (opts: Record<string, unknown>): Promise<any> => (pipeline as any)('translation', MODEL, { ...opts, progress_callback });

  if ((self as unknown as { navigator?: { gpu?: unknown } }).navigator?.gpu) {
    try {
      translator = await make({ device: 'webgpu', dtype: 'fp16' });
      post({ type: 'ready', device: 'webgpu' });
      return;
    } catch (e) {
      console.warn('WebGPU unavailable, falling back to WASM', e);
    }
  }
  translator = await make({ device: 'wasm', dtype: 'q8' });
  post({ type: 'ready', device: 'wasm' });
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      await load();
    } else if (m.type === 'translate') {
      const out = await translator(m.texts, { src_lang: m.src, tgt_lang: m.tgt, max_new_tokens: 128 });
      const list = Array.isArray(out) ? out : [out];
      post({ type: 'result', id: m.id, out: list.map((o: { translation_text: string }) => o.translation_text) });
    }
  } catch (err) {
    post({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) });
  }
};
