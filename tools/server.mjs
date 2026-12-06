// Starts Setpiece as a judge would run it (the installDist launcher), on a port of its own, for the test and the recording.
import { spawn, execSync } from "node:child_process";

export async function startServer(port, env = {}) {
  const win = process.platform === "win32";
  const proc = spawn(win ? "cmd" : "sh", win ? ["/c", "build\\install\\setpiece\\bin\\setpiece.bat"] : ["build/install/setpiece/bin/setpiece"],
    { env: { ...process.env, SETPIECE_PORT: String(port), SETPIECE_NO_BROWSER: "1", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const server = { base: `http://127.0.0.1:${port}/`, log: "" };
  proc.stdout.on("data", d => { server.log += d; });
  proc.stderr.on("data", d => { server.log += d; });
  server.stop = () => {
    if (win) { try { execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: "ignore" }); } catch { } }
    else proc.kill();
  };
  server.up = false;
  for (let i = 0; i < 120 && !server.up; i++) {
    try { server.up = (await fetch(server.base)).ok; } catch { }
    if (!server.up) await new Promise(r => setTimeout(r, 250));
  }
  return server;
}
