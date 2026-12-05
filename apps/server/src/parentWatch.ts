/**
 * True while a process with this id exists. Signal 0 checks without touching it (works on Windows too).
 * EPERM means it exists but belongs to someone else: still alive.
 */
export function processAlive(pid: number, kill: (pid: number, signal: 0) => void = (p, s) => process.kill(p, s)): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
