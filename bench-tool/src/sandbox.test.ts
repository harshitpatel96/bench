import { describe, expect, test } from "bun:test";
import { ompListsModel } from "./sandbox";

const listing = JSON.stringify({
  models: [
    { provider: "kiro", id: "grok-4.7", selector: "kiro/grok-4.7" },
    { provider: "devdesk-gpu", id: "qwen4-35b-a3b" },
  ],
});

describe("ompListsModel", () => {
  test("a provider/id model must match a selector exactly", () => {
    expect(ompListsModel(listing, "kiro/grok-4.7")).toBe(true);
    expect(ompListsModel(listing, "devdesk-gpu/qwen4-35b-a3b")).toBe(true);
    expect(ompListsModel(listing, "kiro/grok-4")).toBe(false);
    expect(ompListsModel(listing, "amazon-bedrock/grok-4.7")).toBe(false);
  });

  test("a bare pattern matches any selector that contains it, ignoring case", () => {
    expect(ompListsModel(listing, "GROK")).toBe(true);
    expect(ompListsModel(listing, "opus")).toBe(false);
  });

  test("output that is not a models listing lists nothing", () => {
    expect(ompListsModel("Model not found", "kiro/grok-4.7")).toBe(false);
    expect(ompListsModel('{"models": "x"}', "kiro/grok-4.7")).toBe(false);
  });
});
