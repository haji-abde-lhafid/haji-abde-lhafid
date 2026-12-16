// @ts-check
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const OUTPUT_DIR = path.join(__dirname, 'data');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'github.json');
const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_REPO_PAGES = 20;

const USER_PROFILE_QUERY = `
query UserProfileData($login: String!, $after: String) {
  user(login: $login) {
    login
    name
    followers {
      totalCount
    }
    pullRequests(states: [OPEN, CLOSED, MERGED]) {
      totalCount
    }
    issues(states: [OPEN, CLOSED]) {
      totalCount
    }
    allPublicRepos: repositories(
      ownerAffiliations: OWNER
      privacy: PUBLIC
    ) {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            weekday
            contributionCount
            contributionLevel
          }
        }
      }
    }
    repositories(
      first: 100
      after: $after
      ownerAffiliations: OWNER
      privacy: PUBLIC
      isFork: false
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
  }
}
`;

/**
 * @typedef {Object} ContributionDay
 * @property {string} date
 * @property {number} weekday
 * @property {number} contributionCount
 * @property {string} contributionLevel
 */

/**
 * @typedef {Object} StreakRange
 * @property {number} length
 * @property {string | null} startDate
 * @property {string | null} endDate
 */

/**
 * Parse a YYYY-MM-DD UTC date string into epoch day index.
 * @param {string} dateStr
 * @returns {number}
 */
