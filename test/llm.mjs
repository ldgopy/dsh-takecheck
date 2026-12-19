// Only the isolated profile calls this local OpenAI-compatible test endpoint.
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
export async function fixture(dir) {
  const model = "takecheck-fixture",
    provider = "takecheck-test";
  const calls = [];
  const server = createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    let body = "";
    for await (const part of req) body += part;
    calls.push(body);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const choice of [
      { index: 0, delta: { role: "assistant", content: "复核镜头，保留 9.9 元。" }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: "stop" },
    ])
      res.write(
        "data: " +
          JSON.stringify({
            id: "chatcmpl-test",
            object: "chat.completion.chunk",
            created: 1,
            model,
            choices: [choice],
          }) +
          "\n\n",
      );
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  server.unref();
  const service = {
    api: "openai-completions",
    apiKeyEnv: "TAKECHECK_FIXTURE_KEY",
    baseURL: "http://127.0.0.1:" + server.address().port + "/v1",
    models: [{ id: model }],
  };
  process.env.TAKECHECK_FIXTURE_KEY = "local-test";
  writeFileSync(
    join(dir, "cordis.patch.yml"),
    JSON.stringify([
      { id: "llm-pi-ai", config: { providers: { [provider]: service } } },
      { id: "agent-default-model", config: { provider, model } },
    ]),
  );
  return async (ctx, call) => {
    const selected = ctx.agentDefaultModel.currentSelection();
    assert.equal(selected.provider, provider);
    assert.equal(selected.model, model);
    assert.equal(calls.length, 0);
    const result = await call("takecheckRetakes", { indices: [1], ai: true });
    assert.equal(result.mode, "ai");
    assert.match(result.text, /复核镜头/);
    assert.match(calls[0], /9\.9/);
    assert.doesNotMatch(calls[0], /take-a\.mp4/);
    console.log("PASS Harness LLM · local SSE fixture / text only / retakes");
  };
}
