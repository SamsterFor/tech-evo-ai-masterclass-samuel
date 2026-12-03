import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));

for (const scenario of [
  { name: "trace", call: 'tool: read({"path":"coding-harness/README.md"})', expected: "# Coding harness" },
  { name: "missing file", call: 'tool: read({"path":"docs/does-not-exist.md"})', expected: "ENOENT" },
  { name: "unknown tool", call: 'tool: missing_tool({})', expected: "Unknown tool: missing_tool" },
  { name: "invalid JSON", call: 'tool: read({"path":})', expected: "Error:" },
]) {
  test(scenario.name, { timeout: 10000 }, async () => {
    // Replace only the API; run the real loop, file tool and session logger.
    const mock = `
      import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      let count = 0;
      globalThis.fetch = async (_url, options) => {
        const { messages } = JSON.parse(options.body);
        count++;
        let content;
        if (count === 1) content = ${JSON.stringify(scenario.call)};
        else if (count === 2) {
          assert.equal(messages.length, 4);
          assert.equal(messages.at(-1).role, 'user');
          assert.ok(messages.at(-1).content.includes(${JSON.stringify(scenario.expected)}));
          ${scenario.name === "trace" ? `assert.equal(messages.at(-1).content, 'tool_result(' + JSON.stringify(readFileSync('coding-harness/README.md', 'utf8')) + ')');` : ""}
          content = 'Turn finished';
        } else content = 'Still running';
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
          headers: { 'Content-Type': 'application/json' },
        });
      };
    `;
    const child = spawn(process.execPath, [
      "--import", `data:text/javascript,${encodeURIComponent(mock)}`,
      "coding-harness/src/loop.ts",
    ], {
      cwd: root,
      env: { ...process.env, OPENROUTER_API_KEY: "test-key" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    const exited = once(child, "exit");
    let logPath;
    async function waitFor(text) {
      const deadline = Date.now() + 5000;
      while (!stdout.includes(text)) {
        assert.equal(child.exitCode, null, stderr);
        assert.ok(Date.now() < deadline, `Missing ${text}: ${stdout}\n${stderr}`);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }
    try {
      child.stdin.write("First prompt\n");
      await waitFor("Turn finished\n> ");
      logPath = stdout.match(/Session log: (.+)\n/)[1];
      // Read before exit: all five messages must already be on disk.
      const messages = (await readFile(logPath, "utf8")).trim().split("\n").map(JSON.parse);
      assert.deepEqual(messages.map(message => message.role), ["system", "user", "assistant", "user", "assistant"]);
      assert.equal(messages[2].content, scenario.call);
      assert.ok(messages[3].content.includes(scenario.expected));
      assert.ok(stdout.includes(scenario.expected));
      if (scenario.name === "trace") {
        assert.ok(stdout.includes("förkortat"));
        assert.ok(messages[3].content.length > 1200);
      }
      child.stdin.write("Another prompt\n");
      await waitFor("Still running\n> ");
      child.stdin.end();
      const [code] = await exited;
      assert.equal(code, 0, stderr);
      assert.equal(stderr, "");
    } finally {
      if (child.exitCode === null) child.kill();
      if (logPath) await unlink(logPath);
    }
  });
}
