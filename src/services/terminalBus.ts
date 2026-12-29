type OutputListener = (data: string) => void;
type ExitListener = () => void;

const outputListeners = new Map<string, Set<OutputListener>>();
const exitListeners = new Map<string, Set<ExitListener>>();
const pendingBuffers = new Map<string, string[]>();

export const terminalBus = {
  emitOutput(sessionId: string, data: string) {
    const set = outputListeners.get(sessionId);
    if (!set || set.size === 0) {
      const buf = pendingBuffers.get(sessionId) ?? [];
      buf.push(data);
      if (buf.length > 200) buf.shift();
      pendingBuffers.set(sessionId, buf);
      return;
    }
    for (const fn of set) fn(data);
  },

  emitExit(sessionId: string) {
    const set = exitListeners.get(sessionId);
    if (set) {
      for (const fn of set) fn();
    }
  },

  subscribe(sessionId: string, onOutput: OutputListener, onExit: ExitListener): () => void {
    let outSet = outputListeners.get(sessionId);
    if (!outSet) {
      outSet = new Set();
      outputListeners.set(sessionId, outSet);
    }
    outSet.add(onOutput);

    let exSet = exitListeners.get(sessionId);
    if (!exSet) {
      exSet = new Set();
      exitListeners.set(sessionId, exSet);
    }
    exSet.add(onExit);

    // 刷新订阅前已到达的欢迎横幅/提示符字节
    const buffered = pendingBuffers.get(sessionId);
    if (buffered && buffered.length > 0) {
      pendingBuffers.delete(sessionId);
      for (const chunk of buffered) onOutput(chunk);
    }

    return () => {
      outSet?.delete(onOutput);
      exSet?.delete(onExit);
      if (outSet?.size === 0) outputListeners.delete(sessionId);
      if (exSet?.size === 0) exitListeners.delete(sessionId);
    };
  },
};
