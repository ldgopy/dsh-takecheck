// Seed a completed plan in the disposable test profile. The published plugin
// resolves it through its own dramaStatus worker, without any rendering calls.
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import assert from "node:assert/strict";
export function seed(root, installed) {
  const home = join(root, "Short Drama");
  assert.equal(home, process.env.DRAMA_HOME);
  const instance = "drama" + "a".repeat(16),
    planId = "l" + "a".repeat(24);
  const output = join(home, "output", instance, "coffeeV1"),
    dir = join(home, "data", instance);
  for (const path of [output, dir]) mkdirSync(path, { recursive: true });
  copyFileSync(join(installed, "examples", "take-a.mp4"), join(output, "final.mp4"));
  writeFileSync(join(output, "plan.json"), JSON.stringify({ shots: [{ id: "shot1" }, { id: "shot2" }] }));
  writeFileSync(
    join(output, "export.json"),
    JSON.stringify({
      segments: [
        { shot: "shot1", at: 0, frames: 96 },
        { shot: "shot2", at: 4, frames: 96 },
      ],
    }),
  );
  const db = new DatabaseSync(join(dir, "jobs.sqlite"));
  try {
    db.exec(
      "create table dramaPlans(id text primary key, state text);create table jobs(id integer primary key,plan text,keys text,state text);",
    );
    db.prepare("insert into jobs values(1,?,?,?)").run(
      JSON.stringify({ name: "coffee", shots: [] }),
      "[]",
      "ready",
    );
    const script = {
      title: "Coffee",
      style: "natural",
      cast: [],
      episodes: [{ number: 1, title: "Example", shots: [{ visual: "Cup", seconds: 8 }] }],
    };
    db.prepare("insert into dramaPlans values(?,?)").run(
      planId,
      JSON.stringify({ script, refs: [], episodes: { 1: { exportJob: 1, video: true, takes: [] } } }),
    );
  } finally {
    db.close();
  }
  return planId;
}
