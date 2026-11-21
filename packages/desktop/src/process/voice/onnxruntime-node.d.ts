/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * onnxruntime-node 1.19.2 ships no type declarations even though its manifest
 * points at `dist/index.d.ts`. Declare only the surface the local narration
 * worker uses so the native engine stays isolated to `process/voice`.
 */
declare module 'onnxruntime-node' {
  type TensorType = 'float32' | 'int64' | 'int32' | 'uint8' | 'string' | 'bool';

  type TensorData = Float32Array | BigInt64Array | Int32Array | Uint8Array | Uint32Array | string[] | boolean[];

  class Tensor {
    constructor(type: TensorType, data: TensorData, dims: readonly number[]);
    readonly type: TensorType;
    readonly dims: readonly number[];
    readonly data: TensorData;
  }

  class InferenceSession {
    static create(modelPath: string, options?: Record<string, unknown>): Promise<InferenceSession>;
    readonly inputNames: readonly string[];
    readonly outputNames: readonly string[];
    run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
    release(): Promise<void>;
  }
}
