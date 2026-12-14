import assert from "node:assert/strict";
import { test } from "node:test";
import { isSecretPath } from "../src/lib/session";

test("routes that reveal a stored secret are recognised", () => {
  for (const path of ["/api/admin/projects/abc/secret", "/api/admin/ai-keys/abc/secret", "/api/admin/ai-keys/abc/secre%74"]) {
    assert.equal(isSecretPath(path), true, path);
  }
  for (const path of ["/api/admin/projects/abc", "/api/admin/projects/abc/classifier", "/api/admin/projects/abc/classifier/usage", "/api/admin/projects/abc/labels", "/api/admin/ai-keys", "/api/admin/ai-keys/abc/balance"]) {
    assert.equal(isSecretPath(path), false, path);
  }
});
