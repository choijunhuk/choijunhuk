import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const CARD_WIDTH = 600;
const CARD_HEIGHT = 300;
const USERNAME = process.env.PROFILE_USERNAME || "choijunhuk";
const OUTPUT_DIRECTORY = new URL("../assets/", import.meta.url);

const LANGUAGE_COLORS = {
  C: "#A8B9CC",
  "C++": "#00599C",
  CSS: "#1572B6",
  Dart: "#00B4AB",
  Go: "#00ADD8",
  HTML: "#E34F26",
  Java: "#B07219",
  JavaScript: "#F7DF1E",
  Kotlin: "#A97BFF",
  Python: "#3776AB",
  Rust: "#DEA584",
  Shell: "#89E051",
  Swift: "#F05138",
  TypeScript: "#3178C6",
};

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function formatNumber(value) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export async function retry(operation, options = {}) {
  const attempts = options.attempts ?? 3;
  const delay = options.delay ?? ((attempt) => new Promise((resolve) => setTimeout(resolve, attempt * 750)));

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt === attempts) throw error;
      await delay(attempt);
    }
  }

  throw new Error("Retry attempts exhausted");
}

const SANS = "Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', Arial, sans-serif";
const TILE_MARGIN = 10;

// Matches the bento tiles in assets/tiles/: a rounded tile inset by a
// transparent margin, so two cards side by side leave the same gutter.
function tileShell(label, background, body) {
  return `<svg width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(label)}">
  <title>${escapeXml(label)}</title>
  <rect x="${TILE_MARGIN}" y="${TILE_MARGIN}" width="${CARD_WIDTH - TILE_MARGIN * 2}" height="${CARD_HEIGHT - TILE_MARGIN * 2}" rx="36" fill="${background}"/>
  ${body}
</svg>
`;
}

export function summarizeStats(user, repositories) {
  const authoredRepositories = repositories.filter((repository) => !repository.fork);

  return {
    username: user.login,
    repositories: user.public_repos,
    stars: authoredRepositories.reduce((total, repository) => total + repository.stargazers_count, 0),
    forks: authoredRepositories.reduce((total, repository) => total + repository.forks_count, 0),
    followers: user.followers,
  };
}

export function summarizeLanguages(languageMaps) {
  const totals = new Map();

  for (const languages of languageMaps) {
    for (const [language, bytes] of Object.entries(languages)) {
      totals.set(language, (totals.get(language) || 0) + bytes);
    }
  }

  const topLanguages = [...totals]
    .map(([name, bytes]) => ({ name, bytes }))
    .sort((left, right) => right.bytes - left.bytes || left.name.localeCompare(right.name))
    .slice(0, 6);
  const topLanguageBytes = topLanguages.reduce((total, language) => total + language.bytes, 0);

  return topLanguages.map((language) => ({
    ...language,
    percentage: topLanguageBytes === 0 ? 0 : (language.bytes / topLanguageBytes) * 100,
  }));
}

export function renderStatsCard(stats) {
  const metrics = [
    ["저장소", stats.repositories],
    ["받은 스타", stats.stars],
    ["포크", stats.forks],
    ["팔로워", stats.followers],
  ];
  const body = metrics
    .map(([label, value], index) => {
      const x = 50 + index * 128;
      return `<text x="${x}" y="190" fill="#5B3CF5" font-family="${SANS}" font-size="60" font-weight="800">${formatNumber(value)}</text>
  <text x="${x + 2}" y="228" fill="#25137A" font-family="${SANS}" font-size="18" font-weight="600">${label}</text>`;
    })
    .join("\n  ");

  return tileShell(
    "깃허브 한눈에",
    "#ECE8FF",
    `<text x="50" y="78" fill="#25137A" font-family="${SANS}" font-size="24" font-weight="800">깃허브 한눈에</text>
  <text x="550" y="78" fill="#5B3CF5" font-family="${SANS}" font-size="18" font-weight="600" text-anchor="end">@${escapeXml(stats.username)}</text>
  ${body}`,
  );
}

export function renderLanguageCard(languages) {
  let barX = 50;
  const bar = languages
    .map((language) => {
      const width = (500 * language.percentage) / 100;
      const segment = `<rect x="${barX.toFixed(2)}" y="104" width="${Math.max(width, 1).toFixed(2)}" height="20" fill="${LANGUAGE_COLORS[language.name] || "#7DFFB3"}"/>`;
      barX += width;
      return segment;
    })
    .join("\n    ");
  const legend = languages
    .map((language, index) => {
      const x = 50 + (index % 2) * 270;
      const y = 172 + Math.floor(index / 2) * 40;
      const color = LANGUAGE_COLORS[language.name] || "#7DFFB3";
      return `<circle cx="${x + 7}" cy="${y - 6}" r="7" fill="${color}"/>
  <text x="${x + 24}" y="${y}" fill="#FFFFFF" font-family="${SANS}" font-size="18" font-weight="600">${escapeXml(language.name)}</text>
  <text x="${x + 230}" y="${y}" fill="#CFCBE6" font-family="${SANS}" font-size="16" text-anchor="end">${language.percentage.toFixed(1)}%</text>`;
    })
    .join("\n  ");

  return tileShell(
    "많이 쓰는 언어",
    "#1C1A2E",
    `<defs><clipPath id="bar"><rect x="50" y="104" width="500" height="20" rx="10"/></clipPath></defs>
  <text x="50" y="78" fill="#FFFFFF" font-family="${SANS}" font-size="24" font-weight="800">많이 쓰는 언어</text>
  <text x="550" y="78" fill="#CFCBE6" font-family="${SANS}" font-size="16" text-anchor="end">공개 저장소 기준</text>
  <g clip-path="url(#bar)">
    ${bar}
  </g>
  ${legend}`,
  );
}

async function fetchJson(path) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "choijunhuk-profile-stats",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  return retry(async () => {
    const response = await fetch(`https://api.github.com${path}`, { headers });
    if (!response.ok) {
      throw new Error(`GitHub API ${response.status}: ${await response.text()}`);
    }
    return response.json();
  });
}

async function fetchRepositories(username) {
  const repositories = [];
  const includePrivate = process.env.INCLUDE_PRIVATE === "true";

  for (let page = 1; ; page += 1) {
    const basePath = includePrivate
      ? "/user/repos?affiliation=owner&visibility=all"
      : `/users/${encodeURIComponent(username)}/repos?type=owner`;
    const pageItems = await fetchJson(`${basePath}&sort=updated&per_page=100&page=${page}`);
    repositories.push(...pageItems.filter((repository) => repository.owner.login === username));
    if (pageItems.length < 100) break;
  }

  return repositories;
}

async function generate() {
  const user = await fetchJson(`/users/${encodeURIComponent(USERNAME)}`);
  const repositories = await fetchRepositories(USERNAME);
  const authoredRepositories = repositories.filter((repository) => !repository.fork);
  const languageMaps = [];

  for (const repository of authoredRepositories) {
    languageMaps.push(await fetchJson(`/repos/${encodeURIComponent(USERNAME)}/${encodeURIComponent(repository.name)}/languages`));
  }

  await mkdir(OUTPUT_DIRECTORY, { recursive: true });
  await Promise.all([
    writeFile(new URL("github-stats.svg", OUTPUT_DIRECTORY), renderStatsCard(summarizeStats(user, repositories))),
    writeFile(new URL("top-langs.svg", OUTPUT_DIRECTORY), renderLanguageCard(summarizeLanguages(languageMaps))),
  ]);
  console.log(`Generated profile cards in ${fileURLToPath(OUTPUT_DIRECTORY)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await generate();
}
