// Tells which leftover test databases belong to a run that is gone.

// The pid in a name like hq-e2e-<pid>-<timestamp>, or null for any other name.
export function ownerPid(name: string) {
  const m = /^hq-e2e-(\d+)-\d+$/.exec(name);
  return m ? Number(m[1]) : null;
}

// Signal 0 only checks that the process exists. EPERM means it exists but
// belongs to another user, so it is still running.
export function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

// Names of the containers whose run has ended. Names that don't match the
// pattern are never returned, so other containers are left alone.
export function staleNames(names: string[], alive = isAlive) {
  return names.filter((n) => {
    const pid = ownerPid(n);
    return pid !== null && !alive(pid);
  });
}
