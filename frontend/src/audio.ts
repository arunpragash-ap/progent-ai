import {base64} from './api'
import captureModule from './pcm.worklet.js?no-inline&url'

interface Recorder {
  finish: () => Promise<string>
  cancel: () => void
}

const TARGET_RATE = 16000

export function recordingLimit(audioBytes: number) {
  return Math.max(1,Math.floor(audioBytes / (TARGET_RATE * 2)))
}

function makePcm(packets: Float32Array[], sampleRate: number): Uint8Array {
  const count = packets.reduce((total, chunk) => total + chunk.length, 0)
  const input = new Float32Array(count)
  let offset = 0
  for (const chunk of packets) {
    input.set(chunk, offset)
    offset += chunk.length
  }

  const step = sampleRate / TARGET_RATE
  const samples = Math.floor(count / step)
  const bytes = new ArrayBuffer(samples * 2)
  const view = new DataView(bytes)
  for (let i = 0; i < samples; i += 1) {
    const from = Math.floor(i * step)
    const to = Math.min(Math.max(from + 1, Math.floor((i + 1) * step)), count)
    let sum = 0
    for (let at = from; at < to; at += 1) sum += input[at]
    const level = Math.max(-1, Math.min(1, sum / (to - from)))
    view.setInt16(i * 2, Math.round(level * (level < 0 ? 32768 : 32767)), true)
  }
  return new Uint8Array(bytes)
}

export function audioSupported(): boolean {
  return Boolean(window.AudioContext && window.AudioWorkletNode && navigator.mediaDevices?.getUserMedia)
}

export async function beginAudio(maxSeconds: number): Promise<Recorder> {
  if (!audioSupported()) throw new Error('Microphone capture is unavailable in this browser. Paste a transcript instead.')
  const context = new AudioContext()
  let stream: MediaStream | undefined
  let input: MediaStreamAudioSourceNode | undefined
  let capture: AudioWorkletNode | undefined
  let closed = false
  let release = () => {}
  const chunks: Float32Array[] = []
  const close = () => {
    if (closed) return
    closed = true
    stream?.getTracks().forEach(track => track.stop())
    input?.disconnect()
    capture?.disconnect()
    void context.close().catch(() => {})
    release()
  }

  try {
    await context.resume()
    stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1, echoCancellation: true}, video: false})
    await context.audioWorklet.addModule(captureModule)
    capture = new AudioWorkletNode(context, 'rounds-pcm', {numberOfInputs: 1, numberOfOutputs: 1})
    capture.port.onmessage = (event: MessageEvent<Float32Array | 'stopped'>) => {
      if (event.data === 'stopped') release()
      else chunks.push(event.data)
    }
    input = context.createMediaStreamSource(stream)
    input.connect(capture)
    capture.connect(context.destination)
  } catch (error) {
    close()
    if (error instanceof DOMException && error.name === 'NotAllowedError') {
      throw new Error('Microphone access was denied. Paste a transcript to continue.')
    }
    throw error
  }

  return {
    cancel: close,
    async finish() {
      if (closed || !capture) throw new Error('There is no active recording.')
      capture.port.postMessage('stop')
      await new Promise<void>(resolve => {
        const timeout = window.setTimeout(resolve, 250)
        release = () => { window.clearTimeout(timeout); resolve() }
      })
      close()
      const pcm = makePcm(chunks, context.sampleRate)
      if (pcm.length < TARGET_RATE / 2) throw new Error('The recording is too short. Try again or paste a transcript.')
      return base64(pcm.slice(0, maxSeconds * TARGET_RATE * 2))
    },
  }
}
