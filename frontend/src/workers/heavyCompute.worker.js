// Web Worker that executes CPU-intensive matrix multiplication, prime counting,
// iterative hashing, and memory page touches without freezing the main UI thread.

let memoryBuffer = null

function countPrimesUpTo(limit) {
  const sieve = new Uint8Array(limit + 1)
  let count = 0
  for (let i = 2; i <= limit; i++) {
    if (sieve[i] === 0) {
      count++
      for (let j = i * i; j <= limit; j += i) {
        sieve[j] = 1
      }
    }
  }
  return count
}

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

function touchMemoryBuffer(targetMb) {
  const targetBytes = targetMb * 1024 * 1024
  const targetFloats = Math.floor(targetBytes / 8)
  if (!memoryBuffer || memoryBuffer.length !== targetFloats) {
    memoryBuffer = new Float64Array(targetFloats)
  }

  // Stride across 4KB memory pages (512 float64 values) so pages stay resident.
  let sum = 0
  for (let i = 0; i < memoryBuffer.length; i += 512) {
    const val = ((i * 13) % 1000) * 0.5
    memoryBuffer[i] = val
    sum += val
  }
  return sum
}

async function runHashRounds(rounds) {
  let acc = 0x811c9dc5
  for (let r = 0; r < rounds; r++) {
    acc ^= r + 0x9e3779b9
    acc = Math.imul(acc, 0x01000193)
    acc ^= acc >>> 16
  }
  return acc >>> 0
}

self.onmessage = async (event) => {
  const { batchId, matrixSize, primeLimit, memoryMb, hashRounds } = event.data
  const startedAt = performance.now()

  const primeCount = countPrimesUpTo(primeLimit)
  const matrixChecksum = multiplyMatrices(matrixSize)
  const memorySum = touchMemoryBuffer(memoryMb)
  const hashDigest = await runHashRounds(hashRounds)

  const durationMs = Math.round(performance.now() - startedAt)

  self.postMessage({
    batchId,
    durationMs,
    primeCount,
    checksum: Number((matrixChecksum + (memorySum % 100) + (hashDigest % 100)).toFixed(2)),
    allocatedMb: memoryMb,
  })
}
