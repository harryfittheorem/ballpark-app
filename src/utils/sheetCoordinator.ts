export type NativeSheetPhase = 'hidden' | 'queued' | 'open' | 'closing';

export interface SheetCoordinator {
  requestOpen: (id: string) => void;
  requestClose: (id: string) => void;
  notifyDismissed: (id: string) => void;
  release: (id: string) => void;
  getPhase: (id: string) => NativeSheetPhase;
  getActiveId: () => string | null;
  getQueue: () => string[];
  subscribe: (listener: () => void) => () => void;
}

/**
 * Coordinates native <Modal> presentation so a closing sheet finishes
 * dismissing before the next queued sheet mounts and presents.
 * Prevents iOS UIKit from silently dropping a second modal opened in the
 * same render tick as a closing modal.
 */
export function createSheetCoordinator(): SheetCoordinator {
  let activeId: string | null = null;
  let closing = false;
  const queue: string[] = [];
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const removeFromQueue = (id: string): boolean => {
    const index = queue.indexOf(id);
    if (index === -1) return false;
    queue.splice(index, 1);
    return true;
  };

  const promoteNext = () => {
    activeId = queue.shift() ?? null;
    closing = false;
  };

  return {
    requestOpen(id: string) {
      if (activeId === id) {
        if (closing) {
          closing = false;
          emit();
        }
        return;
      }
      if (activeId === null) {
        removeFromQueue(id);
        activeId = id;
        closing = false;
        emit();
        return;
      }
      if (!queue.includes(id)) {
        queue.push(id);
        emit();
      }
    },

    requestClose(id: string) {
      if (activeId === id) {
        if (!closing) {
          closing = true;
          emit();
        }
        return;
      }
      if (removeFromQueue(id)) {
        emit();
      }
    },

    notifyDismissed(id: string) {
      if (activeId !== id || !closing) return;
      promoteNext();
      emit();
    },

    release(id: string) {
      if (activeId === id) {
        promoteNext();
        emit();
        return;
      }
      if (removeFromQueue(id)) {
        emit();
      }
    },

    getPhase(id: string): NativeSheetPhase {
      if (activeId === id) return closing ? 'closing' : 'open';
      if (queue.includes(id)) return 'queued';
      return 'hidden';
    },

    getActiveId() {
      return activeId;
    },

    getQueue() {
      return [...queue];
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const nativeSheetCoordinator = createSheetCoordinator();

export const ANDROID_DISMISS_FALLBACK_MS = 220;
export const IOS_DISMISS_FALLBACK_MS = 650;
