type PauseHandler = () => void;

class AudioPlaybackBus {
  private activeId: string | null = null;
  private handlers = new Map<string, PauseHandler>();

  register(id: string, pauseFn: PauseHandler): () => void {
    this.handlers.set(id, pauseFn);
    return () => {
      this.handlers.delete(id);
      if (this.activeId === id) {
        this.activeId = null;
      }
    };
  }

  notifyPlaying(id: string): void {
    if (this.activeId && this.activeId !== id) {
      const prevHandler = this.handlers.get(this.activeId);
      if (prevHandler) {
        try {
          prevHandler();
        } catch {
          // ignore cleanup failures
        }
      }
    }
    this.activeId = id;
  }

  notifyStopped(id: string): void {
    if (this.activeId === id) {
      this.activeId = null;
    }
  }

  pauseAll(): void {
    for (const fn of this.handlers.values()) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    this.activeId = null;
  }
}

export const audioPlaybackBus = new AudioPlaybackBus();

export function pauseAllVoicePlayback(): void {
  audioPlaybackBus.pauseAll();
}
