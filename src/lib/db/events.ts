const mutationListeners: Array<() => void> = [];

export function onEntriesMutated(fn: () => void): () => void {
  mutationListeners.push(fn);
  return () => {
    const index = mutationListeners.indexOf(fn);
    if (index !== -1) {
      mutationListeners.splice(index, 1);
    }
  };
}

export function notifyEntriesMutated(): void {
  mutationListeners.forEach((fn) => {
    try {
      fn();
    } catch (error) {
      console.error('Error in entry mutation listener:', error);
    }
  });
}

// Backlog writes are announced separately: they change no entry, so the
// entry-keyed caches above have no reason to refetch for them.
const backlogMutationListeners: Array<() => void> = [];

export function onBacklogMutated(fn: () => void): () => void {
  backlogMutationListeners.push(fn);
  return () => {
    const index = backlogMutationListeners.indexOf(fn);
    if (index !== -1) {
      backlogMutationListeners.splice(index, 1);
    }
  };
}

export function notifyBacklogMutated(): void {
  backlogMutationListeners.forEach((fn) => {
    try {
      fn();
    } catch (error) {
      console.error('Error in backlog mutation listener:', error);
    }
  });
}
