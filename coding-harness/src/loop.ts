import { exec, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { platform } from "node:os";

interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

async function sendMessages(conversation: Message[]) {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${process.env["OPENROUTER_API_KEY"]!}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "deepseek/deepseek-v4-flash",
      max_tokens: 4000,
      messages: conversation,
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`OpenRouter HTTP ${response.status}: ${data.error?.message ?? response.statusText}`);
  }
  return data.choices[0].message.content;
}

const tools: Record<string, (input: any) => Promise<string>> = {
  read: ({ path }) => readFile(path, "utf8"),
  write: async ({ path, content }) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, "utf8");
    return `write: wrote ${content.length} bytes to ${path}`;
  },
  edit: async ({ path, oldText, newText }) => {
    const content = await readFile(path, "utf8");
    await writeFile(path, content.replace(oldText, newText), "utf8");
    return `edit: updated ${path}`;
  },
  bash: ({ command }) => new Promise((resolve) => {
    exec(command, (_error, stdout, stderr) => {
      resolve(`${stdout}${stderr}`.trim() || "(no output)");
    });
  }),
};

function extractToolCall(text: string): (() => Promise<string>) | null {
  for (const line of text.split("\n")) {
    const match = line.trim().match(/^tool:\s*(\w+)\((.*)\)$/);
    if (!match) continue;
    return async () => {
      try {
        const name = match[1]!;
        if (!Object.hasOwn(tools, name)) {
          throw new Error(`Unknown tool: ${name}`);
        }
        const input = JSON.parse(match[2]!);
        return `tool_result(${JSON.stringify(await tools[name]!(input))})`;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return `tool_result(${JSON.stringify(`Error: ${message}`)})`;
      }
    };
  }
  return null;
}

const today = new Date().toLocaleDateString("sv-SE");
const operatingSystem = platform() === "darwin" ? "macOS" : platform();
let isGitRepository = false;

try {
  isGitRepository = execFileSync("git", ["rev-parse", "--is-inside-work-tree"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim() === "true";
} catch {
  // Git is unavailable or the working directory is outside a Git repository.
}

let projectInstructions = "";
try {
  projectInstructions = await readFile(resolve(process.cwd(), "AGENTS.md"), "utf8");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
    throw error;
  }
}

const systemPrompt = `You are a coding assistant operating inside a coding agent harness. Help users inspect files, run commands, and modify code. Always write your final answer in Swedish, even when the user asks in English.
Use the environment facts below to answer questions about the date, operating system and Git status without a tool call. These facts were collected when the session started.
<tools>
- read: Read a file's contents. Arguments: { "path": string }.
- write: Create or overwrite a file. Arguments: { "path": string, "content": string }.
- edit: Replace exact text in a file. oldText must appear exactly once. Arguments: { "path": string, "oldText": string, "newText": string }.
- bash: Run a shell command. Arguments: { "command": string, "timeout"?: number (ms) }.

When you want to use a tool, reply with exactly one line in the format:
tool: NAME({"arg": "value"})
Use compact single-line JSON with double quotes. After you receive a tool_result(...) message, continue the task. If no tool is needed, just respond normally with your answer.
</tools>

<cwd>
${process.cwd().replace(/\\/g, "/")}
</cwd>

<environment>
Date: ${today}
Operating system: ${operatingSystem}
Git repository: ${isGitRepository}
</environment>
${projectInstructions ? `
<project_instructions>
${projectInstructions}
</project_instructions>
` : ""}
`;

const sessionsDirectory = new URL("../sessions/", import.meta.url);
mkdirSync(sessionsDirectory, { recursive: true });
const sessionLog = new URL(`${Date.now()}-${randomUUID()}.jsonl`, sessionsDirectory);
console.log(`Session log: ${sessionLog.pathname}`);

const conversation: Message[] = [];

function addMessage(message: Message): void {
  appendFileSync(sessionLog, JSON.stringify(message) + "\n", "utf8");
  conversation.push(message);
}

addMessage({ role: "system", content: systemPrompt });

async function runLoop(prompt: string): Promise<void> {
  addMessage({ role: "user", content: prompt });
  while (true) {
    const reply = await sendMessages(conversation);
    addMessage({ role: "assistant", content: reply });
    console.log(reply);

    const toolCall = extractToolCall(reply);
    if (toolCall === null) break;

    const output = await toolCall();
    addMessage({ role: "user", content: output });
    const terminalLimit = 1200;
    console.log(output.length > terminalLimit
      ? `${output.slice(0, terminalLimit)}\n… [förkortat; hela resultatet finns i sessionsloggen]`
      : output);
  }
}

process.stdin.setEncoding("utf8");
process.stdout.write("> ");
for await (const chunk of process.stdin as AsyncIterable<string>) {
  const prompt = chunk.trim();
  if (prompt) {
    try {
      await runLoop(prompt);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
    }
  }
  process.stdout.write("> ");
}
