export interface Tensor {
  shape: number[];
  data: Float32Array;
}

export interface Weights {
  size: string;
  tensors: Map<string, Tensor>;
}

interface Index {
  size: string;
  tensors: { name: string; shape: number[]; offset: number }[];
}

function fromHalf(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exponent = (h >> 10) & 31;
  const fraction = h & 1023;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/** Unpack what training/train.py exports: a JSON index and little-endian 16-bit floats. */
export function readWeights(index: Index, blob: ArrayBuffer): Weights {
  const half = new Uint16Array(blob);
  const tensors = new Map<string, Tensor>();
  for (const { name, shape, offset } of index.tensors) {
    const length = shape.reduce((a, b) => a * b, 1);
    tensors.set(name, {
      shape,
      data: Float32Array.from(half.subarray(offset, offset + length), fromHalf),
    });
  }
  return { size: index.size, tensors };
}
