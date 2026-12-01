import type { Translator } from './pipeline';

export interface LoadProgress {
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
}

/** Runs NLLB-200 in a Web Worker so the UI never freezes. */
export class WorkerTranslator implements Translator {
  readonly id = 'nllb200-600m';
  onLoadProgress?: (p: LoadProgress) => void;

  private worker = new Worker(new URL('./translate.worker.ts', import.meta.url), { type: 'module' });
  private pending = new Map<number, { resolve: (v: string[]) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private ready?: Promise<'webgpu' | 'wasm'>;
  private onReady?: { resolve: (d: 'webgpu' | 'wasm') => void; reject: (e: Error) => void };

  constructor() {
    this.worker.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === 'progress') this.onLoadProgress?.(m.p);
      else if (m.type === 'ready') this.onReady?.resolve(m.device);
      else if (m.type === 'result') this.pending.get(m.id)?.resolve(m.out), this.pending.delete(m.id);
      else if (m.type === 'error') {
        const err = new Error(m.message);
        if (m.id !== undefined) this.pending.get(m.id)?.reject(err), this.pending.delete(m.id);
        else this.onReady?.reject(err);
      }
    };
    this.worker.onerror = (e) => this.onReady?.reject(new Error(e.message || 'Worker failed to start'));
  }

  /** Download/initialise the model. Resolves with the backend that is actually in use. */
  load(): Promise<'webgpu' | 'wasm'> {
    return (this.ready ??= new Promise<'webgpu' | 'wasm'>((resolve, reject) => {
      this.onReady = { resolve, reject };
      this.worker.postMessage({ type: 'load' });
    }).catch((e) => {
      this.ready = undefined; // allow retry
      throw e;
    }));
  }

  async translate(texts: string[], src: string, tgt: string): Promise<string[]> {
    await this.load();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'translate', id, texts, src, tgt });
    });
  }
}
