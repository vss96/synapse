#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { printablePath } from "./model/printable-path.js";
import { waitsSettled } from "./questions.js";
import { tools } from "./tools.js";
import { VERSION } from "./version.js";

const AGENT_WORKFLOW_INSTRUCTIONS = `You have access to the Synapse MCP server for live mindmap tracking of your coding plan, touched files, and your mental model / High-Level Design (HLD) of the codebase.
Whenever you work on a multi-step coding task or explore a codebase:
1. PLAN: Start by calling \`create_mindmap\` with \`title\`, \`workspacePath\` (the project root), and \`initialPlan\` (your planned steps, with the first step set to \`status: "in_progress"\` and remaining steps set to \`status: "planned"\`).
2. MAP CODE MENTAL MODEL (HLD): Use \`map_architecture\` (and \`link_nodes\`) to visually map how you understand the code—create \`component\`, \`data_flow\`, \`hypothesis\`, \`decision\`, and \`risk\` nodes and connect them with labeled flow links (e.g., "calls", "streams SSE to", "mutates", "depends on").
3. TRACK CODE: As you inspect or edit files, call \`log_file_touch\` with \`path\`, \`action\` ("read", "create", "modify", "delete", "rename" + \`previousPath\`), optional \`lines\` (e.g. "20-85"), a brief \`summary\`, and \`changes\` describing each symbol-level edit: \`{ kind: "add" | "modify" | "fix" | "refactor" | "rename" | "remove" | "test", symbol, previousSymbol?, detail? }\` — e.g. a bug fix might log \`fix validateToken\`, \`add isExpired\`, \`rename checkAuth → requireAuth\`, \`test "rejects expired tokens"\`.
4. UPDATE PROGRESS: When finishing a step and moving to the next, call \`update_plan_status\` with \`nodeId\`, \`status: "completed"\`, and \`nextNodeId\` set to the next step's ID.
5. ASK WHEN BLOCKED: If you can't continue without an answer only the user can give, call \`wait_for_answer\` with the task's \`nodeId\` and your \`question\`; they answer in the Synapse viewer. Call it again while it says there's no answer yet, and after about 30 minutes in total end your turn and tell them in chat what you're waiting for. Don't use it for anything you can decide or find out yourself.
6. HAND OFF: Once every step is completed, call \`write_handoff\` with the \`outcome\`, what the user has \`toSettle\` before merging (failing, skipped or unrun tests, unfinished work, problems you found and left), the \`choices\` you made without asking that they might have made differently, and the files to \`readFirst\`. Be candid: the finished session opens on it, and an empty list reads as nothing left to do.`;

const server = new McpServer({ name: "synapse", version: VERSION }, { instructions: AGENT_WORKFLOW_INSTRUCTIONS });

for (const tool of tools) {
  server.registerTool(tool.name, { description: tool.description, inputSchema: tool.inputSchema }, (args, extra) => {
    const progressToken = extra._meta?.progressToken;
    return tool.handler(args, {
      signal: extra.signal,
      client: server.server.getClientVersion()?.name,
      progress:
        progressToken === undefined
          ? undefined
          : (seconds, total) =>
              void extra
                .sendNotification({ method: "notifications/progress", params: { progressToken, progress: seconds, total, message: "Waiting for the user's answer" } })
                .catch(() => {}),
    });
  });
}

server.registerPrompt(
  "track-coding-plan",
  {
    description: "Instruct the agent to create and continuously update a live Synapse mindmap tracking the plan and every file touched.",
    argsSchema: {
      task: z.string().optional().describe("The coding task or goal to plan and track"),
      workspacePath: z.string().optional().describe("Absolute path to the workspace repository"),
    },
  },
  ({ task, workspacePath }) => ({
    description: "Live coding plan & file tracking workflow using Synapse",
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `${AGENT_WORKFLOW_INSTRUCTIONS}\n\nPlease apply this workflow to: ${task || "the current task"}${workspacePath ? `\nWorkspace path: ${printablePath(workspacePath)}` : ""}`,
        },
      },
    ],
  }),
);

/** Closing aborts the calls under way, so a wait tells the viewer that nobody is waiting any more. */
async function stop(): Promise<void> {
  await server.close();
  await waitsSettled();
}

async function main() {
  await server.connect(new StdioServerTransport());
  // The stdio transport doesn't notice its client going away.
  process.stdin.once("end", () => void stop());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      setTimeout(() => process.exit(0), 2000).unref();
      void stop().finally(() => process.exit(0));
    });
  }
  console.error("[synapse] MCP server ready on stdio");
}

main().catch((err) => {
  console.error("[synapse] Fatal:", err);
  process.exit(1);
});
