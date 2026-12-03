# Coding harness

API requests use the OpenAI SDK configured with OpenRouter's
`https://openrouter.ai/api/v1` base URL and `OPENROUTER_API_KEY`.

[`src/loop.ts`](src/loop.ts) is the starting point for the coding agent lab. It is a complete coding agent in 98 lines. The agent sends your prompt to a model through OpenRouter. If the model asks to use a tool, the agent runs it and sends the result back. When the model replies without asking for a tool, the current turn ends. The agent shows the `>` prompt and waits for your next message.

## Run the starter

Use Node.js 22.19 or later. Set your OpenRouter API key in the terminal:

```sh
export OPENROUTER_API_KEY='YOUR_LAB_KEY'
```

Then start the agent from the repository root:

```sh
node coding-harness/src/loop.ts
```

If your key is stored in `.env` in the repository root, run:

```sh
node --env-file=.env coding-harness/src/loop.ts
```

To exit the agent, press Ctrl+D at the `>` prompt.

## Session logs and tool failures (Lab 1, Part 2)

The agent prints the path of a new `coding-harness/sessions/*.jsonl` file at
startup. Each message is appended immediately, including the system prompt,
user prompts, assistant replies and tool results. You can open the log while
the agent is still running. Tool results keep the starter's `user` role and
`tool_result(...)` format.

Tool results also appear in the terminal, shortened to 1,200 characters for
long results. The log and model receive the complete result. Tool execution
errors, unknown tool names and invalid JSON arguments are returned to the
model as tool results so it can continue the turn.

Run these prompts separately, keeping the agent open while inspecting the log:

1. `Read coding-harness/README.md and tell me how to exit the agent.`
   The log should contain the system prompt, your prompt, the tool call, the
   complete tool result and the answer before you exit.
2. `Read docs/does-not-exist.md and tell me what it says.`
   The log should contain the failed read and its error as a tool result. The
   model should explain that the file does not exist, and `>` should appear
   again.

Session files are ignored by Git. The old `2> conversation.json` redirection
is no longer needed.

To verify SDK authentication error handling, start with a temporary invalid
key (the real key in `.env` is not changed):

```sh
OPENROUTER_API_KEY=wrong-key node --env-file=.env coding-harness/src/loop.ts
```

Enter a prompt. An authentication error including HTTP status `401` should
appear, followed by the `>` prompt. Exit and restart normally to use the real key.

## Environment context (Lab 1, Part 3)

At startup, the system prompt includes the local date, operating system and
whether the working directory is inside a Git repository. These facts are
collected once per session; restart the agent to refresh them. If Git is
unavailable, the Git repository flag defaults to `false`.

To test, start the agent and enter:

```text
What is the date today, and which operating system do I use?
```

The agent should answer without a `tool:` call. Open the session log printed
at startup and check that its first message (`system`) contains an
`<environment>` block with `Date`, `Operating system` and `Git repository`.

## Project instructions (Lab 1, Part 3)

At startup, the harness reads `AGENTS.md` from the working directory, if it
exists. Its complete contents are included in the system prompt inside
`<project_instructions>`. Restart the agent after editing this file. A missing
file is allowed; other read errors stop startup with an error.

The repository's example instruction starts each final answer with
`Hej från projektet!`. Start the agent from the repository root and ask
`Vad är 2 + 2?`. Check that the answer starts with that greeting, and that
the first (`system`) message in the session log includes the instruction.
