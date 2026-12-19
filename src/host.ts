import type { Writer } from "./retakes.ts";
import type { Route } from "./web.ts";
export type Exec = { agent?: { id: string }; signal: AbortSignal; callId: string; rootCallId: string };
export type Outcome = { status: "completed" | "failed" | "killed"; detail: string; result?: string };
export type Context = {
  fs: { lstat(path: string): Promise<{ type: string } | null> };
  tools: {
    get(
      name: string,
      agent?: Exec["agent"],
    ): { execute: (args: unknown, exec: Exec) => Promise<string> } | undefined;
    register(tool: {
      name: string;
      description: string;
      parameters: object;
      output: object;
      execute(args: unknown, exec: Exec): Promise<string>;
    }): void;
  };
  jobs: {
    start(job: {
      kind: string;
      label: string;
      owner: string;
      toolCall: { callId: string; rootCallId: string };
      run(handle: { updateProgress(s: string): void }): { cancel(): void; done: Promise<Outcome> };
    }): string;
  };
  inject(
    keys: string[],
    setup: (
      scope: Context & {
        llm: { stream: Writer["stream"] };
        agentDefaultModel: { currentSelection: Writer["target"] };
        webServer: { register(route: Route): () => void };
      },
    ) => void,
  ): void;
  effect(fn: () => () => void): void;
};
