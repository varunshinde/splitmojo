// Playwright webServer launcher: builds the app and starts the
// production server on port 3100 against the TEST database only.
// The database guard lives in ./test-db.cjs — if the resolved URL is
// not splitmojo_test this script throws before anything is built.
const { spawn, spawnSync } = require("child_process");
const path = require("path");
const { buildServerEnv } = require("./test-db.cjs");

const repoRoot = path.resolve(__dirname, "..");
const env = buildServerEnv(repoRoot);

const build = spawnSync("npm", ["run", "build"], {
  cwd: repoRoot,
  env,
  stdio: "inherit",
});
if (build.status !== 0) {
  console.error("e2e server: production build failed");
  process.exit(build.status ?? 1);
}

const child = spawn("npx", ["next", "start", "-p", "3100"], {
  cwd: repoRoot,
  env,
  stdio: "inherit",
});

const stop = () => {
  try {
    child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
};
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});
process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
child.on("exit", (code) => process.exit(code ?? 0));
