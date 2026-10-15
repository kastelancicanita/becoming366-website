import { describe, expect, it } from "vitest";
import { isCronSchedulerEnvironment } from "../src/lib/cron-scheduler-env";

describe("cron scheduler environment guard", () => {
  it("allows staging and production", () => {
    expect(isCronSchedulerEnvironment({ VAULT_ENV: "staging" })).toBe(true);
    expect(isCronSchedulerEnvironment({ VAULT_ENV: "production" })).toBe(true);
  });

  it("blocks development and unknown envs", () => {
    expect(isCronSchedulerEnvironment({ VAULT_ENV: "development" })).toBe(false);
    expect(isCronSchedulerEnvironment({})).toBe(false);
  });
});
