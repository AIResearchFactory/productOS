const manifestLocks = new Map();

export async function withManifestLock(projectId, fn) {
  const prev = manifestLocks.get(projectId) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => {
    release = resolve;
  });
  const chain = prev.then(() => next, () => next);
  manifestLocks.set(projectId, chain);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (manifestLocks.get(projectId) === chain) {
      manifestLocks.delete(projectId);
    }
  }
}