function toUtcDayIndex(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * Compute longest and current contribution streaks from daily calendar entries.
 * @param {ContributionDay[]} rawDays
 * @returns {{ longest: StreakRange, current: StreakRange }}
 */
export function computeStreaks(rawDays) {
  const days = [...rawDays].sort((a, b) => a.date.localeCompare(b.date));

  /** @type {StreakRange} */
  let longest = { length: 0, startDate: null, endDate: null };
  let runLength = 0;
  /** @type {string | null} */
  let runStart = null;
  /** @type {number | null} */
  let prevActiveIdx = null;

  for (const day of days) {
    const idx = toUtcDayIndex(day.date);
    if (day.contributionCount > 0) {
      if (prevActiveIdx !== null && idx === prevActiveIdx + 1) {
        runLength += 1;
      } else {
        runLength = 1;
        runStart = day.date;
      }
      prevActiveIdx = idx;

      if (runLength >= longest.length) {
        longest = {
          length: runLength,
          startDate: runStart,
          endDate: day.date,
        };
      }
    } else {
      runLength = 0;
      runStart = null;
      prevActiveIdx = null;
    }
  }

  /** @type {StreakRange} */
  let current = { length: 0, startDate: null, endDate: null };
  if (days.length > 0) {
    let cursor = days.length - 1;
    // Allow today to have 0 commits so an active streak through yesterday stays intact.
    if (days[cursor].contributionCount === 0 && cursor > 0 && days[cursor - 1].contributionCount > 0) {
      cursor -= 1;
    }

    if (days[cursor].contributionCount > 0) {
      const endDate = days[cursor].date;
      let startDate = endDate;
      let length = 1;
      let expectedIdx = toUtcDayIndex(endDate) - 1;

      for (let i = cursor - 1; i >= 0; i -= 1) {
        const idx = toUtcDayIndex(days[i].date);
        if (idx === expectedIdx && days[i].contributionCount > 0) {
          length += 1;
          startDate = days[i].date;
          expectedIdx -= 1;
        } else {
          break;
        }
      }

      current = { length, startDate, endDate };
    }
  }

  return { longest, current };
}

/**
 * Aggregate language byte sizes across repositories.
 * @param {Array<{ languages?: { edges?: Array<{ size: number, node: { name: string, color: string | null } }> } }>} repos
 */
export function aggregateLanguages(repos) {
  /** @type {Map<string, { name: string, color: string, bytes: number }>} */
  const totals = new Map();

  for (const repo of repos) {
    const edges = repo?.languages?.edges ?? [];
    for (const edge of edges) {
      const name = edge?.node?.name;
      const size = Number(edge?.size ?? 0);
      if (!name || !Number.isFinite(size) || size <= 0) continue;

      const existing = totals.get(name);
      if (existing) {
        existing.bytes += size;
      } else {
        totals.set(name, {
          name,
          color: edge.node.color || '#267BFF',
          bytes: size,
        });
      }
    }
  }

  const totalBytes = [...totals.values()].reduce((sum, item) => sum + item.bytes, 0);
  if (totalBytes === 0) return [];

  return [...totals.values()]
    .sort((a, b) => b.bytes - a.bytes)
    .map((item) => ({
      name: item.name,
      color: item.color,
      bytes: item.bytes,
      percent: Number(((item.bytes / totalBytes) * 100).toFixed(2)),
    }));
}

/**
 * Execute a GitHub GraphQL request.
 * @param {string} token
 * @param {string} login
 * @param {string | null} after
 */
async function queryGitHub(token, login, after) {
  const response = await fetch(GITHUB_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'github-profile-squares-fetcher',
    },
    body: JSON.stringify({
      query: USER_PROFILE_QUERY,
      variables: { login, after },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL HTTP ${response.status} ${response.statusText}`);
  }

  const payload = await response.json();
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    const messages = payload.errors.map((e) => e.message).join('; ');
    throw new Error(`GitHub GraphQL error: ${messages}`);
  }

  if (!payload.data?.user) {
    throw new Error(`GitHub user "${login}" not found in GraphQL response.`);
  }

  return payload.data.user;
}

/**
 * Load and validate username from profile/config.json.
 */
async function loadUsername() {
  const raw = await fs.readFile(CONFIG_PATH, 'utf8');
  const config = JSON.parse(raw);
  const username = typeof config.username === 'string' ? config.username.trim() : '';
  if (!username || !/^[a-zA-Z0-9-]+$/.test(username)) {
    throw new Error('Invalid or missing "username" in profile/config.json.');
  }
  return username;
}

export async function main() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    console.log('No GITHUB_TOKEN found; skipping GitHub API fetch (cards will render with sample data).');
    return;
  }

  const username = await loadUsername();
  console.log(`Fetching GitHub GraphQL profile data for @${username}...`);

  const allRepoNodes = [];
  /** @type {any} */
  let userSnapshot = null;
  /** @type {string | null} */
  let cursor = null;

  for (let page = 0; page < MAX_REPO_PAGES; page += 1) {
    const user = await queryGitHub(token, username, cursor);
    if (!userSnapshot) {
      userSnapshot = user;
    }

    const nodes = user.repositories?.nodes ?? [];
    allRepoNodes.push(...nodes);

    const pageInfo = user.repositories?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) {
      break;
    }
    cursor = pageInfo.endCursor;
  }

  const collection = userSnapshot.contributionsCollection;
  const calendar = collection.contributionCalendar;
  const weeks = (calendar.weeks ?? []).map((week) =>
    (week.contributionDays ?? []).map((day) => ({
      date: day.date,
      weekday: day.weekday,
      contributionCount: day.contributionCount,
      contributionLevel: day.contributionLevel,
    }))
  );
  const flatDays = weeks.flat();
  const streaks = computeStreaks(flatDays);
  const languages = aggregateLanguages(allRepoNodes);
  const totalStars = allRepoNodes.reduce((sum, repo) => sum + Number(repo?.stargazerCount ?? 0), 0);

  const output = {
    fetchedAt: new Date().toISOString(),
    username: userSnapshot.login,
    stats: {
      commits:
        Number(collection.totalCommitContributions ?? 0) +
        Number(collection.restrictedContributionsCount ?? 0),
      prs: Number(userSnapshot.pullRequests?.totalCount ?? 0),
      issues: Number(userSnapshot.issues?.totalCount ?? 0),
      stars: totalStars,
      repos: Number(userSnapshot.allPublicRepos?.totalCount ?? allRepoNodes.length),
      followers: Number(userSnapshot.followers?.totalCount ?? 0),
    },
    calendar: {
      totalContributions: Number(calendar.totalContributions ?? 0),
      weeks,
    },
    streaks,
    languages,
  };

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`Saved GitHub data to ${path.relative(process.cwd(), OUTPUT_PATH)}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Failed to fetch GitHub profile data: ${error.message}`);
    process.exitCode = 1;
  });
}

