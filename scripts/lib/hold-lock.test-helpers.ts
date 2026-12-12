import { type ChildProcess, spawn } from "node:child_process";

/**
 * Holds flock file `lock` from an unrelated process and resolves once it IS held: the holder prints a line from inside
 * the lock. Never poll with `flock -n <lock> true` instead — that probe takes the lock for an instant, and a holder
 * starting in that instant loses it. A lock already held elsewhere rejects at once.
 * `body` is the bash run under the lock ($0 = the lock path); the lock ends with it, or when the caller kills the
 * returned child (`-F`: that child is the lock's own holder, not a parent whose orphan would keep it).
 * A command that `body` forks keeps the lock until it exits, so `exec` a long one.
 */
export function holdLock(lock: string, body = "exec sleep 60"): Promise<ChildProcess> {
  const child = spawn("flock", ["-F", "-n", lock, "bash", "-c", `echo held; ${body}`, lock], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((resolve, reject) => {
    child.stdout.once("data", () => resolve(child));
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`holdLock: ${lock} not taken (flock exit ${code})`)));
  });
}
