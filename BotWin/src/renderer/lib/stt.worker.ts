// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Speech to text in a worker: Whisper (multilingual, base) through transformers.js, on the GPU when
// WebGPU works, otherwise on the CPU. The model downloads once (~80 MB) and stays in the cache.
import { pipeline, env, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

env.allowLocalModels = false;
// onnxruntime's wasm files ship with the app (public/ort/), not from a CDN.
(env.backends.onnx as { wasm: { wasmPaths: string } }).wasm.wasmPaths = new URL("./ort/", self.location.href.replace(/\/assets\/[^/]*$/, "/")).href;

const MODEL = "onnx-community/whisper-base";
let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

async function load(progress: (p: number) => void) {
  const gpu = "gpu" in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null));
  const options = {
    device: gpu ? "webgpu" : "wasm",
    dtype: gpu ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8",
    progress_callback: (e: { status: string; progress?: number }) => { if (e.status === "progress" && e.progress != null) progress(e.progress / 100); },
  };
  return (await pipeline("automatic-speech-recognition", MODEL, options as never)) as AutomaticSpeechRecognitionPipeline;
}

const LANG: Record<string, string> = { "pt-BR": "portuguese", "en-US": "english", "es-ES": "spanish" };

self.onmessage = async (e: MessageEvent<{ id: number; type: "load" | "transcribe"; audio?: Float32Array; language?: string }>) => {
  const { id, type } = e.data;
  try {
    asr ??= load((p) => self.postMessage({ type: "progress", progress: p }));
    const model = await asr;
    if (type === "load") { self.postMessage({ id, ok: true }); return; }
    const language = e.data.language && e.data.language !== "auto" ? LANG[e.data.language] : "portuguese";
    const out = await model(e.data.audio!, { language, task: "transcribe", chunk_length_s: 30, return_timestamps: false } as never);
    const text = (Array.isArray(out) ? out[0] : out).text?.trim() ?? "";
    self.postMessage({ id, ok: true, text });
  } catch (err) {
    asr = null;
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
