import { expect, it } from "vitest";
import { readAccount, saveAccount, accountStatus } from "../../../src/utils/account.js";
import { Hono } from "hono";
import { registerAccountRoutes } from "../../../src/tracker/dashboard/hono/routes/account.js";
import type { DashboardHonoDeps } from "../../../src/tracker/dashboard/hono/context.js";

it("preserves a password only on the same account, and never sends it back", async () => {
  let record: string | null = null;
  const vault = {
    getPassword: () => record,
    setPassword: (value: string) => { record = value; },
    deletePassword: () => { record = null; return true; },
  };
  const app = new Hono();
  registerAccountRoutes(app, { accessPolicy: {} } as DashboardHonoDeps, () => vault);
  const request = (action: string, ip = "127.0.0.1") => app.request("/api/account", {
    method: "POST", headers: {"content-type":"application/json","x-hr-auto-remote-address":ip},
    body: JSON.stringify({action,account:{username:"sample",password:"mock-only",autofill:true}}),
  });
  expect((await request("save","192.0.2.1")).status).toBe(403);
  expect(record).toBeNull();
  const remote = await app.request("/api/account", {
    method:"POST", headers:{"content-type":"application/json","x-hr-auto-remote-address":"127.0.0.1"},
    body:JSON.stringify({action:"status"}),
  }, {incoming:{socket:{remoteAddress:"192.0.2.1"}}});
  expect(remote.status).toBe(403);
  expect(await (await request("save")).json()).toEqual({username:"sample",configured:true,source:"windows",autofill:true});
  saveAccount(vault,{username:"sample",password:"",autofill:false});
  expect(readAccount(vault)?.password).toBe("mock-only");
  expect(accountStatus(readAccount(vault),{}).autofill).toBe(false);
  expect(() => saveAccount(vault,{username:"someone",password:"",autofill:true})).toThrow();
  expect(await (await request("status")).text()).not.toContain("mock-only");
  await request("remove");
  expect(record).toBeNull();
});
