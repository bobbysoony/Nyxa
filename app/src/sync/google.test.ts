import { describe, expect, it, vi } from "vitest";
import { fetch } from "@tauri-apps/plugin-http";
import { accessToken } from "./google";
import { setAccount } from "./googleAccount";
import { makeChallenge, randomText } from "./googlePc";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

describe("Google sign-in", () => {
  it("scrambles the verifier the way Google expects", async () => {
    // the answer was worked out separately with Python, so a slip in linkSafe would show up here
    expect(await makeChallenge("dBjftJeZ4CVP-mJ92IgXo3QxLKrAxNNc4xj8Fl3tc4o")).toBe("zo_GBtSzxpEQ4gnyy4h6VdBDeUvRb6SeDAiw4PI0azw");
  });

  it("makes random text that's safe in a link and long enough for Google", () => {
    const text = randomText();
    expect(text).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomText()).not.toBe(text);
  });

  it("doesn't hand out a pass if you switched account while Google was answering", async () => {
    const account = (email: string) => ({ name: "Reader", email, accessToken: "", refreshToken: "long", expiresAt: 0 });
    const other = account("new@gmail.com");
    const answer = () => new Response(JSON.stringify({ access_token: "short", expires_in: 3600 }));

    setAccount(account("old@gmail.com"));
    vi.mocked(fetch).mockImplementationOnce(async () => {
      setAccount(other);
      return answer();
    });
    await expect(accessToken()).rejects.toThrow("Sign in first.");
    expect(other.accessToken).toBe("");

    vi.mocked(fetch).mockResolvedValueOnce(answer());
    expect(await accessToken()).toBe("short");
  });
});
