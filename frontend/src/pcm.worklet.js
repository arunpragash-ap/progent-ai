class RoundsPcm extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(4096)
    this.used = 0
    this.stopped = false
    this.port.onmessage = ({data}) => {
      if (data !== 'stop') return
      this.stopped = true
      this.flush()
      this.port.postMessage('stopped')
    }
  }

  flush() {
    if (!this.used) return
    const samples = this.buffer.slice(0, this.used)
    this.port.postMessage(samples, [samples.buffer])
    this.used = 0
  }

  process(inputs) {
    if (this.stopped) return false
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i += 1) {
      this.buffer[this.used++] = channel[i]
      if (this.used === this.buffer.length) this.flush()
    }
    return true
  }
}

registerProcessor('rounds-pcm', RoundsPcm)
