import { describe, expect, it } from "vitest";
import {
  GIST_API_URL,
  GIST_BACKUP_FILENAME,
  GistClient,
} from "./client";
import type {
  GistHttpRequest,
  GistHttpResponse,
  GistHttpTransport,
} from "./transport";

interface RecordedRequest extends GistHttpRequest {
  response: GistHttpResponse;
}

function fakeTransport(
  response: GistHttpResponse | ((request: GistHttpRequest) => GistHttpResponse),
  requests: RecordedRequest[] = [],
): GistHttpTransport {
  return {
    async request(request) {
      const resolved =
        typeof response === "function" ? response(request) : response;
      requests.push({ ...request, response: resolved });
      return resolved;
    },
  };
}

describe("GistClient.push", () => {
  it("creates a private gist when no gist id is configured", async () => {
    const requests: RecordedRequest[] = [];
    const client = new GistClient(
      fakeTransport({ status: 201, body: JSON.stringify({ id: "new-gist" }) }, requests),
    );
    const result = await client.push({
      token: "ghp_testtoken1234567890",
      content: '{"app":"stock-app"}',
    });
    expect(result).toEqual({ gistId: "new-gist", created: true });
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request.method).toBe("POST");
    expect(request.url).toBe(GIST_API_URL);
    expect(request.headers?.Authorization).toBe("Bearer ghp_testtoken1234567890");
    const body = JSON.parse(request.body ?? "") as {
      public: boolean;
      files: Record<string, { content: string }>;
    };
    expect(body.public).toBe(false);
    expect(body.files[GIST_BACKUP_FILENAME]?.content).toBe('{"app":"stock-app"}');
  });

  it("updates the existing gist with PATCH when a gist id is provided", async () => {
    const requests: RecordedRequest[] = [];
    const client = new GistClient(
      fakeTransport({ status: 200, body: JSON.stringify({ id: "existing-gist" }) }, requests),
    );
    const result = await client.push({
      token: "ghp_testtoken1234567890",
      gistId: "existing-gist",
      content: '{"app":"stock-app","v":2}',
    });
    expect(result).toEqual({ gistId: "existing-gist", created: false });
    const request = requests[0];
    expect(request.method).toBe("PATCH");
    expect(request.url).toBe(`${GIST_API_URL}/existing-gist`);
    const body = JSON.parse(request.body ?? "") as {
      files: Record<string, { content: string }>;
    };
    expect(body.files[GIST_BACKUP_FILENAME]?.content).toBe(
      '{"app":"stock-app","v":2}',
    );
  });
});

describe("GistClient.fetch", () => {
  it("reads the backup file content from the gist", async () => {
    const client = new GistClient(
      fakeTransport({
        status: 200,
        body: JSON.stringify({
          files: {
            [GIST_BACKUP_FILENAME]: {
              content: '{"app":"stock-app"}',
              truncated: false,
            },
          },
        }),
      }),
    );
    const content = await client.fetch({
      token: "ghp_testtoken1234567890",
      gistId: "gist-1",
    });
    expect(content).toBe('{"app":"stock-app"}');
  });

  it("follows raw_url when the file content is truncated", async () => {
    const requests: RecordedRequest[] = [];
    const transport = fakeTransport((request) => {
      if (request.url.includes("api.github.com")) {
        return {
          status: 200,
          body: JSON.stringify({
            files: {
              [GIST_BACKUP_FILENAME]: {
                content: "",
                truncated: true,
                raw_url: "https://gist.githubusercontent.com/raw/backup.json",
              },
            },
          }),
        };
      }
      return { status: 200, body: '{"app":"stock-app","full":true}' };
    }, requests);
    const client = new GistClient(transport);
    const content = await client.fetch({
      token: "ghp_testtoken1234567890",
      gistId: "gist-1",
    });
    expect(content).toBe('{"app":"stock-app","full":true}');
    expect(requests).toHaveLength(2);
    expect(requests[1].url).toBe(
      "https://gist.githubusercontent.com/raw/backup.json",
    );
    expect(requests[1].headers?.Authorization).toBeUndefined();
  });

  it("refuses to follow a raw_url on an untrusted host", async () => {
    const requests: RecordedRequest[] = [];
    const transport = fakeTransport(
      (request) =>
        request.url.includes("api.github.com")
          ? {
              status: 200,
              body: JSON.stringify({
                files: {
                  [GIST_BACKUP_FILENAME]: {
                    content: "",
                    truncated: true,
                    raw_url: "https://evil.example/backup.json",
                  },
                },
              }),
            }
          : { status: 200, body: "stolen" },
      requests,
    );
    const client = new GistClient(transport);
    await expect(
      client.fetch({ token: "ghp_testtoken1234567890", gistId: "gist-1" }),
    ).rejects.toThrow("不受信任");
    expect(requests).toHaveLength(1);
  });

  it("fails clearly when the backup file is missing", async () => {
    const client = new GistClient(
      fakeTransport({
        status: 200,
        body: JSON.stringify({ files: { "other.json": { content: "{}" } } }),
      }),
    );
    await expect(
      client.fetch({ token: "ghp_testtoken1234567890", gistId: "gist-1" }),
    ).rejects.toThrow(GIST_BACKUP_FILENAME);
  });
});

describe("GistClient errors", () => {
  const token = "ghp_supersecrettoken1234567890";

  it("maps auth and permission failures to readable messages", async () => {
    for (const [status, expected] of [
      [401, /认证失败/],
      [403, /拒绝访问/],
      [404, /不存在/],
    ] as const) {
      const client = new GistClient(
        fakeTransport({ status, body: '{"message":"failure"}' }),
      );
      await expect(
        client.push({ token, content: "{}" }),
      ).rejects.toThrow(expected);
    }
  });

  it("never includes the token in API error messages", async () => {
    const client = new GistClient(
      fakeTransport({
        status: 422,
        body: JSON.stringify({ message: `bad request for ${token}` }),
      }),
    );
    let message = "";
    try {
      await client.push({ token, content: "{}" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("HTTP 422");
    expect(message).not.toContain(token);
    expect(message).toContain("***");
  });

  it("sanitizes transport errors that echo the token", async () => {
    const transport: GistHttpTransport = {
      async request() {
        throw new Error(`network failed with token ${token}`);
      },
    };
    const client = new GistClient(transport);
    let message = "";
    try {
      await client.push({ token, content: "{}" });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("network failed");
    expect(message).not.toContain(token);
  });

  it("rejects empty tokens before making a request", async () => {
    const transport = fakeTransport({ status: 200, body: "{}" });
    const client = new GistClient(transport);
    await expect(client.push({ token: "  ", content: "{}" })).rejects.toThrow(
      "PAT",
    );
    await expect(
      client.fetch({ token: "  ", gistId: "gist-1" }),
    ).rejects.toThrow("PAT");
    await expect(
      client.fetch({ token, gistId: "  " }),
    ).rejects.toThrow("Gist ID");
  });

  it("rejects malformed API responses", async () => {
    const client = new GistClient(
      fakeTransport({ status: 201, body: "not json" }),
    );
    await expect(client.push({ token, content: "{}" })).rejects.toThrow(
      "格式异常",
    );
  });
});
