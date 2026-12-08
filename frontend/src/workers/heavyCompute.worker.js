// Web Worker executing a single continuous CPU-heavy calculation:
// dense Float64 matrix multiplication (O(N^3) multiply-add operations).

function multiplyMatrices(size) {
  const len = size * size
  const a = new Float64Array(len)
  const b = new Float64Array(len)
  const c = new Float64Array(len)

  for (let i = 0; i < len; i++) {
    a[i] = ((i * 17 + 3) % 97) * 0.01
    b[i] = ((i * 31 + 7) % 89) * 0.01
  }

  for (let row = 0; row < size; row++) {
    const rowOffset = row * size
    for (let k = 0; k < size; k++) {
      const aik = a[rowOffset + k]
      const bRowOffset = k * size
      for (let col = 0; col < size; col++) {
        c[rowOffset + col] += aik * b[bRowOffset + col]
      }
    }
  }

  let checksum = 0
  for (let i = 0; i < len; i += Math.max(1, Math.floor(len / 64))) {
    checksum += c[i]
  }
  return checksum
}

self.onmessage = (event) => {
  const { batchId, matrixSize } = event.data
  const startedAt = performance.now()

  const checksum = multiplyMatrices(matrixSize)
  const durationMs = Math.round(performance.now() - startedAt)

  self.postMessage({
    batchId,
    durationMs,
    checksum: Number(checksum.toFixed(2)),
  })
}
