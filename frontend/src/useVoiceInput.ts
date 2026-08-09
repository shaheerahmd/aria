import { useRef, useState } from 'react'

// Minimal shape of the bits of the Web Speech API we use. Not in TS's DOM lib,
// and still vendor-prefixed in Chrome.
type SpeechRecognitionLike = {
  lang: string
  interimResults: boolean
  continuous: boolean
  start(): void
  stop(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

const SpeechRecognitionCtor = (
  window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike
    webkitSpeechRecognition?: new () => SpeechRecognitionLike
  }
).SpeechRecognition ?? (
  window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }
).webkitSpeechRecognition

/**
 * Voice is an alternate way to fill the same input box — the transcript is
 * handed back as text and goes through the identical extraction pipeline.
 * There is no voice-specific path on the backend.
 */
export function useVoiceInput(onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)

  const supported = SpeechRecognitionCtor !== undefined

  function toggle() {
    if (!SpeechRecognitionCtor) return

    if (listening) {
      recognitionRef.current?.stop()
      return
    }

    const recognition = new SpeechRecognitionCtor()
    recognitionRef.current = recognition
    recognition.lang = 'en-GB'
    recognition.interimResults = false
    recognition.continuous = false

    recognition.onresult = (e) => {
      const transcript = Array.from({ length: e.results.length }, (_, i) => e.results[i][0].transcript)
        .join(' ')
        .trim()
      if (transcript) onTranscript(transcript)
    }
    recognition.onerror = (e) => setError(`microphone: ${e.error}`)
    recognition.onend = () => setListening(false)

    setError('')
    setListening(true)
    recognition.start()
  }

  return { supported, listening, error, toggle }
}
