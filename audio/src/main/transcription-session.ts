import type { SessionEvent } from '../shared/contracts'
import { NoteWriter } from './notes/note-writer'
import { QwenRealtimeClient } from './qwen/realtime-client'
import {
  buildRealtimeUrl,
  DEFAULT_MODEL,
  type QwenConnectionOptions
} from './qwen/protocol'

export interface TranscriptionSessionOptions extends QwenConnectionOptions {
  outputDirectory: string
  emit(event: SessionEvent): void
  onClosed(session: TranscriptionSession): void
}

export class TranscriptionSession {
  private readonly writer: NoteWriter
  private readonly client: QwenRealtimeClient
  private closed = false
  private stopPromise: Promise<void> | undefined
  private failure: Error | undefined

  constructor(private readonly options: TranscriptionSessionOptions) {
    const model = options.model?.trim() || DEFAULT_MODEL
    this.writer = new NoteWriter({
      outputDirectory: options.outputDirectory,
      model
    })

    this.client = new QwenRealtimeClient({
      url: buildRealtimeUrl(options),
      apiKey: options.apiKey,
      workspaceId: options.workspaceId,
      callbacks: {
        onPartial: (itemId, text) => options.emit({ kind: 'partial', itemId, text }),
        onFinal: (itemId, text) => this.handleFinal(itemId, text),
        onStatus: (phase, message) => options.emit({ kind: 'status', phase, message }),
        onWarning: (message) => options.emit({ kind: 'warning', message }),
        onFatal: (message) => this.handleFatal(message)
      }
    })
  }

  async start(title: string): Promise<string> {
    try {
      await this.client.connect()
      const notePath = this.writer.create(title)
      this.options.emit({ kind: 'saved', notePath })
      return notePath
    } catch (error) {
      this.dispose()
      throw error
    }
  }

  appendAudio(chunk: Uint8Array): void {
    if (!this.closed && !this.stopPromise) this.client.appendAudio(chunk)
  }

  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise
    if (this.closed) return Promise.resolve()

    this.stopPromise = this.client.finish().then(() => {
      if (this.failure) throw this.failure
      if (this.closed) return
      this.options.emit({ kind: 'status', phase: 'stopped', message: '转写已停止，笔记已保存' })
    }).finally(() => this.dispose())
    return this.stopPromise
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    this.client.dispose()
    this.options.onClosed(this)
  }

  private handleFinal(itemId: string, text: string): void {
    if (this.closed) return
    try {
      this.writer.appendParagraph(text)
      this.options.emit({ kind: 'final', itemId, text })
    } catch (error) {
      this.handleFatal(`写入 Markdown 失败：${errorMessage(error)}`)
    }
  }

  private handleFatal(message: string): void {
    if (this.closed) return
    this.failure = new Error(message)
    this.options.emit({ kind: 'fatal', message })
    this.dispose()
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
