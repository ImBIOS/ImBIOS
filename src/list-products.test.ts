import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fetchProducts, formatProducts, hasNewProducts, updateReadme } from "./list-products";

const mockFetch = mock<typeof fetch>();
const originalFetch = globalThis.fetch;
const token = "test-token";

const repo = (name: string, fields = {}) => ({
  name,
  owner: { login: "ImBIOS" },
  description: "A useful product",
  html_url: `https://github.com/ImBIOS/${name}`,
  homepage: "https://product.example",
  private: false,
  pushed_at: "2026-01-01T00:00:00Z",
  stargazers_count: 5,
  topics: ["tool"],
  fork: false,
  archived: false,
  ...fields,
});

describe("fetchProducts", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    globalThis.fetch = Object.assign(mockFetch, { preconnect: originalFetch.preconnect });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  test("uses explicit product topics and excludes unrelated repos", async () => {
    mockFetch.mockResolvedValue(
      Response.json([
        repo("my-app", { topics: ["app", "tool"] }),
        repo("my-tool"),
        repo("cli-only", { topics: ["cli"] }),
        repo("homepage-only", { topics: [] }),
        repo("private-cli", { private: true, topics: ["cli"] }),
        repo("forked-tool", { fork: true }),
        repo("archived-tool", { archived: true }),
        repo("ImBIOS"),
        repo("other-owner", { owner: { login: "someone-else" } }),
      ]),
    );

    const products = await fetchProducts(token);
    expect(products.map(({ name, category }) => [name, category])).toEqual([
      ["cli-only", "tool"],
      ["my-app", "app"],
      ["my-tool", "tool"],
    ]);
  });

  test("uses the repo URL for public products and only a description URL for private products", async () => {
    mockFetch.mockResolvedValue(
      Response.json([
        repo("public-tool"),
        repo("private-app", {
          private: true,
          topics: ["app"],
          description: "An app. https://app.example/path.",
        }),
        repo("private-tool", { private: true, description: null }),
      ]),
    );

    const products = await fetchProducts(token);
    expect(products.map(({ name, url }) => [name, url])).toEqual([
      ["private-app", "https://app.example/path"],
      ["private-tool", null],
      ["public-tool", "https://github.com/ImBIOS/public-tool"],
    ]);
    expect(formatProducts(products)).toContain("- private-tool\n");
  });

  test("fetches every page and sorts by stars, push date, and name", async () => {
    mockFetch
      .mockResolvedValueOnce(
        Response.json([repo("z-older"), repo("starred", { stargazers_count: 100 })], {
          headers: { Link: '<https://api.github.com/user/repos?page=2>; rel="next"' },
        }),
      )
      .mockResolvedValueOnce(
        Response.json([repo("a-older"), repo("recent", { pushed_at: "2026-02-01T00:00:00Z" })]),
      );

    const products = await fetchProducts(token);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1]?.[0]).toContain("&page=2");
    expect(mockFetch.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: `Bearer ${token}`,
    });
    expect(products.map(({ name }) => name)).toEqual(["starred", "recent", "a-older", "z-older"]);
  });

  test("fails when any page fails instead of returning incomplete products", async () => {
    mockFetch
      .mockResolvedValueOnce(
        Response.json([repo("my-tool")], {
          headers: { Link: '<https://api.github.com/user/repos?page=2>; rel="next"' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 500 }));

    await expect(fetchProducts(token)).rejects.toThrow("GitHub API error: 500");
  });
});

describe("formatProducts", () => {
  test("should format apps and tools into markdown sections", () => {
    const products = [
      {
        name: "my-app",
        description: "An application",
        url: "https://my-app.dev",
        pushedAt: 0,
        stars: 10,
        category: "app" as const,
      },
      {
        name: "my-tool",
        description: "A CLI tool",
        url: "https://github.com/ImBIOS/my-tool",
        pushedAt: 0,
        stars: 5,
        category: "tool" as const,
      },
    ];

    const result = formatProducts(products);

    expect(result).toContain("### 💻 App Products");
    expect(result).toContain("- [my-app](https://my-app.dev), An application");
    expect(result).toContain("### 🛠️ Tool Products");
    expect(result).toContain("- [my-tool](https://github.com/ImBIOS/my-tool), A CLI tool");
    expect(result).toContain("More inactive or small projects...");
  });

  test("should only include app section when no tools", () => {
    const products = [
      {
        name: "my-app",
        description: "An application",
        url: "https://my-app.dev",
        pushedAt: 0,
        stars: 10,
        category: "app" as const,
      },
    ];

    const result = formatProducts(products);

    expect(result).toContain("### 💻 App Products");
    expect(result).not.toContain("### 🛠️ Tool Products");
  });

  test("should handle empty products array", () => {
    const result = formatProducts([]);

    expect(result).toContain("More inactive or small projects...");
  });
});

describe("hasNewProducts", () => {
  test("should return true when README does not contain products", () => {
    const readme = "# My README";
    const formatted = "### 💻 App Products";

    const result = hasNewProducts(readme, formatted);

    expect(result).toBe(true);
  });

  test("should return false when README already contains products", () => {
    const readme =
      "# My README\n<!--START_SECTION:products-->\n### 💻 App Products\n<!--END_SECTION:products-->";
    const formatted = "### 💻 App Products";

    const result = hasNewProducts(readme, formatted);

    expect(result).toBe(false);
  });
});

describe("updateReadme", () => {
  test("should replace products section", () => {
    const readme =
      "# My README\n<!--START_SECTION:products-->\nold products\n<!--END_SECTION:products-->\nMore content";

    const formatted = "### 💻 App Products\n\n- [new-app](url), Costs $&";
    const result = updateReadme(readme, formatted);

    expect(result).toContain(formatted);
    expect(result).not.toContain("old products");
  });
});
