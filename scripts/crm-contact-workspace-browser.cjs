// Explicit acceptance runner. Generated bundles are ignored; product auth is untouched.
const fs = require("node:fs"), path = require("node:path"), { spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const esbuild = require("../artifacts/mockup-sandbox/node_modules/esbuild");
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Acceptance cannot run in production");
  process.env.CRM_REHEARSAL_PROFILE = "staging";
  const output = path.join(root, "generated-artifacts/contact-workspace-browser");
  fs.mkdirSync(output, { recursive: true });
  const shim = path.join(root, "portal/tests/contact-workspace-browser/navigation.tsx");
  await esbuild.build({ entryPoints: [path.join(root, "portal/tests/contact-workspace-browser/client.tsx")], outfile: path.join(output, "client.js"),
    bundle: true, platform: "browser", jsx: "automatic", alias: { "@": path.join(root, "portal"), "next/navigation": shim, "next/link": shim },
    define: { "process.env.NODE_ENV": '"development"' }, logLevel: "warning" });
  await esbuild.build({ entryPoints: [path.join(root, "portal/tests/contact-workspace-browser/server.ts")], outfile: path.join(output, "server.cjs"),
    bundle: true, platform: "node", format: "cjs", packages: "external", logLevel: "warning" });
  fs.writeFileSync(path.join(output, "index.html"), '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/client.css"></head><body style="margin:0"><div id="root"></div><script src="/client.js"></script></body></html>');
  const run = spawn(process.execPath, [path.join(output, "server.cjs")], { stdio: "inherit", env: process.env });
  const forward = signal => run.kill(signal);
  process.on("SIGTERM", forward); process.on("SIGINT", forward);
  run.on("error", error => { console.error(error.message); process.exitCode = 1; });
  run.on("exit", (code, signal) => {
    process.removeListener("SIGTERM", forward); process.removeListener("SIGINT", forward);
    process.exitCode = code ?? (signal ? 0 : 1);
  });
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
