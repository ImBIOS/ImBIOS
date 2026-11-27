import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface GitHubRepo {
  name: string;
  description: string | null;
  html_url: string;
  private: boolean;
  owner: { login: string };
  pushed_at: string | null;
  stargazers_count: number;
  topics: string[];
  fork: boolean;
  archived: boolean;
}

interface Product {
  name: string;
  description: string;
  url: string | null;
  pushedAt: number;
  stars: number;
  category: "app" | "tool";
}

const PRODUCTS_REGEX =
  /(?<=<!--START_SECTION:products-->\n)[\s\S]*(?=\n<!--END_SECTION:products-->)/;

const GITHUB_USERNAME = "ImBIOS";
const GITHUB_API_URL =
  "https://api.github.com/user/repos?affiliation=owner&per_page=100&sort=full_name";

// Repos to exclude from the products list
const EXCLUDED_REPOS = new Set([
  "ImBIOS",
  "ImBIOS-private",
  "notes",
  "blog-imbios-dev",
  "www-imbios-dev",
  "environment",
]);

const categorizeRepo = (repo: GitHubRepo): Product["category"] | null => {
  if (repo.fork || repo.archived) return null;
  if (EXCLUDED_REPOS.has(repo.name)) return null;

  const topics = repo.topics.map((t) => t.toLowerCase());

  // These topics opt repositories into publication on the public profile.
  if (topics.includes("app")) return "app";
  if (topics.includes("tool") || (!repo.private && topics.includes("cli"))) return "tool";
  return null;
};

export const fetchProducts = async (token = process.env.GH_TOKEN): Promise<Product[]> => {
  if (!token) throw new Error("GH_TOKEN is required to read product repository metadata");

  const products: Product[] = [];
  let foundOwner = false;
  let hasNextPage = true;
  for (let page = 1; hasNextPage; page++) {
    const response = await fetch(`${GITHUB_API_URL}&page=${page}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });

    if (!response.ok) throw new Error(`GitHub API error: ${response.status}`);
    hasNextPage = response.headers.get("link")?.includes('rel="next"') ?? false;

    const repos = (await response.json()) as GitHubRepo[];
    for (const repo of repos) {
      if (repo.owner.login.toLowerCase() !== GITHUB_USERNAME.toLowerCase()) continue;
      foundOwner = true;
      const category = categorizeRepo(repo);
      if (!category) continue;

      const description = repo.description ?? "";
      const descriptionUrl = repo.private
        ? description.match(/https?:\/\/[^\s<>"'()]+/i)?.[0].replace(/[.,;!?]+$/, "")
        : undefined;

      products.push({
        name: repo.name,
        description: descriptionUrl ? description.replace(descriptionUrl, "").trim() : description,
        url: repo.private ? (descriptionUrl ?? null) : repo.html_url,
        stars: repo.stargazers_count,
        pushedAt: repo.pushed_at ? Date.parse(repo.pushed_at) : 0,
        category,
      });
    }
  }

  if (!foundOwner)
    throw new Error(`GH_TOKEN did not return repositories owned by ${GITHUB_USERNAME}`);

  return products.sort(
    (a, b) => b.stars - a.stars || b.pushedAt - a.pushedAt || a.name.localeCompare(b.name),
  );
};

const formatProduct = ({ name, url, description }: Product): string => {
  const title = url ? `[${name}](${url})` : name;
  const text = description
    .replace(/\s+/g, " ")
    .replace(/[\\`*_[\]<>]/g, "\\$&")
    .trim();
  return text ? `- ${title}, ${text}` : `- ${title}`;
};

export const formatProducts = (products: Product[]): string => {
  const apps = products.filter((p) => p.category === "app");
  const tools = products.filter((p) => p.category === "tool");

  const lines: string[] = [];

  if (apps.length > 0) {
    lines.push("### 💻 App Products");
    lines.push("");
    lines.push(...apps.map(formatProduct));
    lines.push("");
  }

  if (tools.length > 0) {
    lines.push("### 🛠️ Tool Products");
    lines.push("");
    lines.push(...tools.map(formatProduct));
    lines.push("");
  }

  lines.push(
    `[More inactive or small projects...](https://github.com/${GITHUB_USERNAME}?tab=repositories&q=&type=public&language=&sort=stargazers)`,
  );

  return lines.join("\n");
};

export const hasNewProducts = (readme: string, formatted: string): boolean => {
  return readme.match(PRODUCTS_REGEX)?.[0] !== formatted;
};

export const updateReadme = (readme: string, formatted: string): string => {
  return readme.replace(PRODUCTS_REGEX, () => formatted);
};

const main = async () => {
  const products = await fetchProducts();
  const formatted = formatProducts(products);

  const readme = readFileSync("README.md", "utf8");
  if (!PRODUCTS_REGEX.test(readme)) throw new Error("README product section markers are missing");
  if (!hasNewProducts(readme, formatted)) return;
  const updatedReadme = updateReadme(readme, formatted);
  writeFileSync("README.md", updatedReadme);
  console.log("Updated README.md with products");
};

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
